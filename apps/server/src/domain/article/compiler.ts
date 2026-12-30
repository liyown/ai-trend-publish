import {
  ArticleDocumentSchemaVersion,
  ArticleSourceFormat,
  DiagnosticCode,
} from "@trendpublish/contracts";
import { fingerprint } from "#runtime";
import { marked } from "marked";
import type {
  ArticleAssetNode,
  ArticleAssetRequestNode,
  ArticleBlockNode,
  ArticleDocument,
  ArticleInlineNode,
  ArticleRootNode,
  ArticleView,
  AssetRequest,
  ContentAsset,
  ContentDiagnostic,
  ContentIdentitySnapshot,
  EvidenceUnit,
  MaterialSnapshot,
  WorkingArticle,
} from "./domain.ts";
import {
  EvidenceDiagnosticCode,
  evidenceLocatorIssues,
  selectPublishableEvidence,
} from "./evidence.ts";
import { blockNodes, containsRawHtml, normalizeMarkdownTypography } from "./compiler-markdown.ts";
import { complianceDiagnostics } from "./compliance.ts";

export interface ArticleInspection {
  view: ArticleView;
  diagnostics: ContentDiagnostic[];
}

export interface AssetResolution {
  requestId: string;
  asset: ContentAsset;
}

export interface ArticleCompilation {
  sourceHash: string;
  document: ArticleDocument;
  diagnostics: ContentDiagnostic[];
}

export interface CompileArticleInput {
  article: WorkingArticle;
  evidence: EvidenceUnit[];
  materials: MaterialSnapshot[];
  resolutions?: AssetResolution[];
  /** Optional content identity used for deterministic compliance checks (forbidden topics). */
  identity?: ContentIdentitySnapshot;
}

/** Converts model-friendly annotated Markdown into the system document IR. */
export class ArticleCompiler {
  readonly version = "1";

  async inspect(input: Omit<CompileArticleInput, "resolutions">): Promise<ArticleInspection> {
    const sourceHash = await fingerprint(input.article.source);
    const diagnostics = baselineDiagnostics(input, sourceHash);
    diagnostics.push(
      ...complianceDiagnostics({
        sourceHash,
        title: input.article.source.title,
        digest: input.article.source.digest,
        bodyMarkdown: input.article.source.bodyMarkdown,
        ...(input.identity ? { identity: input.identity } : {}),
      }),
    );
    let root: ArticleRootNode<ArticleAssetRequestNode> = {
      id: "node:root",
      type: "root",
      children: [],
    };

    try {
      const tokens = marked.lexer(normalizeMarkdownTypography(input.article.source.bodyMarkdown), {
        pedantic: true,
      });
      if (containsRawHtml(tokens)) {
        diagnostics.push({
          sourceHash,
          code: "source.html_forbidden",
          severity: "blocker",
          scope: "body",
          message: "文章来源不能包含原始 HTML",
        });
      }
      root = {
        id: "node:root",
        type: "root",
        children: blockNodes(tokens, "node"),
      };
    } catch (error) {
      diagnostics.push({
        sourceHash,
        code: DiagnosticCode.SourceInvalid,
        severity: "blocker",
        scope: "body",
        message: `Markdown 解析失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }

    const references = collectReferences(root);
    for (const unsupported of collectUnsupportedNodes(root)) {
      diagnostics.push({
        sourceHash,
        code: "asset.remote_image_forbidden",
        severity: "blocker",
        scope: "asset",
        message: `远程图片必须先转换为 ContentAsset：${unsupported.sourceUrl}`,
        location: { nodeId: unsupported.nodeId },
      });
    }
    const evidenceIds = new Set(
      selectPublishableEvidence(input.materials, input.evidence).evidence.map((item) => item.id),
    );
    const requestIds = new Set(input.article.assetRequests.map((item) => item.id));
    if (!references.evidence.some((reference) => evidenceIds.has(reference.value))) {
      diagnostics.push({
        sourceHash,
        code: EvidenceDiagnosticCode.CitationMissing,
        severity: "warning",
        scope: "evidence",
        message: "正文没有引用有效证据，将按无外部事实文章发布",
      });
    }
    for (const reference of references.evidence) {
      if (!evidenceIds.has(reference.value)) {
        diagnostics.push({
          sourceHash,
          code: DiagnosticCode.EvidenceReferenceMissing,
          severity: "warning",
          scope: "evidence",
          message: `正文引用了不存在的证据 ${reference.value}`,
          location: { nodeId: reference.nodeId, evidenceId: reference.value },
        });
      }
    }
    for (const reference of references.assets) {
      if (!requestIds.has(reference.value)) {
        diagnostics.push({
          sourceHash,
          code: DiagnosticCode.AssetRequestMissing,
          severity: "blocker",
          scope: "asset",
          message: `正文引用了不存在的资源请求 ${reference.value}`,
          location: { nodeId: reference.nodeId, assetRequestId: reference.value },
        });
      }
    }

    return {
      view: {
        sourceHash,
        title: input.article.source.title,
        digest: input.article.source.digest,
        root,
        evidenceIds: [...new Set(references.evidence.map((item) => item.value))],
        assetRequestIds: [...new Set(references.assets.map((item) => item.value))],
      },
      diagnostics: normalizeDiagnostics(diagnostics),
    };
  }

  async compile(input: CompileArticleInput): Promise<ArticleCompilation> {
    const inspection = await this.inspect(input);
    const requestById = new Map(
      input.article.assetRequests.map((request) => [request.id, request]),
    );
    const resolutionById = new Map(
      (input.resolutions ?? []).map((resolution) => [resolution.requestId, resolution.asset]),
    );
    const diagnostics = [...inspection.diagnostics];
    const root = resolveRoot(
      inspection.view.root,
      requestById,
      resolutionById,
      new Set(
        selectPublishableEvidence(input.materials, input.evidence).evidence.map((item) => item.id),
      ),
      diagnostics,
      inspection.view.sourceHash,
    );
    const coverRequests = input.article.assetRequests.filter((request) => request.type === "cover");
    if (coverRequests.length > 1) {
      diagnostics.push({
        sourceHash: inspection.view.sourceHash,
        code: "asset.cover_ambiguous",
        severity: "error",
        scope: "asset",
        message: "文章包含多个封面资源请求",
      });
    }
    const coverAssetId = coverRequests
      .map((request) => resolutionById.get(request.id)?.id)
      .find((value): value is string => Boolean(value));

    return {
      sourceHash: inspection.view.sourceHash,
      document: {
        schemaVersion: ArticleDocumentSchemaVersion.Current,
        title: input.article.source.title.trim(),
        digest: input.article.source.digest.trim(),
        root,
        ...(coverAssetId ? { coverAssetId } : {}),
      },
      diagnostics: normalizeDiagnostics(diagnostics),
    };
  }
}

function baselineDiagnostics(
  input: Omit<CompileArticleInput, "resolutions">,
  sourceHash: string,
): ContentDiagnostic[] {
  const diagnostics: ContentDiagnostic[] = [];
  const source = input.article.source;
  if (source.format !== ArticleSourceFormat.Markdown) {
    diagnostics.push({
      sourceHash,
      code: DiagnosticCode.SourceInvalid,
      severity: "blocker",
      scope: "article",
      message: `不支持的文章来源格式 ${String(source.format)}`,
    });
  }
  if (!source.title.trim()) {
    diagnostics.push({
      sourceHash,
      code: DiagnosticCode.TitleMissing,
      severity: "blocker",
      scope: "title",
      message: "文章缺少标题",
    });
  }
  if (!source.digest.trim()) {
    diagnostics.push({
      sourceHash,
      code: DiagnosticCode.DigestMissing,
      severity: "error",
      scope: "digest",
      message: "文章缺少摘要",
    });
  }
  if (!source.bodyMarkdown.trim()) {
    diagnostics.push({
      sourceHash,
      code: DiagnosticCode.BodyMissing,
      severity: "blocker",
      scope: "body",
      message: "文章缺少正文",
    });
  }
  if (!input.evidence.length) {
    diagnostics.push({
      sourceHash,
      code: DiagnosticCode.EvidenceMissing,
      severity: "warning",
      scope: "evidence",
      message: "文章没有可追溯证据，不得包含具体外部事实断言",
    });
  }

  duplicateDiagnostics(input.materials, "material", sourceHash, diagnostics);
  duplicateDiagnostics(input.evidence, "evidence", sourceHash, diagnostics);
  duplicateDiagnostics(input.article.assetRequests, "asset request", sourceHash, diagnostics);

  const materialById = new Map(input.materials.map((material) => [material.id, material]));
  for (const evidence of input.evidence) {
    const material = materialById.get(evidence.materialId);
    if (!material) {
      diagnostics.push({
        sourceHash,
        code: DiagnosticCode.EvidenceMaterialMissing,
        severity: "blocker",
        scope: "evidence",
        message: `证据 ${evidence.id} 引用了不存在的素材 ${evidence.materialId}`,
        location: { evidenceId: evidence.id },
      });
    }
    for (const issue of evidenceLocatorIssues(evidence, material)) {
      diagnostics.push({
        sourceHash,
        code: issue.code,
        severity: "blocker",
        scope: "evidence",
        message: issue.message,
        location: { evidenceId: evidence.id },
      });
    }
    if (!evidence.statement.trim()) {
      diagnostics.push({
        sourceHash,
        code: "evidence.statement_missing",
        severity: "error",
        scope: "evidence",
        message: `证据 ${evidence.id} 缺少可验证陈述`,
        location: { evidenceId: evidence.id },
      });
    }
  }
  for (const request of input.article.assetRequests) {
    if (!request.brief.trim()) {
      diagnostics.push({
        sourceHash,
        code: "asset.request_brief_missing",
        severity: "error",
        scope: "asset",
        message: `资源请求 ${request.id} 缺少生成说明`,
        location: { assetRequestId: request.id },
      });
    }
  }
  return diagnostics;
}

function duplicateDiagnostics(
  values: Array<{ id: string }>,
  label: string,
  sourceHash: string,
  diagnostics: ContentDiagnostic[],
): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (!value.id.trim() || seen.has(value.id)) {
      diagnostics.push({
        sourceHash,
        code: `${label.replaceAll(" ", "_")}.id_invalid`,
        severity: "blocker",
        scope: label.startsWith("asset") ? "asset" : label === "evidence" ? "evidence" : "article",
        message: value.id.trim() ? `${label} ID 重复：${value.id}` : `${label} 缺少 ID`,
      });
    }
    seen.add(value.id);
  }
}

function resolveRoot(
  root: ArticleRootNode<ArticleAssetRequestNode>,
  requests: Map<string, AssetRequest>,
  resolutions: Map<string, ContentAsset>,
  evidenceIds: ReadonlySet<string>,
  diagnostics: ContentDiagnostic[],
  sourceHash: string,
): ArticleRootNode<ArticleAssetNode> {
  return {
    id: root.id,
    type: "root",
    children: root.children
      .map((node) =>
        resolveBlock(node, requests, resolutions, evidenceIds, diagnostics, sourceHash),
      )
      .filter((node): node is ArticleBlockNode<ArticleAssetNode> => Boolean(node)),
  };
}

function resolveBlock(
  node: ArticleBlockNode<ArticleAssetRequestNode>,
  requests: Map<string, AssetRequest>,
  resolutions: Map<string, ContentAsset>,
  evidenceIds: ReadonlySet<string>,
  diagnostics: ContentDiagnostic[],
  sourceHash: string,
): ArticleBlockNode<ArticleAssetNode> | null {
  switch (node.type) {
    case "heading":
    case "paragraph": {
      const children = resolveInlines(
        node.children,
        requests,
        resolutions,
        evidenceIds,
        diagnostics,
        sourceHash,
      );
      if (node.type === "paragraph" && children.length === 0) return null;
      return { ...node, children };
    }
    case "blockquote":
      return {
        ...node,
        children: node.children
          .map((child) =>
            resolveBlock(child, requests, resolutions, evidenceIds, diagnostics, sourceHash),
          )
          .filter((child): child is ArticleBlockNode<ArticleAssetNode> => Boolean(child)),
      };
    case "list":
      return {
        ...node,
        items: node.items.map((item) => ({
          ...item,
          children: item.children
            .map((child) =>
              resolveBlock(child, requests, resolutions, evidenceIds, diagnostics, sourceHash),
            )
            .filter((child): child is ArticleBlockNode<ArticleAssetNode> => Boolean(child)),
        })),
      };
    case "table":
      return {
        ...node,
        header: node.header.map((cell) =>
          resolveInlines(cell, requests, resolutions, evidenceIds, diagnostics, sourceHash),
        ),
        rows: node.rows.map((row) =>
          row.map((cell) =>
            resolveInlines(cell, requests, resolutions, evidenceIds, diagnostics, sourceHash),
          ),
        ),
      };
    case "html":
      return null;
    default:
      return structuredClone(node);
  }
}

function resolveInlines(
  nodes: ArticleInlineNode<ArticleAssetRequestNode>[],
  requests: Map<string, AssetRequest>,
  resolutions: Map<string, ContentAsset>,
  evidenceIds: ReadonlySet<string>,
  diagnostics: ContentDiagnostic[],
  sourceHash: string,
): ArticleInlineNode<ArticleAssetNode>[] {
  return nodes.flatMap((node): ArticleInlineNode<ArticleAssetNode>[] => {
    if (node.type === "citation" && !evidenceIds.has(node.evidenceId)) {
      return [{ id: node.id, type: "text", text: node.label || "来源" }];
    }
    if (node.type === "asset-request") {
      const request = requests.get(node.requestId);
      const asset = resolutions.get(node.requestId);
      if (asset) {
        return [
          {
            id: node.id,
            type: "asset",
            assetId: asset.id,
            alt: node.alt || request?.alt || asset.alt || "",
            ...(node.title ? { title: node.title } : {}),
            ...(request?.caption || asset.caption
              ? { caption: request?.caption ?? asset.caption }
              : {}),
          },
        ];
      }
      if (request?.necessity === "essential") {
        diagnostics.push({
          sourceHash,
          code: DiagnosticCode.AssetReferenceMissing,
          severity: "blocker",
          scope: "asset",
          message: `必要资源 ${request.id} 尚未生成`,
          location: { nodeId: node.id, assetRequestId: request.id },
        });
      }
      return [];
    }
    if (node.type === "remote-image") return [];
    if (node.type === "emphasis" || node.type === "strong" || node.type === "strikethrough") {
      return [
        {
          ...node,
          children: resolveInlines(
            node.children,
            requests,
            resolutions,
            evidenceIds,
            diagnostics,
            sourceHash,
          ),
        },
      ];
    }
    if (node.type === "link") {
      return [
        {
          ...node,
          children: resolveInlines(
            node.children,
            requests,
            resolutions,
            evidenceIds,
            diagnostics,
            sourceHash,
          ),
        },
      ];
    }
    return [structuredClone(node)];
  });
}

function collectUnsupportedNodes(
  root: ArticleRootNode<ArticleAssetRequestNode>,
): Array<{ nodeId: string; sourceUrl: string }> {
  const result: Array<{ nodeId: string; sourceUrl: string }> = [];
  const visitInline = (node: ArticleInlineNode<ArticleAssetRequestNode>): void => {
    if (node.type === "remote-image") {
      result.push({ nodeId: node.id, sourceUrl: node.sourceUrl });
    } else if (
      node.type === "emphasis" ||
      node.type === "strong" ||
      node.type === "strikethrough" ||
      node.type === "link"
    ) {
      node.children.forEach(visitInline);
    }
  };
  const visitBlock = (node: ArticleBlockNode<ArticleAssetRequestNode>): void => {
    if (node.type === "heading" || node.type === "paragraph") node.children.forEach(visitInline);
    else if (node.type === "blockquote") node.children.forEach(visitBlock);
    else if (node.type === "list") {
      node.items.forEach((item) => item.children.forEach(visitBlock));
    } else if (node.type === "table") {
      node.header.forEach((cell) => cell.forEach(visitInline));
      node.rows.forEach((row) => row.forEach((cell) => cell.forEach(visitInline)));
    }
  };
  root.children.forEach(visitBlock);
  return result;
}

function collectReferences(root: ArticleRootNode<ArticleAssetRequestNode>): {
  evidence: Array<{ nodeId: string; value: string }>;
  assets: Array<{ nodeId: string; value: string }>;
} {
  const result: ReturnType<typeof collectReferences> = { evidence: [], assets: [] };
  const visitInline = (node: ArticleInlineNode<ArticleAssetRequestNode>): void => {
    if (node.type === "citation") {
      result.evidence.push({ nodeId: node.id, value: node.evidenceId });
    } else if (node.type === "asset-request") {
      result.assets.push({ nodeId: node.id, value: node.requestId });
    } else if (
      node.type === "emphasis" ||
      node.type === "strong" ||
      node.type === "strikethrough" ||
      node.type === "link"
    ) {
      node.children.forEach(visitInline);
    }
  };
  const visitBlock = (node: ArticleBlockNode<ArticleAssetRequestNode>): void => {
    if (node.type === "heading" || node.type === "paragraph") node.children.forEach(visitInline);
    else if (node.type === "blockquote") node.children.forEach(visitBlock);
    else if (node.type === "list") {
      node.items.forEach((item) => item.children.forEach(visitBlock));
    } else if (node.type === "table") {
      node.header.forEach((cell) => cell.forEach(visitInline));
      node.rows.forEach((row) => row.forEach((cell) => cell.forEach(visitInline)));
    }
  };
  root.children.forEach(visitBlock);
  return result;
}

export function normalizeDiagnostics(values: ContentDiagnostic[]): ContentDiagnostic[] {
  const seen = new Set<string>();
  return values
    .map((value) => structuredClone(value))
    .filter((value) => {
      const key = `${value.sourceHash}:${value.code}:${value.message}:${value.location?.nodeId ?? ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort(
      (left, right) =>
        left.code.localeCompare(right.code) ||
        left.scope.localeCompare(right.scope) ||
        left.message.localeCompare(right.message),
    );
}
