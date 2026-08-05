import { expect, test } from "vite-plus/test";
import { extractWeixinHistoricalStyle } from "./weixin-style-extractor.ts";

test("historical style extraction keeps design facts without retaining article HTML", async () => {
  const html = `
    <h1 style="color:#176b4d;font-size:28px">历史文章标题</h1>
    <h2 style="color:#176b4d;font-size:21px">章节</h2>
    <blockquote style="background-color:#f4f7f5;padding:12px">不应保留的完整正文</blockquote>
    <img src="https://example.com/image.jpg" style="border-radius:6px">
  `;
  const result = await extractWeixinHistoricalStyle(html);
  expect(result.title).toBe("历史文章标题");
  expect(result.contentHash).toMatch(/^[a-f0-9]{64}$/);
  expect(result.features).toContain("引用块 1 处");
  expect(result.features.some((feature) => feature.includes("color 常用值 #176b4d"))).toBe(true);
  expect(JSON.stringify(result)).not.toContain("不应保留的完整正文");
});

test("historical style extraction ignores dangerous style values", async () => {
  const result = await extractWeixinHistoricalStyle(
    '<p style="color:red;background-image:url(javascript:alert(1))">正文</p>',
  );
  expect(result.features.some((feature) => feature.includes("javascript"))).toBe(false);
});
