import { describe, expect, test } from "vitest";
import { formatMessage, localeFromLanguage, MESSAGE_CATALOGS, setLocale, t } from "./index.ts";

const CJK = /[㐀-鿿＀-￯　-〿]/;
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("i18n catalogs", () => {
  test("zh and en define exactly the same keys", () => {
    expect(Object.keys(MESSAGE_CATALOGS.en).sort()).toEqual(Object.keys(MESSAGE_CATALOGS.zh).sort());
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
