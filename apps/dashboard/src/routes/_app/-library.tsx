import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import type { PublicationDestinationSelection, StoredContentPackage } from "#platform/api/types.ts";
import {
  contentPackageRunContextKey,
  getContentPackageRunContext,
  listContentPackages,
  startPublication,
} from "#platform/api/articles.ts";
import { createPublicationSchedule } from "#platform/api/schedules.ts";
import { useWorkspaceRefresh, useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { SwitchLabel } from "#components/ui/switch.tsx";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { FormError } from "#components/product/form-error.tsx";
import { notifications } from "#components/product/notifications.ts";
import { PageGrid } from "#components/product/page-grid.tsx";
import { Pagination } from "#components/ui/pagination.tsx";
import { PublicationDestinationPicker } from "#components/product/publication-destination-picker.tsx";
import { ContentPackagePreview } from "./library/-content-package-preview.tsx";

const PAGE_SIZE = 20;

export function LibraryPage({
  page,
  onPageChange,
}: {
  page: number;
  onPageChange(page: number): void;
}) {
  const { data } = useQuery({
    queryKey: ["content-packages", "list", page],
    queryFn: () => listContentPackages(page, PAGE_SIZE),
    refetchInterval: 5_000,
  });
  const [viewing, setViewing] = useState<StoredContentPackage | null>(null);
  const [publishing, setPublishing] = useState<StoredContentPackage | null>(null);
  const packages = data?.items ?? [];
  return (
    <PageGrid>
      <EntityList
        title="成品列表"
        description="发布适配器只消费版本化内容包，不读取生成目录或猜测文件名。"
        compact
        summary={`共 ${data?.total ?? 0} 个内容包`}
        empty={!packages.length}
        pagination={
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={data?.total}
            onChange={onPageChange}
          />
        }
      >
        {packages.map((item) => (
          <EntityRow
            key={item.id}
            title={item.contentPackage.document.title}
            description={`${item.contentPackage.document.digest} · ${new Date(item.createdAt).toLocaleString()}`}
            status="ready"
            meta={<Badge>{item.contentPackage.schemaVersion}</Badge>}
          >
            <Button onClick={() => setViewing(item)}>查看</Button>
            <Button variant="primary" onClick={() => setPublishing(item)}>
              <Send className="size-4" />
              发布
            </Button>
          </EntityRow>
        ))}
      </EntityList>
      <PackageDialog value={viewing} onOpenChange={(open) => !open && setViewing(null)} />
      <PublishDialog value={publishing} onOpenChange={(open) => !open && setPublishing(null)} />
    </PageGrid>
  );
}

function PackageDialog({
  value,
  onOpenChange,
}: {
  value: StoredContentPackage | null;
  onOpenChange(open: boolean): void;
}) {
  const context = useQuery({
    queryKey: contentPackageRunContextKey(value?.id),
    queryFn: () => getContentPackageRunContext(value!.id),
    enabled: Boolean(value),
  });
  if (!value) return null;
  const contentPackage = context.data?.contentPackage ?? value;
  return (
    <AppDialog
      open
      onOpenChange={onOpenChange}
      title={contentPackage.contentPackage.document.title}
      description={`${contentPackage.contentPackage.schemaVersion} · ${contentPackage.contentPackage.checksum.slice(0, 16)}`}
      size="wide"
    >
      <ContentPackagePreview
        value={contentPackage}
        generationRun={context.data?.generationRun}
        generationRunPending={context.isPending}
      />
    </AppDialog>
  );
}

function PublishDialog({
  value,
  onOpenChange,
}: {
  value: StoredContentPackage | null;
  onOpenChange(open: boolean): void;
}) {
  const { data: workspace } = useWorkspaceSnapshot({ live: false });
  const refresh = useWorkspaceRefresh();
  const queryClient = useQueryClient();
  const [destinations, setDestinations] = useState<PublicationDestinationSelection[]>([]);
  const [scheduleMode, setScheduleMode] = useState(false);
  const [scheduledFor, setScheduledFor] = useState(defaultScheduleInputValue);
  const [requireApproval, setRequireApproval] = useState(true);
  const publish = useMutation({
    mutationFn: async () => {
      if (!value) throw new Error("未选择内容包");
      if (scheduleMode) {
        if (!scheduledFor) throw new Error("请选择预约发布时间");
        const scheduledDate = new Date(scheduledFor);
        if (!Number.isFinite(scheduledDate.getTime())) throw new Error("预约时间格式无效");
        if (scheduledDate.getTime() <= Date.now()) throw new Error("预约时间必须晚于当前时间");
        return await createPublicationSchedule({
          packageId: value.id,
          destinations,
          scheduledFor: scheduledDate.toISOString(),
          requireApproval,
        });
      }
      return await startPublication({ packageId: value.id, destinations });
    },
    onSuccess: () => {
      onOpenChange(false);
      refresh();
      void queryClient.invalidateQueries({ queryKey: ["calendar"] });
      void queryClient.invalidateQueries({ queryKey: ["publication-schedules"] });
      if (scheduleMode) {
        notifications.success(
          requireApproval ? "已提交审批" : "已创建发布排期",
          "可在「发布 → 内容日历」查看、审批或取消。",
        );
      } else {
        notifications.success("发布运行已启动", `${destinations.length} 个目的地将独立执行。`);
      }
    },
    onError: (error) => notifications.error(scheduleMode ? "创建排期失败" : "启动发布失败", error),
  });
  const resetPublish = publish.reset;
  useEffect(() => {
    setDestinations([]);
    setScheduleMode(false);
    setScheduledFor(defaultScheduleInputValue());
    setRequireApproval(true);
    resetPublish();
  }, [value?.id, resetPublish]);
  if (!value) return null;
  return (
    <AppDialog
      open
      onOpenChange={onOpenChange}
      title="发布内容包"
      description="每个账号独立执行渠道内容准备、上传和发布，也可以预约时间并走人工审批。"
      size="medium"
    >
      <div className="grid gap-3">
        <PublicationDestinationPicker
          accounts={workspace?.channelAccounts ?? []}
          channels={workspace?.channelDefinitions ?? []}
          profiles={workspace?.publicationTypeProfiles ?? []}
          templates={workspace?.channelTemplates ?? []}
          writingStyles={workspace?.writingStyles ?? []}
          value={destinations}
          onChange={setDestinations}
          overrideSourceLabel="手动发布"
        />
        <div className="grid gap-2.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3">
          <SwitchLabel
            checked={scheduleMode}
            onCheckedChange={setScheduleMode}
            label="预约发布（加入内容日历，不立即执行）"
          />
          {scheduleMode ? (
            <>
              <label className="grid gap-1 text-xs text-[var(--muted-strong)]">
                预约时间
                <Input
                  type="datetime-local"
                  value={scheduledFor}
                  min={formatScheduleInputValue(new Date())}
                  onChange={(event) => setScheduledFor(event.target.value)}
                />
              </label>
              <SwitchLabel
                checked={requireApproval}
                onCheckedChange={setRequireApproval}
                label="需要人工审批通过后才会发布"
              />
            </>
          ) : null}
        </div>
        <FormError error={publish.error} />
      </div>
      <AppDialogFooter className="flex justify-end gap-2">
        <Button onClick={() => onOpenChange(false)}>取消</Button>
        <Button
          variant="primary"
          loading={publish.isPending}
          disabled={!destinations.length || (scheduleMode && !scheduledFor)}
          onClick={() => publish.mutate()}
        >
          {scheduleMode ? (requireApproval ? "提交审批" : "确认预约") : "确认发布"}
        </Button>
      </AppDialogFooter>
    </AppDialog>
  );
}

function defaultScheduleInputValue(): string {
  const next = new Date(Date.now() + 60 * 60_000);
  next.setMinutes(0, 0, 0);
  next.setHours(next.getHours() + 1);
  return formatScheduleInputValue(next);
}

function formatScheduleInputValue(date: Date): string {
  const months = String(date.getMonth() + 1).padStart(2, "0");
  const days = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${date.getFullYear()}-${months}-${days}T${hours}:${minutes}`;
}
