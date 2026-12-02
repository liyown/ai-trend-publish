import { describe, expect, test } from "vitest";
import { safeEqual } from "./auth.ts";

describe("safeEqual", () => {
  test("matches identical ASCII and UTF-8 strings", () => {
    expect(safeEqual("secret-token-123", "secret-token-123")).toBe(true);
    expect(safeEqual("密钥-测试", "密钥-测试")).toBe(true);
  });

  test("returns false without throwing on mismatched lengths or multi-byte UTF-8 input", () => {
    expect(safeEqual("abc", "abcdef")).toBe(false);
    expect(safeEqual("中文密钥", "abcd")).toBe(false);
    expect(safeEqual("🔑🔑🔑🔑", "12345678")).toBe(false);
    expect(safeEqual("", "non-empty")).toBe(false);
  });
});
