import { expect, test } from "vitest";
import { formatRunDiagnosticsBundle, runDiagnosticsFilename } from "./runs.ts";

test("run diagnostics downloads use a safe filename and pretty-printed JSON", () => {
  expect(runDiagnosticsFilename("run-1234/../bad id")).toBe(
    "trendpublish-diagnostics-run-1234-..-bad-id.json",
  );
  const formatted = formatRunDiagnosticsBundle("run-1234", {
    schemaVersion: "trendpublish.run-diagnostics.v1",
    run: { id: "run-1234" },
  });
  expect(formatted.filename).toBe("trendpublish-diagnostics-run-1234.json");
  expect(JSON.parse(formatted.content)).toEqual({
    schemaVersion: "trendpublish.run-diagnostics.v1",
    run: { id: "run-1234" },
  });
  expect(formatted.content).toContain("\n  ");
});
