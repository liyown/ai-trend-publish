import { expect, test } from "vite-plus/test";
import type { ContentPackage } from "@trendpublish/contracts";
import {
  BUILT_IN_WEIXIN_LAYOUT,
  buildWeixinRepairPrompt,
  builtInWeixinTemplateChecksum,
  compileWeixinLayout,
  createAdaptiveWeixinLayoutPlan,
  createWeixinLayoutCoveragePackage,
  parseExternalAgentDsl,
  validateWeixinLayoutDsl,
} from "./weixin-layout.ts";

test("external DSL import accepts pure JSON or one JSON fence only", () => {
  const json = JSON.stringify(BUILT_IN_WEIXIN_LAYOUT);
  expect(parseExternalAgentDsl(json)).toEqual(BUILT_IN_WEIXIN_LAYOUT);
  expect(parseExternalAgentDsl(`\`\`\`json\n${json}\n\`\`\``)).toEqual(BUILT_IN_WEIXIN_LAYOUT);
  expect(() => parseExternalAgentDsl(`说明\n\`\`\`json\n${json}\n\`\`\``)).toThrow(
    /不能包含解释文字/,
  );
  expect(() =>
    parseExternalAgentDsl(`\`\`\`json\n${json}\n\`\`\`\n\`\`\`json\n{}\n\`\`\``),
  ).toThrow(/只能导入一个/);
});

test("DSL rejects free CSS, unsafe colors and unknown component variants", () => {
  const value = structuredClone(BUILT_IN_WEIXIN_LAYOUT) as unknown as Record<string, unknown>;
  value["css"] = "body { display:none }";
  const tokens = value["tokens"] as { colors: { accent: string } };
  tokens.colors.accent = "url(javascript:alert(1))";
  const components = value["components"] as Record<string, { kind: string; variant: string }>;
  components["paragraph"] = { kind: "paragraph", variant: "arbitrary-css" };
  const diagnostics = validateWeixinLayoutDsl(value);
  expect(diagnostics.map((item) => item.pointer)).toContain("/css");
  expect(diagnostics.map((item) => item.pointer)).toContain("/tokens/colors/accent");
  expect(diagnostics.map((item) => item.pointer)).toContain("/components/paragraph/variant");
  expect(buildWeixinRepairPrompt(JSON.stringify(value), diagnostics)).toContain(
    "/tokens/colors/accent",
  );
});

test("compiler requires each root node exactly once and is deterministic", async () => {
  const contentPackage = createWeixinLayoutCoveragePackage();
  const checksum = await builtInWeixinTemplateChecksum();
  const plan = createAdaptiveWeixinLayoutPlan(contentPackage, BUILT_IN_WEIXIN_LAYOUT);
  const input = {
    contentPackage,
    destinationId: "destination-1",
    strategy: { mode: "adaptive" as const },
    dsl: BUILT_IN_WEIXIN_LAYOUT,
    templateChecksum: checksum,
    layoutPlan: plan,
  };
  const first = await compileWeixinLayout(input);
  const second = await compileWeixinLayout(input);
  expect(second.renderId).toBe(first.renderId);
  expect(second.html).toBe(first.html);
  expect(first.componentUsage.title).toBe(1);
  expect(first.componentUsage.lead).toBe(1);
  expect(first.diagnostics.some((item) => item.message.includes("宽表格"))).toBe(true);
  expect(first.html).not.toContain("<script");
  await expect(
    compileWeixinLayout({ ...input, layoutPlan: { blocks: plan.blocks.slice(1) } }),
  ).rejects.toThrow(/缺少正文节点/);
  await expect(
    compileWeixinLayout({
      ...input,
      layoutPlan: { blocks: [...plan.blocks, plan.blocks[0]!] },
    }),
  ).rejects.toThrow(/重复使用正文节点/);
});

test("ordinary external links become numbered references while Weixin links remain", async () => {
  const contentPackage = createWeixinLayoutCoveragePackage();
  const linked = structuredClone(contentPackage) as ContentPackage;
  linked.document.root.children = [
    {
      id: "links",
      type: "paragraph",
      children: [
        {
          id: "external",
          type: "link",
          href: "https://example.com/report",
          children: [{ id: "external-text", type: "text", text: "外部报告" }],
        },
        { id: "separator", type: "text", text: "；" },
        {
          id: "weixin",
          type: "link",
          href: "https://mp.weixin.qq.com/s/example",
          children: [{ id: "weixin-text", type: "text", text: "微信文章" }],
        },
      ],
    },
  ];
  const render = await compileWeixinLayout({
    contentPackage: linked,
    destinationId: "destination-links",
    strategy: { mode: "adaptive" },
    dsl: BUILT_IN_WEIXIN_LAYOUT,
    templateChecksum: await builtInWeixinTemplateChecksum(),
    layoutPlan: createAdaptiveWeixinLayoutPlan(linked, BUILT_IN_WEIXIN_LAYOUT),
  });
  expect(render.html).toContain("参考资料");
  expect(render.html).toContain("https://example.com/report");
  expect(render.html).toContain('href="https://mp.weixin.qq.com/s/example"');
  expect(render.html).not.toContain('href="https://example.com/report');
});
