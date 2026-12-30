import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listRuns, cancelRun } from "#platform/api/runs.ts";
import type { RunRecord } from "#platform/api/types.ts";
import { Button } from "#components/ui/button.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { notifications } from "#components/product/notifications.ts";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { Pagination } from "#components/ui/pagination.tsx";
import { PageGrid } from "#components/product/page-grid.tsx";
import { runStatusLabel, runStatusTone, runSummary, runTitle } from "./jobs/-run-presentation.ts";

const PAGE_SIZE = 20;
export const runsKey = () => ["runs"] as const;

export const Route = createFileRoute("/_app/jobs")({
  validateSearch: (search: Record<string, unknown>) => ({ page: Number(search.page ?? 1) || 1 }),
  component: RunsPage,
});

function RunsPage() {
  const { page } = Route.useSearch();
  const navigate = Route.useNavigate();
  const queryClient = useQueryClient();
  const [cancelTarget, setCancelTarget] = useState<RunRecord | null>(null);
  const { data } = useQuery({
    queryKey: [...runsKey(), page],
    queryFn: () => listRuns(page, PAGE_SIZE),
    refetchInterval: 2_000,
  });
  const cancel = useMutation({
    mutationFn: (runId: string) => cancelRun(runId),
    onSuccess: () => {
      setCancelTarget(null);
      notifications.success("运行已取消", "当前步骤已停止，运行记录会保留。");
      return queryClient.invalidateQueries({ queryKey: runsKey() });
    },
    onError: (error) => {
      notifications.error("取消运行失败", error);
      void queryClient.invalidateQueries({ queryKey: runsKey() });
    },
  });
  const runs = data?.items ?? [];
  return (
    <PageGrid>
      <EntityList
        title="运行记录"
        description="每条记录包含一个内容生成主流程和独立的多渠道发布流程。"
        compact
        summary={`共 ${data?.total ?? 0} 次运行`}
        empty={!runs.length}
        emptyTitle="还没有运行记录"
        emptyDescription="运行内容方案、自动任务或手动发布后会显示在这里。"
        pagination={
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={data?.total}
            onChange={(next) => navigate({ search: { page: next } })}
          />
        }
      >
        {runs.map((run) => (
          <EntityRow
            key={run.id}
            title={runTitle(run)}
            description={`${run.planName ?? (run.kind === "publication" ? "独立发布" : "内容方案")} · ${runSummary(run)} · ${new Date(run.createdAt).toLocaleString()}`}
            status={
              run.status === "succeeded"
                ? "ready"
                : run.status === "failed" ||
                    run.status === "partial" ||
                    run.status === "needs_attention"
                  ? "warning"
                  : undefined
            }
            meta={<Badge tone={runStatusTone(run.status)}>{runStatusLabel(run.status)}</Badge>}
          >
            <div className="flex items-center gap-2">
              <Button onClick={() => navigate({ to: "/jobs/$runId", params: { runId: run.id } })}>
                查看
              </Button>
              {run.status === "queued" || run.status === "running" ? (
                <Button variant="outline" onClick={() => setCancelTarget(run)}>
                  取消
                </Button>
              ) : null}
            </div>
          </EntityRow>
        ))}
      </EntityList>
      <AppDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => {
          if (!open && !cancel.isPending) setCancelTarget(null);
        }}
        title="取消这次运行？"
        description="正在执行的模型调用、抓取和生成步骤会尽快中止；取消后不能恢复。"
        size="default"
      >
        <p className="text-sm leading-6 text-[var(--muted-strong)]">
          {cancelTarget
            ? `${runTitle(cancelTarget)} · ${new Date(cancelTarget.createdAt).toLocaleString()}`
            : ""}
          。如果发布流程已经进入创建草稿、上传素材或提交图片生成等外部副作用阶段，系统会标记「需要处理」供你核对结果。
        </p>
        <AppDialogFooter className="flex justify-end gap-2">
          <Button disabled={cancel.isPending} onClick={() => setCancelTarget(null)}>
            继续运行
          </Button>
          <Button
            variant="danger"
            loading={cancel.isPending}
            onClick={() => cancelTarget && cancel.mutate(cancelTarget.id)}
          >
            确认取消
          </Button>
        </AppDialogFooter>
      </AppDialog>
    </PageGrid>
  );
}
