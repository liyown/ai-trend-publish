import type { PublicationSchedule, RunRecord } from "#platform/api/types.ts";
import type { CalendarAutomation } from "#platform/api/schedules.ts";

export interface CalendarDayCell {
  key: string;
  date: Date;
  inMonth: boolean;
}

export interface CalendarDayItems {
  schedules: PublicationSchedule[];
  runs: RunRecord[];
  automations: CalendarAutomation[];
}

export function dateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Six-week Monday-first grid covering the anchor month. */
export function monthGrid(anchor: Date): CalendarDayCell[] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(first.getFullYear(), first.getMonth(), first.getDate() - offset);
  const cells: CalendarDayCell[] = [];
  for (let index = 0; index < 42; index += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    cells.push({
      key: dateKey(date),
      date,
      inMonth: date.getMonth() === anchor.getMonth(),
    });
  }
  return cells;
}

export function calendarQueryRange(anchor: Date): { from: string; to: string } {
  const cells = monthGrid(anchor);
  const first = cells[0]!.date;
  const last = cells[cells.length - 1]!.date;
  const from = new Date(first.getFullYear(), first.getMonth(), first.getDate(), 0, 0, 0, 0);
  const to = new Date(last.getFullYear(), last.getMonth(), last.getDate(), 23, 59, 59, 999);
  return { from: from.toISOString(), to: to.toISOString() };
}

export function groupCalendarItems(data: {
  schedules: PublicationSchedule[];
  runs: RunRecord[];
  automations: CalendarAutomation[];
}): Map<string, CalendarDayItems> {
  const map = new Map<string, CalendarDayItems>();
  const bucket = (key: string): CalendarDayItems => {
    const existing = map.get(key);
    if (existing) return existing;
    const created: CalendarDayItems = { schedules: [], runs: [], automations: [] };
    map.set(key, created);
    return created;
  };
  for (const schedule of data.schedules) {
    const time = Date.parse(schedule.scheduledFor);
    if (Number.isFinite(time)) bucket(dateKey(new Date(time))).schedules.push(schedule);
  }
  for (const run of data.runs) {
    const time = Date.parse(run.createdAt);
    if (Number.isFinite(time)) bucket(dateKey(new Date(time))).runs.push(run);
  }
  for (const automation of data.automations) {
    const time = Date.parse(automation.nextRunAt);
    if (Number.isFinite(time)) bucket(dateKey(new Date(time))).automations.push(automation);
  }
  return map;
}

export function scheduleStatusLabel(status: PublicationSchedule["status"]): string {
  switch (status) {
    case "pending_approval":
      return "待审批";
    case "scheduled":
      return "已排期";
    case "dispatching":
      return "派发中";
    case "dispatched":
      return "已触发";
    case "rejected":
      return "已驳回";
    case "cancelled":
      return "已取消";
    case "failed":
      return "失败";
    default:
      return status;
  }
}

export function scheduleStatusTone(
  status: PublicationSchedule["status"],
): "neutral" | "success" | "warning" | "danger" | "info" | "accent" {
  switch (status) {
    case "pending_approval":
      return "warning";
    case "scheduled":
      return "info";
    case "dispatching":
      return "accent";
    case "dispatched":
      return "success";
    case "failed":
      return "danger";
    case "rejected":
      return "danger";
    default:
      return "neutral";
  }
}

export function monthLabel(anchor: Date): string {
  return `${anchor.getFullYear()} 年 ${anchor.getMonth() + 1} 月`;
}
