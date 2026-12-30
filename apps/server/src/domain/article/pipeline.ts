import { ArticleResultKind } from "@trendpublish/contracts";
import type { TaskContext } from "#runtime";
import { ArticleCompiler, normalizeDiagnostics } from "./compiler.ts";
import type { ArticleReactAgent } from "./extensions.ts";
import { ContentPackageBuilder, type ContentPackageOrigin } from "./package-builder.ts";
import type {
  ArticleInput,
  ContentPackage,
  EditorialBrief,
  MasterContent,
  QualityReport,
  WorkingArticle,
} from "./domain.ts";
import { isBlockingDiagnostic } from "./domain.ts";

export interface ArticleExecutionPlan {
  id: string;
  revision: number;
  parentPackageId?: string;
  agent: ArticleReactAgent;
}

export interface RunArticlePipelineRequest {
  input: ArticleInput;
  plan: ArticleExecutionPlan;
  task: TaskContext;
}

export type ArticlePipelineResult = {
  kind: typeof ArticleResultKind.ContentPackage;
  contentPackage: ContentPackage;
};

export interface ArticlePipelineOptions {
  compiler?: ArticleCompiler;
  packageBuilder?: ContentPackageBuilder;
  now?: () => Date;
  idFactory?: () => string;
}

/** Runs the shared ReAct session and deterministically builds its publishable content package. */
export class ArticlePipeline {
  private readonly compiler: ArticleCompiler;
  private readonly packageBuilder: ContentPackageBuilder;
  private readonly now: () => Date;
  private readonly idFactory: () => string;

  constructor(options: ArticlePipelineOptions = {}) {
    this.compiler = options.compiler ?? new ArticleCompiler();
    this.idFactory = options.idFactory ?? (() => crypto.randomUUID());
    this.packageBuilder = options.packageBuilder ?? new ContentPackageBuilder(this.idFactory);
    this.now = options.now ?? (() => new Date());
  }

  async run(request: RunArticlePipelineRequest): Promise<ArticlePipelineResult> {
    validateExecutionPlan(request.plan);
    const produced = await request.plan.agent.produce(request.input, request.task.scope("react"));
    return await this.build(request, produced.brief, produced.article, produced.master);
  }

  private async build(
    request: RunArticlePipelineRequest,
    brief: EditorialBrief,
    article: WorkingArticle,
    master: MasterContent,
  ): Promise<ArticlePipelineResult> {
    const compilation = await request.task.run(
      {
        id: "build/compiler",
        version: this.compiler.version,
        input: {
          plan: planFingerprint(request.plan),
          article,
          evidence: brief.evidence,
          materials: brief.materials,
          identity: request.input.identity,
        },
      },
      () =>
        this.compiler.compile({
          article,
          evidence: brief.evidence,
          materials: brief.materials,
          identity: request.input.identity,
        }),
    );
    const finalDiagnostics = normalizeDiagnostics(compilation.diagnostics);
    const blockers = finalDiagnostics.filter(isBlockingDiagnostic);
    if (blockers.length) {
      throw new Error(blockers.map((diagnostic) => diagnostic.message).join("；"));
    }
    const finalQuality: QualityReport = {
      id: `quality_${compilation.sourceHash}`,
      sourceHash: compilation.sourceHash,
      policyVersion: `content-plan:${request.plan.id}@${request.plan.revision}`,
      diagnostics: finalDiagnostics,
      evaluatedAt: request.input.requestedAt,
    };
    const origin: ContentPackageOrigin = {
      jobId: request.task.jobId,
      planId: request.plan.id,
      planRevision: request.plan.revision,
      ...(request.plan.parentPackageId ? { parentPackageId: request.plan.parentPackageId } : {}),
    };
    const contentPackage = await request.task.run(
      {
        id: "build/package",
        version: "5",
        input: {
          plan: planFingerprint(request.plan),
          article,
          compilation,
          brief,
          assets: [],
          identity: request.input.identity,
          quality: finalQuality,
          origin,
          master,
        },
      },
      () =>
        this.packageBuilder.build({
          article,
          compilation,
          brief,
          assets: [],
          identity: request.input.identity,
          quality: finalQuality,
          compilerVersion: this.compiler.version,
          origin,
          createdAt: this.now().toISOString(),
          master,
        }),
    );
    return { kind: ArticleResultKind.ContentPackage, contentPackage };
  }
}

function validateExecutionPlan(plan: ArticleExecutionPlan): void {
  if (!plan.id.trim()) throw new Error("ArticleExecutionPlan 缺少 ID");
  if (!Number.isInteger(plan.revision) || plan.revision < 1) {
    throw new Error("ArticleExecutionPlan revision 必须为正整数");
  }
  if (!plan.agent) {
    throw new Error("ArticleExecutionPlan 必须提供 ReAct Agent");
  }
}

function planFingerprint(plan: ArticleExecutionPlan): { planId: string; planRevision: number } {
  return { planId: plan.id, planRevision: plan.revision };
}
