import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createConnection,
  deleteConnection,
  issueExtensionPairTicket,
  listConnections,
  testConnection,
  updateConnection,
} from "#platform/api/connections.ts";
import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FlaskConical,
  Link2,
  Plus,
  Search,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { NativeSelect } from "#components/ui/select.tsx";
import { SwitchLabel } from "#components/ui/switch.tsx";
import { Textarea } from "#components/ui/textarea.tsx";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { BecomeOpcSubscriptionCard } from "#components/product/becomeopc-subscription-card.tsx";
import {
  TWITTER_API_IO_APP_REFERRAL_URL,
  TWITTER_API_IO_BENEFITS,
  TwitterApiSponsorBadge,
  TwitterApiSponsorCard,
} from "#components/product/twitterapi-sponsor.tsx";
import { FormField } from "#components/product/form-field.tsx";
import { notifications } from "#components/product/notifications.ts";
import { Badge } from "#components/ui/badge.tsx";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { describeError, FormError } from "#components/product/form-error.tsx";
import { PageGrid } from "#components/product/page-grid.tsx";
import { Pagination } from "#components/ui/pagination.tsx";
import { suggestConnectionName } from "./-connection-naming.ts";
export { suggestConnectionName } from "./-connection-naming.ts";
import {
  EGO_BROWSER_OFFICIAL_URL,
  EXTENSION_CHROME_STORE_URL,
  EXTENSION_DIRECT_ZIP_URL,
  formatQuickPairCode,
  pairCompanionExtension,
  pingCompanionExtension,
  type ExtensionBridgeStatus,
} from "#platform/extension-bridge.ts";
import { MODEL_PROVIDER_PRESETS } from "#platform/model-presets.ts";
import { cn } from "#lib/utils.ts";
import { ConnectorCategory } from "#platform/api/types.ts";
import type {
  Connection,
  ConnectorDefinition,
  JsonValue,
  SaveConnectionPayload,
} from "#platform/api/types.ts";

export type ConnectionCategoryTab =
  | "all"
  | typeof ConnectorCategory.Model
  | typeof ConnectorCategory.Source
  | typeof ConnectorCategory.Notification
  | typeof ConnectorCategory.Delivery;

const CONNECTION_CATEGORY_TABS: Array<{
  id: ConnectionCategoryTab;
  label: string;
  description: string;
}> = [
  { id: "all", label: "全部", description: "查看全部外部能力连接。" },
  {
    id: ConnectorCategory.Model,
    label: "模型与生成",
    description: "对话、向量检索与图片生成模型连接。",
  },
  {
    id: ConnectorCategory.Source,
    label: "信息来源增强",
    description:
      "配置需要 API Key 或自建地址的增强引擎（博查/Tavily/Firecrawl/Jina/RSSHub/Whisper）；零配置内置采集能力无需建连接，已自动就绪。",
  },
  {
    id: ConnectorCategory.Notification,
    label: "通知推送",
    description: "任务完成或需要关注时的外部提醒。",
  },
  {
    id: ConnectorCategory.Delivery,
    label: "发布扩展与网关",
    description: "共享发布网关与扩展底座；单平台发布账号仍在「发布账号」中管理。",
  },
];

export function parseConnectionCategoryTab(value: unknown): ConnectionCategoryTab {
  if (
    value === ConnectorCategory.Model ||
    value === ConnectorCategory.Source ||
    value === ConnectorCategory.Notification ||
    value === ConnectorCategory.Delivery
  ) {
    return value;
  }
  return "all";
}

export const connectionsKey = () => ["connections"] as const;
const PAGE_SIZE = 20;

export function useConnections(page = 1, category: ConnectionCategoryTab = "all") {
  return useQuery({
    queryKey: [...connectionsKey(), category, page] as const,
    queryFn: () => listConnections(page, PAGE_SIZE, category),
  });
}

export function useDeleteConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteConnection(id),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: connectionsKey() }),
        qc.invalidateQueries({ queryKey: ["workspace"] }),
      ]),
  });
}

export function useSaveConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: SaveConnectionPayload }) =>
      id ? updateConnection(id, body) : createConnection(body),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: connectionsKey() }),
        qc.invalidateQueries({ queryKey: ["workspace"] }),
      ]),
  });
}

export function useTestConnection() {
  return useMutation({ mutationFn: (body: SaveConnectionPayload) => testConnection(body) });
}

type Editor = { definition: ConnectorDefinition; connection?: Connection; suggestedName?: string };

export function ConnectionsPage({
  page,
  category = "all",
  onPageChange,
  onCategoryChange,
}: {
  page: number;
  category?: ConnectionCategoryTab;
  onPageChange(page: number): void;
  onCategoryChange?(category: ConnectionCategoryTab): void;
}) {
  const { data } = useConnections(page, category);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [choose, setChoose] = useState(false);
  const [pickerCategory, setPickerCategory] = useState<ConnectionCategoryTab>(category);
  const [pickerQuery, setPickerQuery] = useState("");
  const [extBridge, setExtBridge] = useState<ExtensionBridgeStatus | null>(null);
  const [pairBusy, setPairBusy] = useState(false);
  const [quickPairCode, setQuickPairCode] = useState<string | null>(null);
  const [copiedPairCode, setCopiedPairCode] = useState(false);
  const qc = useQueryClient();
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (category === ConnectorCategory.Delivery || category === "all") {
      void pingCompanionExtension().then(setExtBridge);
    }
  }, [category]);

  const handleOneClickPairExtension = async () => {
    setPairBusy(true);
    try {
      const ticketRes = await issueExtensionPairTicket();
      const origin = window.location.origin;
      const code = formatQuickPairCode(origin, ticketRes.ticket);
      setQuickPairCode(code);
      const liveBridge = extBridge?.detected ? extBridge : await pingCompanionExtension(500);
      if (liveBridge?.detected) {
        const bridgeRes = await pairCompanionExtension(origin, ticketRes.ticket);
        if (bridgeRes.ok) {
          notifications.success(
            "浏览器扩展一键配对成功",
            bridgeRes.message ?? `已自动连接到节点「${ticketRes.nodeName}」`,
          );
          await qc.invalidateQueries({ queryKey: connectionsKey() });
          void pingCompanionExtension().then(setExtBridge);
          return;
        }
        notifications.info(
          "已生成 60 秒配对码",
          bridgeRes.error ?? "请复制下方配对码粘贴到扩展「设置」页完成连接。",
        );
        return;
      }
      await qc.invalidateQueries({ queryKey: connectionsKey() });
      notifications.success(
        "已生成 60 秒配对码",
        "复制下方配对码粘贴到浏览器扩展「设置 → 60 秒配对码快速连接」即可立即连接。",
      );
    } catch (error) {
      notifications.error("扩展一键配对失败", error);
    } finally {
      setPairBusy(false);
    }
  };
  const remove = useDeleteConnection();
  const definitions = data?.definitions ?? [];
  const connections = data?.items ?? [];
  const countsByCategory = data?.countsByCategory ?? {};
  const totalAll = data?.totalAll ?? data?.total ?? 0;
  const executorByConnectionId = useMemo(
    () => new Map((data?.executorStatuses ?? []).map((item) => [item.connectionId, item])),
    [data?.executorStatuses],
  );
  const byId = useMemo(() => new Map(definitions.map((item) => [item.id, item])), [definitions]);
  const twitterDefinition = byId.get("twitter");
  const activeTab =
    CONNECTION_CATEGORY_TABS.find((tab) => tab.id === category) ?? CONNECTION_CATEGORY_TABS[0]!;

  const filteredDefinitions = useMemo(() => {
    const query = pickerQuery.trim().toLowerCase();
    return definitions.filter((definition) => {
      if (pickerCategory !== "all" && definition.category !== pickerCategory) return false;
      if (!query) return true;
      return (
        definition.displayName.toLowerCase().includes(query) ||
        definition.description.toLowerCase().includes(query) ||
        definition.id.toLowerCase().includes(query) ||
        definition.capabilities.some((cap) => cap.toLowerCase().includes(query)) ||
        (definition.group?.toLowerCase().includes(query) ?? false)
      );
    });
  }, [definitions, pickerCategory, pickerQuery]);

  const groupedDefinitions = useMemo(() => {
    const groups = new Map<string, ConnectorDefinition[]>();
    for (const definition of filteredDefinitions) {
      const label =
        definition.group ??
        CONNECTION_CATEGORY_TABS.find((tab) => tab.id === definition.category)?.label ??
        "其他";
      const list = groups.get(label) ?? [];
      list.push(definition);
      groups.set(label, list);
    }
    return [...groups.entries()];
  }, [filteredDefinitions]);

  const openChooseDialog = () => {
    setPickerCategory(category);
    setPickerQuery("");
    setChoose(true);
  };

  return (
    <PageGrid>
      <BecomeOpcSubscriptionCard />
      <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        <div
          role="tablist"
          aria-label="连接器分类"
          className="flex min-h-11 items-stretch gap-1 overflow-x-auto px-3 sm:px-4"
        >
          {CONNECTION_CATEGORY_TABS.map((tab) => {
            const active = tab.id === category;
            const count = tab.id === "all" ? totalAll : (countsByCategory[tab.id] ?? 0);
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={cn(
                  "relative flex shrink-0 items-center gap-1.5 px-3 text-sm font-medium text-[var(--muted)] transition-colors duration-[var(--motion-fast)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus)]",
                  active && "text-[var(--ink)]",
                )}
                onClick={() => onCategoryChange?.(tab.id)}
              >
                <span>{tab.label}</span>
                <span className="text-[11px] font-normal text-[var(--muted)]">{count}</span>
                {active ? (
                  <motion.span
                    layoutId="connections-category-indicator"
                    aria-hidden
                    className="absolute inset-x-3 bottom-0 h-px bg-[var(--ink)]"
                    transition={{
                      duration: reduceMotion ? 0 : 0.22,
                      ease: [0.16, 1, 0.3, 1],
                    }}
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
      {category === ConnectorCategory.Source ? (
        <TwitterApiSponsorCard
          onConfigure={
            twitterDefinition
              ? () =>
                  setEditor({
                    definition: twitterDefinition,
                    suggestedName: suggestConnectionName(
                      twitterDefinition.displayName,
                      connections.map((connection) => connection.name),
                    ),
                  })
              : undefined
          }
        />
      ) : null}
      {category === ConnectorCategory.Delivery ? (
        <section className="grid gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--ink)]">
                TrendPublish Companion 浏览器扩展 · 零令牌一键配对
              </h3>
              <p className="mt-0.5 text-xs leading-5 text-[var(--muted-strong)]">
                {extBridge?.detected
                  ? `已检测到浏览器扩展 v${extBridge.version}${extBridge.connected && extBridge.nodeName ? `（当前在线：${extBridge.nodeName}）` : ""}，点击下方按钮即可免填令牌自动配对。`
                  : "安装官方扩展后即可免 API 同步知乎、掘金、小红书、B 站、抖音、公众号网页版等 20 个平台草稿箱；推荐配合 Ego 浏览器隔离多账号。"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                loading={pairBusy}
                onClick={() => void handleOneClickPairExtension()}
              >
                {!pairBusy && <Link2 className="size-3.5" />}
                {extBridge?.detected ? "一键配对浏览器扩展" : "生成 60 秒配对码"}
              </Button>
              <a
                href={EXTENSION_CHROME_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface)]"
              >
                <ExternalLink className="size-3.5" />
                Chrome 商店安装
              </a>
              <a
                href={EXTENSION_DIRECT_ZIP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-xs text-[var(--muted-strong)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
              >
                <Download className="size-3.5" />
                离线 ZIP（备选）
              </a>
              <a
                href={EGO_BROWSER_OFFICIAL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface)]"
              >
                <ExternalLink className="size-3.5" />
                Ego 浏览器官网
              </a>
            </div>
          </div>
          {quickPairCode ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs">
              <code className="truncate font-mono text-[11px] text-[var(--ink)]">
                {quickPairCode}
              </code>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(quickPairCode);
                  setCopiedPairCode(true);
                  window.setTimeout(() => setCopiedPairCode(false), 1800);
                }}
              >
                {copiedPairCode ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                {copiedPairCode ? "已复制" : "复制 60 秒配对码"}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
      <EntityList
        title={category === "all" ? "连接列表" : `${activeTab.label}连接`}
        description={
          category === "all"
            ? "超时、重试与恢复不属于连接配置；调用失败会由运行记录和检查点安全处理。"
            : activeTab.description
        }
        compact
        summary={`共 ${data?.total ?? 0} 个连接`}
        action={
          <Button variant="primary" onClick={openChooseDialog}>
            <Plus className="size-4" />
            新建连接
          </Button>
        }
        empty={!connections.length}
        pagination={
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={data?.total}
            onChange={onPageChange}
          />
        }
      >
        {connections.map((connection) => {
          const definition = byId.get(connection.connectorId);
          const executorStatus = executorByConnectionId.get(connection.id);
          const loggedInPlatforms =
            executorStatus?.platforms.filter((item) => item.loggedIn).length ?? 0;
          const isolatedAccounts = executorStatus?.accounts?.length ?? 0;
          return (
            <EntityRow
              key={connection.id}
              title={connection.name}
              description={`${definition?.displayName ?? connection.connectorId} · ${definition?.description ?? ""}`}
              status={connection.enabled ? "ready" : "disabled"}
              meta={
                <span className="flex flex-wrap items-center gap-1">
                  {connection.connectorId === "twitter" ? (
                    connection.settings.provider === "blipbird" ? (
                      <Badge>Blipbird</Badge>
                    ) : connection.settings.provider === "official" ? (
                      <Badge>官方 X API</Badge>
                    ) : (
                      <>
                        <TwitterApiSponsorBadge />
                        <a
                          href={TWITTER_API_IO_APP_REFERRAL_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink)] hover:border-[var(--ink)]"
                        >
                          twitterapi.io
                          <ExternalLink className="size-3" aria-hidden />
                        </a>
                      </>
                    )
                  ) : null}
                  {connection.connectorId === "browser-extension" ? (
                    <Badge tone={executorStatus?.online ? "success" : "neutral"}>
                      {executorStatus?.online
                        ? `扩展在线 · ${loggedInPlatforms} 平台 · ${isolatedAccounts} 隔离账号`
                        : "等待扩展配对"}
                    </Badge>
                  ) : null}
                  {definition?.capabilities.map((capability) => (
                    <Badge key={capability}>{capability}</Badge>
                  ))}
                </span>
              }
              onEdit={() => definition && setEditor({ definition, connection })}
              deleteDescription="删除后无法恢复；正在被方案或账号使用时不会删除。"
              onDelete={() => remove.mutateAsync(connection.id)}
            />
          );
        })}
      </EntityList>
      <AppDialog
        open={choose}
        onOpenChange={setChoose}
        title="选择 Connector"
        description="按分类筛选或搜索外部能力连接器；单平台发布账号请在「发布账号」中新增。"
        size="medium"
      >
        <div className="grid gap-3">
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]"
            />
            <Input
              value={pickerQuery}
              onChange={(event) => setPickerQuery(event.target.value)}
              placeholder="搜索连接器名称或能力…"
              className="pl-9"
              aria-label="搜索连接器"
            />
          </div>
          <div
            role="tablist"
            aria-label="选择连接器分类"
            className="flex items-stretch gap-1 overflow-x-auto border-b border-[var(--border)]"
          >
            {CONNECTION_CATEGORY_TABS.map((tab) => {
              const active = tab.id === pickerCategory;
              const defCount =
                tab.id === "all"
                  ? definitions.length
                  : definitions.filter((item) => item.category === tab.id).length;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={cn(
                    "shrink-0 border-b-2 px-2.5 pb-2 text-xs font-medium transition-colors",
                    active
                      ? "border-[var(--ink)] text-[var(--ink)]"
                      : "border-transparent text-[var(--muted)] hover:text-[var(--ink)]",
                  )}
                  onClick={() => setPickerCategory(tab.id)}
                >
                  {tab.label} ({defCount})
                </button>
              );
            })}
          </div>
          {groupedDefinitions.length ? (
            <div className="grid max-h-[52vh] gap-4 overflow-y-auto pr-1">
              {groupedDefinitions.map(([groupLabel, items]) => (
                <section key={groupLabel} className="grid gap-1">
                  <h4 className="px-2 text-[11px] font-medium text-[var(--muted)]">{groupLabel}</h4>
                  <div className="divide-y divide-[var(--border)]">
                    {items.map((definition) => {
                      const isTwitter = definition.id === "twitter";
                      return (
                        <div
                          key={definition.id}
                          className="grid gap-1.5 rounded-[var(--radius-sm)] px-2 py-3 transition-colors duration-[var(--duration-fast)] hover:bg-[var(--overlay)]"
                        >
                          <button
                            type="button"
                            className="grid w-full gap-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
                            onClick={() => {
                              setEditor({
                                definition,
                                suggestedName: suggestConnectionName(
                                  definition.displayName,
                                  connections.map((connection) => connection.name),
                                ),
                              });
                            }}
                          >
                            <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                              {definition.displayName}
                              {isTwitter ? <TwitterApiSponsorBadge /> : null}
                              <span className="flex flex-wrap gap-1">
                                {definition.capabilities.map((item) => (
                                  <Badge key={item}>{item}</Badge>
                                ))}
                              </span>
                            </span>
                            <span className="text-xs leading-5 text-[var(--muted-strong)]">
                              {definition.description}
                            </span>
                          </button>
                          {isTwitter ? (
                            <div className="grid gap-1 rounded-[var(--radius-sm)] border border-[var(--warning-border)] bg-[var(--warning-bg)]/55 px-2.5 py-2 text-xs leading-5 text-[var(--ink-2)]">
                              <ul className="grid gap-0.5 pl-4 list-disc">
                                {TWITTER_API_IO_BENEFITS.map((benefit) => (
                                  <li key={benefit}>{benefit}</li>
                                ))}
                              </ul>
                              <div>
                                <a
                                  href={TWITTER_API_IO_APP_REFERRAL_URL}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-medium text-[var(--warning)] underline-offset-2 hover:underline"
                                >
                                  前往 twitterapi.io 注册并领取福利
                                  <ExternalLink className="size-3" aria-hidden />
                                </a>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <p className="py-8 text-center text-xs text-[var(--muted)]">
              没有匹配的连接器，试试切换分类或清空搜索词。
            </p>
          )}
        </div>
      </AppDialog>
      <ConnectionDialog
        editor={editor}
        onOpenChange={(open) => !open && setEditor(null)}
        onSaved={() => {
          setEditor(null);
          setChoose(false);
        }}
      />
    </PageGrid>
  );
}

function ConnectionDialog({
  editor,
  onOpenChange,
  onSaved,
}: {
  editor: Editor | null;
  onOpenChange(open: boolean): void;
  onSaved(): void;
}) {
  const [name, setName] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [values, setValues] = useState<Record<string, JsonValue>>({});
  const [clearedCredentials, setClearedCredentials] = useState<string[]>([]);
  const [headers, setHeaders] = useState("{}");
  const [query, setQuery] = useState("{}");
  const [body, setBody] = useState("{}");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [result, setResult] = useState<{ success: boolean; message: string; latencyMs: number }>();
  const save = useSaveConnection();
  const test = useTestConnection();
  const resetSave = save.reset;
  const resetTest = test.reset;
  useEffect(() => {
    resetSave();
    resetTest();
    if (!editor) return;
    setName(editor.connection?.name ?? editor.suggestedName ?? editor.definition.displayName);
    setEnabled(editor.connection?.enabled ?? true);
    const defaults = Object.fromEntries(
      editor.definition.fields
        .filter((field) => field.defaultValue !== undefined)
        .map((field) => [field.key, field.defaultValue!]),
    );
    // Connections saved before the provider selector used TwitterAPI.io credentials.
    if (editor.definition.id === "twitter" && editor.connection) {
      defaults.provider = "twitterapi-io";
    }
    setValues({ ...defaults, ...editor.connection?.settings });
    setClearedCredentials([]);
    setHeaders(JSON.stringify(editor.connection?.overrides?.headers ?? {}, null, 2));
    setQuery(JSON.stringify(editor.connection?.overrides?.query ?? {}, null, 2));
    setBody(JSON.stringify(editor.connection?.overrides?.body ?? {}, null, 2));
    setAdvancedOpen(false);
    setResult(undefined);
  }, [editor, resetSave, resetTest]);
  const updateFieldValue = (field: ConnectorDefinition["fields"][number], value: JsonValue) => {
    setValues((current) => ({ ...current, [field.key]: value }));
    if (field.location === "credentials" && typeof value === "string" && value.trim()) {
      setClearedCredentials((current) => current.filter((key) => key !== field.key));
    }
  };
  const toggleClearCredential = (key: string) => {
    setClearedCredentials((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );
    setValues((current) => ({ ...current, [key]: "" }));
  };
  const payload = (): SaveConnectionPayload => ({
    id: editor?.connection?.id,
    revision: editor?.connection?.revision,
    connectorId: editor!.definition.id,
    name: name.trim(),
    enabled,
    settings: Object.fromEntries(
      editor!.definition.fields
        .filter((field) => field.location === "settings")
        .map((field) => [field.key, values[field.key]])
        .filter(([, value]) => value !== undefined && value !== ""),
    ),
    credentials: Object.fromEntries(
      editor!.definition.fields
        .filter((field) => field.location === "credentials")
        .map((field) => [field.key, values[field.key]])
        .filter(([, value]) => value !== undefined && value !== ""),
    ),
    ...(clearedCredentials.length ? { clearCredentials: clearedCredentials } : {}),
    overrides: editor!.definition.requestOverrides
      ? {
          headers: parseJsonObject(headers, "Headers") as Record<string, string>,
          query: parseJsonObject(query, "Query") as Record<string, string>,
          body: parseJsonObject(body, "Body"),
        }
      : undefined,
  });
  if (!editor) return null;
  const fields = [...editor.definition.fields].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const isTwitter = editor.definition.id === "twitter";
  const twitterProvider = values.provider;
  const previousProvider = editor.connection?.settings.provider ?? "twitterapi-io";
  const resolveField = (field: ConnectorDefinition["fields"][number]) => {
    if (!isTwitter || field.key !== "bearerToken") return field;
    if (!twitterProvider) return field;
    if (twitterProvider === "blipbird") {
      return {
        ...field,
        label: "Blipbird API Key",
        description: "请填写独立密钥。测试密钥返回示例数据，正式密钥发往 api.blipbird.com 的成功查询即使没有结果也会计费。",
      };
    }
    return twitterProvider === "official"
      ? {
          ...field,
          label: "官方 X API Bearer Token",
          description:
            "填写 X Developer Portal 的 Bearer Token，系统将直连 https://api.x.com/2/tweets/search/recent。",
        }
      : {
          ...field,
          label: "twitterapi.io API Key",
          description: "填写 twitterapi.io 控制台的 API Key，系统将通过 X-API-Key 请求头直接调用。",
        };
  };
  const isPrimaryField = (field: ConnectorDefinition["fields"][number]) =>
    field.defaultValue === undefined || (isTwitter && field.key === "provider");
  const primaryFields = fields.filter(isPrimaryField);
  const defaultFields = fields.filter((field) => !isPrimaryField(field));
  const missingRequiredField = fields.some((field) => {
    if (!field.required) return false;
    const value = values[field.key];
    if (value !== undefined && value !== "") return false;
    if (isTwitter && field.key === "bearerToken" && twitterProvider !== previousProvider) {
      return true;
    }
    return !(field.location === "credentials" && editor.connection?.credentialState[field.key]);
  });
  return (
    <AppDialog
      open
      onOpenChange={onOpenChange}
      title={editor.connection ? "编辑连接" : "新建连接"}
      description={`${editor.definition.displayName} · ${editor.definition.capabilities.join(" / ")}`}
      size="medium"
    >
      <div className="grid gap-4">
        {isTwitter && twitterProvider === "twitterapi-io" ? (
          <TwitterApiSponsorCard compact />
        ) : null}
        {!editor.connection &&
        (editor.definition.id === "openai-compatible" || editor.definition.id === "gemini") ? (
          <div className="grid gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3">
            <span className="text-xs font-medium text-[var(--ink)]">
              快捷填充主流服务商预设（选完后只需粘贴 API Key）
            </span>
            <div className="flex flex-wrap gap-1.5">
              {MODEL_PROVIDER_PRESETS.filter(
                (preset) => preset.connectorId === editor.definition.id,
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setName(preset.connectionName);
                    setValues((current) => ({
                      ...current,
                      ...(preset.connectorId === "gemini"
                        ? { apiHost: preset.endpointUrl, model: preset.defaultModel }
                        : { baseUrl: preset.endpointUrl, model: preset.defaultModel }),
                    }));
                    setResult(undefined);
                  }}
                  className="rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--ink)]"
                >
                  {preset.label}
                  <span className="ml-1.5 text-[10px] font-normal text-[var(--muted)]">
                    {preset.badge}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="grid gap-4">
          {primaryFields.map((field) => {
            const displayField = resolveField(field);
            return (
              <ConnectionField
                key={`${field.location}:${field.key}`}
                field={displayField}
                value={values[field.key]}
                hasStoredCredential={Boolean(editor.connection?.credentialState[field.key])}
                clearingCredential={clearedCredentials.includes(field.key)}
                onToggleClearCredential={
                  field.location === "credentials" && !field.required
                    ? () => toggleClearCredential(field.key)
                    : undefined
                }
                onChange={(value) => updateFieldValue(field, value)}
              />
            );
          })}
        </div>
        <details
          className="group border-t border-[var(--border)] pt-4"
          open={advancedOpen}
          onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
        >
          <summary className="cursor-pointer list-none text-sm font-medium text-[var(--muted-strong)] hover:text-[var(--ink)]">
            高级设置
            <span className="ml-2 text-xs font-normal text-[var(--muted)]">
              名称、状态与接口参数
            </span>
          </summary>
          <div className="mt-4 grid gap-4">
            <div className="grid gap-4 md:grid-cols-[1fr_auto]">
              <FormField label="连接名称" required>
                <Input value={name} onChange={(e) => setName(e.target.value)} />
              </FormField>
              <FormField label="状态">
                <SwitchLabel
                  className="min-h-11"
                  checked={enabled}
                  onCheckedChange={setEnabled}
                  label="启用"
                />
              </FormField>
            </div>
            {defaultFields.length ? (
              <div className="grid gap-4 md:grid-cols-2">
                {defaultFields.map((field) => (
                  <ConnectionField
                    key={`${field.location}:${field.key}`}
                    field={field}
                    value={values[field.key]}
                    hasStoredCredential={Boolean(editor.connection?.credentialState[field.key])}
                    clearingCredential={clearedCredentials.includes(field.key)}
                    onToggleClearCredential={
                      field.location === "credentials" && !field.required
                        ? () => toggleClearCredential(field.key)
                        : undefined
                    }
                    onChange={(value) => updateFieldValue(field, value)}
                  />
                ))}
              </div>
            ) : null}
            {editor.definition.requestOverrides ? (
              <details className="border-t border-[var(--border)] pt-4">
                <summary className="cursor-pointer list-none text-sm font-medium">
                  请求覆盖
                  <span className="ml-2 text-xs font-normal text-[var(--muted)]">
                    Headers · Query · Body
                  </span>
                </summary>
                <p className="mt-2 text-xs leading-5 text-[var(--muted-strong)]">
                  仅用于特殊接入；认证保留字段不能覆盖。
                </p>
                <div className="mt-4 grid gap-4">
                  <FormField label="Headers">
                    <Textarea
                      className="min-h-32 font-mono text-xs"
                      value={headers}
                      onChange={(e) => setHeaders(e.target.value)}
                    />
                  </FormField>
                  <FormField label="Query">
                    <Textarea
                      className="min-h-32 font-mono text-xs"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </FormField>
                  <FormField label="Body">
                    <Textarea
                      className="min-h-32 font-mono text-xs"
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                    />
                  </FormField>
                </div>
              </details>
            ) : null}
          </div>
        </details>
        {result ? (
          <div
            role="status"
            aria-live="polite"
            className={`rounded border px-3 py-2 text-xs ${result.success ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]" : "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger)]"}`}
          >
            {result.message} · {result.latencyMs} ms
          </div>
        ) : null}
        <FormError error={save.error ?? test.error} />
      </div>
      <AppDialogFooter className="flex justify-between gap-2">
        <Button
          loading={test.isPending}
          disabled={missingRequiredField}
          onClick={() => {
            setResult(undefined);
            try {
              test.mutate(payload(), {
                onSuccess: (response) => {
                  setResult(response.test);
                  if (response.test.success) {
                    notifications.success(
                      "连接测试成功",
                      `${response.test.message} · ${response.test.latencyMs} ms`,
                    );
                  } else {
                    notifications.error("连接测试失败", response.test.message);
                  }
                },
                onError: (error) => notifications.error("连接测试失败", error),
              });
            } catch (error) {
              setResult({ success: false, message: describeError(error), latencyMs: 0 });
              notifications.error("连接测试失败", error);
            }
          }}
        >
          {!test.isPending && <FlaskConical className="size-4" />}
          测试连接
        </Button>
        <div className="flex gap-2">
          <Button onClick={() => onOpenChange(false)}>取消</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            disabled={!name.trim() || missingRequiredField}
            onClick={() => {
              let bodyPayload: SaveConnectionPayload;
              try {
                bodyPayload = payload();
              } catch (error) {
                setResult({ success: false, message: describeError(error), latencyMs: 0 });
                notifications.error("保存连接失败", error);
                return;
              }
              save.mutate(
                { id: editor.connection?.id, body: bodyPayload },
                {
                  onSuccess: () => {
                    onSaved();
                    notifications.success("连接已保存", `“${name.trim()}”可以用于 Agent。`);
                  },
                  onError: (error) => notifications.error("保存连接失败", error),
                },
              );
            }}
          >
            保存连接
          </Button>
        </div>
      </AppDialogFooter>
    </AppDialog>
  );
}

function ConnectionField({
  field,
  value,
  hasStoredCredential,
  clearingCredential = false,
  onToggleClearCredential,
  onChange,
}: {
  field: ConnectorDefinition["fields"][number];
  value: JsonValue | undefined;
  hasStoredCredential: boolean;
  clearingCredential?: boolean;
  onToggleClearCredential?(): void;
  onChange(value: JsonValue): void;
}) {
  const canClearStoredCredential =
    field.location === "credentials" &&
    !field.required &&
    hasStoredCredential &&
    onToggleClearCredential;
  return (
    <FormField label={field.label} required={field.required} helper={field.description}>
      {field.input === "boolean" ? (
        <SwitchLabel
          className="min-h-11"
          checked={Boolean(value)}
          onCheckedChange={(checked) => onChange(checked)}
          label="启用"
        />
      ) : field.input === "select" ? (
        <NativeSelect
          value={connectionFieldValue(value)}
          onChange={(event) => onChange(event.target.value)}
        >
          {field.key === "provider" && field.required && !connectionFieldValue(value) ? (
            <option value="" disabled>
              请选择{field.label}
            </option>
          ) : null}
          {field.options?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      ) : (
        <div className="grid gap-1.5">
          <Input
            type={
              field.input === "password"
                ? "password"
                : field.input === "number"
                  ? "number"
                  : field.input === "url"
                    ? "url"
                    : "text"
            }
            value={connectionFieldValue(value)}
            placeholder={
              hasStoredCredential && !clearingCredential ? "留空保留已有值" : field.placeholder
            }
            onChange={(event) =>
              onChange(field.input === "number" ? Number(event.target.value) : event.target.value)
            }
          />
          {canClearStoredCredential ? (
            <div className="flex items-center justify-between gap-2 text-xs text-[var(--muted-strong)]">
              <span>{clearingCredential ? "保存后将清除已存密钥" : "已保存密钥"}</span>
              <button
                type="button"
                className="font-medium text-[var(--accent)] hover:underline"
                onClick={onToggleClearCredential}
              >
                {clearingCredential ? "撤销清除" : "清除已保存值"}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </FormField>
  );
}

function parseJsonObject(value: string, label: string): Record<string, JsonValue> {
  const parsed = JSON.parse(value || "{}") as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error(`${label} 必须是 JSON 对象`);
  return parsed as Record<string, JsonValue>;
}

function connectionFieldValue(value: JsonValue | undefined): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}
