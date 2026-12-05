/**
 * Tiny in-extension i18n. The UI language is fixed per page load, so a module-level
 * locale is enough: no provider, no hook. Messages live next to each feature area
 * (`messages/*.ts`) as a zh/en pair that must have identical keys and placeholders
 * (enforced by the type system and by `i18n.test.ts`).
 */
export { defineMessages } from "./define.ts";
import { backgroundMessages } from "./messages/background.ts";
import { driverMessages } from "./messages/drivers.ts";
import { libMessages } from "./messages/lib.ts";
import { panelMessages } from "./messages/panel.ts";
import { settingsMessages } from "./messages/settings.ts";

export type Locale = "zh" | "en";

const AREAS = [backgroundMessages, driverMessages, libMessages, panelMessages, settingsMessages];

type ZhCatalog = typeof backgroundMessages.zh &
  typeof driverMessages.zh &
  typeof libMessages.zh &
  typeof panelMessages.zh &
  typeof settingsMessages.zh;
export type MessageKey = keyof ZhCatalog & string;

const CATALOG: Record<Locale, Record<string, string>> = {
  zh: Object.assign({}, ...AREAS.map((area) => area.zh)),
  en: Object.assign({}, ...AREAS.map((area) => area.en)),
};

/** Simplified/Traditional Chinese browsers get Chinese; everything else gets English. */
export function localeFromLanguage(language: string | undefined): Locale {
  return language?.toLowerCase().startsWith("zh") ? "zh" : "en";
}

function detectLocale(): Locale {
  try {
    return localeFromLanguage(globalThis.chrome?.i18n?.getUILanguage?.());
  } catch {
    return "en";
  }
}

let currentLocale: Locale = detectLocale();

export function getLocale(): Locale {
  return currentLocale;
}

/** BCP-47 tag for `Intl` formatters. */
export function getIntlLocale(): string {
  return currentLocale === "zh" ? "zh-CN" : "en-US";
}

export function setLocale(locale: Locale): void {
  currentLocale = locale;
}

export type MessageParams = Record<string, string | number>;

export function formatMessage(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

export function t(key: MessageKey, params?: MessageParams): string {
  const template = CATALOG[currentLocale][key] ?? CATALOG.zh[key] ?? key;
  return formatMessage(template, params);
}

/** Raw catalogs, for the parity test. */
export const MESSAGE_CATALOGS = CATALOG;

/** Keeps `<html lang>` in line with the UI language (screen readers, font selection). */
export function applyDocumentLanguage(): void {
  if (typeof document !== "undefined") {
    document.documentElement.lang = getIntlLocale();
  }
}
