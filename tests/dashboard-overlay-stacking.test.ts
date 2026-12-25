import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const UI_DIR = resolve(ROOT, "apps/dashboard/src/components/ui");
const STYLES_PATH = resolve(ROOT, "apps/dashboard/src/styles.css");

function readCssToken(css: string, name: string): number {
  const match = css.match(new RegExp(`${name}:\\s*(\\d+);`));
  expect(match, `Missing CSS z-index token ${name}`).not.toBeNull();
  return Number(match![1]);
}

describe("overlay z-index layering above RiseSheet", () => {
  test("defines strictly ordered z-index tokens so overlays stay above stacked sheets", () => {
    const css = readFileSync(STYLES_PATH, "utf8");
    const sheetHost = readCssToken(css, "--z-sheet-host");
    const sheet = readCssToken(css, "--z-sheet");
    const dialog = readCssToken(css, "--z-dialog");
    const popover = readCssToken(css, "--z-popover");
    const tooltip = readCssToken(css, "--z-tooltip");

    expect(sheetHost).toBeLessThan(30);
    expect(sheet).toBeLessThan(dialog);
    expect(dialog).toBeLessThan(popover);
    expect(popover).toBeLessThan(tooltip);
    expect(css).toContain("z-index: var(--z-dialog);");
    expect(css).toContain("z-index: var(--z-sheet-host);");
  });

  test("Radix portal primitives use semantic z-index tokens rather than z-50", () => {
    const popoverPrimitives = ["dropdown-menu.tsx", "select.tsx", "popover.tsx"];
    for (const file of popoverPrimitives) {
      const source = readFileSync(resolve(UI_DIR, file), "utf8");
      expect(source, `${file} must not regress to z-50`).not.toContain("z-50");
      expect(source, `${file} must use --z-popover`).toContain("z-[var(--z-popover)]");
    }

    const dialogPrimitives = ["dialog.tsx", "alert-dialog.tsx", "sheet.tsx"];
    for (const file of dialogPrimitives) {
      const source = readFileSync(resolve(UI_DIR, file), "utf8");
      expect(source, `${file} must not regress to z-50`).not.toContain("z-50");
      expect(source, `${file} must use --z-dialog`).toContain("z-[var(--z-dialog)]");
    }

    const tooltipSource = readFileSync(resolve(UI_DIR, "tooltip.tsx"), "utf8");
    expect(tooltipSource).not.toContain("z-50");
    expect(tooltipSource).toContain("z-[var(--z-tooltip)]");
  });

  test("RiseSheet ignores Escape events already handled by nested popovers or IME", () => {
    const source = readFileSync(resolve(UI_DIR, "rise-sheet.tsx"), "utf8");
    expect(source).toContain("event.defaultPrevented");
    expect(source).toContain("event.isComposing");
  });
});
