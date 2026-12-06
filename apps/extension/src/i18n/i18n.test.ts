import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { PLATFORM_DRIVERS } from "../drivers/index.ts";
import { formatMessage, localeFromLanguage, MESSAGE_CATALOGS, setLocale, t } from "./index.ts";

const CJK = /[㐀-鿿＀-￯　-〿]/;
const placeholders = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? "").sort((a, b) => a.localeCompare(b));

describe("i18n catalogs", () => {
  test("zh and en define exactly the same keys", () => {
    expect(Object.keys(MESSAGE_CATALOGS.en).sort()).toEqual(
      Object.keys(MESSAGE_CATALOGS.zh).sort(),
    );
  });

  test("english strings contain no Chinese characters or empty values", () => {
    const offenders = Object.entries(MESSAGE_CATALOGS.en).filter(
      ([, value]) => value.trim() === "" || CJK.test(value),
    );
    expect(offenders.map(([key]) => key)).toEqual([]);
  });

  test("placeholders match between locales", () => {
    const mismatched = Object.keys(MESSAGE_CATALOGS.zh).filter(
      (key) =>
        JSON.stringify(placeholders(MESSAGE_CATALOGS.zh[key]!)) !==
        JSON.stringify(placeholders(MESSAGE_CATALOGS.en[key]!)),
    );
    expect(mismatched).toEqual([]);
  });

  test("manifest _locales files match keys, stay CJK-free in en, and fit CWS 132-char description limit", () => {
    const localesRoot = path.resolve(import.meta.dirname, "../public/_locales");
    const en = JSON.parse(
      readFileSync(path.join(localesRoot, "en/messages.json"), "utf8"),
    ) as Record<string, { message: string }>;
    const zh = JSON.parse(
      readFileSync(path.join(localesRoot, "zh_CN/messages.json"), "utf8"),
    ) as Record<string, { message: string }>;

    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    for (const [key, entry] of Object.entries(en)) {
      expect(entry.message.trim(), `en.${key}`).not.toBe("");
      expect(CJK.test(entry.message), `en.${key} must not contain CJK`).toBe(false);
    }
    expect(en.extDescription!.message.length).toBeLessThanOrEqual(132);
    expect(zh.extDescription!.message.length).toBeLessThanOrEqual(132);
  });

  test("all 20 platform drivers dynamically localize metadata for en and zh", () => {
    setLocale("en");
    for (const driver of PLATFORM_DRIVERS) {
      for (const field of ["name", "shortName", "engineLabel", "description"] as const) {
        const value = driver.meta[field];
        expect(value.trim(), `${driver.meta.id}.${field} (en)`).not.toBe("");
        expect(CJK.test(value), `${driver.meta.id}.${field} (en) must not contain CJK`).toBe(false);
      }
    }
    setLocale("zh");
    expect(PLATFORM_DRIVERS[0]?.meta.name).toBe("知乎专栏");
    setLocale("en");
    expect(PLATFORM_DRIVERS[0]?.meta.name).toBe("Zhihu");
    setLocale("zh");
  });
});

describe("locale selection", () => {
  test("Chinese browsers get zh, everything else en", () => {
    expect(localeFromLanguage("zh-CN")).toBe("zh");
    expect(localeFromLanguage("zh-TW")).toBe("zh");
    expect(localeFromLanguage("en-US")).toBe("en");
    expect(localeFromLanguage("ja")).toBe("en");
    expect(localeFromLanguage(undefined)).toBe("en");
  });

  test("formatMessage fills placeholders and leaves unknown ones", () => {
    expect(formatMessage("{a} 与 {b}", { a: 1 })).toBe("1 与 {b}");
  });

  test("t falls back to the key for unknown ids", () => {
    setLocale("en");
    expect(t("nope.missing" as never)).toBe("nope.missing");
    setLocale("zh");
  });
});
