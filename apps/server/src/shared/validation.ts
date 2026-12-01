import type { JsonValue } from "@trendpublish/contracts";

/**
 * Shared guards for narrowing untrusted JSON (model output, tool arguments, artifact payloads)
 * into typed values. Centralized so every domain validates the same way with the same messages.
 */

export function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label}不能为空`);
  return value.trim();
}

export function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function optionalPositiveInteger(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : undefined;
}

export function requiredTextArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${label}必须是数组`);
  return value.map((item, index) => requiredText(item, `${label} ${index + 1}`));
}

export function stringArray(value: unknown, label: string, maximum: number): string[] {
  if (!Array.isArray(value) || !value.length || value.length > maximum) {
    throw new Error(`${label}必须是 1-${maximum} 项`);
  }
  return value.map((item) => requiredText(item, label));
}

export function optionalStringArray(value: unknown, maximum: number): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > maximum) throw new Error(`数组最多 ${maximum} 项`);
  return value.map((item) => requiredText(item, "文本"));
}

export function asObject(value: unknown): Record<string, JsonValue> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, JsonValue>)
    : undefined;
}

export function isObjectValue(value: unknown): value is Record<string, JsonValue> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
