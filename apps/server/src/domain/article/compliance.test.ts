import { expect, test } from "vitest";
import { ArticleSourceFormat } from "@trendpublish/contracts";
import { ArticleCompiler } from "./compiler.ts";

const identity = {
  id: "identity-1",
  name: "澜风纸品",
  positioning: "纸品选购指南",
  audience: "家庭用户",
  tone: "克制",
  forbiddenTopics: ["竞品甲"],
  revision: 1,
};

test("compiler blocks content that violates identity forbidden topics", async () => {
  const inspection = await new ArticleCompiler().inspect({
    article: {
      source: {
        format: ArticleSourceFormat.Markdown,
        title: "为什么竞品甲不值得买",
        digest: "对比竞品甲和我们的选择",
        bodyMarkdown: "正文内容。",
      },
      assetRequests: [],
    },
    evidence: [],
    materials: [],
    identity,
  });
  const blockers = inspection.diagnostics.filter(
    (diagnostic) => diagnostic.code === "compliance.forbidden_topic",
  );
  expect(blockers).toHaveLength(1);
  expect(blockers[0]).toMatchObject({ severity: "blocker", scope: "title" });
  expect(blockers[0]!.message).toContain("竞品甲");
});

test("compiler warns on high-risk ad-law absolute terms without blocking", async () => {
  const inspection = await new ArticleCompiler().inspect({
    article: {
      source: {
        format: ArticleSourceFormat.Markdown,
        title: "全网最低的纸品清单",
        digest: "普通摘要",
        bodyMarkdown: "这款产品绝对安全，适合全家使用。",
      },
      assetRequests: [],
    },
    evidence: [],
    materials: [],
  });
  const warnings = inspection.diagnostics.filter(
    (diagnostic) => diagnostic.code === "compliance.ad_law_absolute_term",
  );
  expect(warnings.map((warning) => warning.details?.term)).toEqual(["绝对", "全网最低"]);
  expect(warnings.every((warning) => warning.severity === "warning")).toBe(true);
});
