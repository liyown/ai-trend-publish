import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { PublicationSchedule } from "#platform/api/types.ts";
import {
  approvePublicationSchedule,
  cancelPublicationSchedule,
  getCalendar,
  listPublicationSchedules,
  rejectPublicationSchedule,
} from "#platform/api/schedules.ts";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { notifications } from "#components/product/notifications.ts";
import { PageGrid } from "#components/product/page-grid.tsx";
import { SetupObjectList } from "#components/product/setup-page-frame.tsx";
import {
  calendarQueryRange,
  groupCalendarItems,
  monthGrid,
  monthLabel,
  scheduleStatusLabel,
  scheduleStatusTone,
} from "./-calendar-model.ts";
import { runStatusLabel } from "./jobs/-run-presentation.ts";

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"] as const;
const calendarKey = (from: string, to: string) => ["calendar", from, to] as const;
const pendingKey = ["publication-schedules", "pending_approval"] as const;

export function CalendarPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [anchor, setAnchor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const range = useMemo(() => calendarQueryRange(anchor), [anchor]);
  const calendar = useQuery({
    queryKey: calendarKey(range.from, range.to),
    queryFn: () => getCalendar(range.from, range.to),
    refetchInterval: 10_000,
  });
  const pending = useQuery({
    queryKey: pendingKey,
    queryFn: () => listPublicationSchedules({ status: "pending_approval" }),
    refetchInterval: 10_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["calendar"] });
  const refreshSchedules = () =>
    queryClient.invalidateQueries({ queryKey: ["publication-schedules"] });
  const approve = useMutation({
    mutationFn: (schedule: PublicationSchedule) =>
      approvePublicationSchedule(schedule.id, { revision: schedule.revision }),
    onSuccess: () => {
      notifications.success("已通过审批", "排期将在预定时间自动触发发布。");
    },
    onError: (error) => notifications.error("审批失败", error),
    onSettled: () => {
      void refresh();
      void refreshSchedules();
    },
  });
  const reject = useMutation({
    mutationFn: (schedule: PublicationSchedule) =>
      rejectPublicationSchedule(schedule.id, { revision: schedule.revision }),
    onSuccess: () => {
      notifications.success("已驳回排期");
    },
    onError: (error) => notifications.error("驳回失败", error),
    onSettled: () => {
      void refresh();
      void refreshSchedules();
    },
  });
  const cancel = useMutation({
    mutationFn: (schedule: PublicationSchedule) =>
      cancelPublicationSchedule(schedule.id, { revision: schedule.revision }),
    onSuccess: () => {
      notifications.success("已取消排期");
    },
    onError: (error) => notifications.error("取消失败", error),
    onSettled: () => {
      void refresh();
      void refreshSchedules();
    },
  });
  const pendingMutationId =
    (approve.isPending ? approve.variables?.id : undefined) ??
    (reject.isPending ? reject.variables?.id : undefined) ??
    (cancel.isPending ? cancel.variables?.id : undefined);

  const cells = useMemo(() => monthGrid(anchor), [anchor]);
  const grouped = useMemo(
    () => groupCalendarItems(calendar.data ?? { schedules: [], runs: [], automations: [] }),
    [calendar.data],
  );
  const pendingItems = pending.data?.items ?? [];
  const pendingLoadFailed = Boolean(pending.error);

  return (
    <PageGrid>
      {calendar.error ? (
        <p className="rounded-[var(--radius-sm)] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]">
          内容日历加载失败：
          {calendar.error instanceof Error ? calendar.error.message : "请稍后重试"}
        </p>
      ) : null}
      <section className="min-w-0 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3.5 sm:px-5">
          <div>
            <h2 className="text-sm font-semibold text-[var(--ink)]">内容日历</h2>
            <p className="mt-1 text-xs leading-5 text-[var(--muted-strong)]">
              查看已预约发布、自动化触发时间与最近运行；待审批的排期通过后才会在到期时自动发布。
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              aria-label="上个月"
              onClick={() => setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1))}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="min-w-28 text-center text-sm font-medium text-[var(--ink)]">
              {monthLabel(anchor)}
            </span>
            <Button
              variant="ghost"
              aria-label="下个月"
              onClick={() => setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1))}
            >
              <ChevronRight className="size-4" />
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                const now = new Date();
                setAnchor(new Date(now.getFullYear(), now.getMonth(), 1));
              }}
            >
              今天
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-7 border-b border-[var(--border)] bg-[var(--surface-2)] text-center text-[11px] font-medium text-[var(--muted-strong)]">
          {WEEKDAYS.map((weekday) => (
            <div key={weekday} className="px-2 py-2">
              周{weekday}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {cells.map((cell) => {
            const items = grouped.get(cell.key);
            const isToday = cell.key === localTodayKey();
            return (
              <div
                key={cell.key}
                className={`min-h-28 min-w-0 border-b border-r border-[var(--border)] p-1.5 last:border-r-0 ${
                  cell.inMonth ? "bg-[var(--surface)]" : "bg-[var(--surface-2)] opacity-60"
                }`}
              >
                <div
                  className={`mb-1 inline-flex size-6 items-center justify-center rounded-full text-xs ${
                    isToday
                      ? "bg-[var(--accent)] font-semibold text-white"
                      : "text-[var(--muted-strong)]"
                  }`}
                >
                  {cell.date.getDate()}
                </div>
                <div className="grid gap-1">
                  {items?.schedules.map((schedule) => (
                    <div
                      key={schedule.id}
                      title={`${schedule.name} · ${scheduleStatusLabel(schedule.status)}`}
                      className="truncate rounded-[4px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[11px] text-[var(--ink)]"
                    >
                      {scheduleStatusLabel(schedule.status)} · {schedule.name}
                    </div>
                  ))}
                  {items?.automations.map((automation) => (
                    <div
                      key={`automation-${automation.id}`}
                      title={`自动化 ${automation.name}（${automation.cron} ${automation.timezone}）`}
                      className="truncate rounded-[4px] border border-[var(--accent-border)] bg-[var(--accent-bg)] px-1.5 py-0.5 text-[11px] text-[var(--accent)]"
                    >
                      自动 · {automation.name}
                    </div>
                  ))}
                  {items?.runs.slice(0, 4).map((run) => (
                    <button
                      key={`run-${run.id}`}
                      type="button"
                      onClick={() => navigate({ to: "/jobs/$runId", params: { runId: run.id } })}
                      title={`查看运行 ${run.id}`}
                      className="truncate rounded-[4px] border border-[var(--border)] bg-transparent px-1.5 py-0.5 text-left text-[11px] text-[var(--muted-strong)] hover:border-[rgba(17,24,39,0.28)] hover:text-[var(--ink)]"
                    >
                      {run.kind === "publication" ? "发布" : "内容"} · {runStatusLabel(run.status)}
                    </button>
                  ))}
                  {(items?.runs.length ?? 0) > 4 ? (
                    <span className="px-1 text-[11px] text-[var(--muted-strong)]">
                      还有 {items!.runs.length - 4} 条运行
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <SetupObjectList
        title="待审批排期"
        description="通过后，排期会在设定时间自动创建发布运行；驳回或取消后不会再触发。"
        summary={`待审批 ${pendingItems.length} 条`}
        compact={pendingItems.length === 0}
      >
        {pendingLoadFailed ? (
          <div className="px-4 py-3.5 text-xs text-[var(--danger)] sm:px-5">
            待审批排期加载失败：
            {pending.error instanceof Error ? pending.error.message : "请稍后重试"}
          </div>
        ) : pendingItems.length === 0 ? (
          <div className="px-4 py-3.5 text-xs text-[var(--muted-strong)] sm:px-5">
            当前没有待审批的发布排期。可在「内容包」页点击「发布」并勾选「预约发布」创建排期。
          </div>
        ) : (
          pendingItems.map((schedule) => (
            <div
              key={schedule.id}
              className="grid gap-3 px-4 py-3.5 sm:px-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-medium text-[var(--ink)]">
                    {schedule.name}
                  </span>
                  <Badge tone={scheduleStatusTone(schedule.status)}>
                    {scheduleStatusLabel(schedule.status)}
                  </Badge>
                </div>
                <p className="mt-1 text-xs leading-5 text-[var(--muted-strong)]">
                  {schedule.packageTitle ?? schedule.packageId} ·{" "}
                  {new Date(schedule.scheduledFor).toLocaleString()} ·{" "}
                  {schedule.destinations.length} 个目的地
                  {schedule.note ? ` · 备注：${schedule.note}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  variant="primary"
                  disabled={pendingMutationId === schedule.id && !approve.isPending}
                  loading={approve.isPending && approve.variables?.id === schedule.id}
                  onClick={() => approve.mutate(schedule)}
                >
                  通过
                </Button>
                <Button
                  variant="outline"
                  disabled={pendingMutationId === schedule.id && !reject.isPending}
                  loading={reject.isPending && reject.variables?.id === schedule.id}
                  onClick={() => reject.mutate(schedule)}
                >
                  驳回
                </Button>
                <Button
                  variant="ghost"
                  disabled={pendingMutationId === schedule.id && !cancel.isPending}
                  loading={cancel.isPending && cancel.variables?.id === schedule.id}
                  onClick={() => cancel.mutate(schedule)}
                >
                  取消
                </Button>
              </div>
            </div>
          ))
        )}
      </SetupObjectList>

      <UpcomingSchedules
        schedules={(calendar.data?.schedules ?? []).filter(
          (schedule) =>
            schedule.status === "scheduled" ||
            schedule.status === "dispatching" ||
            schedule.status === "dispatched" ||
            schedule.status === "failed",
        )}
        pendingCancelId={pendingMutationId}
        onCancel={(schedule) => cancel.mutate(schedule)}
        onOpenRun={(runId) => navigate({ to: "/jobs/$runId", params: { runId } })}
      />
    </PageGrid>
  );
}

function UpcomingSchedules({
  schedules,
  pendingCancelId,
  onCancel,
  onOpenRun,
}: {
  schedules: PublicationSchedule[];
  pendingCancelId?: string;
  onCancel(schedule: PublicationSchedule): void;
  onOpenRun(runId: string): void;
}) {
  return (
    <SetupObjectList
      title="本月排期"
      description="当前日历范围内已排期、已触发或失败的发布计划。"
      summary={`共 ${schedules.length} 条`}
      compact={schedules.length === 0}
    >
      {schedules.length === 0 ? (
        <div className="px-4 py-3.5 text-xs text-[var(--muted-strong)] sm:px-5">
          本月没有已排期的发布计划。
        </div>
      ) : (
        schedules.map((schedule) => (
          <div
            key={schedule.id}
            className="grid gap-3 px-4 py-3.5 sm:px-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-medium text-[var(--ink)]">
                  {schedule.name}
                </span>
                <Badge tone={scheduleStatusTone(schedule.status)}>
                  {scheduleStatusLabel(schedule.status)}
                </Badge>
              </div>
              <p className="mt-1 text-xs leading-5 text-[var(--muted-strong)]">
                {schedule.packageTitle ?? schedule.packageId} ·{" "}
                {new Date(schedule.scheduledFor).toLocaleString()}
                {schedule.error ? ` · ${schedule.error}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {schedule.runId ? (
                <Button variant="primary" onClick={() => onOpenRun(schedule.runId!)}>
                  查看运行
                </Button>
              ) : null}
              {schedule.status === "scheduled" || schedule.status === "failed" ? (
                <Button
                  variant="outline"
                  disabled={pendingCancelId === schedule.id}
                  loading={pendingCancelId === schedule.id}
                  onClick={() => onCancel(schedule)}
                >
                  取消排期
                </Button>
              ) : null}
            </div>
          </div>
        ))
      )}
    </SetupObjectList>
  );
}

function localTodayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate(),
  ).padStart(2, "0")}`;
}
