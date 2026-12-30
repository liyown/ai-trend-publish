import { expect, test } from "vitest";
import { normalizeWeixinHtml } from "./html-compat.ts";

test("normalization adds cross-platform layout defaults to containers, tables and images", () => {
  const html = normalizeWeixinHtml(
    '<section style="padding:16px"><p>正文</p><img src="https://example.com/a.png"><table><tr><td>单元格</td></tr></table></section>',
  );
  expect(html).toContain('style="padding:16px;box-sizing:border-box;max-width:100%"');
  expect(html).toContain('style="max-width:100%;height:auto"');
  expect(html).toContain('style="max-width:100%;box-sizing:border-box"');
});

test("normalization strips indentation newlines between tags but preserves pre/code whitespace", () => {
  const html = normalizeWeixinHtml(
    "<section>\n  <p>第一段</p>\n  <pre><code>const a = 1;\n  const b = 2;</code></pre>\n</section>",
  );
  expect(html).not.toContain("\n  <p>");
  expect(html).toContain("const a = 1;\n  const b = 2;");
});

test("normalization serializes invalid paragraph nesting the same way browsers do", () => {
  const html = normalizeWeixinHtml("<p>段落<section>块</section></p>");
  expect(html.indexOf("</p>")).toBeLessThan(html.indexOf("<section"));
});
