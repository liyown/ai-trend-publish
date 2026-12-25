import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { JobStatus, JobType } from "@trendpublish/contracts";
import { ListTodo } from "lucide-react";
import { useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import { Button } from "#components/ui/button.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { FormError } from "#components/product/form-error.tsx";
import { PageGrid } from "#components/product/page-grid.tsx";
import { SetupChecklist } from "../../app/onboarding/setup-checklist.tsx";

export const Route = createFileRoute("/_app/workspace")({ component: WorkspacePage });

function WorkspacePage() {
  const navigate = useNavigate();
  const { data: workspace, isLoading, error } = useWorkspaceSnapshot();
  if (isLoading) return <div className="h-48 animate-pulse rounded bg-[var(--surface-2)]" />;
  if (error || !workspace) return <FormError error={error ?? new Error("工作台不可用")} />;

  return (
    <PageGrid>
      <SetupChecklist />
      <EntityList
        title="最近运行"
        description="查看自动化任务、内容生成和发布的最近执行结果。"
        action={
          <Button onClick={() => void navigate({ to: "/automations", search: { page: 1 } })}>
            <ListTodo className="size-4" />
            查看任务
          </Button>
        }
        empty={!workspace.jobs.length}
      >
        {workspace.jobs.slice(0, 8).map((job) => (
          <EntityRow
            key={job.id}
            title={
              job.type === JobType.RunAutomation
                ? "自动化任务运行"
                : job.type === JobType.GenerateArticle
                  ? "文章生成"
                  : job.type === JobType.PublishContent
                    ? "内容发布"
                    : job.type
            }
            description={job.error || `创建于 ${new Date(job.createdAt).toLocaleString()}`}
            status={
              job.status === JobStatus.Succeeded
                ? "ready"
                : job.status === JobStatus.Failed ||
                    job.status === JobStatus.NeedsAttention ||
                    job.status === JobStatus.Degraded
                  ? "warning"
                  : "disabled"
            }
            meta={<Badge>{job.status}</Badge>}
          />
        ))}
      </EntityList>
    </PageGrid>
  );
}
