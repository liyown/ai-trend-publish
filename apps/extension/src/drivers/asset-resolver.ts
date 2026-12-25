import { bytesToBase64 } from "../lib/tab-injector.ts";
import type { DriverExecutionContext } from "./types.ts";

const UNRESOLVED_HTML_IMG =
  /<img\b[^>]*\bsrc\s*=\s*(?:"asset:\/\/[^"]*"|'asset:\/\/[^']*')[^>]*\/?>/gi;
const EMPTY_FIGURE = /<figure\b[^>]*>\s*<\/figure>/gi;
const UNRESOLVED_MARKDOWN_IMG = /!\[[^\]]*\]\(asset:\/\/[^)\s]+(?:\s+"[^"]*")?\)/g;

export function stripUnresolvedAssetHtml(html: string): string {
  return html.replace(UNRESOLVED_HTML_IMG, "").replace(EMPTY_FIGURE, "");
}

export function stripUnresolvedAssetMarkdown(markdown: string): string {
  return stripUnresolvedAssetHtml(markdown.replace(UNRESOLVED_MARKDOWN_IMG, ""));
}

/**
 * Resolves `asset://` placeholders inside HTML payloads for rich-text editors
 * (WeChat MP UEditor, Toutiao ProseMirror, etc.). External assets reuse `sourceUrl`;
 * local/S3 object-storage assets are fetched via `context.loadAsset` and inlined as
 * `data:` URIs so the platform editor's paste/autoupload pipeline can ingest them.
 * Any asset that cannot be loaded is stripped so the editor never stalls on `asset://`.
 */
export async function resolveHtmlAssets(
  html: string,
  context: DriverExecutionContext,
): Promise<string> {
  let out = html;
  for (const asset of context.payload.assets) {
    const token = `asset://${encodeURIComponent(asset.id)}`;
    if (!out.includes(token)) continue;
    if (asset.sourceUrl) {
      out = out.split(token).join(asset.sourceUrl);
      continue;
    }
    try {
      const loaded = await context.loadAsset(asset.id);
      const dataUri = `data:${loaded.mimeType};base64,${bytesToBase64(loaded.bytes)}`;
      out = out.split(token).join(dataUri);
    } catch {
      // Unreachable assets are stripped below instead of leaving dead `asset://` tags.
    }
  }
  return stripUnresolvedAssetHtml(out);
}

/**
 * Resolves `asset://` placeholders inside Markdown payloads using `sourceUrl` when
 * available, and removes any remaining unresolved `asset://` image syntax so drafts
 * never contain broken internal `asset://` URIs.
 */
export function resolveMarkdownAssets(
  markdown: string,
  context: Pick<DriverExecutionContext, "payload">,
): string {
  let out = markdown;
  for (const asset of context.payload.assets) {
    const token = `asset://${encodeURIComponent(asset.id)}`;
    if (!out.includes(token)) continue;
    if (asset.sourceUrl) {
      out = out.split(token).join(asset.sourceUrl);
    }
  }
  return stripUnresolvedAssetMarkdown(out);
}
