import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Columns2, History, MessageSquareText, Plus } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  ChatEventType,
  ChatSessionStatus,
  type ChannelPublicationTemplate,
  type ChatArtifact,
  type ChatEvent,
  type ChatQuestionAnswer,
  type ChatSession,
} from "#platform/api/types.ts";
import {
  activateChannelTemplateVersion,
  listChannelTemplates,
} from "#platform/api/channel-templates.ts";
import {
  confirmChatArtifact,
  createChatSession,
  deleteChatSession,
  getChatSession,
  getChatbotProfile,
  listChatSessions,
  listChatTimeline,
  previewChatArtifact,
  selectChatArtifact,
  streamChatEvents,
  streamChatTurn,
} from "#platform/api/chatbots.ts";
import { listContentPackages } from "#platform/api/articles.ts";
import { useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import { AppDialog } from "#components/product/app-dialog.tsx";
import { ArtifactWorkspace, ChatbotSurface } from "#components/product/chatbot/chatbot-surface.tsx";
import { DeleteConfirmationPopover } from "#components/product/delete-confirmation-popover.tsx";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { FormField } from "#components/product/form-field.tsx";
import { notifications } from "#components/product/notifications.ts";
import { PageGrid } from "#components/product/page-grid.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { Pagination } from "#components/ui/pagination.tsx";
import { NativeSelect } from "#components/ui/select.tsx";
import { Tabs } from "#components/ui/tabs.tsx";

const PAGE_SIZE = 20;
const PROFILE_ID = "channel-template-authoring/weixin/article";

interface ChatTimelinePage {
  events: ChatEvent[];
  hasMore: boolean;
  nextBeforeSequence?: number;
}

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
  const templates = useQuery({
    queryKey: ["channel-templates", channel, publicationType, page],
    queryFn: () => listChannelTemplates(channel, publicationType, page, PAGE_SIZE),
  });
  const [editor, setEditor] = useState<ChannelPublicationTemplate | "new" | null>(null);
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
      {workspace && !profile?.layout ? (
        <p className="py-8 text-sm text-[var(--muted-strong)]">该渠道没有可配置的排版模板。</p>
      ) : (
        <EntityList
          title={`${channelDefinition?.name ?? channel} · ${profile?.name ?? publicationType}模板`}
          description="模板版本不可变；内容方案会固定具体版本，不会随激活版本静默变化。"
          compact
          summary={`共 ${templates.data?.total ?? 0} 个模板`}
          action={
            <Button variant="primary" onClick={() => setEditor("new")}>
              <Plus className="size-4" />
              制作模板
            </Button>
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
                meta={latest ? <Badge>最新 v{latest.version}</Badge> : undefined}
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
                <Button variant="ghost" onClick={() => setEditor(template)}>
                  继续优化
                </Button>
              </EntityRow>
            );
          })}
        </EntityList>
      )}
      <TemplateAuthoringDialog
        open={Boolean(editor)}
        value={editor}
        onOpenChange={(open) => !open && setEditor(null)}
        onSaved={async () => {
          await queryClient.invalidateQueries({ queryKey: ["channel-templates", channel] });
          await queryClient.invalidateQueries({ queryKey: ["workspace"] });
        }}
      />
    </PageGrid>
  );
}

function TemplateAuthoringDialog({
  open,
  value,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  value: ChannelPublicationTemplate | "new" | null;
  onOpenChange(open: boolean): void;
  onSaved(): Promise<void>;
}) {
  const queryClient = useQueryClient();
  const reduceMotion = useReducedMotion();
  const [sessionId, setSessionId] = useState<string>();
  const [liveText, setLiveText] = useState("");
  const [liveToolCalls, setLiveToolCalls] = useState<
    Array<{ id: string; callId?: string; name?: string; argumentsText: string }>
  >([]);
  const [generating, setGenerating] = useState(false);
  const [retryTurn, setRetryTurn] = useState<{
    clientTurnId: string;
    message?: string;
    answers?: ChatQuestionAnswer[];
  }>();
  const abortRef = useRef<AbortController | undefined>(undefined);
  const templateId = value && value !== "new" ? value.id : undefined;
  const profile = useQuery({
    queryKey: ["chatbot-profile", PROFILE_ID],
    queryFn: () => getChatbotProfile(PROFILE_ID),
    enabled: open,
  });
  const sessions = useQuery({
    queryKey: ["chat-sessions", PROFILE_ID, templateId],
    queryFn: () =>
      listChatSessions({
        profileId: PROFILE_ID,
        subjectKind: "channel-template",
        subjectId: templateId,
        page: 1,
        pageSize: 20,
      }),
    enabled: open,
  });
  const detail = useQuery({
    queryKey: ["chat-session", sessionId],
    queryFn: () => getChatSession(sessionId!),
    enabled: Boolean(open && sessionId),
    refetchInterval: (query) =>
      query.state.data?.session.status === ChatSessionStatus.Generating ? 1_000 : false,
  });
  const timeline = useQuery({
    queryKey: ["chat-timeline", sessionId],
    queryFn: () => listChatTimeline(sessionId!, { limit: 200 }),
    enabled: Boolean(open && sessionId),
  });
  const loadEarlier = useMutation({
    mutationFn: () =>
      listChatTimeline(sessionId!, {
        beforeSequence: timeline.data?.nextBeforeSequence,
        limit: 200,
      }),
    onSuccess: (page) => {
      queryClient.setQueryData<ChatTimelinePage>(["chat-timeline", sessionId], (current) => ({
        events: mergeEventPages(page.events, current?.events ?? []),
        hasMore: page.hasMore,
        nextBeforeSequence: page.nextBeforeSequence,
      }));
    },
    onError: (error) => notifications.error("加载更早消息失败", error),
  });
  const create = useMutation({
    mutationFn: (method: "history" | "consultation") =>
      createChatSession(PROFILE_ID, {
        method,
        ...(templateId ? { templateId } : {}),
      }),
    onSuccess: async ({ session }) => {
      setSessionId(session.id);
      await queryClient.invalidateQueries({ queryKey: ["chat-sessions", PROFILE_ID] });
    },
    onError: (error) => notifications.error("创建模板对话失败", error),
  });
  const remove = useMutation({
    mutationFn: deleteChatSession,
    onSuccess: async (_, deletedId) => {
      if (deletedId === sessionId) setSessionId(undefined);
      await queryClient.invalidateQueries({ queryKey: ["chat-sessions", PROFILE_ID] });
      notifications.success("制作草稿已删除");
    },
    onError: (error) => notifications.error("删除制作草稿失败", error),
  });

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      setSessionId(undefined);
      setLiveText("");
      setLiveToolCalls([]);
      setGenerating(false);
      setRetryTurn(undefined);
    }
  }, [open, value]);

  useEffect(() => {
    if (!open || !sessionId) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let lastSequence =
      queryClient.getQueryData<{ events: ChatEvent[] }>(["chat-timeline", sessionId])?.events.at(-1)
        ?.sequence ?? 0;
    const connect = async () => {
      try {
        await streamChatEvents(sessionId, {
          signal: controller.signal,
          afterSequence: lastSequence,
          lastEventId: lastSequence ? String(lastSequence) : undefined,
          onEvent: (event) => {
            lastSequence = Math.max(lastSequence, event.sequence);
            queryClient.setQueryData<ChatTimelinePage>(["chat-timeline", sessionId], (current) => ({
              events: mergeEvents(current?.events ?? [], event),
              hasMore: current?.hasMore ?? false,
              nextBeforeSequence: current?.nextBeforeSequence,
            }));
            if (
              event.type === ChatEventType.ArtifactProposed ||
              event.type === ChatEventType.ArtifactSelected ||
              event.type === ChatEventType.ArtifactPreviewed ||
              event.type === ChatEventType.ArtifactConfirmed ||
              event.type === ChatEventType.TurnInterrupted
            ) {
              void queryClient.invalidateQueries({ queryKey: ["chat-session", sessionId] });
            }
          },
        });
      } catch {
        if (controller.signal.aborted) return;
        attempt += 1;
        retry = setTimeout(() => void connect(), Math.min(1_000 * 2 ** attempt, 15_000));
      }
    };
    void connect();
    return () => {
      controller.abort();
      if (retry) clearTimeout(retry);
    };
  }, [open, queryClient, sessionId]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["chat-session", sessionId] }),
      queryClient.invalidateQueries({ queryKey: ["chat-timeline", sessionId] }),
      queryClient.invalidateQueries({ queryKey: ["chat-sessions", PROFILE_ID] }),
    ]);
  };
  const send = async (
    input: { message?: string; answers?: ChatQuestionAnswer[] },
    clientTurnId: string = crypto.randomUUID(),
  ) => {
    if (!sessionId || generating || detail.data?.session.status === ChatSessionStatus.Generating)
      return;
    const turn = { clientTurnId, ...input };
    const abort = new AbortController();
    abortRef.current = abort;
    setGenerating(true);
    setLiveText("");
    setLiveToolCalls([]);
    try {
      await streamChatTurn(sessionId, turn, {
        signal: abort.signal,
        onEvent: (event) => {
          if (event.type === "assistant.started") {
            setLiveToolCalls([]);
          } else if (event.type === "assistant.delta") {
            setLiveText((current) => current + event.delta);
          } else if (event.type === "tool.arguments_delta") {
            const id = `${event.turnId}:${event.callIndex}`;
            setLiveToolCalls((current) => {
              const existing = current.find((item) => item.id === id);
              return existing
                ? current.map((item) =>
                    item.id === id
                      ? {
                          ...item,
                          callId: event.callId ?? item.callId,
                          name: event.name ?? item.name,
                          argumentsText:
                            event.accumulatedArguments.length >= item.argumentsText.length
                              ? event.accumulatedArguments
                              : item.argumentsText,
                        }
                      : item,
                  )
                : [
                    ...current,
                    {
                      id,
                      callId: event.callId,
                      name: event.name,
                      argumentsText: event.accumulatedArguments,
                    },
                  ];
            });
          } else if (event.type === "event") {
            if (event.event.type === ChatEventType.AssistantMessage) setLiveText("");
            if (
              event.event.type === ChatEventType.Question ||
              event.event.type === ChatEventType.ArtifactProposed ||
              event.event.type === ChatEventType.TurnInterrupted
            ) {
              setLiveToolCalls([]);
            }
            if (event.event.type === ChatEventType.ToolStarted && event.event.tool?.callId) {
              setLiveToolCalls((current) =>
                current.filter((item) => item.callId !== event.event.tool!.callId),
              );
            }
            queryClient.setQueryData<ChatTimelinePage>(["chat-timeline", sessionId], (current) => ({
              events: mergeEvents(current?.events ?? [], event.event),
              hasMore: current?.hasMore ?? false,
              nextBeforeSequence: current?.nextBeforeSequence,
            }));
          } else if (event.type === "artifact") {
            setLiveToolCalls([]);
            queryClient.setQueryData<{ session: ChatSession; artifacts: ChatArtifact[] }>(
              ["chat-session", sessionId],
              (current) =>
                current
                  ? {
                      ...current,
                      artifacts: mergeArtifacts(current.artifacts, event.artifact),
                    }
                  : current,
            );
          } else if (event.type === "completed") {
            setGenerating(false);
            setLiveText("");
            setLiveToolCalls([]);
          }
        },
      });
      setRetryTurn(undefined);
      await refresh();
    } catch (error) {
      if (!abort.signal.aborted) {
        setRetryTurn(turn);
        notifications.error("ChatBot 回复失败", error);
        await refresh();
      }
    } finally {
      setGenerating(false);
      setLiveText("");
      setLiveToolCalls([]);
      abortRef.current = undefined;
    }
  };

  const session = detail.data?.session;
  const effectiveGenerating = generating || session?.status === ChatSessionStatus.Generating;
  const artifacts = detail.data?.artifacts ?? [];
  const currentArtifact =
    artifacts.find((artifact) => artifact.id === session?.currentArtifactId) ?? artifacts.at(-1);

  return (
    <AppDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && generating) {
          abortRef.current?.abort();
          notifications.info("当前回复已停止", "制作会话已保留，可以稍后继续。");
        }
        onOpenChange(next);
      }}
      title={value === "new" ? "制作微信图文模板" : `继续优化“${value?.name ?? "模板"}”`}
      description={session ? session.title : "选择一种方式开始；进入后可以自由对话和反复修改候选。"}
      size="wide"
      contentClassName={session ? "overflow-hidden p-0" : undefined}
    >
      {!sessionId ? (
        <motion.div
          initial={{ opacity: reduceMotion ? 1 : 0 }}
          animate={{ opacity: 1 }}
          className="grid gap-6"
        >
          {!profile.data?.ready && profile.data ? (
            <div className="border-y border-[var(--danger-border)] py-3 text-sm text-[var(--danger)]">
              缺少可用连接：{profile.data.missingCapabilities.join("、")}。请先到连接页面完成配置。
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <AuthoringMethod
              icon={<History className="size-5" />}
              title="参考公众号"
              description="提供公众号名称或代表文章，Agent 会研究历史排版并与你确认提取结果。"
              disabled={!profile.data?.ready || create.isPending}
              onClick={() => create.mutate("history")}
            />
            <AuthoringMethod
              icon={<MessageSquareText className="size-5" />}
              title="咨询排版风格"
              description="通过自由对话和动态选项确定信息密度、标题、配色和组件节奏。"
              disabled={!profile.data?.ready || create.isPending}
              onClick={() => create.mutate("consultation")}
            />
          </div>
          {sessions.data?.items.length ? (
            <section className="border-t border-[var(--border)] pt-4">
              <h3 className="text-sm font-semibold text-[var(--ink)]">继续制作</h3>
              <div className="mt-2 divide-y divide-[var(--border)] border-y border-[var(--border)]">
                {sessions.data.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex min-w-0 items-center gap-3 px-2 py-2.5 text-sm"
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
                      onClick={() => setSessionId(item.id)}
                    >
                      <span className="block truncate font-medium text-[var(--ink)]">
                        {item.title}
                      </span>
                      <span className="mt-0.5 block text-xs text-[var(--muted-strong)]">
                        {sessionStatus(item.status)} ·{" "}
                        {new Date(item.updatedAt).toLocaleString("zh-CN")}
                      </span>
                    </button>
                    <DeleteConfirmationPopover
                      name={item.title}
                      description="只删除这次制作对话，不影响已经确认保存的模板版本。"
                      onConfirm={() => remove.mutateAsync(item.id)}
                    />
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </motion.div>
      ) : session && timeline.data ? (
        <div className="relative">
          <Button
            variant="ghost"
            size="sm"
            className="absolute left-3 top-3 z-10 bg-[var(--surface)]"
            onClick={() => setSessionId(undefined)}
          >
            <ArrowLeft className="size-4" />
            会话列表
          </Button>
          <ChatbotSurface
            session={session}
            events={timeline.data.events}
            artifacts={artifacts}
            liveText={liveText}
            liveToolCalls={liveToolCalls}
            canLoadEarlier={timeline.data.hasMore}
            loadingEarlier={loadEarlier.isPending}
            generating={effectiveGenerating}
            onLoadEarlier={() => loadEarlier.mutate()}
            onSend={(input) => void send(input)}
            onStop={generating ? () => abortRef.current?.abort() : undefined}
            onRetry={
              retryTurn
                ? () => {
                    const { clientTurnId, ...input } = retryTurn;
                    void send(input, clientTurnId);
                  }
                : undefined
            }
            onSelectArtifact={(artifactId) => {
              void selectChatArtifact(session.id, artifactId).then(refresh);
            }}
            artifactWorkspace={
              currentArtifact ? (
                <TemplateArtifactPanel
                  session={session}
                  template={value === "new" ? undefined : (value ?? undefined)}
                  artifacts={artifacts}
                  artifact={currentArtifact}
                  onSelect={(artifactId) =>
                    void selectChatArtifact(session.id, artifactId).then(refresh)
                  }
                  onChanged={refresh}
                  onSaved={onSaved}
                />
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="grid min-h-72 place-items-center text-sm text-[var(--muted-strong)]">
          正在恢复对话
        </div>
      )}
    </AppDialog>
  );
}

function TemplateArtifactPanel({
  session,
  template,
  artifacts,
  artifact,
  onSelect,
  onChanged,
  onSaved,
}: {
  session: ChatSession;
  template?: ChannelPublicationTemplate;
  artifacts: ChatArtifact[];
  artifact: ChatArtifact;
  onSelect(id: string): void;
  onChanged(): Promise<void>;
  onSaved(): Promise<void>;
}) {
  const [contentPackageId, setContentPackageId] = useState(
    artifact.preview?.contentPackageId ?? "",
  );
  const [previewTab, setPreviewTab] = useState<"content" | "coverage">("content");
  const [comparing, setComparing] = useState(false);
  const [name, setName] = useState(template?.name ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const packages = useQuery({
    queryKey: ["content-packages", "chat-template-preview"],
    queryFn: () => listContentPackages(1, 100),
  });
  const preview = useMutation({
    mutationFn: () => previewChatArtifact(session.id, artifact.id, contentPackageId),
    onSuccess: async () => {
      await onChanged();
      notifications.success("双预览已生成");
    },
    onError: (error) => notifications.error("模板预览失败", error),
  });
  const confirm = useMutation({
    mutationFn: () =>
      confirmChatArtifact(session.id, artifact.id, {
        receipt: artifact.preview!.receipt,
        name: template?.name ?? name,
        description: description || undefined,
        templateId: template?.id,
        revision: template?.revision,
      }),
    onSuccess: async () => {
      await onChanged();
      await onSaved();
      notifications.success("模板版本已保存", "保存不会自动激活，可以继续对话优化。");
    },
    onError: (error) => notifications.error("保存模板版本失败", error),
  });
  const result = artifact.preview?.result as
    | {
        content?: { html?: string };
        coverage?: { html?: string };
        prompt?: string;
        hasDsl?: boolean;
      }
    | undefined;
  const html = result?.[previewTab]?.html;
  const previousArtifact = [...artifacts]
    .filter((item) => item.ordinal < artifact.ordinal)
    .sort((left, right) => right.ordinal - left.ordinal)[0];

  return (
    <ArtifactWorkspace artifacts={artifacts} currentArtifactId={artifact.id} onSelect={onSelect}>
      <div className="grid gap-4">
        <div className="grid gap-1 text-xs text-[var(--muted-strong)]">
          <div className="flex items-center justify-between gap-3">
            <span>
              {(result?.hasDsl ?? Boolean(artifact.payload.dsl))
                ? "固定 Prompt + DSL"
                : "固定 Prompt"}
            </span>
            {previousArtifact ? (
              <Button variant="ghost" size="sm" onClick={() => setComparing((value) => !value)}>
                <Columns2 className="size-4" />
                {comparing ? "收起对比" : `对比候选 ${previousArtifact.ordinal}`}
              </Button>
            ) : null}
          </div>
          <p className="line-clamp-3 leading-5">
            {typeof artifact.payload.designSummary === "string"
              ? artifact.payload.designSummary
              : ""}
          </p>
        </div>
        {comparing && previousArtifact ? (
          <div className="grid border-y border-[var(--border)] sm:grid-cols-2 sm:divide-x sm:divide-[var(--border)]">
            {[previousArtifact, artifact].map((item) => (
              <section key={item.id} className="min-w-0 px-3 py-3 first:pl-0 last:pr-0">
                <h4 className="text-xs font-semibold text-[var(--ink)]">候选 {item.ordinal}</h4>
                <p className="mt-1 text-xs leading-5 text-[var(--muted-strong)]">
                  {typeof item.payload.designSummary === "string" ? item.payload.designSummary : ""}
                </p>
                <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-5 text-[var(--muted-strong)]">
                  {typeof item.payload.prompt === "string" ? item.payload.prompt : ""}
                </pre>
              </section>
            ))}
          </div>
        ) : null}
        {!artifact.preview ? (
          <div className="grid gap-3 border-y border-[var(--border)] py-4">
            <FormField label="真实内容包" required helper="候选还会同时编译组件覆盖样稿。">
              <NativeSelect
                value={contentPackageId}
                onChange={(event) => setContentPackageId(event.target.value)}
              >
                <option value="">请选择内容包</option>
                {packages.data?.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.contentPackage.document.title}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <Button
              variant="primary"
              disabled={!contentPackageId}
              loading={preview.isPending}
              onClick={() => preview.mutate()}
            >
              生成双预览
            </Button>
          </div>
        ) : (
          <>
            <Tabs
              value={previewTab}
              onChange={setPreviewTab}
              items={[
                { value: "content", label: "真实内容" },
                { value: "coverage", label: "覆盖样稿" },
              ]}
            />
            {html ? (
              <iframe
                title={previewTab === "content" ? "真实内容模板预览" : "组件覆盖模板预览"}
                sandbox=""
                srcDoc={`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:16px">${html}</body></html>`}
                className="h-[360px] w-full border border-[var(--border)] bg-white"
              />
            ) : null}
            {artifact.status !== "confirmed" ? (
              <div className="grid gap-3 border-t border-[var(--border)] pt-4">
                {!template ? (
                  <FormField label="模板名称" required>
                    <Input value={name} onChange={(event) => setName(event.target.value)} />
                  </FormField>
                ) : null}
                <FormField label="说明">
                  <Input
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </FormField>
                <Button
                  variant="primary"
                  disabled={!template && !name.trim()}
                  loading={confirm.isPending}
                  onClick={() => confirm.mutate()}
                >
                  保存为模板版本
                </Button>
              </div>
            ) : (
              <div className="border-y border-[var(--border)] py-3 text-sm text-[var(--muted-strong)]">
                该候选已保存。你仍可在左侧继续提出修改，新结果会成为下一个候选。
              </div>
            )}
          </>
        )}
      </div>
    </ArtifactWorkspace>
  );
}

function AuthoringMethod({
  icon,
  title,
  description,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  disabled?: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className="group grid min-h-40 content-between rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 text-left transition-[border-color,background-color,transform] duration-[var(--motion-base)] hover:-translate-y-0.5 hover:border-[var(--ink)] hover:bg-[var(--surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] disabled:pointer-events-none disabled:opacity-50"
      onClick={onClick}
    >
      <span className="text-[var(--muted-strong)] transition-colors group-hover:text-[var(--ink)]">
        {icon}
      </span>
      <span>
        <strong className="block text-sm font-semibold text-[var(--ink)]">{title}</strong>
        <span className="mt-1.5 block text-xs leading-5 text-[var(--muted-strong)]">
          {description}
        </span>
      </span>
    </button>
  );
}

function mergeEvents(events: ChatEvent[], event: ChatEvent): ChatEvent[] {
  return [...events.filter((item) => item.id !== event.id), event].sort(
    (left, right) => left.sequence - right.sequence,
  );
}

function mergeEventPages(left: ChatEvent[], right: ChatEvent[]): ChatEvent[] {
  const events = new Map([...left, ...right].map((event) => [event.id, event]));
  return [...events.values()].sort((a, b) => a.sequence - b.sequence);
}

function mergeArtifacts(artifacts: ChatArtifact[], artifact: ChatArtifact): ChatArtifact[] {
  return [...artifacts.filter((item) => item.id !== artifact.id), artifact].sort(
    (left, right) => left.ordinal - right.ordinal,
  );
}

function sessionStatus(status: ChatSession["status"]): string {
  if (status === ChatSessionStatus.Completed) return "已保存，可继续优化";
  if (status === ChatSessionStatus.Interrupted) return "上次回复已中断";
  if (status === ChatSessionStatus.Generating) return "生成中";
  if (status === ChatSessionStatus.Incompatible) return "版本不可继续";
  return "制作中";
}
