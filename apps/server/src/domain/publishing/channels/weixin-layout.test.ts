import { expect, test } from "vitest";
import type { ContentPackage } from "@trendpublish/contracts";
import { fingerprint } from "#runtime";
import {
  WEIXIN_LAYOUT_DSL_SCHEMA,
  WEIXIN_LAYOUT_ID_PATTERN,
  WEIXIN_LAYOUT_SPEC_EXAMPLE,
  buildWeixinRepairPrompt,
  checkpointWeixinHtml,
  compileWeixinLayout,
  createAdaptiveWeixinLayoutPlan,
  createWeixinLayoutCoveragePackage,
  parseExternalAgentDsl,
  validateWeixinLayoutDsl,
} from "./weixin-layout/index.ts";

test("DSL tool schema exposes the same nested contract enforced at runtime", () => {
  const properties = schemaObject(WEIXIN_LAYOUT_DSL_SCHEMA.properties);
  const tokens = schemaObject(properties.tokens);
  const tokenProperties = schemaObject(tokens.properties);
  const styles = schemaObject(properties.styles);
  const components = schemaObject(properties.components);
  const component = schemaObject(components.additionalProperties);
  const componentProperties = schemaObject(component.properties);
  const assets = schemaObject(properties.assets);
  const asset = schemaObject(assets.items);
  const assetProperties = schemaObject(asset.properties);
  const assetSlots = schemaObject(properties.assetSlots);
  const assetSlot = schemaObject(assetSlots.items);
  const assetSlotProperties = schemaObject(assetSlot.properties);
  const constraints = schemaObject(properties.constraints);

  expect(tokens.required).toEqual(["colors", "fontSizes", "spacing", "sizes", "radii", "shadows"]);
  expect(tokenProperties.sizes).toMatchObject({ type: "object", minProperties: 1 });
  expect(tokenProperties).not.toHaveProperty("widths");
  expect(tokenProperties).not.toHaveProperty("heights");
  expect(schemaObject(styles.propertyNames).pattern).toBe(WEIXIN_LAYOUT_ID_PATTERN);
  expect(schemaObject(components.propertyNames).pattern).toBe(WEIXIN_LAYOUT_ID_PATTERN);
  expect(schemaObject(componentProperties.kind).enum).toContain("decoration");
  expect(assetProperties.role).toMatchObject({
    type: "string",
    pattern: WEIXIN_LAYOUT_ID_PATTERN,
  });
  expect(assetSlot.required).toEqual(["id", "description", "mediaType", "required"]);
  expect(assetSlot.additionalProperties).toBe(false);
  expect(assetSlotProperties).toMatchObject({
    id: { type: "string", pattern: WEIXIN_LAYOUT_ID_PATTERN },
    mediaType: { const: "image" },
    required: { type: "boolean" },
    aspectRatio: { type: "string" },
  });
  expect(constraints.required).toEqual([
    "externalLinks",
    "wideTableColumns",
    "wideTableCharacters",
  ]);
  expect(validateWeixinLayoutDsl(WEIXIN_LAYOUT_SPEC_EXAMPLE)).toEqual([]);
  expect(WEIXIN_LAYOUT_SPEC_EXAMPLE.assetSlots[0]).toEqual({
    id: "article-accent-image",
    description: "可选的文章主题装饰图片",
    mediaType: "image",
    required: false,
    aspectRatio: "16:9",
  });
});

test("external DSL import accepts pure JSON or one JSON fence only", () => {
  const json = JSON.stringify(WEIXIN_LAYOUT_SPEC_EXAMPLE);
  expect(parseExternalAgentDsl(json)).toEqual(WEIXIN_LAYOUT_SPEC_EXAMPLE);
  expect(parseExternalAgentDsl(`\`\`\`json\n${json}\n\`\`\``)).toEqual(WEIXIN_LAYOUT_SPEC_EXAMPLE);
  expect(() => parseExternalAgentDsl(`说明\n\`\`\`json\n${json}\n\`\`\``)).toThrow(
    /不能包含解释文字/,
  );
  expect(() =>
    parseExternalAgentDsl(`\`\`\`json\n${json}\n\`\`\`\n\`\`\`json\n{}\n\`\`\``),
  ).toThrow(/只能导入一个/);
});

test("DSL v2 rejects raw CSS and unsafe structured style values", () => {
  const value = structuredClone(WEIXIN_LAYOUT_SPEC_EXAMPLE) as unknown as Record<string, unknown>;
  value["css"] = "body { display:none }";
  const styles = value["styles"] as Record<string, { typography?: { color?: string } }>;
  styles["paragraph"]!.typography!.color = "url(javascript:alert(1))";
  const diagnostics = validateWeixinLayoutDsl(value);
  expect(diagnostics.map((item) => item.pointer)).toContain("/css");
  expect(diagnostics.map((item) => item.pointer)).toContain("/styles/paragraph/typography/color");
  expect(buildWeixinRepairPrompt(JSON.stringify(value), diagnostics)).toContain(
    "/styles/paragraph/typography/color",
  );
});

test("compiler accepts arbitrary nesting but requires complete ordered body nodes", async () => {
  const contentPackage = createWeixinLayoutCoveragePackage();
  const checksum = await fingerprint(WEIXIN_LAYOUT_SPEC_EXAMPLE);
  const base = createAdaptiveWeixinLayoutPlan(contentPackage, WEIXIN_LAYOUT_SPEC_EXAMPLE);
  const firstTwo = base.root.type === "group" ? base.root.children.splice(0, 2) : [];
  if (base.root.type !== "group") throw new Error("fixture root must be a group");
  base.root.children.unshift({
    type: "group",
    componentId: "section",
    children: [{ type: "group", componentId: "section", children: firstTwo }],
  });
  const input = {
    contentPackage,
    destinationId: "destination-1",
    strategy: { mode: "template" as const },
    dsl: WEIXIN_LAYOUT_SPEC_EXAMPLE,
    templateChecksum: checksum,
    layoutPlan: base,
  };
  const first = await compileWeixinLayout(input);
  const second = await compileWeixinLayout(input);
  expect(second.renderId).toBe(first.renderId);
  expect(first.mode).toBe("prompt_with_dsl");
  expect(first.componentUsage.section).toBe(2);
  expect(first.diagnostics.some((item) => item.message.includes("宽表格"))).toBe(true);

  const missing = structuredClone(base);
  if (missing.root.type === "group") missing.root.children.pop();
  await expect(compileWeixinLayout({ ...input, layoutPlan: missing })).rejects.toThrow(
    /缺少正文节点/,
  );

  const reordered = createAdaptiveWeixinLayoutPlan(contentPackage, WEIXIN_LAYOUT_SPEC_EXAMPLE);
  if (reordered.root.type === "group") reordered.root.children.reverse();
  await expect(compileWeixinLayout({ ...input, layoutPlan: reordered })).rejects.toThrow(/顺序/);
});

test("DSL backgrounds bind fixed assets and dynamic slots", async () => {
  const contentPackage = createWeixinLayoutCoveragePackage();
  const dsl = structuredClone(WEIXIN_LAYOUT_SPEC_EXAMPLE);
  dsl.assets.push({
    id: "paper-texture",
    uri: contentPackage.assets[0]!.source.uri,
    mimeType: "image/jpeg",
    checksum: "a".repeat(64),
    alt: "纸张纹理",
    role: "paper-texture",
  });
  dsl.assetSlots.push({
    id: "section-background",
    description: "章节背景",
    mediaType: "image",
    required: true,
  });
  dsl.styles.section!.background = {
    gradient: {
      type: "linear",
      angle: 135,
      stops: [
        { color: "#ffffff", offset: 0 },
        { color: "#f4f7f5", offset: 100 },
      ],
    },
    image: { slotId: "section-background", size: "cover", repeat: "no-repeat" },
  };
  const plan = createAdaptiveWeixinLayoutPlan(contentPackage, dsl);
  if (plan.root.type !== "group") throw new Error("fixture root must be a group");
  plan.root.children = [{ type: "group", componentId: "section", children: plan.root.children }];
  plan.assetBindings["section-background"] = "coverage-asset-2";
  const render = await compileWeixinLayout({
    contentPackage,
    destinationId: "asset-background",
    strategy: { mode: "template" },
    dsl,
    templateChecksum: await fingerprint(dsl),
    layoutPlan: plan,
  });
  expect(render.html).toContain("linear-gradient");
  expect(render.html).toContain("asset://coverage-asset-2");
  expect(render.contentAssetIds).toContain("coverage-asset-2");
});

test("prompt-only checkpoint normalizes cross-platform styles deterministically", async () => {
  const contentPackage = createWeixinLayoutCoveragePackage();
  const contentHtml =
    '<section style="background:#fff">' +
    "<h2>一份覆盖长标题、引用、列表、代码、宽表格与多图场景的微信公众号排版样稿</h2>" +
    "<p>这是一段较长导语，用来观察中文正文的行高、段间距与重点层级。</p>" +
    "<blockquote>好的排版不改变内容，只让结构更容易理解。</blockquote>" +
    "<pre>const layout = await render();</pre>" +
    "<table><thead><tr><th>项目</th><th>说明</th><th>状态</th><th>备注</th></tr></thead>" +
    "<tbody><tr><td>布局</td><td>宽表格移动端降级</td><td>完成</td><td>内容较长用于触发阈值</td></tr></tbody></table>" +
    '<img src="asset://coverage-asset-1"></section>';
  const input = {
    contentPackage,
    destinationId: "dynamic-html",
    strategy: { mode: "adaptive" as const },
    templateChecksum: "dynamic-template",
    contentHtml,
  };
  const first = await checkpointWeixinHtml(input);
  const second = await checkpointWeixinHtml(input);
  expect(first.mode).toBe("prompt_only");
  expect(first.html).toContain(
    '<section style="background:#fff;box-sizing:border-box;max-width:100%">',
  );
  expect(first.html).toContain('<table style="max-width:100%;box-sizing:border-box">');
  expect(first.html).toContain(
    '<img src="asset://coverage-asset-1" style="max-width:100%;height:auto">',
  );
  expect(second.html).toBe(first.html);
  expect(second.renderId).toBe(first.renderId);
  await expect(checkpointWeixinHtml({ ...input, contentHtml: "" })).rejects.toThrow(/不能为空/);
});

test("prompt-only checkpoint rejects HTML that drops the source body", async () => {
  const contentPackage = createWeixinLayoutCoveragePackage();
  await expect(
    checkpointWeixinHtml({
      contentPackage,
      destinationId: "dynamic-html",
      strategy: { mode: "adaptive" as const },
      templateChecksum: "dynamic-template",
      contentHtml: "<section><p>完全无关的替换内容</p></section>",
    }),
  ).rejects.toThrow(/正文覆盖不足/);
});

test("prompt-only checkpoint ignores inline citation markers and allows card-styled list items", async () => {
  const cited = structuredClone(createWeixinLayoutCoveragePackage()) as ContentPackage;
  cited.document.root.children = [
    {
      id: "cited-p",
      type: "paragraph",
      children: [
        { id: "t1", type: "text", text: "Vite 8.0 把双打包链路合并为 Rolldown" },
        { id: "c1", type: "citation", evidenceId: "ev-1", label: "来源" },
        { id: "t2", type: "text", text: "，并在默认情况下保持插件兼容。" },
      ],
    },
    {
      id: "styled-list",
      type: "list",
      ordered: false,
      items: [
        {
          id: "li-1",
          children: [
            {
              id: "li-p1",
              type: "paragraph",
              children: [{ id: "li-t1", type: "text", text: "第一条变化说明需要单独核对语义边界" }],
            },
          ],
        },
        {
          id: "li-2",
          children: [
            {
              id: "li-p2",
              type: "paragraph",
              children: [{ id: "li-t2", type: "text", text: "第二条变化说明涉及产物缓存与分包" }],
            },
          ],
        },
      ],
    },
  ];
  const html =
    "<section>" +
    "<p>Vite 8.0 把双打包链路合并为 Rolldown<sup>[1]</sup>，并在默认情况下保持插件兼容。</p>" +
    "<div><span>01</span><p>第一条变化说明需要单独核对语义边界</p></div>" +
    "<div><span>02</span><p>第二条变化说明涉及产物缓存与分包</p></div>" +
    "</section>";
  const rendered = await checkpointWeixinHtml({
    contentPackage: cited,
    destinationId: "dynamic-cited",
    strategy: { mode: "adaptive" },
    templateChecksum: "dynamic-template",
    contentHtml: html,
  });
  expect(rendered.html).toBe(html);
});

test("prompt-only checkpoint enforces real-device quality guardrails", async () => {
  const contentPackage = createWeixinLayoutCoveragePackage();
  const base =
    '<section style="background:#fff">' +
    "<h2>一份覆盖长标题、引用、列表、代码、宽表格与多图场景的微信公众号排版样稿</h2>" +
    "<p>这是一段较长导语，用来观察中文正文的行高、段间距与重点层级。</p>" +
    "<blockquote>好的排版不改变内容，只让结构更容易理解。</blockquote>" +
    "<pre>const layout = await render();</pre>" +
    "<table><thead><tr><th>项目</th><th>说明</th><th>状态</th><th>备注</th></tr></thead>" +
    "<tbody><tr><td>布局</td><td>宽表格移动端降级</td><td>完成</td><td>内容较长用于触发阈值</td></tr></tbody></table>" +
    '<img src="asset://coverage-asset-1"></section>';
  const input = {
    contentPackage,
    destinationId: "dynamic-html",
    strategy: { mode: "adaptive" as const },
    templateChecksum: "dynamic-template",
  };
  await checkpointWeixinHtml({ ...input, contentHtml: base });

  const cases: Array<[string, RegExp]> = [
    [base + '<a href="evidence://ev-1">引用</a>', /evidence:\/\//],
    [base + '<span style="font-size:10px">来源</span>', /来源/],
    [base + "<h1>重复的大标题</h1>", /重复大标题/],
    [
      base +
        '<section style="background-image:url(asset://coverage-asset-1);color:#ffffff"><p>浅字</p></section>',
      /隐身/,
    ],
    [base + '<section style="position:absolute;top:0">层</section>', /position 定位/],
    [base + '<section style="display:grid">网格</section>', /grid 布局/],
    [base + '<section style="float:left">浮动</section>', /float 浮动布局/],
    [base + '<section style="width:calc(100% - 20px)">计算</section>', /calc\(\)/],
    [base + '<section style="display:flex;gap:12px">间距</section>', /flex gap/],
  ];
  for (const [contentHtml, pattern] of cases) {
    await expect(checkpointWeixinHtml({ ...input, contentHtml })).rejects.toThrow(pattern);
  }
});

test("ordinary external links become references while Weixin links remain", async () => {
  const linked = structuredClone(createWeixinLayoutCoveragePackage()) as ContentPackage;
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
    strategy: { mode: "template" },
    dsl: WEIXIN_LAYOUT_SPEC_EXAMPLE,
    templateChecksum: await fingerprint(WEIXIN_LAYOUT_SPEC_EXAMPLE),
    layoutPlan: createAdaptiveWeixinLayoutPlan(linked, WEIXIN_LAYOUT_SPEC_EXAMPLE),
  });
  expect(render.html).toContain("参考资料");
  expect(render.html).toContain('href="https://mp.weixin.qq.com/s/example"');
  expect(render.html).not.toContain('href="https://example.com/report');
});

function schemaObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a JSON Schema object");
  }
  return value as Record<string, unknown>;
}

test("prompt-only checkpoint rejects unsafe HTML via parse-based allowlist", async () => {
  const contentPackage = createWeixinLayoutCoveragePackage();
  const base =
    '<section style="background:#fff">' +
    "<h2>一份覆盖长标题、引用、列表、代码、宽表格与多图场景的微信公众号排版样稿</h2>" +
    "<p>这是一段较长导语，用来观察中文正文的行高、段间距与重点层级。</p>" +
    "<blockquote>好的排版不改变内容，只让结构更容易理解。</blockquote>" +
    "<pre>const layout = await render();</pre>" +
    "<table><thead><tr><th>项目</th><th>说明</th><th>状态</th><th>备注</th></tr></thead>" +
    "<tbody><tr><td>布局</td><td>宽表格移动端降级</td><td>完成</td><td>内容较长用于触发阈值</td></tr></tbody></table>" +
    '<img src="asset://coverage-asset-1" alt="配图"></section>';
  const input = {
    contentPackage,
    destinationId: "dynamic-html",
    strategy: { mode: "adaptive" as const },
    templateChecksum: "dynamic-template",
  };
  await expect(checkpointWeixinHtml({ ...input, contentHtml: base })).resolves.toMatchObject({
    mode: "prompt_only",
  });

  const malicious = [
    base + '<a href="jav&#x61;script:alert(1)">链接</a>',
    base + "<a href=javascript:alert(1)>链接</a>",
    base + "<svg/onload=alert(1)>",
    base + '<img src="asset://coverage-asset-1" onerror="alert(1)">',
    base + '<img src="data:text/html;base64,PHNjcmlwdD4=">',
    base + '<iframe src="https://example.com"></iframe>',
    base + "<script>alert(1)</script>",
    base + '<form action="https://example.com"></form>',
    base + '<meta http-equiv="refresh" content="0">',
    base + '<div style="background:url(javascript:alert(1))">文本</div>',
  ];
  for (const contentHtml of malicious) {
    await expect(checkpointWeixinHtml({ ...input, contentHtml })).rejects.toThrow(
      /不安全|禁止|样式/,
    );
  }
});

test("DSL rejects fixed assets outside object:// and public http(s) URLs", () => {
  const makeDsl = (uri: string) => {
    const dsl = structuredClone(WEIXIN_LAYOUT_SPEC_EXAMPLE);
    dsl.assets = [
      {
        id: "paper-texture",
        uri,
        mimeType: "image/png",
        checksum: "a".repeat(64),
        alt: "纸张纹理",
      },
    ];
    return dsl;
  };
  for (const uri of ["object://assets/paper.png", "https://cdn.example.com/paper.png"]) {
    const diagnostics = validateWeixinLayoutDsl(makeDsl(uri));
    expect(diagnostics.filter((item) => item.pointer.startsWith("/assets"))).toEqual([]);
  }
  for (const uri of [
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "file:///etc/passwd",
    "http://127.0.0.1/a.png",
    "http://169.254.169.254/a.png",
    "https://localhost/a.png",
    "object://../escape",
    "ftp://example.com/a.png",
  ]) {
    const diagnostics = validateWeixinLayoutDsl(makeDsl(uri));
    expect(diagnostics.map((item) => item.pointer)).toContain("/assets/0");
  }
});
