import { expect, test } from "vitest";
import {
  formatHealthReportTime,
  healthReportIssues,
  healthReportSummaryLabel,
  healthReportSummaryTone,
  healthSeverityLabel,
  healthSeverityTone,
} from "./health-check-panel.tsx";
import type { HealthReportResponse } from "#platform/api/types.ts";

function report(overrides: Partial<HealthReportResponse> = {}): HealthReportResponse {
  return {
    ok: true,
    generatedAt: "2026-08-04T12:00:00.000Z",
    checks: [
      { id: "runtime", severity: "ok", title: "运行时", detail: "ok" },
      {
        id: "connections.credentials",
        severity: "warning",
        title: "连接凭证",
        detail: "缺少凭证",
        suggestion: "前往连接页补全",
      },
    ],
    summary: { total: 2, ok: 1, warning: 1, error: 0 },
    ...overrides,
  };
}

test("health panel helpers summarize issues and severity presentation", () => {
  const healthy = report({
    checks: [{ id: "runtime", severity: "ok", title: "运行时", detail: "ok" }],
    summary: { total: 1, ok: 1, warning: 0, error: 0 },
  });
  expect(healthReportSummaryLabel(healthy)).toBe("全部正常");
  expect(healthReportSummaryTone(healthy)).toBe("success");
  expect(healthReportIssues(healthy)).toEqual([]);

  const warning = report();
  expect(healthReportSummaryLabel(warning)).toBe("1 项提醒");
  expect(healthReportSummaryTone(warning)).toBe("warning");
  expect(healthReportIssues(warning).map((check) => check.id)).toEqual(["connections.credentials"]);

  const error = report({
    ok: false,
    checks: [
      {
        id: "database",
        severity: "error",
        title: "数据库",
        detail: "不可用",
        suggestion: "检查路径",
      },
    ],
    summary: { total: 1, ok: 0, warning: 0, error: 1 },
  });
  expect(healthReportSummaryLabel(error)).toBe("1 项异常");
  expect(healthReportSummaryTone(error)).toBe("danger");
  expect(healthSeverityTone("ok")).toBe("success");
  expect(healthSeverityTone("warning")).toBe("warning");
  expect(healthSeverityTone("error")).toBe("danger");
  expect(healthSeverityLabel("warning")).toBe("提醒");
  expect(healthSeverityLabel("error")).toBe("异常");
  expect(formatHealthReportTime("not-a-date")).toBe("not-a-date");
});
