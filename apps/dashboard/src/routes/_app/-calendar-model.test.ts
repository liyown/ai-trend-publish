import { expect, test } from "vitest";
import { calendarQueryRange, dateKey, groupCalendarItems, monthGrid } from "./-calendar-model.ts";

test("month grid starts on Monday and covers six weeks", () => {
  const anchor = new Date(2026, 11, 15);
  const cells = monthGrid(anchor);
  expect(cells).toHaveLength(42);
  // 2026-12-01 is a Tuesday, so the grid starts on Monday 2026-11-30.
  expect(dateKey(cells[0]!.date)).toBe("2026-11-30");
  expect(cells[0]!.inMonth).toBe(false);
  expect(dateKey(cells[1]!.date)).toBe("2026-12-01");
  expect(cells[1]!.inMonth).toBe(true);
  const range = calendarQueryRange(anchor);
  expect(Date.parse(range.from)).toBeLessThan(Date.parse(range.to));
});

test("calendar items are grouped by local day", () => {
  const scheduledFor = new Date(2026, 11, 20, 9, 30).toISOString();
  const createdAt = new Date(2026, 11, 21, 14, 0).toISOString();
  const nextRunAt = new Date(2026, 11, 22, 1, 0).toISOString();
  const grouped = groupCalendarItems({
    schedules: [
      {
        id: "schedule-1",
        name: "排期",
        packageId: "pkg",
        destinations: [],
        scheduledFor,
        status: "scheduled",
        requireApproval: false,
        revision: 1,
        createdAt: scheduledFor,
        updatedAt: scheduledFor,
      },
    ],
    runs: [
      {
        id: "run-1",
        kind: "publication",
        status: "succeeded",
        trigger: { kind: "manual" },
        createdAt,
        updatedAt: createdAt,
      } as never,
    ],
    automations: [
      {
        id: "automation-1",
        name: "早报",
        contentPlanId: "plan",
        cron: "0 9 * * *",
        timezone: "UTC",
        nextRunAt,
      },
    ],
  });
  expect(grouped.get("2026-12-20")?.schedules.map((item) => item.id)).toEqual(["schedule-1"]);
  expect(grouped.get("2026-12-21")?.runs.map((item) => item.id)).toEqual(["run-1"]);
  expect(grouped.get("2026-12-22")?.automations.map((item) => item.id)).toEqual(["automation-1"]);
});
