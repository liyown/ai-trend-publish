import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";

import {
  createChannelAccount,
  deleteChannelAccount,
  listChannelAccounts,
  updateChannelAccount,
} from "#platform/api/channel-accounts.ts";
import { useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import { Button } from "#components/ui/button.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { notifications } from "#components/product/notifications.ts";
import { PageGrid } from "#components/product/page-grid.tsx";
import { Pagination } from "#components/ui/pagination.tsx";
import type { ChannelAccount, SaveChannelAccountPayload } from "#platform/api/types.ts";
import { AccountDialog } from "./-publishing-account-dialog.tsx";

export const channelAccountsKey = () => ["channel-accounts"] as const;
const PAGE_SIZE = 20;

export function useChannelAccounts(page = 1, channel?: string) {
  return useQuery({
    queryKey: [...channelAccountsKey(), channel, page] as const,
    queryFn: () => listChannelAccounts(page, PAGE_SIZE, channel),
  });
}

function useDeleteChannelAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteChannelAccount(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: channelAccountsKey() });
      await qc.invalidateQueries({ queryKey: ["workspace"] });
    },
  });
}

function useSaveChannelAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: SaveChannelAccountPayload }) =>
      id ? updateChannelAccount(id, body) : createChannelAccount(body),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: channelAccountsKey() });
      await qc.invalidateQueries({ queryKey: ["workspace"] });
    },
  });
}

export function PublishingPage({
  page,
  channel,
  onPageChange,
  onChannelChange,
}: {
  page: number;
  channel?: string;
  onPageChange(page: number): void;
  onChannelChange(channel: string): void;
}) {
  const { data: workspace } = useWorkspaceSnapshot({ live: false });
  const activeChannel =
    workspace?.channelDefinitions.find((item) => item.id === channel)?.id ??
    workspace?.channelDefinitions[0]?.id;
  const { data } = useChannelAccounts(page, activeChannel);
  const [editor, setEditor] = useState<ChannelAccount | "new" | null>(null);
  const save = useSaveChannelAccount();
  const remove = useDeleteChannelAccount();
  const accounts = data?.items ?? [];
  useEffect(() => {
    if (activeChannel && activeChannel !== channel) onChannelChange(activeChannel);
  }, [activeChannel, channel, onChannelChange]);
  return (
    <PageGrid>
      <EntityList
        title="发布账号"
        description="账号统一维护渠道接入和发布器工具；系统会自动匹配对应的独立渠道 ReAct 会话。"
        compact
        summary={`共 ${data?.total ?? 0} 个账号`}
        action={
          <Button variant="primary" onClick={() => setEditor("new")}>
            <Plus className="size-4" />
            新增账号
          </Button>
        }
        empty={!accounts.length}
        pagination={
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={data?.total}
            onChange={onPageChange}
          />
        }
      >
        {accounts.map((account) => {
          const channel = workspace?.channelDefinitions.find((item) => item.id === account.channel);
          const connector = workspace?.connectorDefinitions.find(
            (item) => item.id === account.connectorId,
          );
          const profiles = workspace?.publicationTypeProfiles.filter(
            (item) => item.channel === account.channel,
          );
          return (
            <EntityRow
              key={account.id}
              title={account.name}
              description={`${channel?.name ?? account.channel} · ${connector?.displayName ?? account.connectorId ?? "接入缺失"}`}
              status={account.enabled ? "ready" : "disabled"}
              meta={
                <span className="flex flex-wrap gap-1">
                  {channel?.tier === "experimental" ? (
                    <Badge tone="warning">实验性</Badge>
                  ) : (
                    <Badge tone="success">稳定</Badge>
                  )}
                  {profiles?.map((profile) => (
                    <Badge key={profile.type}>{profile.name}</Badge>
                  ))}
                </span>
              }
              onEdit={() => setEditor(account)}
              deleteDescription="受管连接也会删除；正在被内容方案使用时不会删除。"
              onDelete={() => remove.mutateAsync(account.id)}
            />
          );
        })}
      </EntityList>
      <AccountDialog
        value={editor}
        workspace={workspace}
        initialChannel={activeChannel}
        open={Boolean(editor)}
        onOpenChange={(open) => {
          if (!open) {
            save.reset();
            setEditor(null);
          }
        }}
        onSave={(body) =>
          save.mutate(
            { id: editor === "new" ? undefined : editor!.id, body },
            {
              onSuccess: () => {
                setEditor(null);
                notifications.success("发布账号已保存", `“${body.name}”已可用于内容方案。`);
              },
              onError: (error) => notifications.error("保存发布账号失败", error),
            },
          )
        }
        saving={save.isPending}
        error={save.error}
      />
    </PageGrid>
  );
}
