import type { ContentPackage } from "@trendpublish/contracts";

/** Synthetic fixture used only to prove template coverage before saving a version. */
export function createWeixinLayoutCoveragePackage(): ContentPackage {
  const title = "一份覆盖长标题、引用、列表、代码、宽表格与多图场景的微信公众号排版样稿";
  return {
    schemaVersion: "content-package.v5",
    id: "weixin-layout-coverage",
    checksum: "coverage-fixture-v2",
    source: {
      format: "article-markdown.v1",
      title,
      digest: "验证移动端常见结构。",
      bodyMarkdown: "coverage",
    },
    document: {
      schemaVersion: "article-document.v1",
      title,
      digest: "用于验证模板的层级、分块、留白、背景和复杂正文组件。",
      root: {
        id: "coverage-root",
        type: "root",
        children: [
          {
            id: "coverage-heading",
            type: "heading",
            depth: 2,
            children: [{ id: "coverage-heading-text", type: "text", text: title }],
          },
          {
            id: "coverage-lead",
            type: "paragraph",
            children: [
              {
                id: "coverage-lead-text",
                type: "text",
                text: "这是一段较长导语，用来观察中文正文的行高、段间距与重点层级。",
              },
            ],
          },
          {
            id: "coverage-quote",
            type: "blockquote",
            children: [
              {
                id: "coverage-quote-p",
                type: "paragraph",
                children: [
                  {
                    id: "coverage-quote-t",
                    type: "text",
                    text: "好的排版不改变内容，只让结构更容易理解。",
                  },
                ],
              },
            ],
          },
          {
            id: "coverage-list",
            type: "list",
            ordered: false,
            items: [
              {
                id: "coverage-li-1",
                children: [
                  {
                    id: "coverage-li-p-1",
                    type: "paragraph",
                    children: [{ id: "coverage-li-t-1", type: "text", text: "列表项目一" }],
                  },
                ],
              },
              {
                id: "coverage-li-2",
                children: [
                  {
                    id: "coverage-li-p-2",
                    type: "paragraph",
                    children: [{ id: "coverage-li-t-2", type: "text", text: "列表项目二" }],
                  },
                ],
              },
            ],
          },
          {
            id: "coverage-code",
            type: "code",
            language: "typescript",
            text: "const layout = await render();",
          },
          {
            id: "coverage-table",
            type: "table",
            align: ["left", "left", "left", "left"],
            header: [
              [{ id: "h1", type: "text", text: "项目" }],
              [{ id: "h2", type: "text", text: "说明" }],
              [{ id: "h3", type: "text", text: "状态" }],
              [{ id: "h4", type: "text", text: "备注" }],
            ],
            rows: [
              [
                [{ id: "c1", type: "text", text: "布局" }],
                [{ id: "c2", type: "text", text: "宽表格移动端降级" }],
                [{ id: "c3", type: "text", text: "完成" }],
                [{ id: "c4", type: "text", text: "内容较长用于触发阈值" }],
              ],
            ],
          },
          {
            id: "coverage-image-1",
            type: "paragraph",
            children: [
              {
                id: "coverage-asset-node-1",
                type: "asset",
                assetId: "coverage-asset-1",
                alt: "样稿图片一",
              },
            ],
          },
          {
            id: "coverage-image-2",
            type: "paragraph",
            children: [
              {
                id: "coverage-asset-node-2",
                type: "asset",
                assetId: "coverage-asset-2",
                alt: "样稿图片二",
              },
            ],
          },
        ],
      },
    },
    evidence: [],
    materials: [],
    assets: ["coverage-asset-1", "coverage-asset-2"].map((id) => ({
      id,
      mediaType: "image" as const,
      source: { uri: `https://example.invalid/${id}.jpg` },
      mimeType: "image/jpeg",
      checksum: id.padEnd(64, "0").slice(0, 64),
      alt: id,
    })),
    identity: {
      id: "coverage",
      name: "组件覆盖样稿",
      positioning: "模板测试",
      audience: "运营人员",
      tone: "清晰",
      revision: 1,
    },
    build: { sourceHash: "coverage", compilerVersion: "2" },
    quality: { reportId: "coverage", policyVersion: "2", warnings: [] },
    origin: { jobId: "coverage", planId: "coverage", planRevision: 1 },
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}
