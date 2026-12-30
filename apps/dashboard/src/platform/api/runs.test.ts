import { expect, test } from "vitest";
import {
  buildReconcileResolution,
  formatRunDiagnosticsBundle,
  runDiagnosticsFilename,
} from "./runs.ts";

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

test("reconcile resolution builder validates created records and trims values", () => {
  expect(buildReconcileResolution({ outcome: "not_created" })).toEqual({
    outcome: "not_created",
  });
  expect(
    buildReconcileResolution({
      outcome: "created",
      externalId: "  media-123  ",
      url: " https://mp.weixin.qq.com/s/demo ",
    }),
  ).toEqual({
    outcome: "created",
    externalId: "media-123",
    url: "https://mp.weixin.qq.com/s/demo",
  });
  expect(buildReconcileResolution({ outcome: "created", externalId: "id-1" })).toEqual({
    outcome: "created",
    externalId: "id-1",
  });
  expect(() => buildReconcileResolution({ outcome: "created", externalId: "  " })).toThrow(
    /外部 ID/,
  );
  expect(() =>
    buildReconcileResolution({
      outcome: "created",
      externalId: "id-1",
      url: "javascript:alert(1)",
    }),
  ).toThrow(/http/);
});
