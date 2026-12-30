import type { CustomApiSourceConfig } from "#platform/api/types.ts";

/**
 * Merges the custom API config editor state with the headers JSON textarea. The previous
 * `config.headers` is always dropped first so clearing the textarea or entering `{}` persists
 * as "no custom headers" instead of retaining stale headers from the loaded source.
 */
export function buildCustomApiConfig(
  config: CustomApiSourceConfig,
  headersJson: string,
): CustomApiSourceConfig {
  const { headers: _previousHeaders, ...rest } = config;
  let headers: Record<string, string> | undefined;
  const trimmed = headersJson.trim();
  if (trimmed && trimmed !== "{}") {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Headers 必须是 JSON 对象");
    }
    const entries = Object.entries(parsed as Record<string, unknown>);
    if (entries.some(([key, value]) => !key.trim() || typeof value !== "string")) {
      throw new Error("Headers 必须是字符串键值对象");
    }
    headers = Object.fromEntries(entries) as Record<string, string>;
  }
  return {
    ...rest,
    url: config.url.trim(),
    titleField: config.titleField.trim(),
    urlField: config.urlField.trim(),
    ...(headers ? { headers } : {}),
  };
}
