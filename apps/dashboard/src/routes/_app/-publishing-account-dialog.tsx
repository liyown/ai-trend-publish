import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  FlaskConical,
  Info,
  LayoutTemplate,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { formatBecomeOpcPlan, useBecomeOpcStatus } from "#platform/api/becomeopc.ts";
import { testChannelAccount } from "#platform/api/channel-accounts.ts";
import { listConnections } from "#platform/api/connections.ts";
import {
  EGO_BROWSER_OFFICIAL_URL,
  EXTENSION_CHROME_STORE_URL,
  EXTENSION_DIRECT_ZIP_URL,
} from "#platform/extension-bridge.ts";
import { Button, buttonVariants } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { NativeSelect } from "#components/ui/select.tsx";
import { SwitchLabel } from "#components/ui/switch.tsx";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { FormField } from "#components/product/form-field.tsx";
import { FormError } from "#components/product/form-error.tsx";
import { notifications } from "#components/product/notifications.ts";
import { AssociationList } from "./content-plans/editor/-association-list.tsx";
import type {
  ChannelAccount,
  ConnectorDefinition,
  JsonValue,
  PublicationLayoutSelection,
  SaveChannelAccountPayload,
  WorkspaceSnapshot,
  WritingStyleSelection,
} from "#platform/api/types.ts";
import { PublicationLayoutMode, WritingStyleMode } from "#platform/api/types.ts";

const PUBLISHER_CAPABILITY_LABELS: Record<string, string> = {
  image: "封面/配图生成",
  "browser-extension": "浏览器扩展节点",
  "postiz-gateway": "共享社媒网关",
};

export function AccountDialog({
  value,
  workspace,
  initialChannel,
  open,
  onOpenChange,
  onSave,
  saving,
  error,
}: {
  value: ChannelAccount | "new" | null;
  workspace: WorkspaceSnapshot | undefined;
  initialChannel?: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  onSave(body: SaveChannelAccountPayload): void;
  saving: boolean;
  error: unknown;
}) {
  const [step, setStep] = useState(0);
  const navigate = useNavigate();
  const { data: becomeOpc } = useBecomeOpcStatus();
  const [stepDirection, setStepDirection] = useState(1);
  const [stepContentHeight, setStepContentHeight] = useState<number>();
  const [stepContentElement, setStepContentElement] = useState<HTMLDivElement | null>(null);
  const reduceMotion = useReducedMotion();
  const [form, setForm] = useState<SaveChannelAccountPayload>({
    name: "",
    enabled: true,
    channel: "",
    connectorId: "",
    settings: {},
    credentials: {},
    publisher: { toolConnectionIds: [], layouts: {}, writingStyles: {} },
  });
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
    latencyMs: number;
  }>();
  const test = useMutation({
    mutationFn: (body: SaveChannelAccountPayload) =>
      testChannelAccount(body, value === "new" ? undefined : value?.id),
  });
  const updateForm = (next: SaveChannelAccountPayload) => {
    test.reset();
    setTestResult(undefined);
    setForm(next);
  };
  const initializedEditorKey = useRef<string | null>(null);
  useEffect(() => {
    if (!value) {
      initializedEditorKey.current = null;
      return;
    }
    const editorKey = value === "new" ? `${value}:${initialChannel ?? ""}` : value.id;
    if (!workspace || initializedEditorKey.current === editorKey) return;
    initializedEditorKey.current = editorKey;
    setStep(0);
    setStepDirection(1);
    test.reset();
    setTestResult(undefined);
    const channel =
      workspace.channelDefinitions.find((item) => item.id === initialChannel) ??
      workspace.channelDefinitions[0];
    const connectorId = channel?.connectorIds[0] ?? "";
    const definition = workspace.connectorDefinitions.find((item) => item.id === connectorId);
    setForm(
      value === "new"
        ? {
            name: "",
            enabled: true,
            channel: channel?.id ?? "",
            connectorId,
            settings: fieldDefaults(definition),
            credentials: {},
            publisher: {
              toolConnectionIds: [],
              layouts: defaultAccountLayouts(workspace, channel?.id),
              writingStyles: {},
            },
          }
        : {
            name: value.name,
            enabled: value.enabled !== false,
            channel: value.channel,
            connectorId: value.connectorId ?? "",
            settings: value.settings,
            credentials: {},
            revision: value.revision,
            publisher: {
              toolConnectionIds: value.publisher?.toolConnectionIds ?? [],
              layouts: value.publisher?.layouts ?? defaultAccountLayouts(workspace, value.channel),
              writingStyles: value.publisher?.writingStyles ?? {},
            },
          },
    );
  }, [initialChannel, value, workspace]);
  const channel = workspace?.channelDefinitions.find((item) => item.id === form.channel);
  const connectorChoices = useMemo(
    () =>
      (workspace?.connectorDefinitions ?? []).filter((item) =>
        channel?.connectorIds.includes(item.id),
      ),
    [workspace, channel],
  );
  const connector = connectorChoices.find((item) => item.id === form.connectorId);
  const isExtensionPublish = Boolean(connector?.capabilities.includes("extension-publish"));
  const { data: deliveryConnections } = useQuery({
    queryKey: ["connections", "delivery", "executor-slots"] as const,
    queryFn: () => listConnections(1, 50, "delivery"),
    enabled: open && isExtensionPublish,
  });
  const syncedExtensionSlots = useMemo(() => {
    if (!isExtensionPublish || !deliveryConnections) return [];
    const nameByConnectionId = new Map(
      deliveryConnections.items.map((item) => [item.id, item.name]),
    );
    return (deliveryConnections.executorStatuses ?? []).flatMap((node) =>
      (node.accounts ?? [])
        .filter((slot) => slot.platform === form.channel)
        .map((slot) => ({
          ...slot,
          executorConnectionId: node.connectionId,
          executorName: nameByConnectionId.get(node.connectionId) ?? node.connectionId,
          executorOnline: node.online,
        })),
    );
  }, [deliveryConnections, form.channel, isExtensionPublish]);
  const publisherToolRequirements = useMemo(() => {
    const requirements = (workspace?.publicationTypeProfiles ?? [])
      .filter((profile) => profile.channel === form.channel)
      .flatMap((profile) => profile.publisherTools ?? []);
    return [...new Map(requirements.map((tool) => [tool.id, tool])).values()];
  }, [workspace, form.channel]);
  const publisherCapabilities = useMemo(
    () => new Set(publisherToolRequirements.map((tool) => tool.capability)),
    [publisherToolRequirements],
  );
  const capabilityLabel = (capability: string) =>
    PUBLISHER_CAPABILITY_LABELS[capability] ?? capability;
  const connectionPublisherDetail = (connection: { id: string; connectorId: string }) => {
    const definition = workspace?.connectorDefinitions.find(
      (item) => item.id === connection.connectorId,
    );
    const labels = (definition?.capabilities ?? [])
      .filter((capability) => publisherCapabilities.has(capability))
      .map(capabilityLabel);
    const connectorName = definition?.displayName ?? connection.connectorId;
    return labels.length ? `${labels.join(" / ")} · ${connectorName}` : connectorName;
  };
  const publisherToolConnectionIds = form.publisher?.toolConnectionIds ?? [];
  const publisherConnections = useMemo(
    () =>
      (workspace?.connections ?? []).filter((connection) => {
        const definition = workspace?.connectorDefinitions.find(
          (item) => item.id === connection.connectorId,
        );
        return Boolean(
          connection.enabled &&
          definition?.capabilities.some((capability) => publisherCapabilities.has(capability)),
        );
      }),
    [workspace, publisherCapabilities],
  );
  const requiredPublisherTools = publisherToolRequirements.filter((tool) => tool.required);
  const selectedPublisherCapabilities = new Set(
    publisherConnections
      .filter((connection) => publisherToolConnectionIds.includes(connection.id))
      .flatMap(
        (connection) =>
          workspace?.connectorDefinitions.find((item) => item.id === connection.connectorId)
            ?.capabilities ?? [],
      ),
  );
  const missingPublisherTool = requiredPublisherTools.find(
    (tool) => !selectedPublisherCapabilities.has(tool.capability),
  );
  const publisherItems = publisherToolConnectionIds.flatMap((id) => {
    const connection = publisherConnections.find((item) => item.id === id);
    if (!connection) return [];
    return [
      {
        id: connection.id,
        name: connection.name,
        detail: connectionPublisherDetail(connection),
      },
    ];
  });
  const availablePublisherItems = publisherConnections
    .filter((connection) => !publisherToolConnectionIds.includes(connection.id))
    .map((connection) => ({
      id: connection.id,
      name: connection.name,
      detail: connectionPublisherDetail(connection),
    }));
  const publisherRequirementNames = publisherToolRequirements
    .map((tool) => tool.name.replace(/（可选）$/u, ""))
    .join("、");
  const publisherFieldLabel =
    publisherToolRequirements.length === 1
      ? publisherRequirementNames
      : publisherToolRequirements.length > 1
        ? "发布辅助连接"
        : "发布辅助能力";
  const fields = [...(connector?.fields ?? [])].sort(
    (left, right) => (left.order ?? 0) - (right.order ?? 0),
  );
  const canReuseStoredCredentials = value !== "new" && value?.connectorId === form.connectorId;
  const isWeixinRelay = form.connectorId === "weixin-relay";
  const normalizeUrl = (input: unknown) =>
    typeof input === "string" ? input.trim().replace(/\/+$/, "").toLowerCase() : "";
  const managedRelayUrl = becomeOpc?.managedRelayUrl ?? "https://weixin.liuyaowen.cn";
  const usesManagedRelayToken =
    isWeixinRelay &&
    Boolean(becomeOpc?.entitled) &&
    normalizeUrl(form.settings.relayUrl) === normalizeUrl(managedRelayUrl);
  const missingRequired = fields.some((field) => {
    if (!field.required) return false;
    if (usesManagedRelayToken && field.location === "credentials" && field.key === "relayToken") {
      return false;
    }
    const source = field.location === "settings" ? form.settings : (form.credentials ?? {});
    const current = source[field.key];
    return (
      (current === undefined || current === "") &&
      !(
        field.location === "credentials" &&
        canReuseStoredCredentials &&
        value?.credentialState?.[field.key]
      )
    );
  });
  const updateField = (field: ConnectorDefinition["fields"][number], fieldValue: JsonValue) => {
    if (field.location === "settings") {
      updateForm({ ...form, settings: { ...form.settings, [field.key]: fieldValue } });
    } else {
      updateForm({
        ...form,
        credentials: { ...form.credentials, [field.key]: fieldValue },
      });
    }
  };
  const goToStep = (nextStep: number) => {
    setStepDirection(nextStep > step ? 1 : -1);
    setStep(nextStep);
  };
  const bindStepContent = useCallback((element: HTMLDivElement | null) => {
    setStepContentElement(element);
  }, []);
  useLayoutEffect(() => {
    if (!open) {
      setStepContentHeight(undefined);
      return;
    }
    if (!stepContentElement) return;
    const updateHeight = () =>
      setStepContentHeight(stepContentElement.getBoundingClientRect().height);
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(stepContentElement);
    return () => observer.disconnect();
  }, [open, step, stepContentElement]);
  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={value === "new" ? "新增发布账号" : "编辑发布账号"}
      description="分步完成账号信息、渠道接入、辅助能力和默认排版配置。凭证不会在保存后回传。"
      size="medium"
    >
      <ol
        aria-label="发布账号配置进度"
        className="mb-5 grid grid-cols-4 border-b border-[var(--border)]"
      >
        {["账号信息", "接入配置", "辅助能力", "默认排版"].map((label, index) => (
          <li
            key={label}
            aria-current={step === index ? "step" : undefined}
            className={`border-b-2 px-2 pb-3 text-center text-sm font-medium transition-colors duration-200 ${
              step === index
                ? "border-[var(--accent)] text-[var(--ink)]"
                : "border-transparent text-[var(--muted)]"
            }`}
          >
            {label}
          </li>
        ))}
      </ol>
      <motion.div
        data-slot="account-step-viewport"
        animate={{ height: stepContentHeight ?? "auto" }}
        className="relative overflow-hidden"
        transition={{ duration: reduceMotion ? 0 : 0.28, ease: [0.16, 1, 0.3, 1] }}
      >
        <AnimatePresence initial={false} mode="popLayout" custom={stepDirection}>
          <motion.div
            data-slot="account-step-content"
            ref={bindStepContent}
            key={step}
            custom={stepDirection}
            variants={{
              enter: (direction: number) => ({
                x: reduceMotion ? 0 : direction * 28,
                opacity: reduceMotion ? 1 : 0,
              }),
              center: { x: 0, opacity: 1 },
              exit: (direction: number) => ({
                x: reduceMotion ? 0 : direction * -20,
                opacity: reduceMotion ? 1 : 0,
              }),
            }}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="grid gap-4"
          >
            {step === 0 ? (
              <>
                <FormField label="账号名称" required>
                  <Input
                    value={form.name}
                    onChange={(event) => updateForm({ ...form, name: event.target.value })}
                  />
                </FormField>
                <FormField label="渠道" required>
                  <NativeSelect
                    value={form.channel}
                    onChange={(event) => {
                      const nextChannel = workspace?.channelDefinitions.find(
                        (item) => item.id === event.target.value,
                      );
                      const connectorId = nextChannel?.connectorIds[0] ?? "";
                      updateForm({
                        ...form,
                        channel: event.target.value,
                        connectorId,
                        settings: fieldDefaults(
                          workspace?.connectorDefinitions.find((item) => item.id === connectorId),
                        ),
                        credentials: {},
                        publisher: {
                          toolConnectionIds: [],
                          layouts: defaultAccountLayouts(workspace, event.target.value),
                        },
                      });
                    }}
                  >
                    {workspace?.channelDefinitions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                        {item.tier === "experimental" ? "（实验性）" : ""}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
                {channel?.tier === "experimental" ? (
                  <p className="rounded-[var(--radius-sm)] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2 text-xs leading-5 text-[var(--warning)]">
                    「{channel.name}
                    」当前为实验性渠道（通用浏览器编辑器选择器注入），目标平台改版时可能临时失效，建议始终保持「草稿优先」并人工验收。
                  </p>
                ) : null}
                <FormField label="状态">
                  <SwitchLabel
                    className="min-h-10"
                    checked={form.enabled}
                    onCheckedChange={(checked) => updateForm({ ...form, enabled: checked })}
                    label="启用此账号"
                  />
                </FormField>
              </>
            ) : null}
            {step === 1 ? (
              <>
                <FormField label="接入方式" required>
                  <NativeSelect
                    value={form.connectorId}
                    onChange={(event) => {
                      const definition = connectorChoices.find(
                        (item) => item.id === event.target.value,
                      );
                      updateForm({
                        ...form,
                        connectorId: event.target.value,
                        settings: fieldDefaults(definition),
                        credentials: {},
                      });
                    }}
                  >
                    {connectorChoices.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.displayName}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
                {connector?.description ? (
                  <p className="text-xs leading-5 text-[var(--muted-strong)]">
                    {connector.description}
                  </p>
                ) : null}
                {isWeixinRelay ? (
                  <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--radius-sm)] border border-[var(--accent-border)] bg-[var(--accent-bg)] px-3 py-2.5 text-xs">
                    <div className="flex min-w-0 items-start gap-2 text-[var(--ink)]">
                      <Sparkles
                        className="mt-0.5 size-3.5 shrink-0 text-[var(--accent)]"
                        aria-hidden
                      />
                      <span className="leading-5">
                        {becomeOpc?.entitled
                          ? `已连接 BecomeOPC（${formatBecomeOpcPlan(becomeOpc.plan)}），可直接填入托管 Relay 地址，Token 自动同步。`
                          : "没有国内固定 IP 服务器？订阅 BecomeOPC 即可使用托管微信 Relay，无需自建 VPS。"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {becomeOpc?.entitled ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            updateForm({
                              ...form,
                              settings: { ...form.settings, relayUrl: managedRelayUrl },
                              credentials: { ...form.credentials, relayToken: "" },
                            })
                          }
                        >
                          填入托管 Relay 地址
                        </Button>
                      ) : (
                        <>
                          <a
                            href={
                              becomeOpc?.urls.subscribe ??
                              "https://becomeopc.com/trendpublish/zh#pricing"
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className={buttonVariants({ variant: "primary", size: "sm" })}
                          >
                            前往 BecomeOPC 订阅
                            <ExternalLink className="size-3" aria-hidden />
                          </a>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              onOpenChange(false);
                              void navigate({ to: "/connections", search: { page: 1 } });
                            }}
                          >
                            去连接页绑定
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ) : null}
                {isExtensionPublish ? (
                  <div className="grid gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3 text-xs">
                    <div className="flex items-center gap-1.5 font-medium text-[var(--ink)]">
                      <ShieldCheck className="size-3.5 text-[var(--success)]" aria-hidden />
                      <span>快速绑定浏览器扩展隔离账号（可选）</span>
                    </div>
                    {syncedExtensionSlots.length > 0 ? (
                      <NativeSelect
                        aria-label="选择已同步的隔离账号槽位"
                        value={
                          typeof form.settings.targetAccountSlotId === "string"
                            ? form.settings.targetAccountSlotId
                            : ""
                        }
                        onChange={(event) => {
                          const selectedId = event.target.value;
                          if (!selectedId) {
                            updateForm({
                              ...form,
                              settings: {
                                ...form.settings,
                                targetAccountSlotId: "",
                                targetPlatformUserId: "",
                                targetUsername: "",
                              },
                            });
                            return;
                          }
                          const matched = syncedExtensionSlots.find(
                            (slot) => slot.slotId === selectedId,
                          );
                          if (!matched) return;
                          const nextTools = form.publisher?.toolConnectionIds ?? [];
                          const withExecutor = nextTools.includes(matched.executorConnectionId)
                            ? nextTools
                            : [...nextTools, matched.executorConnectionId];
                          updateForm({
                            ...form,
                            settings: {
                              ...form.settings,
                              targetAccountSlotId: matched.slotId,
                              targetPlatformUserId: matched.platformUserId ?? "",
                              targetUsername: matched.username,
                            },
                            publisher: {
                              toolConnectionIds: withExecutor,
                              layouts: form.publisher?.layouts,
                              writingStyles: form.publisher?.writingStyles,
                            },
                          });
                        }}
                      >
                        <option value="">使用浏览器当前主会话（默认）</option>
                        {syncedExtensionSlots.map((slot) => (
                          <option
                            key={`${slot.executorConnectionId}:${slot.slotId}`}
                            value={slot.slotId}
                          >
                            [{slot.executorName}
                            {slot.executorOnline ? "" : " · 离线"}] {slot.label ?? slot.username}（
                            {slot.username}
                            {slot.status === "expired" ? " · 需重登" : ""}）
                          </option>
                        ))}
                      </NativeSelect>
                    ) : (
                      <div className="grid gap-1.5 leading-5 text-[var(--muted-strong)]">
                        <p>
                          暂未检测到该平台的本机隔离账号槽位。可直接留空复用浏览器主会话，或在扩展侧边栏「平台」页点击「一键导入全部已登录平台」（会自动创建并绑定发布账号）。
                        </p>
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              onOpenChange(false);
                              void navigate({
                                to: "/connections",
                                search: { page: 1, category: "delivery" },
                              });
                            }}
                            className="cursor-pointer font-medium text-[var(--accent)] hover:underline"
                          >
                            前往一键配对扩展
                          </button>
                          <a
                            href={EXTENSION_CHROME_STORE_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-[var(--ink)] hover:underline"
                          >
                            Chrome 商店安装扩展
                          </a>
                          <a
                            href={EXTENSION_DIRECT_ZIP_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:text-[var(--ink)] hover:underline"
                          >
                            离线 ZIP（备选）
                          </a>
                          <a
                            href={EGO_BROWSER_OFFICIAL_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:text-[var(--ink)] hover:underline"
                          >
                            推荐：Ego 浏览器
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}
                <div className="grid gap-4 md:grid-cols-2">
                  {fields.map((field) => {
                    const source =
                      field.location === "settings" ? form.settings : (form.credentials ?? {});
                    const autoManagedRelayToken =
                      usesManagedRelayToken &&
                      field.location === "credentials" &&
                      field.key === "relayToken";
                    return (
                      <AccountConnectionField
                        key={`${field.location}:${field.key}`}
                        field={autoManagedRelayToken ? { ...field, required: false } : field}
                        value={source[field.key]}
                        stored={Boolean(
                          canReuseStoredCredentials && value?.credentialState?.[field.key],
                        )}
                        placeholderOverride={
                          autoManagedRelayToken
                            ? "已由 BecomeOPC 订阅自动托管（留空即可）"
                            : undefined
                        }
                        onChange={(next) => updateField(field, next)}
                      />
                    );
                  })}
                </div>
                {testResult ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className={`rounded border px-3 py-2 text-xs ${testResult.success ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]" : "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger)]"}`}
                  >
                    {testResult.message} · {testResult.latencyMs} ms
                  </div>
                ) : null}
              </>
            ) : null}
            {step === 2 ? (
              <div className="grid gap-3">
                <div className="rounded-[var(--radius-sm)] border border-[var(--accent-border)] bg-[var(--accent-bg)] px-3 py-2.5 text-xs leading-5 text-[var(--ink)]">
                  <div className="flex items-start gap-2">
                    <Info
                      className="mt-0.5 size-3.5 shrink-0 text-[var(--accent)]"
                      aria-hidden="true"
                    />
                    <div className="grid gap-1.5">
                      <p className="font-medium">
                        这里选择发布时调用的辅助连接，不是发布账号或发布渠道本身。
                      </p>
                      {publisherToolRequirements.length ? (
                        publisherToolRequirements.map((tool) => (
                          <p key={tool.id} className="text-[var(--muted-strong)]">
                            <span className="font-medium text-[var(--ink)]">{tool.name}：</span>
                            {tool.description}
                          </p>
                        ))
                      ) : (
                        <p className="text-[var(--muted-strong)]">
                          当前渠道没有额外的辅助能力要求，可以直接进入下一步。
                        </p>
                      )}
                      {!publisherConnections.length && publisherToolRequirements.length ? (
                        <p className="text-[var(--muted-strong)]">
                          还没有可用连接，
                          <a
                            href="/dashboard/connections?page=1"
                            className="font-medium text-[var(--accent)] hover:underline"
                          >
                            前往「连接」页创建并启用
                          </a>
                          （例如 MiniMax / DashScope 图片生成连接）。
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
                {publisherToolRequirements.length ? (
                  <FormField
                    label={publisherFieldLabel}
                    required={requiredPublisherTools.length > 0}
                  >
                    <AssociationList
                      items={publisherItems}
                      available={availablePublisherItems}
                      empty={
                        requiredPublisherTools.length
                          ? `尚未选择必需的${publisherRequirementNames}连接`
                          : "尚未选择辅助连接（可选，留空将使用内置默认方案）"
                      }
                      addLabel="选择辅助连接"
                      onAdd={(connectionId) =>
                        updateForm({
                          ...form,
                          publisher: {
                            toolConnectionIds: [...publisherToolConnectionIds, connectionId],
                            layouts: form.publisher?.layouts,
                            writingStyles: form.publisher?.writingStyles,
                          },
                        })
                      }
                      onRemove={(connectionId) =>
                        updateForm({
                          ...form,
                          publisher: {
                            toolConnectionIds: publisherToolConnectionIds.filter(
                              (id) => id !== connectionId,
                            ),
                            layouts: form.publisher?.layouts,
                            writingStyles: form.publisher?.writingStyles,
                          },
                        })
                      }
                    />
                    {missingPublisherTool ? (
                      <p className="mt-2 text-xs text-[var(--danger)]">
                        必须配置：{missingPublisherTool.name}
                      </p>
                    ) : null}
                  </FormField>
                ) : null}
              </div>
            ) : null}
            {step === 3 ? (
              <AccountPresentationDefaults
                workspace={workspace}
                channel={form.channel}
                layouts={form.publisher?.layouts ?? {}}
                writingStyles={form.publisher?.writingStyles ?? {}}
                onChange={({ layouts, writingStyles }) =>
                  updateForm({
                    ...form,
                    publisher: {
                      toolConnectionIds: form.publisher?.toolConnectionIds ?? [],
                      layouts,
                      writingStyles,
                    },
                  })
                }
              />
            ) : null}
            <FormError error={error ?? test.error} />
          </motion.div>
        </AnimatePresence>
      </motion.div>
      <AppDialogFooter className="flex justify-between gap-2">
        <div className="flex gap-2">
          {step > 0 ? (
            <Button onClick={() => goToStep(step - 1)}>
              <ArrowLeft className="size-4" />
              上一步
            </Button>
          ) : null}
          {step === 1 ? (
            <Button
              loading={test.isPending}
              disabled={!form.channel || !form.connectorId || missingRequired}
              onClick={() => {
                setTestResult(undefined);
                test.mutate(
                  {
                    ...form,
                    name: form.name.trim() || connector?.displayName || "未保存发布账号",
                  },
                  {
                    onSuccess: (response) => {
                      setTestResult(response.test);
                      if (response.test.success) {
                        notifications.success(
                          "账号连接测试成功",
                          `${response.test.message} · ${response.test.latencyMs} ms`,
                        );
                      } else {
                        notifications.error("账号连接测试失败", response.test.message);
                      }
                    },
                    onError: (error) => notifications.error("账号连接测试失败", error),
                  },
                );
              }}
            >
              {!test.isPending && <FlaskConical className="size-4" />}
              测试连接
            </Button>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button onClick={() => onOpenChange(false)}>取消</Button>
          {step < 3 ? (
            <Button
              variant="primary"
              disabled={
                step === 0
                  ? !form.name.trim() || !form.channel
                  : step === 1
                    ? !form.connectorId || missingRequired
                    : Boolean(missingPublisherTool)
              }
              onClick={() => goToStep(step + 1)}
            >
              下一步
              <ArrowRight className="size-4" />
            </Button>
          ) : (
            <Button
              variant="primary"
              loading={saving}
              disabled={Boolean(missingPublisherTool)}
              onClick={() => onSave(form)}
            >
              保存账号
            </Button>
          )}
        </div>
      </AppDialogFooter>
    </AppDialog>
  );
}

function AccountPresentationDefaults({
  workspace,
  channel,
  layouts,
  writingStyles,
  onChange,
}: {
  workspace: WorkspaceSnapshot | undefined;
  channel: string;
  layouts: Record<string, PublicationLayoutSelection>;
  writingStyles: Record<string, WritingStyleSelection>;
  onChange(value: {
    layouts: Record<string, PublicationLayoutSelection>;
    writingStyles: Record<string, WritingStyleSelection>;
  }): void;
}) {
  const navigate = useNavigate();
  const profiles = (workspace?.publicationTypeProfiles ?? []).filter(
    (profile) => profile.channel === channel,
  );
  const availableStyles = (workspace?.writingStyles ?? []).filter(
    (style) => style.enabled && (!style.channel || style.channel === channel),
  );
  if (!profiles.length) {
    return <p className="text-sm text-[var(--muted-strong)]">该渠道没有可配置的发布类型。</p>;
  }
  return (
    <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
      {profiles.map((profile) => {
        const layout = layouts[profile.type] ?? { mode: PublicationLayoutMode.Adaptive };
        const writingStyle = writingStyles[profile.type] ?? { mode: WritingStyleMode.None };
        const templates = (workspace?.channelTemplates ?? []).filter(
          (template) =>
            template.enabled &&
            template.channel === channel &&
            template.publicationType === profile.type &&
            template.templateKind === profile.layout?.templateKind,
        );
        const templateValue = layout.templateId
          ? layout.templateVersionId
            ? `${layout.templateId}:${layout.templateVersionId}`
            : `${layout.templateId}:active`
          : "";
        const updateLayout = (next: PublicationLayoutSelection) =>
          onChange({ layouts: { ...layouts, [profile.type]: next }, writingStyles });
        const updateStyle = (next: WritingStyleSelection) =>
          onChange({ layouts, writingStyles: { ...writingStyles, [profile.type]: next } });
        return (
          <section key={profile.type} className="grid gap-3 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-medium text-[var(--ink)]">{profile.name}</h4>
                <p className="mt-0.5 text-xs text-[var(--muted-strong)]">
                  内容方案选择“跟随账号”时默认使用这里的写作风格与排版模板。
                </p>
              </div>
              {profile.layout ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    navigate({
                      to: "/publishing/templates",
                      search: { channel, publicationType: profile.type, page: 1 },
                    })
                  }
                >
                  <LayoutTemplate className="size-4" />
                  管理排版模板
                </Button>
              ) : null}
            </div>
            <FormField label="默认写作风格">
              <NativeSelect
                value={
                  writingStyle.mode === WritingStyleMode.Style && writingStyle.styleId
                    ? writingStyle.styleId
                    : ""
                }
                onChange={(event) => {
                  const styleId = event.target.value;
                  updateStyle(
                    styleId
                      ? { mode: WritingStyleMode.Style, styleId }
                      : { mode: WritingStyleMode.None },
                  );
                }}
              >
                <option value="">不改写（直接使用主稿）</option>
                {availableStyles.map((style) => (
                  <option key={style.id} value={style.id}>
                    {style.name}
                    {style.builtIn ? "（内置）" : ""}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            {profile.layout ? (
              <div className="grid gap-2">
                <FormField label="默认排版策略">
                  <NativeSelect
                    value={
                      layout.mode === PublicationLayoutMode.Inherit
                        ? PublicationLayoutMode.Adaptive
                        : layout.mode
                    }
                    onChange={(event) =>
                      updateLayout({
                        mode: event.target.value as PublicationLayoutSelection["mode"],
                      })
                    }
                  >
                    <option value={PublicationLayoutMode.Adaptive}>自适应</option>
                    <option value={PublicationLayoutMode.Template}>指定排版模板</option>
                  </NativeSelect>
                </FormField>
                {layout.mode === PublicationLayoutMode.Template ? (
                  <NativeSelect
                    value={templateValue}
                    onChange={(event) => {
                      const raw = event.target.value;
                      if (!raw) {
                        updateLayout({ mode: PublicationLayoutMode.Template });
                        return;
                      }
                      const [templateId, versionToken] = raw.split(":");
                      updateLayout({
                        mode: PublicationLayoutMode.Template,
                        templateId,
                        ...(versionToken && versionToken !== "active"
                          ? { templateVersionId: versionToken }
                          : {}),
                      });
                    }}
                  >
                    <option value="">请选择排版模板</option>
                    {templates.flatMap((template) => {
                      const activeVersion =
                        template.versions.find((item) => item.id === template.activeVersionId) ??
                        template.versions.at(-1);
                      return [
                        <option key={`${template.id}:active`} value={`${template.id}:active`}>
                          {template.name}（跟随激活版本
                          {activeVersion ? ` · 当前 v${activeVersion.version}` : ""}）
                        </option>,
                        ...template.versions.map((version) => (
                          <option key={version.id} value={`${template.id}:${version.id}`}>
                            {template.name} · 锁定 v{version.version}
                          </option>
                        )),
                      ];
                    })}
                  </NativeSelect>
                ) : null}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

function AccountConnectionField({
  field,
  value,
  stored,
  placeholderOverride,
  onChange,
}: {
  field: ConnectorDefinition["fields"][number];
  value: JsonValue | undefined;
  stored: boolean;
  placeholderOverride?: string;
  onChange(value: JsonValue): void;
}) {
  return (
    <FormField label={field.label} required={field.required} helper={field.description}>
      {field.input === "boolean" ? (
        <SwitchLabel
          className="min-h-10"
          checked={Boolean(value)}
          onCheckedChange={(checked) => onChange(checked)}
          label="启用"
        />
      ) : field.input === "select" ? (
        <NativeSelect value={scalarValue(value)} onChange={(event) => onChange(event.target.value)}>
          {field.options?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      ) : (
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
          value={scalarValue(value)}
          placeholder={placeholderOverride ?? (stored ? "留空保留已有凭证" : field.placeholder)}
          onChange={(event) =>
            onChange(field.input === "number" ? Number(event.target.value) : event.target.value)
          }
        />
      )}
    </FormField>
  );
}

function fieldDefaults(definition: ConnectorDefinition | undefined): Record<string, JsonValue> {
  return Object.fromEntries(
    (definition?.fields ?? [])
      .filter((field) => field.location === "settings" && field.defaultValue !== undefined)
      .map((field) => [field.key, field.defaultValue!]),
  );
}

function defaultAccountLayouts(
  workspace: WorkspaceSnapshot | undefined,
  channel: string | undefined,
): Record<string, PublicationLayoutSelection> {
  return Object.fromEntries(
    (workspace?.publicationTypeProfiles ?? [])
      .filter((profile) => profile.channel === channel && profile.layout)
      .map((profile) => [profile.type, { mode: PublicationLayoutMode.Adaptive }]),
  );
}

function scalarValue(value: JsonValue | undefined): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}
