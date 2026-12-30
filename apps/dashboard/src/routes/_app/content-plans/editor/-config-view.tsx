import { useNavigate } from "@tanstack/react-router";
import { BookOpen, CircleCheck, Fingerprint, Globe2, RadioTower, Settings2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  EmptySignalPolicy,
  type SaveContentPlanPayload,
  type WorkspaceSnapshot,
} from "#platform/api/types.ts";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { NativeSelect } from "#components/ui/select.tsx";
import { SwitchLabel } from "#components/ui/switch.tsx";
import { EmptyState } from "#components/product/empty-state.tsx";
import { FormField } from "#components/product/form-field.tsx";
import { cn } from "#lib/utils.ts";
import { FormError } from "#components/product/form-error.tsx";
import { PublicationDestinationPicker } from "#components/product/publication-destination-picker.tsx";
import { AssociationList } from "./-association-list.tsx";

const sections = [
  ["basic", "Agent 设置", "策略、模型与预算", Settings2],
  ["identity", "内容身份", "定位、受众和语气", Fingerprint],
  ["knowledge", "知识库", "长期参考材料", BookOpen],
  ["sources", "数据源", "订阅源与去重策略", Globe2],
  ["publishing", "发布账号", "多渠道发布目的地", RadioTower],
] as const;

export type SectionId = (typeof sections)[number][0];
export function ConfigView({
  section,
  onSectionChange,
  form,
  update,
  workspace,
  error,
}: {
  section: SectionId;
  onSectionChange(value: SectionId): void;
  form: SaveContentPlanPayload;
  update(value: SaveContentPlanPayload): void;
  workspace: WorkspaceSnapshot | undefined;
  error: unknown;
}) {
  const reduceMotion = useReducedMotion();
  const activeIndex = sections.findIndex(([id]) => id === section);
  return (
    <div className="grid min-h-0 gap-2 lg:h-full lg:grid-cols-[220px_minmax(0,1fr)] lg:overflow-hidden">
      <nav
        aria-label="内容方案配置模块"
        className="min-w-0 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2 lg:h-full"
      >
        <div className="flex gap-1 overflow-x-auto lg:grid lg:overflow-visible">
          {sections.map(([id, title, detail, Icon]) => {
            const complete = sectionComplete(id, form);
            return (
              <div key={id} className="min-w-[164px] lg:min-w-0">
                <button
                  type="button"
                  onClick={() => onSectionChange(id)}
                  className={cn(
                    "relative isolate flex w-full items-center gap-3 overflow-hidden rounded-[var(--radius-sm)] px-2.5 py-2 text-left transition-colors duration-[var(--motion-base)] ease-[var(--ease-standard)]",
                    section === id
                      ? "text-[var(--ink)]"
                      : "text-[var(--muted-strong)] hover:bg-[var(--surface-2)]",
                  )}
                >
                  {section === id ? (
                    <motion.span
                      layoutId="content-plan-section-active"
                      className="absolute inset-0 -z-10 rounded-[var(--radius-sm)] bg-[var(--surface-2)]"
                      transition={{
                        duration: reduceMotion ? 0 : 0.28,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                    />
                  ) : null}
                  <span className="relative z-10 grid size-6 shrink-0 place-items-center text-[var(--muted-strong)]">
                    <Icon className="size-4" />
                  </span>
                  <span className="relative z-10 min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <strong className="block truncate text-sm font-semibold">{title}</strong>
                      {complete ? (
                        <CircleCheck className="size-3.5 shrink-0 text-[var(--success)]" />
                      ) : null}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-[var(--muted)]">
                      {detail}
                    </span>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </nav>
      <div className="scrollbar-stable min-h-[560px] min-w-0 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] lg:h-full lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain">
        <div className="mx-auto w-full max-w-3xl px-5 py-5 sm:px-7 lg:py-6">
          <AnimatePresence initial={false} mode="wait" custom={activeIndex}>
            <motion.div
              key={section}
              initial={{
                opacity: 0,
                x: reduceMotion ? 0 : 18,
                clipPath: reduceMotion ? "none" : "inset(0 0 0 12px)",
              }}
              animate={{ opacity: 1, x: 0, clipPath: "inset(0 0 0 0)" }}
              exit={{
                opacity: 0,
                x: reduceMotion ? 0 : -12,
                clipPath: reduceMotion ? "none" : "inset(0 12px 0 0)",
              }}
              transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              <SectionHeader section={section} />
              <div className="mt-6">
                <SectionContent
                  section={section}
                  form={form}
                  update={update}
                  workspace={workspace}
                />
              </div>
              <FormError error={error} />
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function SectionHeader({ section }: { section: SectionId }) {
  const item = sections.find(([id]) => id === section)!;
  const descriptions: Record<SectionId, string> = {
    basic:
      "选择 ReAct 策略和原生 Tool Calling 模型；系统内置全部零配置采集引擎，外部增强连接自动按优先级路由并降级。",
    identity: "选择内容表达主体；身份只负责定位、受众、语气和边界。",
    knowledge: "选择已上传的长期参考材料，不会在运行时重新抓取。",
    sources:
      "按标签自动订阅或直接勾选独立数据源；定时任务启动前并发预采集、跨源去重，无新信号时可静默跳过。",
    publishing: "直接选择一个或多个账号；系统按渠道和发布类型启动独立 ReAct 会话。",
  };
  return (
    <header>
      <h3 className="text-base font-semibold">{item[1]}</h3>
      <p className="mt-1 text-sm text-[var(--muted-strong)]">{descriptions[section]}</p>
    </header>
  );
}

function SectionContent({
  section,
  form,
  update,
  workspace,
}: {
  section: SectionId;
  form: SaveContentPlanPayload;
  update(value: SaveContentPlanPayload): void;
  workspace: WorkspaceSnapshot | undefined;
}) {
  const navigate = useNavigate();
  if (!workspace) return <p className="text-sm text-[var(--muted)]">正在加载配置…</p>;
  const definitions = new Map(workspace.connectorDefinitions.map((item) => [item.id, item]));
  const connections = (capability: string) =>
    workspace.connections.filter(
      (connection) =>
        connection.enabled &&
        definitions.get(connection.connectorId)?.capabilities.includes(capability),
    );
  const enabledIdentities = workspace.identities.filter((item) => item.enabled);
  const enabledKnowledgeBases = workspace.knowledgeBases.filter((item) => item.enabled);
  const enabledSources = workspace.sources.filter((item) => item.enabled);
  if (section === "basic") {
    const agent = resolvedAgent(form);
    const selectedModelConnection = workspace.connections.find(
      (connection) => connection.id === agent.modelConnectionId,
    );
    const selectedModelSettings = selectedModelConnection?.settings ?? {};
    const selectedModelName =
      typeof selectedModelSettings.model === "string"
        ? selectedModelSettings.model
        : selectedModelConnection?.name;
    const selectedContextWindowTokens =
      typeof selectedModelSettings.contextWindowTokens === "number"
        ? selectedModelSettings.contextWindowTokens
        : undefined;
    const nativeToolCalling = selectedModelSettings.nativeToolCalling !== false;
    const streamingMode = selectedModelSettings.streamingMode === "buffered" ? "buffered" : "auto";
    const recommendedMaxTurns =
      typeof selectedModelSettings.recommendedMaxTurns === "number"
        ? selectedModelSettings.recommendedMaxTurns
        : undefined;
    const maxTurns = agent.budget?.maxTurns ?? 24;
    const modelConnectionHelper = selectedModelConnection
      ? [
          `当前模型：${selectedModelName ?? "未命名模型"}`,
          selectedContextWindowTokens
            ? `上下文窗口 ${selectedContextWindowTokens} tokens`
            : "未填写上下文窗口（默认按 64000 tokens 裁剪，可在连接设置中补充）",
          `原生 Tool Calling：${nativeToolCalling ? "已启用" : "未启用"}`,
          `流式模式：${streamingMode === "buffered" ? "缓冲（非流式）" : "自动（SSE）"}`,
          ...(recommendedMaxTurns !== undefined ? [`推荐最大轮次：${recommendedMaxTurns}`] : []),
        ].join(" · ")
      : "Agent 需要支持原生 Tool Calling 的对话模型；本地或自建服务请先测试连接，并建议在连接设置中填写真实上下文窗口。";
    const maxTurnsHelper =
      recommendedMaxTurns === undefined
        ? "默认 24，范围 1–100；最后一轮只用于提交当前最佳结果。模型较慢或上下文较小时，过多轮次更容易超时"
        : maxTurns === recommendedMaxTurns
          ? `默认 24，范围 1–100；当前模型推荐 ${recommendedMaxTurns} 轮（已与当前设置一致）。最后一轮只用于提交当前最佳结果。`
          : `默认 24，范围 1–100；当前模型推荐 ${recommendedMaxTurns} 轮（当前设置为 ${maxTurns} 轮，可参考调整）。最后一轮只用于提交当前最佳结果。模型较慢或上下文较小时，过多轮次更容易超时`;
    const toolConnections = workspace.connections.filter((connection) => {
      if (!connection.enabled) return false;
      const definition = definitions.get(connection.connectorId);
      if (definition?.builtIn) return false;
      const capabilities = definition?.capabilities ?? [];
      return capabilities.some((capability) =>
        [
          "source-search",
          "source-fetch",
          "source-feed",
          "browser-extension",
          "audio-transcribe",
        ].includes(capability),
      );
    });
    const connectionOption = (id: string) => {
      const connection = workspace.connections.find((candidate) => candidate.id === id);
      return connection
        ? {
            id,
            name: connection.name,
            detail: definitions.get(connection.connectorId)?.displayName ?? connection.connectorId,
          }
        : undefined;
    };
    return (
      <div className="grid gap-5 md:grid-cols-2">
        <FormField label="方案名称" required>
          <Input
            value={form.name}
            onChange={(event) => update({ ...form, name: event.target.value })}
            placeholder="例如：工程观察日报"
          />
        </FormField>
        <FormField label="生成模型" required helper={modelConnectionHelper}>
          <NativeSelect
            value={agent.modelConnectionId}
            onChange={(event) =>
              update({
                ...form,
                connections: { ...form.connections, chat: event.target.value },
                agent: { ...agent, modelConnectionId: event.target.value },
              })
            }
          >
            <option value="">请选择 Chat 连接</option>
            {connections("chat").map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        {selectedModelConnection && !nativeToolCalling ? (
          <p role="alert" className="text-xs leading-5 text-[var(--danger)] md:col-span-2">
            该模型连接未启用原生 Tool Calling，不能用于内容 Agent
            的内容生成与发布工具。请在连接设置中启用原生 Tool Calling 或改选其他模型。
          </p>
        ) : null}
        <FormField label="内容策略" required className="md:col-span-2">
          <NativeSelect
            value={agent.strategyId}
            onChange={(event) =>
              update({
                ...form,
                agent: {
                  ...agent,
                  strategyId: event.target.value as typeof agent.strategyId,
                },
              })
            }
          >
            {workspace.contentStrategies.map((strategy) => (
              <option key={strategy.id} value={strategy.id}>
                {strategy.name} · {strategy.description}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <section className="grid gap-3 border-t border-[var(--border)] pt-4 md:col-span-2">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h4 className="text-sm font-semibold">智能研究路由</h4>
              <p className="mt-1 text-xs leading-5 text-[var(--muted-strong)]">
                内置网页清洗、PDF/视频字幕提取、榜单和搜索开箱即用；你在「连接」里配置的博查、Tavily、Firecrawl、Jina、RSSHub、Whisper
                与浏览器扩展会自动参与路由和降级兜底，无需逐个授权。
              </p>
            </div>
            <SwitchLabel
              className="shrink-0 font-medium"
              checked={agent.allowAdHocSearch !== false}
              onCheckedChange={(checked) =>
                update({
                  ...form,
                  agent: { ...agent, allowAdHocSearch: checked },
                })
              }
              label="允许写稿时自主联网补证"
            />
          </div>
          {toolConnections.length > 0 ? (
            <details className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3">
              <summary className="cursor-pointer text-xs font-medium text-[var(--muted-strong)]">
                高级：指定本方案优先使用的外部引擎（可选，留空自动继承全站默认路由）
              </summary>
              <div className="mt-3">
                <AssociationList
                  items={agent.toolConnectionIds.flatMap((id) => {
                    const option = connectionOption(id);
                    return option ? [option] : [];
                  })}
                  available={toolConnections
                    .filter((item) => !agent.toolConnectionIds.includes(item.id))
                    .map((item) => connectionOption(item.id)!)}
                  empty="默认继承全站最优路由链"
                  addLabel="添加优先引擎"
                  onAdd={(id) =>
                    update({
                      ...form,
                      agent: { ...agent, toolConnectionIds: [...agent.toolConnectionIds, id] },
                    })
                  }
                  onRemove={(id) =>
                    update({
                      ...form,
                      agent: {
                        ...agent,
                        toolConnectionIds: agent.toolConnectionIds.filter((item) => item !== id),
                      },
                    })
                  }
                />
              </div>
            </details>
          ) : null}
        </section>
        <details className="border-t border-[var(--border)] pt-4 md:col-span-2">
          <summary className="cursor-pointer text-sm font-medium">运行预算</summary>
          <div className="mt-4 max-w-sm">
            <FormField label="最大 Agent 轮次" helper={maxTurnsHelper}>
              <Input
                type="number"
                min={1}
                max={100}
                value={maxTurns}
                onChange={(event) =>
                  update({
                    ...form,
                    agent: {
                      ...agent,
                      budget: { ...agent.budget, maxTurns: Number(event.target.value) },
                    },
                  })
                }
              />
            </FormField>
          </div>
        </details>
      </div>
    );
  }
  if (section === "identity") {
    if (!enabledIdentities.length)
      return (
        <EmptyState
          className="min-h-48 border-y border-[var(--border)]"
          title="还没有内容身份"
          description="先创建一个身份，定义内容的定位、受众、语气和表达边界。"
          action={
            <Button
              size="sm"
              onClick={() => void navigate({ to: "/identities", search: { page: 1 } })}
            >
              创建内容身份
            </Button>
          }
        />
      );
    const selected = workspace.identities.find((item) => item.id === form.identityId);
    return (
      <AssociationList
        items={
          selected
            ? [
                {
                  id: selected.id,
                  name: selected.name,
                  detail: `定位：${selected.positioning}　语气：${selected.tone}`,
                },
              ]
            : []
        }
        available={
          selected
            ? []
            : enabledIdentities.map((item) => ({
                id: item.id,
                name: item.name,
                detail: `定位：${item.positioning}　语气：${item.tone}`,
              }))
        }
        empty="还没有添加内容身份"
        addLabel="添加内容身份"
        onAdd={(id) => update({ ...form, identityId: id })}
        onRemove={() => update({ ...form, identityId: "" })}
      />
    );
  }
  if (section === "knowledge") {
    if (!enabledKnowledgeBases.length)
      return (
        <EmptyState
          className="min-h-48 border-y border-[var(--border)]"
          title="还没有知识库"
          description="知识库用于保存长期参考材料；这一步也可以暂时跳过。"
          action={
            <Button
              size="sm"
              onClick={() => void navigate({ to: "/knowledge", search: { page: 1 } })}
            >
              新建知识库
            </Button>
          }
        />
      );
    return (
      <AssociationList
        items={form.knowledgeBaseIds.flatMap((id) => {
          const item = workspace.knowledgeBases.find((candidate) => candidate.id === id);
          return item
            ? [{ id: item.id, name: item.name, detail: `${item.documents.length} 份参考文档` }]
            : [];
        })}
        available={enabledKnowledgeBases
          .filter((item) => !form.knowledgeBaseIds.includes(item.id))
          .map((item) => ({
            id: item.id,
            name: item.name,
            detail: `${item.documents.length} 份参考文档`,
          }))}
        empty="还没有添加知识库"
        addLabel="添加知识库"
        onAdd={(id) => update({ ...form, knowledgeBaseIds: [...form.knowledgeBaseIds, id] })}
        onRemove={(id) =>
          update({
            ...form,
            knowledgeBaseIds: form.knowledgeBaseIds.filter((item) => item !== id),
          })
        }
      />
    );
  }
  if (section === "sources") {
    const allTags = [...new Set(enabledSources.flatMap((item) => item.tags))].sort((a, b) =>
      a.localeCompare(b),
    );
    const selectedTags = form.sourceTags ?? [];
    const selectedIds = form.sourceIds ?? [];
    const toggleTag = (tag: string) => {
      const next = selectedTags.includes(tag)
        ? selectedTags.filter((t) => t !== tag)
        : [...selectedTags, tag];
      update({ ...form, sourceTags: next });
    };
    const matchedByTagsCount = enabledSources.filter(
      (item) => !selectedIds.includes(item.id) && item.tags.some((t) => selectedTags.includes(t)),
    ).length;

    if (!enabledSources.length) {
      return (
        <EmptyState
          className="min-h-48 border-y border-[var(--border)]"
          title="还没有数据源"
          description="前往「数据源」页一键导入行业预设包，或粘贴任意网址自动识别创建。"
          action={
            <Button
              size="sm"
              onClick={() => void navigate({ to: "/sources", search: { page: 1 } })}
            >
              配置数据源
            </Button>
          }
        />
      );
    }

    return (
      <div className="grid gap-6">
        {allTags.length > 0 ? (
          <section className="grid gap-2">
            <div>
              <h4 className="text-sm font-semibold">按标签动态订阅</h4>
              <p className="mt-1 text-xs text-[var(--muted-strong)]">
                选中标签后，未来新增并打上该标签的数据源会自动纳入本方案
                {matchedByTagsCount > 0 ? `（当前额外匹配 ${matchedByTagsCount} 个源）` : ""}。
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {allTags.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={cn(
                      "rounded-[var(--radius-sm)] border px-2.5 py-1 text-xs font-medium transition-colors",
                      active
                        ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                        : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted-strong)] hover:text-[var(--ink)]",
                    )}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        <section className="grid gap-2">
          <div>
            <h4 className="text-sm font-semibold">指定数据源</h4>
            <p className="mt-1 text-xs text-[var(--muted-strong)]">
              直接绑定具体数据源；可与上方标签订阅叠加使用，运行时自动去重。
            </p>
          </div>
          <AssociationList
            items={selectedIds.flatMap((id) => {
              const item = workspace.sources.find((candidate) => candidate.id === id);
              return item
                ? [
                    {
                      id: item.id,
                      name: item.name,
                      detail: `${item.kind}${item.tags.length ? ` · ${item.tags.map((t) => `#${t}`).join(" ")}` : ""}`,
                    },
                  ]
                : [];
            })}
            available={enabledSources
              .filter((item) => !selectedIds.includes(item.id))
              .map((item) => ({
                id: item.id,
                name: item.name,
                detail: `${item.kind}${item.tags.length ? ` · ${item.tags.map((t) => `#${t}`).join(" ")}` : ""}`,
              }))}
            empty="还没有直接指定数据源"
            addLabel="添加数据源"
            onAdd={(id) => update({ ...form, sourceIds: [...selectedIds, id] })}
            onRemove={(id) =>
              update({
                ...form,
                sourceIds: selectedIds.filter((item) => item !== id),
              })
            }
          />
        </section>

        <section className="border-t border-[var(--border)] pt-4">
          <FormField
            label="定时无新信号策略"
            helper="当所有绑定的数据源去重后没有新增高价值信号时如何处理（指定主题手动跑不受此限制）"
          >
            <NativeSelect
              value={form.emptySignalPolicy ?? EmptySignalPolicy.Skip}
              onChange={(event) =>
                update({
                  ...form,
                  emptySignalPolicy: event.target.value as EmptySignalPolicy,
                })
              }
            >
              <option value={EmptySignalPolicy.Skip}>
                静默跳过本次定时任务（省 Token，不发水文）
              </option>
              <option value={EmptySignalPolicy.Force}>仍强制进入 Agent 联网检索并产出内容</option>
            </NativeSelect>
          </FormField>
        </section>
      </div>
    );
  }
  if (section === "publishing") {
    return (
      <div className="grid gap-4">
        <PublicationDestinationPicker
          accounts={workspace.channelAccounts}
          channels={workspace.channelDefinitions}
          profiles={workspace.publicationTypeProfiles}
          templates={workspace.channelTemplates}
          writingStyles={workspace.writingStyles}
          value={form.publishing.destinations}
          onChange={(destinations) => update({ ...form, publishing: { destinations } })}
        />
        {!form.publishing.destinations.length ? (
          <p className="text-sm text-[var(--muted-strong)]">
            未选择发布账号：运行后仅生成可发布内容包，不经过额外审核门禁。
          </p>
        ) : (
          <p className="text-xs leading-5 text-[var(--muted-strong)]">
            每个账号与发布类型会独立格式化、上传和发布；单个失败不会中断其他目的地。
          </p>
        )}
      </div>
    );
  }
  return null;
}

function sectionComplete(section: SectionId, form: SaveContentPlanPayload): boolean {
  if (section === "basic") return Boolean(form.name.trim() && form.agent?.modelConnectionId);
  if (section === "identity") return Boolean(form.identityId);
  if (section === "publishing") return true;
  return true;
}

function resolvedAgent(form: SaveContentPlanPayload): NonNullable<SaveContentPlanPayload["agent"]> {
  return (
    form.agent ?? {
      modelConnectionId: form.connections.chat ?? "",
      strategyId: "daily-brief",
      toolConnectionIds: [],
      allowAdHocSearch: true,
    }
  );
}

export function capabilityConnections(workspace: WorkspaceSnapshot, capability: string) {
  const definitions = new Map(workspace.connectorDefinitions.map((item) => [item.id, item]));
  return workspace.connections.filter(
    (connection) =>
      connection.enabled &&
      definitions.get(connection.connectorId)?.capabilities.includes(capability),
  );
}
