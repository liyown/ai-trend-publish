import { expect, test } from "vite-plus/test";
import { extractWeixinHistoricalStyle } from "./weixin-style-extractor.ts";

test("historical style extraction keeps design facts without retaining article HTML", async () => {
  const html = `
    <h1 style="color:#176b4d;font-size:28px">历史文章标题</h1>
    <h2 style="color:#176b4d;font-size:21px">章节</h2>
    <section style="background:linear-gradient(180deg,#fff,#f4f7f5);box-shadow:0 4px 12px rgba(0,0,0,.08)">
      <blockquote style="background-color:#f4f7f5;padding:12px">不应保留的完整正文</blockquote>
    </section>
    <img src="https://example.com/image.jpg" style="border-radius:6px">
  `;
  const result = await extractWeixinHistoricalStyle(html);
  expect(result.title).toBe("历史文章标题");
  expect(result.contentHash).toMatch(/^[a-f0-9]{64}$/);
  expect(result.sourceFormat).toBe("html");
  expect(result.diagnostics).toEqual([]);
  expect(result.features).toContain("引用块 1 处");
  expect(result.features).toContain("分块容器 1 处");
  expect(
    result.features.some((feature) => feature.includes("background 常用值 linear-gradient")),
  ).toBe(true);
  expect(result.features.some((feature) => feature.includes("color 常用值 #176b4d"))).toBe(true);
  expect(JSON.stringify(result)).not.toContain("不应保留的完整正文");
});

test("historical style extraction reports a structural fallback for markdown", async () => {
  const result = await extractWeixinHistoricalStyle({
    markdown: [
      "# 历史文章标题",
      "## 第一部分",
      "> 一段引用",
      "- 要点一",
      "![配图](https://example.com/image.jpg)",
    ].join("\n"),
  });

  expect(result.title).toBe("历史文章标题");
  expect(result.sourceFormat).toBe("markdown");
  expect(result.features).toContain("引用块 1 处");
  expect(result.features).toContain("图片 1 处");
  expect(result.diagnostics[0]).toContain("未返回原始 HTML");
});

test("historical style extraction removes oversized page scripts before parsing", async () => {
  const result = await extractWeixinHistoricalStyle(
    `<script>${"x".repeat(2_100_000)}</script><section style="color:#176b4d">正文</section>`,
  );

  expect(result.sourceFormat).toBe("html");
  expect(result.features).toContain("color 常用值 #176b4d（1 处）");
});

test("historical style extraction ignores dangerous style values", async () => {
  const result = await extractWeixinHistoricalStyle(
    '<p style="color:red;background-image:url(javascript:alert(1))">正文</p>',
  );
  expect(result.features.some((feature) => feature.includes("javascript"))).toBe(false);
});
