import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { AlertCircle, ArrowLeft, ArrowRight, Check } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { ChatSessionStatus, type ChatSession } from "#platform/api/types.ts";
import {
  activateChannelTemplateVersion,
  listChannelTemplates,
} from "#platform/api/channel-templates.ts";
import {
  createChatSession,
  deleteChatSession,
  getChatbotProfile,
  listChatSessions,
  selectChatArtifact,
} from "#platform/api/chatbots.ts";
import { useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import { ChatbotSurface } from "#components/product/chatbot/chatbot-surface.tsx";
import { useChatSessionController } from "#components/product/chatbot/use-chat-session-controller.ts";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { notifications } from "#components/product/notifications.ts";
import { PageGrid } from "#components/product/page-grid.tsx";
import { formatErrorMessage } from "#platform/api/errors.ts";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Pagination } from "#components/ui/pagination.tsx";
import { Tabs } from "#components/ui/tabs.tsx";
import {
  TemplateArtifactPanel,
  TemplateAssetUpload,
  TemplateAuthoringMenu,
  TemplateCandidateEmptyState,
} from "./-template-artifact-panel.tsx";

const PAGE_SIZE = 20;
const PROFILE_ID = "channel-template-authoring/weixin/article";
const CAPABILITY_LABELS: Record<string, string> = {
  chat: "对话模型",
  "source-search": "搜索连接",
  "source-fetch": "网页抓取",
  "source-feed": "榜单/订阅",
  "audio-transcribe": "音频转写",
  "browser-extension": "浏览器扩展",
  image: "图片生成",
  "image-generation": "图片生成",
};

export function ChannelTemplatesPage({
  channel,
  publicationType,
  page,
  onPageChange,
  onPublicationTypeChange,
}: {
  channel: string;
  publicationType: string;
  page: number;
  onPageChange(page: number): void;
  onPublicationTypeChange(publicationType: string): void;
}) {
  const { data: workspace } = useWorkspaceSnapshot({ live: false });
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const templates = useQuery({
    queryKey: ["channel-templates", channel, publicationType, page],
    queryFn: () => listChannelTemplates(channel, publicationType, page, PAGE_SIZE),
  });
  const chatbotProfile = useQuery({
    queryKey: ["chatbot-profile", PROFILE_ID],
    queryFn: () => getChatbotProfile(PROFILE_ID),
  });
  const sessions = useQuery({
    queryKey: ["chat-sessions", PROFILE_ID, "recent"],
    queryFn: () =>
      listChatSessions({
        profileId: PROFILE_ID,
        subjectKind: "channel-template",
        page: 1,
        pageSize: 20,
      }),
  });
  const profile = workspace?.publicationTypeProfiles.find(
    (item) => item.channel === channel && item.type === publicationType,
  );
  const channelDefinition = workspace?.channelDefinitions.find((item) => item.id === channel);
  const profiles = (workspace?.publicationTypeProfiles ?? []).filter(
    (item) => item.channel === channel && item.layout,
  );
  const activate = useMutation({
    mutationFn: (input: { templateId: string; versionId: string; revision: number }) =>
      activateChannelTemplateVersion(input.templateId, input.versionId, input.revision),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["channel-templates", channel] });
      await queryClient.invalidateQueries({ queryKey: ["workspace"] });
      notifications.success("模板版本已激活", "账号选择激活版本时会使用该版本。");
    },
    onError: (error) => notifications.error("激活模板失败", error),
  });
  const openSession = (sessionId: string) =>
    navigate({
      to: "/publishing/templates/sessions/$sessionId",
      params: { sessionId },
      search: { channel, publicationType, page },
    });
  const create = useMutation({
    mutationFn: (input: { method: "history" | "consultation"; templateId?: string }) =>
      createChatSession(PROFILE_ID, {
        method: input.method,
        ...(input.templateId ? { templateId: input.templateId } : {}),
      }),
    onSuccess: async ({ session }) => {
      await queryClient.invalidateQueries({ queryKey: ["chat-sessions", PROFILE_ID] });
      await openSession(session.id);
    },
    onError: (error) => notifications.error("创建模板对话失败", error),
  });
  const remove = useMutation({
    mutationFn: deleteChatSession,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["chat-sessions", PROFILE_ID] });
      notifications.success("制作会话已删除");
    },
    onError: (error) => notifications.error("删除制作会话失败", error),
  });

  return (
    <PageGrid>
      {profiles.length > 1 ? (
        <Tabs
          value={publicationType}
          onChange={onPublicationTypeChange}
          items={profiles.map((item) => ({ value: item.type, label: item.name }))}
          className="justify-self-start"
        />
      ) : null}
      {chatbotProfile.data && !chatbotProfile.data.ready ? (
        <section
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3.5"
        >
          <div className="flex min-w-0 items-start gap-3">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" aria-hidden />
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-semibold text-[var(--ink)]">
                配置所需连接后即可开始制作模板
              </p>
              <p className="text-xs leading-5 text-[var(--muted-strong)]">
                当前还缺少：
                {chatbotProfile.data.missingCapabilities
                  .map((capability) => CAPABILITY_LABELS[capability] ?? capability)
                  .join("、")}
                。完成配置后，“制作模板”按钮将自动可用。
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void navigate({ to: "/connections", search: { page: 1 } })}
          >
            前往连接配置
            <ArrowRight className="size-3.5" />
          </Button>
        </section>
      ) : null}
      {workspace && !profile?.layout ? (
        <p className="py-8 text-sm text-[var(--muted-strong)]">该渠道没有可配置的排版模板。</p>
      ) : (
        <EntityList
          title={`${channelDefinition?.name ?? channel} · ${profile?.name ?? publicationType}排版模板`}
          description="模板版本不可变；账号和内容方案可默认跟随激活版本，也可按需锁定具体版本。"
          compact
          summary={`共 ${templates.data?.total ?? 0} 个模板`}
          action={
            <TemplateAuthoringMenu
              disabled={!chatbotProfile.data?.ready || create.isPending}
              onSelect={(method) => create.mutate({ method })}
            />
          }
          empty={!templates.data?.items.length}
          emptyTitle="还没有渠道模板"
          emptyDescription="通过多轮对话研究历史排版或咨询风格，再预览并保存模板。"
          pagination={
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={templates.data?.total ?? 0}
              onChange={onPageChange}
            />
          }
        >
          {templates.data?.items.map((template) => {
            const active = template.versions.find(
              (version) => version.id === template.activeVersionId,
            );
            const latest = template.versions.at(-1);
            return (
              <EntityRow
                key={template.id}
                title={template.name}
                description={`${template.versions.length} 个不可变版本 · ${active ? `已激活 v${active.version}` : "尚未激活"}`}
                status={template.enabled ? "ready" : "disabled"}
                meta={
                  latest ? (
                    <div className="flex items-center gap-1.5">
                      <Badge
                        tone={
                          templateOutputMode(latest.artifact) === "prompt_with_dsl"
                            ? "accent"
                            : "info"
                        }
                      >
                        {templateOutputMode(latest.artifact) === "prompt_with_dsl"
                          ? "固定 DSL"
                          : "动态 HTML"}
                      </Badge>
                      <Badge>最新 v{latest.version}</Badge>
                    </div>
                  ) : undefined
                }
              >
                {latest && latest.id !== template.activeVersionId ? (
                  <Button
                    variant="ghost"
                    loading={activate.isPending}
                    onClick={() =>
                      activate.mutate({
                        templateId: template.id,
                        versionId: latest.id,
                        revision: template.revision,
                      })
                    }
                  >
                    <Check className="size-4" />
                    激活 v{latest.version}
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  loading={create.isPending && create.variables?.templateId === template.id}
                  onClick={() => create.mutate({ method: "consultation", templateId: template.id })}
                >
                  继续优化
                </Button>
              </EntityRow>
            );
          })}
        </EntityList>
      )}
      <EntityList
        title="制作会话"
        description="打开进行中或历史会话会进入独立制作页面，对话和预览互不挤占。"
        compact
        summary={`最近 ${sessions.data?.items.length ?? 0} 个会话`}
        empty={!sessions.data?.items.length}
        emptyTitle="还没有制作会话"
        emptyDescription="从“制作模板”选择参考公众号或风格咨询后，会话会保留在这里。"
      >
        {sessions.data?.items.map((item) => {
          const template = workspace?.channelTemplates.find(
            (candidate) => candidate.id === item.subject.id,
          );
          return (
            <EntityRow
              key={item.id}
              title={template ? `${template.name} · ${item.title}` : item.title}
              description={`${sessionStatus(item.status)} · ${new Date(item.updatedAt).toLocaleString("zh-CN")}`}
              status={item.status === ChatSessionStatus.Incompatible ? "warning" : "ready"}
              meta={item.currentArtifactId ? <Badge>已有候选</Badge> : undefined}
              onOpen={() => void openSession(item.id)}
              onDelete={() => remove.mutateAsync(item.id)}
              deleteDescription="只删除这次制作对话，不影响已经确认保存的模板版本。"
            >
              <Button variant="ghost" onClick={() => void openSession(item.id)}>
                打开
              </Button>
            </EntityRow>
          );
        })}
      </EntityList>
    </PageGrid>
  );
}

export function ChannelTemplateAuthoringPage({
  sessionId,
  channel,
  publicationType,
  onBack,
}: {
  sessionId: string;
  channel: string;
  publicationType: string;
  onBack(): void;
}) {
  const queryClient = useQueryClient();
  const reduceMotion = useReducedMotion();
  const { data: workspace } = useWorkspaceSnapshot({ live: false });
  const controller = useChatSessionController({
    sessionId,
    enabled: true,
    profileId: PROFILE_ID,
    reducedMotion: Boolean(reduceMotion),
  });
  const { timeline, loadEarlier, session, artifacts, currentArtifact } = controller;
  const template = workspace?.channelTemplates.find((item) => item.id === session?.subject.id);
  const resolvedChannel =
    typeof session?.context.channel === "string" ? session.context.channel : channel;
  const resolvedPublicationType =
    typeof session?.context.publicationType === "string"
      ? session.context.publicationType
      : publicationType;
  const onSaved = async () => {
    await queryClient.invalidateQueries({ queryKey: ["channel-templates", resolvedChannel] });
    await queryClient.invalidateQueries({ queryKey: ["workspace"] });
  };

  if (controller.detail.error || timeline.error) {
    return (
      <section className="grid min-h-80 place-items-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
        <div>
          <p className="text-sm font-semibold text-[var(--ink)]">无法打开模板制作会话</p>
          <p className="mt-1 max-w-[60ch] text-sm text-[var(--muted-strong)]">
            {formatErrorMessage(controller.detail.error ?? timeline.error)}
          </p>
          <Button variant="secondary" className="mt-4" onClick={onBack}>
            <ArrowLeft className="size-4" />
            返回模板列表
          </Button>
        </div>
      </section>
    );
  }

  if (!session || !timeline.data) {
    return (
      <div className="grid min-h-[520px] place-items-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] text-sm text-[var(--muted-strong)]">
        正在恢复制作会话
      </div>
    );
  }

  return (
    <section className="grid h-[calc(100dvh-8.75rem)] min-h-[520px] grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
      <div className="flex min-w-0 items-center justify-between gap-3 border-b border-[var(--border)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="size-4" />
            返回模板列表
          </Button>
          <span className="hidden h-4 w-px bg-[var(--border)] sm:block" aria-hidden />
          <p className="hidden min-w-0 truncate text-sm font-medium text-[var(--ink)] sm:block">
            {template?.name ? `${template.name} · ${session.title}` : session.title}
          </p>
        </div>
        <Badge tone={controller.generating ? "info" : "neutral"}>
          {controller.generating ? "正在生成" : sessionStatus(session.status)}
        </Badge>
      </div>
      <div className="min-h-0">
        <ChatbotSurface
          session={session}
          events={timeline.data.events}
          artifacts={artifacts}
          className="h-full"
          viewModel={{ turn: controller.turnState, generating: controller.generating }}
          canLoadEarlier={timeline.data.hasMore}
          loadingEarlier={loadEarlier.isPending}
          onLoadEarlier={() => loadEarlier.mutate()}
          onSend={(input) => void controller.send(input)}
          onStop={controller.generating ? controller.stop : undefined}
          onRetry={controller.retry ? () => void controller.retry?.() : undefined}
          onSelectArtifact={(artifactId) => {
            void selectChatArtifact(session.id, artifactId).then(controller.refresh);
          }}
          composerTools={
            <TemplateAssetUpload
              channel={resolvedChannel}
              publicationType={resolvedPublicationType}
              disabled={controller.generating}
              onUploaded={(asset) =>
                controller.send({
                  message: [
                    "我上传了一个固定模板图片资源。请结合当前要求将它用于下一版固定 DSL 候选。",
                    "如果尚未确认固定 DSL 模式，请先实际询问是否切换；不要把资源字节写入候选。",
                    `资源元数据（可直接写入 DSL assets）：${JSON.stringify(asset)}`,
                  ].join("\n"),
                })
              }
            />
          }
          artifactWorkspace={
            currentArtifact ? (
              <TemplateArtifactPanel
                key={currentArtifact.id}
                session={session}
                template={template}
                artifacts={artifacts}
                artifact={currentArtifact}
                onSelect={(artifactId) =>
                  void selectChatArtifact(session.id, artifactId).then(controller.refresh)
                }
                onChanged={controller.refresh}
                onArtifactUpdated={controller.cacheArtifact}
                onSaved={onSaved}
              />
            ) : (
              <TemplateCandidateEmptyState />
            )
          }
        />
      </div>
    </section>
  );
}

function templateOutputMode(value: unknown): "prompt_only" | "prompt_with_dsl" {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return (value as { outputMode?: string }).outputMode === "prompt_with_dsl"
      ? "prompt_with_dsl"
      : "prompt_only";
  }
  return "prompt_only";
}

function sessionStatus(status: ChatSession["status"]): string {
  if (status === ChatSessionStatus.Completed) return "已保存，可继续优化";
  if (status === ChatSessionStatus.Incompatible) return "版本不可继续";
  if (status === ChatSessionStatus.Archived) return "已归档";
  return "制作中";
}
