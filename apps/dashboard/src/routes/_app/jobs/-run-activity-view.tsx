import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type React from "react";
import {
  ChevronDown,
  FileCode2,
  Image as ImageIcon,
  RotateCcw,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  RunActivityKind,
  RunActivityStatus,
  RunSessionKind,
  RunStatus,
  type JsonValue,
  type ModelStreamEvent,
  type RunActivity,
  type RunSession,
} from "#platform/api/types.ts";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { cn } from "#lib/utils.ts";
import { runStatusLabel, runStatusTone, sessionLabel } from "./-run-presentation.ts";

export function SessionDetail({
  session,
  activities,
  modelEvents,
  retrying,
  hideHeader,
  onPreviewCover,
  onPreviewHtml,
  onRetry,
  onReconcile,
  reconciling,
}: {
  session: RunSession;
  activities: RunActivity[];
  modelEvents: ModelStreamEvent[];
  retrying: boolean;
  reconciling?: boolean;
  hideHeader: boolean;
  onPreviewCover?: () => void;
  onPreviewHtml?: () => void;
  onRetry?: () => void;
  onReconcile?: () => void;
}) {
  return (
    <div className="grid min-w-0 gap-4">
      {!hideHeader ? (
        <section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <strong className="text-sm">{sessionLabel(session)}</strong>
              <p className="mt-1 text-xs text-[var(--muted)]">
                {session.kind === RunSessionKind.Publication
                  ? "渠道内容准备 · 发布执行"
                  : "动态 ReAct 主会话"}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {onPreviewCover ? (
                <Button size="sm" onClick={onPreviewCover}>
                  <ImageIcon className="size-4" />
                  封面预览
                </Button>
              ) : null}
              {onPreviewHtml ? (
                <Button size="sm" onClick={onPreviewHtml}>
                  <FileCode2 className="size-4" />
                  {session.destination?.channel === "weixin-official-account"
                    ? "HTML 预览"
                    : "渠道预览"}
                </Button>
              ) : null}
              <Badge tone={runStatusTone(session.status)}>{runStatusLabel(session.status)}</Badge>
              {onRetry ? (
                <Button loading={retrying} onClick={onRetry}>
                  <RotateCcw className="size-4" />
                  重试目的地
                </Button>
              ) : null}
              {onReconcile ? (
                <Button variant="primary" loading={reconciling} onClick={onReconcile}>
                  <ShieldCheck className="size-4" />
                  核销发布结果
                </Button>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}
      <ActivityTimeline
        activities={settleInterruptedActivities(activities, session)}
        modelEvents={modelEvents}
      />
    </div>
  );
}

function ActivityTimeline({
  activities,
  modelEvents,
}: {
  activities: RunActivity[];
  modelEvents: ModelStreamEvent[];
}) {
  const outputs = useMemo(() => modelOutputs(modelEvents), [modelEvents]);
  const visibleActivities = useMemo(
    () => activities.filter((activity) => !isLegacyExternalQualityActivity(activity)),
    [activities],
  );
  return (
    <section className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3">
        <Wrench className="size-4" />
        <strong className="text-sm">运行活动</strong>
        <span className="text-[11px] text-[var(--muted)]">可恢复历史</span>
      </div>
      {visibleActivities.length ? (
        <ol className="divide-y divide-[var(--border)]">
          <AnimatePresence initial={false}>
            {visibleActivities.map((activity) => (
              <ActivityRow
                key={activity.id}
                activity={activity}
                modelOutput={activity.taskId ? outputs.get(activity.taskId) : undefined}
              />
            ))}
          </AnimatePresence>
        </ol>
      ) : (
        <p className="px-4 py-8 text-center text-xs text-[var(--muted)]">尚无活动记录</p>
      )}
    </section>
  );
}

export function settleInterruptedActivities(
  activities: RunActivity[],
  session: Pick<RunSession, "status" | "error" | "finishedAt" | "updatedAt">,
): RunActivity[] {
  if (
    session.status !== RunStatus.Failed &&
    session.status !== RunStatus.NeedsAttention &&
    session.status !== RunStatus.Cancelled
  ) {
    return activities;
  }
  return activities.map((activity) =>
    activity.status === RunActivityStatus.Running
      ? {
          ...activity,
          status:
            session.status === RunStatus.NeedsAttention
              ? RunActivityStatus.NeedsAttention
              : session.status === RunStatus.Cancelled
                ? RunActivityStatus.Cancelled
                : RunActivityStatus.Failed,
          error:
            activity.error ??
            (session.status === RunStatus.NeedsAttention
              ? "服务重启，本轮执行已中断"
              : session.status === RunStatus.Cancelled
                ? (session.error ?? "运行已取消")
                : session.error),
          finishedAt: session.finishedAt ?? session.updatedAt,
          updatedAt: session.finishedAt ?? session.updatedAt,
        }
      : activity,
  );
}

export function isLegacyExternalQualityActivity(activity: RunActivity): boolean {
  return Boolean(activity.taskId?.split("/").includes("quality"));
}

function ActivityRow({
  activity,
  modelOutput,
}: {
  activity: RunActivity;
  modelOutput?: ModelOutput;
}) {
  const [open, setOpen] = useState(false);
  const isModel = activity.kind === RunActivityKind.ModelTurn;
  const reduceMotion = useReducedMotion();
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: reduceMotion ? 0 : 8, filter: reduceMotion ? "none" : "blur(3px)" }}
      animate={{ opacity: 1, y: 0, filter: "none" }}
      exit={{ opacity: 0, y: reduceMotion ? 0 : -4 }}
      transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="px-4 py-3"
    >
      <button
        type="button"
        className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-4 text-left"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <strong className="truncate text-xs font-medium">{activity.label}</strong>
            <Badge tone={activityTone(activity.status)}>{activityStatusLabel(activity)}</Badge>
          </span>
          {activity.summary ? (
            <span className="mt-1 block text-[11px] text-[var(--muted)]">{activity.summary}</span>
          ) : null}
        </span>
        <span className="flex items-center gap-2 text-[10px] text-[var(--muted)]">
          {new Date(activity.updatedAt).toLocaleTimeString()}
          <ChevronDown className={cn("size-3 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {activity.error ? (
        <p className="mt-2 whitespace-pre-wrap break-words text-xs text-[var(--danger)]">
          {activity.error}
        </p>
      ) : null}
      {isModel && (modelOutput || activity.status === RunActivityStatus.Running) ? (
        <ModelActivityOutput activity={activity} output={modelOutput} />
      ) : null}
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <div className="mt-3 grid gap-2 border-t border-[var(--border)] pt-3">
              <p className="font-mono text-[10px] text-[var(--muted)]">
                {activity.taskId ?? activity.id} · 尝试 {activity.attempt ?? 1}
              </p>
              {activity.input !== undefined ? (
                <JsonPreview title="输入摘要" value={activity.input} />
              ) : null}
              {activity.output !== undefined ? (
                <JsonPreview title="输出摘要" value={activity.output} />
              ) : null}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.li>
  );
}

function ModelActivityOutput({
  activity,
  output,
}: {
  activity: RunActivity;
  output?: ModelOutput;
}) {
  const durationMs = useLiveActivityDuration(activity);
  return (
    <div className="mt-3 grid gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[var(--muted)]">
        <span>{output?.model ?? "模型生成中"}</span>
        <span>{modelOutputCharacters(output)} 字符</span>
        {output?.toolCharacters ? <span>工具参数 {output.toolCharacters} 字符</span> : null}
        {output?.tokens !== undefined ? <span>{output.tokens} tokens</span> : null}
        <span>{formatDuration(durationMs)}</span>
      </div>
      {output?.content ? (
        <FollowLatestPre
          value={output.content}
          className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-sm)] bg-[var(--surface-2)] p-3 font-mono text-[11px] leading-5"
        />
      ) : null}
      {(output?.tools ?? []).map((tool) => (
        <FollowLatestPre
          key={tool.index}
          value={formatToolArguments(tool.arguments)}
          className="max-h-44 overflow-auto whitespace-pre-wrap break-all rounded-[var(--radius-sm)] border border-[var(--border)] p-3 font-mono text-[10px] leading-5"
          prefix={<strong>{tool.name || `Tool Call ${tool.index + 1}`}</strong>}
        />
      ))}
    </div>
  );
}

function JsonPreview({ title, value }: { title: string; value: JsonValue }) {
  return (
    <div>
      <strong className="text-[10px] text-[var(--muted)]">{title}</strong>
      <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-[var(--surface-2)] p-2 font-mono text-[10px] leading-5">
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

export interface ModelOutput {
  model?: string;
  content: string;
  characters: number;
  toolCharacters: number;
  partial: boolean;
  tokens?: number;
  tools: Array<{ index: number; name?: string; arguments: string }>;
}

export function modelOutputs(events: ModelStreamEvent[]): Map<string, ModelOutput> {
  const outputs = new Map<string, ModelOutput>();
  for (const event of events) {
    if (!event.taskId) continue;
    const data = record(event.data);
    const current = outputs.get(event.taskId) ?? {
      content: "",
      characters: 0,
      toolCharacters: 0,
      partial: false,
      tools: [],
    };
    if (typeof data.model === "string") current.model = data.model;
    if (event.type === "response.delta" && typeof data.delta === "string") {
      current.content += data.delta;
      const accumulatedCharacters =
        typeof data.accumulatedCharacters === "number"
          ? data.accumulatedCharacters
          : current.content.length;
      current.characters = accumulatedCharacters;
      if (accumulatedCharacters > current.content.length) current.partial = true;
    }
    if (event.type === "response.tool_delta") {
      const index = typeof data.index === "number" ? data.index : 0;
      const tool = current.tools.find((item) => item.index === index) ?? { index, arguments: "" };
      if (!current.tools.includes(tool)) current.tools.push(tool);
      if (typeof data.name === "string") tool.name = data.name;
      if (typeof data.accumulatedArguments === "string") tool.arguments = data.accumulatedArguments;
      current.toolCharacters = current.tools.reduce(
        (total, candidate) => total + candidate.arguments.length,
        0,
      );
    }
    if (event.type === "response.completed") {
      current.tokens = usageTokens(data.usage);
      if (typeof data.accumulatedCharacters === "number") {
        current.characters = data.accumulatedCharacters;
        if (data.accumulatedCharacters > current.content.length) current.partial = true;
      }
    }
    outputs.set(event.taskId, current);
  }
  return outputs;
}

export function modelOutputCharacters(output: ModelOutput | undefined): number {
  return (output?.characters ?? 0) + (output?.toolCharacters ?? 0);
}

function usageTokens(value: JsonValue | undefined): number | undefined {
  const usage = record(value ?? null);
  const total = usage.totalTokens ?? usage.total_tokens;
  return typeof total === "number" ? total : undefined;
}

export function formatToolArguments(value: string): string {
  if (!value.trim()) return "等待参数…";
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return decodeStreamingUnicodeEscapes(value);
  }
}

function decodeStreamingUnicodeEscapes(value: string): string {
  return value.replace(/\\u([\dA-Fa-f]{4})/g, (_match, hexadecimal: string) =>
    String.fromCharCode(Number.parseInt(hexadecimal, 16)),
  );
}

function FollowLatestPre({
  value,
  className,
  prefix,
}: {
  value: string;
  className: string;
  prefix?: ReactNode;
}) {
  const ref = useRef<HTMLPreElement>(null);
  useFollowLatest(ref, value);
  return (
    <pre ref={ref} className={className}>
      {prefix ? (
        <>
          {prefix}
          {"\n"}
        </>
      ) : null}
      {value}
    </pre>
  );
}

export function useFollowLatest<T extends HTMLElement>(
  ref: React.RefObject<T | null>,
  updateKey: string | number | undefined,
  enabled = true,
  resetKey?: string,
): void {
  const shouldFollow = useRef(true);
  const previousResetKey = useRef(resetKey);

  useEffect(() => {
    if (previousResetKey.current === resetKey) return;
    previousResetKey.current = resetKey;
    shouldFollow.current = false;
    if (enabled && ref.current) ref.current.scrollTop = 0;
  }, [enabled, ref, resetKey]);

  useEffect(() => {
    const element = ref.current;
    if (!enabled || !element) return;
    const onScroll = () => {
      shouldFollow.current = isNearScrollEnd(element);
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => element.removeEventListener("scroll", onScroll);
  }, [enabled, ref]);

  useEffect(() => {
    if (!enabled || !ref.current || !shouldFollow.current) return;
    ref.current.scrollTop = ref.current.scrollHeight;
  }, [enabled, ref, updateKey]);
}

export function isNearScrollEnd(
  value: Pick<HTMLElement, "scrollHeight" | "clientHeight" | "scrollTop">,
): boolean {
  return value.scrollHeight - value.clientHeight - value.scrollTop <= 32;
}

function useLiveActivityDuration(activity: RunActivity): number {
  const running = activity.status === RunActivityStatus.Running;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(interval);
  }, [running]);
  return activityDuration(activity, now);
}

export function activityDuration(activity: RunActivity, now = Date.now()): number {
  const startedAt = Date.parse(activity.startedAt);
  if (!Number.isFinite(startedAt)) return 0;
  const finishedAt = activity.finishedAt ? Date.parse(activity.finishedAt) : Number.NaN;
  const end =
    activity.status === RunActivityStatus.Running || !Number.isFinite(finishedAt)
      ? now
      : finishedAt;
  return Math.max(0, end - startedAt);
}

function formatDuration(value: number): string {
  if (value < 1_000) return `${value} ms`;
  return `${(value / 1_000).toFixed(1)} s`;
}

function record(value: JsonValue): Record<string, JsonValue> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, JsonValue>)
    : {};
}

function activityStatusLabel(activity: Pick<RunActivity, "status" | "error">): string {
  if (activity.status === RunActivityStatus.Running) return "进行中";
  if (activity.status === RunActivityStatus.Succeeded) return "完成";
  if (activity.status === RunActivityStatus.Cancelled) return "已取消";
  if (
    activity.status === RunActivityStatus.NeedsAttention &&
    activity.error?.includes("本轮执行已中断")
  )
    return "已中断";
  if (activity.status === RunActivityStatus.NeedsAttention) return "需要处理";
  return "失败";
}

function activityTone(
  status: RunActivity["status"],
): "neutral" | "info" | "success" | "warning" | "danger" {
  if (status === RunActivityStatus.Running) return "info";
  if (status === RunActivityStatus.Succeeded) return "success";
  if (status === RunActivityStatus.NeedsAttention) return "warning";
  if (status === RunActivityStatus.Cancelled) return "neutral";
  return "danger";
}

export function streamStateLabel(state: string): string {
  if (state === "live") return "实时";
  if (state === "retrying") return "恢复中";
  if (state === "unavailable") return "轮询";
  if (state === "connecting") return "连接中";
  return "待机";
}
