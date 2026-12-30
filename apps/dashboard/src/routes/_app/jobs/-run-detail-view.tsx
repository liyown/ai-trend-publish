import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Bot, Download, Eye, Radio, RotateCcw, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { RunSessionKind, RunStatus } from "#platform/api/types.ts";
import { useRunMonitor } from "#platform/api/use-run-monitor.ts";
import {
  contentPackageRunContextKey,
  getContentPackageRunContext,
} from "#platform/api/articles.ts";
import {
  cancelRun,
  channelPublicationPreviewKey,
  downloadRunDiagnostics,
  getChannelPublicationPreview,
  reconcileRunDestination,
  resumeRun,
  retryRunDestination,
  type ReconcileDestinationResolution,
} from "#platform/api/runs.ts";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { EmptyState } from "#components/product/empty-state.tsx";
import { FormError } from "#components/product/form-error.tsx";
import { notifications } from "#components/product/notifications.ts";
import { cn } from "#lib/utils.ts";
import { ContentPackagePreview } from "../library/-content-package-preview.tsx";
import { Route as AppRoute } from "../../_app.tsx";
import {
  runInstanceTitle,
  runStatusLabel,
  runStatusTone,
  runSummary,
  runTitle,
} from "./-run-presentation.ts";
import {
  ChannelPreviewDialog,
  PublicationFlow,
  isWeixinArticleSession,
} from "./-run-publication-flow.tsx";
import { SessionDetail, streamStateLabel, useFollowLatest } from "./-run-activity-view.tsx";
import { RunReconcileDialog } from "./-run-reconcile-dialog.tsx";

export { channelPreviewDocument } from "./-run-publication-flow.tsx";
export {
  activityDuration,
  formatToolArguments,
  isNearScrollEnd,
  isLegacyExternalQualityActivity,
  modelOutputCharacters,
  modelOutputs,
  settleInterruptedActivities,
  type ModelOutput,
} from "./-run-activity-view.tsx";

export function RunDetailView({
  runId,
  className,
  planScoped = false,
}: {
  runId: string | null;
  className?: string;
  planScoped?: boolean;
}) {
  const monitor = useRunMonitor(runId);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = AppRoute.useSearch();
  const [sectionDirection, setSectionDirection] = useState(1);
  const [sessionDirection, setSessionDirection] = useState(1);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reconcileSessionId, setReconcileSessionId] = useState<string | null>(null);
  const [channelPreviewMode, setChannelPreviewMode] = useState<"cover" | "html" | null>(null);
  const sectionTabsId = useId();
  const reduceMotion = useReducedMotion();
  const resume = useMutation({
    mutationFn: () => resumeRun(runId!),
    onSuccess: () => {
      notifications.success("运行已恢复", "执行器将从安全检查点继续。");
      return queryClient.invalidateQueries({ queryKey: ["runs", runId] });
    },
    onError: (error) => notifications.error("恢复运行失败", error),
  });
  const cancel = useMutation({
    mutationFn: () => cancelRun(runId!),
    onSuccess: () => {
      setCancelOpen(false);
      notifications.success("运行已取消", "当前步骤已停止，运行记录会保留。");
      return queryClient.invalidateQueries({ queryKey: ["runs", runId] });
    },
    onError: (error) => {
      notifications.error("取消运行失败", error);
      void queryClient.invalidateQueries({ queryKey: ["runs", runId] });
    },
  });
  const retry = useMutation({
    mutationFn: (destinationId: string) => retryRunDestination(runId!, destinationId),
    onSuccess: () => {
      notifications.success("目的地已重新执行", "可在当前发布会话中查看进度。");
      return queryClient.invalidateQueries({ queryKey: ["runs", runId] });
    },
    onError: (error) => notifications.error("重试目的地失败", error),
  });
  const reconcile = useMutation({
    mutationFn: ({
      destinationId,
      resolution,
    }: {
      destinationId: string;
      resolution: ReconcileDestinationResolution;
    }) => reconcileRunDestination(runId!, destinationId, resolution),
    onSuccess: () => {
      setReconcileSessionId(null);
      notifications.success("发布结果已核销", "已更新运行状态与发布台账。");
      return queryClient.invalidateQueries({ queryKey: ["runs", runId] });
    },
    onError: (error) => notifications.error("核销发布结果失败", error),
  });
  const diagnostics = useMutation({
    mutationFn: () => downloadRunDiagnostics(runId!),
    onSuccess: () => notifications.success("诊断包已导出", "已自动脱敏，可直接发送给支持团队。"),
    onError: (error) => notifications.error("导出诊断包失败", error),
  });
  const detail = monitor.data;
  const packageContext = useQuery({
    queryKey: contentPackageRunContextKey(detail?.run.packageId),
    queryFn: () => getContentPackageRunContext(detail!.run.packageId!),
    enabled: Boolean(detail?.run.packageId),
  });
  const main = detail?.sessions.find((session) => session.kind === RunSessionKind.Main);
  const publications =
    detail?.sessions.filter((session) => session.kind === RunSessionKind.Publication) ?? [];
  const section =
    search.runTab === "publication" || (!search.runTab && !main && publications.length > 0)
      ? "publication"
      : "main";
  const selectedSessionId = typeof search.destination === "string" ? search.destination : null;
  const selectedPublication =
    publications.find((session) => session.id === selectedSessionId) ?? publications[0];
  const reconcileSession = reconcileSessionId
    ? (publications.find((session) => session.id === reconcileSessionId) ?? null)
    : null;
  const selectedSession = section === "main" ? main : selectedPublication;
  const channelPreview = useQuery({
    queryKey: channelPublicationPreviewKey(runId, selectedPublication?.id),
    queryFn: () => getChannelPublicationPreview(runId!, selectedPublication!.id),
    enabled: Boolean(runId && selectedPublication && channelPreviewMode),
    retry: false,
  });
  const detailScrollRef = useRef<HTMLDivElement>(null);
  const latestActivitySequence = monitor.activities.at(-1)?.sequence;
  const latestModelEventId = monitor.modelEvents.at(-1)?.id;

  const changeSection = (next: "main" | "publication") => {
    if (next === section) return;
    setSectionDirection(next === "publication" ? 1 : -1);
    void navigate({
      to: ".",
      search: (previous) => ({ ...previous, runTab: next }),
      resetScroll: false,
    });
  };
  const selectPublication = (nextId: string) => {
    const currentIndex = publications.findIndex((session) => session.id === selectedSessionId);
    const nextIndex = publications.findIndex((session) => session.id === nextId);
    setSessionDirection(currentIndex < 0 || nextIndex >= currentIndex ? 1 : -1);
    void navigate({
      to: ".",
      search: (previous) => ({
        ...previous,
        runTab: "publication",
        destination: nextId,
      }),
      resetScroll: false,
    });
  };

  useEffect(() => setPreviewOpen(false), [runId]);
  useEffect(() => setChannelPreviewMode(null), [runId, selectedPublication?.id]);

  useFollowLatest(
    detailScrollRef,
    `${selectedSession?.id ?? ""}:${latestActivitySequence ?? ""}:${latestModelEventId ?? ""}`,
    planScoped,
    selectedSession?.id,
  );

  if (!runId)
    return (
      <EmptyState
        className={cn(
          "min-h-[420px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]",
          className,
        )}
        title="选择一次运行"
        description="查看动态 ReAct 活动、实时模型输出和独立发布结果。"
      />
    );
  if (monitor.error)
    return (
      <div className={className}>
        <FormError error={monitor.error} />
      </div>
    );
  if (!detail)
    return <div className={cn("h-80 animate-pulse rounded bg-[var(--surface-2)]", className)} />;

  const recoverable =
    detail.run.status === RunStatus.Failed ||
    (detail.run.status === RunStatus.NeedsAttention && main?.status === RunStatus.NeedsAttention);
  const cancellable =
    detail.run.status === RunStatus.Queued || detail.run.status === RunStatus.Running;
  const sectionItems = [
    { value: "main" as const, label: "主流程", icon: <Bot className="size-3.5" /> },
    {
      value: "publication" as const,
      label: "发布",
      count: publications.length,
      icon: <Radio className="size-3.5" />,
    },
  ];
  const sectionSwitcher = (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-5 border-t border-[var(--border)] px-4 sm:px-5">
      <div role="tablist" aria-label="运行内容视图" className="flex h-11 items-stretch gap-5">
        {sectionItems.map((item) => {
          const active = section === item.value;
          return (
            <button
              key={item.value}
              id={`${sectionTabsId}-${item.value}-tab`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`${sectionTabsId}-${item.value}-panel`}
              onClick={() => changeSection(item.value)}
              className={cn(
                "relative inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-[var(--muted-strong)] transition-colors duration-[var(--motion-fast)] ease-[var(--ease-standard)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] focus-visible:ring-offset-2",
                active && "font-semibold text-[var(--ink)]",
              )}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.count !== undefined ? (
                <span
                  className={cn(
                    "min-w-5 rounded px-1.5 py-0.5 text-center text-[10px] font-semibold leading-4",
                    active
                      ? "bg-[var(--surface-3)] text-[var(--ink)]"
                      : "bg-[var(--surface-2)] text-[var(--muted)]",
                  )}
                >
                  {item.count}
                </span>
              ) : null}
              {active ? (
                <motion.span
                  layoutId={`run-section-indicator-${sectionTabsId}`}
                  className="absolute inset-x-0 bottom-0 h-0.5 rounded-t bg-[var(--ink)]"
                  transition={{
                    duration: reduceMotion ? 0 : 0.24,
                    ease: [0.16, 1, 0.3, 1],
                  }}
                />
              ) : null}
            </button>
          );
        })}
      </div>
      <span className="py-2 text-[11px] text-[var(--muted)]">
        活动流：{streamStateLabel(monitor.activityStreamState)} · 模型流：
        {streamStateLabel(monitor.modelStreamState)}
      </span>
    </div>
  );
  const runContextHeader = (
    <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
      <header className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-semibold">
                {planScoped ? runInstanceTitle(detail.run) : runTitle(detail.run)}
              </h2>
              <Badge tone={runStatusTone(detail.run.status)}>
                {runStatusLabel(detail.run.status)}
              </Badge>
              {detail.run.trigger.kind === "automation" ? <Badge>自动任务</Badge> : null}
            </div>
            <p className="mt-1 text-xs text-[var(--muted-strong)]">
              {planScoped ? null : <>{detail.run.planName ?? "独立发布"} · </>}
              {planScoped ? null : <>{runSummary(detail.run)} · </>}
              {new Date(detail.run.createdAt).toLocaleString()}
            </p>
            {packageContext.data ? (
              <p className="mt-2 text-xs text-[var(--muted)]">
                {detail.run.kind === "publication" && packageContext.data.generationRun
                  ? `内容来自 ${runInstanceTitle(packageContext.data.generationRun)}`
                  : "已生成可发布内容包"}
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {packageContext.data ? (
              <Button onClick={() => setPreviewOpen(true)}>
                <Eye className="size-4" />
                预览内容
              </Button>
            ) : null}
            {cancellable ? (
              <Button variant="outline" onClick={() => setCancelOpen(true)}>
                <X className="size-4" />
                取消运行
              </Button>
            ) : null}
            {recoverable ? (
              <Button loading={resume.isPending} onClick={() => resume.mutate()}>
                <RotateCcw className="size-4" />
                恢复运行
              </Button>
            ) : null}
            <Button
              variant="outline"
              loading={diagnostics.isPending}
              title="导出已脱敏的运行诊断 JSON（排查报错用，可直接发给支持团队）"
              onClick={() => diagnostics.mutate()}
            >
              <Download className="size-4" />
              导出诊断包
            </Button>
          </div>
        </div>
        {detail.run.error ? (
          <p className="mt-3 whitespace-pre-wrap break-words text-xs text-[var(--danger)]">
            {detail.run.error}
          </p>
        ) : null}
      </header>
      {sectionSwitcher}
    </div>
  );
  return (
    <>
      <section
        className={cn(
          "grid gap-4",
          planScoped && "h-full min-h-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden",
          className,
        )}
      >
        {runContextHeader}
        <div
          ref={detailScrollRef}
          className={cn(
            "grid gap-4",
            planScoped &&
              "scrollbar-stable min-h-0 content-start overflow-y-auto overscroll-contain",
          )}
        >
          <AnimatePresence initial={false} mode="wait" custom={sectionDirection}>
            <motion.div
              key={section}
              id={`${sectionTabsId}-${section}-panel`}
              role="tabpanel"
              aria-labelledby={`${sectionTabsId}-${section}-tab`}
              custom={sectionDirection}
              initial={{
                opacity: 0,
                x: reduceMotion ? 0 : sectionDirection * 18,
                filter: reduceMotion ? "none" : "blur(3px)",
              }}
              animate={{ opacity: 1, x: 0, filter: "none" }}
              exit={{
                opacity: 0,
                x: reduceMotion ? 0 : sectionDirection * -12,
                filter: reduceMotion ? "none" : "blur(2px)",
              }}
              transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              {section === "publication" && !publications.length ? (
                <EmptyState
                  className="min-h-64 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]"
                  title="仅生成可发布内容包"
                  description="本次运行没有配置发布目的地。"
                />
              ) : (
                <div className="grid gap-4">
                  {section === "publication" ? (
                    <PublicationFlow
                      sessions={publications}
                      selected={selectedPublication?.id}
                      sourceTitle={runTitle(detail.run)}
                      onSelect={selectPublication}
                    />
                  ) : null}
                  <AnimatePresence initial={false} mode="wait" custom={sessionDirection}>
                    <motion.div
                      key={selectedSession?.id ?? `${section}-empty`}
                      custom={sessionDirection}
                      initial={{ opacity: 0, x: reduceMotion ? 0 : sessionDirection * 14 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: reduceMotion ? 0 : sessionDirection * -10 }}
                      transition={{
                        duration: reduceMotion ? 0 : 0.18,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      className="min-w-0"
                    >
                      {selectedSession ? (
                        <SessionDetail
                          session={selectedSession}
                          activities={monitor.activities.filter(
                            (item) => item.sessionId === selectedSession.id,
                          )}
                          modelEvents={monitor.modelEvents.filter(
                            (item) => item.sessionId === selectedSession.id,
                          )}
                          retrying={retry.isPending}
                          hideHeader={selectedSession.kind === RunSessionKind.Main}
                          onPreviewCover={
                            isWeixinArticleSession(selectedSession)
                              ? () => setChannelPreviewMode("cover")
                              : undefined
                          }
                          onPreviewHtml={
                            selectedSession.kind === RunSessionKind.Publication
                              ? () => setChannelPreviewMode("html")
                              : undefined
                          }
                          onRetry={
                            selectedSession.destination &&
                            selectedSession.status === RunStatus.Failed
                              ? () => retry.mutate(selectedSession.destination!.destinationId)
                              : undefined
                          }
                          onReconcile={
                            selectedSession.destination &&
                            selectedSession.status === RunStatus.NeedsAttention
                              ? () => setReconcileSessionId(selectedSession.id)
                              : undefined
                          }
                          reconciling={reconcile.isPending}
                        />
                      ) : (
                        <EmptyState title="会话尚未开始" description="运行开始后会实时显示活动。" />
                      )}
                    </motion.div>
                  </AnimatePresence>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </section>
      {packageContext.data ? (
        <AppDialog
          open={previewOpen}
          onOpenChange={setPreviewOpen}
          title={packageContext.data.contentPackage.contentPackage.document.title}
          description={`${packageContext.data.contentPackage.contentPackage.schemaVersion} · 运行产物`}
          size="wide"
        >
          <ContentPackagePreview
            value={packageContext.data.contentPackage}
            generationRun={packageContext.data.generationRun}
          />
        </AppDialog>
      ) : null}
      <AppDialog
        open={cancelOpen}
        onOpenChange={(open) => {
          if (!cancel.isPending) setCancelOpen(open);
        }}
        title="取消这次运行？"
        description="正在执行的模型调用、抓取和生成步骤会尽快中止；取消后不能恢复，需要重新发起新的运行。"
        size="default"
      >
        <p className="text-sm leading-6 text-[var(--muted-strong)]">
          如果发布流程已经进入创建草稿、上传素材或提交图片生成等外部副作用阶段，系统会改为标记「需要处理」，供你核对渠道侧结果，避免误判为完全未发生。
        </p>
        <AppDialogFooter className="flex justify-end gap-2">
          <Button disabled={cancel.isPending} onClick={() => setCancelOpen(false)}>
            继续运行
          </Button>
          <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>
            确认取消
          </Button>
        </AppDialogFooter>
      </AppDialog>
      <RunReconcileDialog
        session={reconcileSession}
        pending={reconcile.isPending}
        error={reconcile.error}
        onOpenChange={(open) => {
          if (!open && !reconcile.isPending) {
            setReconcileSessionId(null);
            reconcile.reset();
          }
        }}
        onSubmit={(resolution) => {
          const destinationId = reconcileSession?.destination?.destinationId;
          if (destinationId) reconcile.mutate({ destinationId, resolution });
        }}
      />
      <ChannelPreviewDialog
        mode={channelPreviewMode}
        preview={channelPreview.data}
        pending={channelPreview.isPending}
        error={channelPreview.error}
        onOpenChange={(open) => {
          if (!open) setChannelPreviewMode(null);
        }}
      />
    </>
  );
}
