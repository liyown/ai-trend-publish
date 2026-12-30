import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";

test("settings page exposes the one-click health check panel with refresh and suggestions", async () => {
  const settings = await readFile("apps/dashboard/src/routes/_app/settings.tsx", "utf8");
  const panel = await readFile(
    "apps/dashboard/src/components/product/health-check-panel.tsx",
    "utf8",
  );
  const client = await readFile("apps/dashboard/src/platform/api/health.ts", "utf8");

  expect(settings).toContain("<HealthCheckPanel");
  expect(client).toContain("api.api.health.report.$get()");
  for (const required of [
    "重新检查",
    "处理建议：",
    "healthReportSummaryLabel",
    "healthReportIssues",
    'aria-live="polite"',
    "查看全部",
  ]) {
    expect(panel.includes(required), `${required} missing from health panel`).toBe(true);
  }
});

test("high-visibility dashboard labels avoid internal ReAct jargon", async () => {
  const files = [
    "apps/dashboard/src/app/navigation.ts",
    "apps/dashboard/src/app/shell.tsx",
    "apps/dashboard/src/routes/_app/jobs.tsx",
    "apps/dashboard/src/routes/_app/jobs/-run-activity-view.tsx",
    "apps/dashboard/src/routes/_app/jobs/-run-detail-view.tsx",
    "apps/dashboard/src/routes/_app/-library.tsx",
    "apps/dashboard/src/routes/_app/-automations.tsx",
  ];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    expect(source.includes("ReAct"), `${file} must not expose ReAct jargon`).toBe(false);
  }
  const runActivity = await readFile(
    "apps/dashboard/src/routes/_app/jobs/-run-activity-view.tsx",
    "utf8",
  );
  expect(runActivity).toContain("内容生成主流程");
  const navigation = await readFile("apps/dashboard/src/app/navigation.ts", "utf8");
  expect(navigation).toContain("内容策略与工具");
});
