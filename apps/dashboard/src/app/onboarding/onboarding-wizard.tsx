import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FlaskConical,
  Link2,
  Play,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { describeError, FormError } from "#components/product/form-error.tsx";
import { notifications } from "#components/product/notifications.ts";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { startArticleGeneration } from "#platform/api/articles.ts";
import {
  createConnection,
  issueExtensionPairTicket,
  testConnection,
} from "#platform/api/connections.ts";
import { createContentPlan } from "#platform/api/content-plans.ts";
import { createIdentity } from "#platform/api/identities.ts";
import { applySourcePack } from "#platform/api/sources.ts";
import { useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import {
  EGO_BROWSER_OFFICIAL_URL,
  EXTENSION_CHROME_STORE_URL,
  EXTENSION_DIRECT_ZIP_URL,
  EXTENSION_DOCS_URL,
  formatQuickPairCode,
  pairCompanionExtension,
  pingCompanionExtension,
  type ExtensionBridgeStatus,
} from "#platform/extension-bridge.ts";
import {
  buildPresetConnectionPayload,
  MODEL_PROVIDER_PRESETS,
  type ModelProviderPreset,
} from "#platform/model-presets.ts";
import {
  buildStarterContentPlanPayload,
  DEMO_GROUNDED_DRAFT,
  ONBOARDING_STARTER_PACKS,
} from "./starter-packs.ts";
import { onboardingActions, useOnboarding } from "./use-onboarding.ts";

type WizardPhase = "model" | "starter" | "extension";

/**
 * 3-minute inline onboarding wizard:
 * 1. Pick a model preset + paste 1 API key (verified with real Tool Calling probe)
 * 2. One-click install a zero-key Starter Pack & generate the first grounded draft
 * 3. Optional 1-click browser extension pairing (Chrome Web Store primary, offline ZIP fallback, or Ego Browser)
 */
export function OnboardingWizard() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: snapshot } = useWorkspaceSnapshot();
  const { steps, pending } = useOnboarding();

  const existingChatConnection = useMemo(() => {
    if (!snapshot) return null;
    const chatDefIds = new Set(
      snapshot.connectorDefinitions
        .filter((def) => def.capabilities.includes("chat"))
        .map((def) => def.id),
    );
    return (
      snapshot.connections.find((conn) => conn.enabled && chatDefIds.has(conn.connectorId)) ?? null
    );
  }, [snapshot]);

  const hasModel = Boolean(existingChatConnection);
  const hasPlan = Boolean(snapshot?.contentPlans.length);
  const initialPhase: WizardPhase = !hasModel ? "model" : !hasPlan ? "starter" : "extension";

  const [phase, setPhase] = useState<WizardPhase>(initialPhase);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(MODEL_PROVIDER_PRESETS[0]!.id);
  const [apiKey, setApiKey] = useState("");
  const [endpointUrl, setEndpointUrl] = useState<string>(MODEL_PROVIDER_PRESETS[0]!.endpointUrl);
  const [modelName, setModelName] = useState<string>(MODEL_PROVIDER_PRESETS[0]!.defaultModel);
  const [showAdvancedModel, setShowAdvancedModel] = useState(false);
  const [showDemoPreview, setShowDemoPreview] = useState(false);
  const [modelBusy, setModelBusy] = useState(false);
  const [modelStatus, setModelStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [createdModelId, setCreatedModelId] = useState<string | null>(null);

  const [selectedPackId, setSelectedPackId] = useState<string>(ONBOARDING_STARTER_PACKS[0]!.id);
  const [starterBusy, setStarterBusy] = useState<"install" | "run" | null>(null);
  const [starterError, setStarterError] = useState<string | null>(null);
  const [installedPlanId, setInstalledPlanId] = useState<string | null>(null);

  const [extensionStatus, setExtensionStatus] = useState<ExtensionBridgeStatus | null>(null);
  const [pairBusy, setPairBusy] = useState(false);
  const [pairNotice, setPairNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [quickPairCode, setQuickPairCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const selectedPreset: ModelProviderPreset =
    MODEL_PROVIDER_PRESETS.find((item) => item.id === selectedPresetId) ??
    MODEL_PROVIDER_PRESETS[0]!;
  const selectedPack =
    ONBOARDING_STARTER_PACKS.find((item) => item.id === selectedPackId) ??
    ONBOARDING_STARTER_PACKS[0]!;

  useEffect(() => {
    if (phase === "extension") {
      void pingCompanionExtension().then(setExtensionStatus);
    }
  }, [phase]);

  if (!pending.length) return null;

  const activeModelConnectionId = createdModelId ?? existingChatConnection?.id ?? null;

  const selectPreset = (preset: ModelProviderPreset) => {
    setSelectedPresetId(preset.id);
    setEndpointUrl(preset.endpointUrl);
    setModelName(preset.defaultModel);
    setModelStatus(null);
  };

  const handleTestAndSaveModel = async () => {
    if (!apiKey.trim()) return;
    setModelBusy(true);
    setModelStatus(null);
    const payload = buildPresetConnectionPayload(selectedPreset, {
      apiKey,
      endpointUrl,
      model: modelName,
    });
    try {
      const tested = await testConnection(payload);
      if (!tested.test.success) {
        setModelStatus({ ok: false, text: tested.test.message });
        return;
      }
      const saved = await createConnection(payload);
      setCreatedModelId(saved.connection.id);
      setModelStatus({
        ok: true,
        text: `${tested.test.message}（${tested.test.latencyMs} ms）`,
      });
      await qc.invalidateQueries({ queryKey: ["workspace"] });
      await qc.invalidateQueries({ queryKey: ["connections"] });
      notifications.success("模型连接就绪", `已保存「${saved.connection.name}」`);
      setPhase(hasPlan ? "extension" : "starter");
    } catch (error) {
      setModelStatus({ ok: false, text: describeError(error) });
    } finally {
      setModelBusy(false);
    }
  };

  const installSelectedStarterPack = async (runImmediately: boolean) => {
    const modelId = activeModelConnectionId;
    if (!modelId) {
      setStarterError("请先在第 1 步连接一个对话模型。");
      setPhase("model");
      return;
    }
    setStarterBusy(runImmediately ? "run" : "install");
    setStarterError(null);
    try {
      let planId = installedPlanId;
      if (!planId) {
        const appliedPack = await applySourcePack(selectedPack.sourcePackId);
        const identityRes = await createIdentity(selectedPack.identity);
        const planRes = await createContentPlan(
          buildStarterContentPlanPayload(selectedPack, {
            identityId: identityRes.identity.id,
            sourceIds: appliedPack.created.map((source) => source.id),
            modelConnectionId: modelId,
          }),
        );
        planId = planRes.contentPlan.id;
        setInstalledPlanId(planId);
        await qc.invalidateQueries({ queryKey: ["workspace"] });
      }
      if (runImmediately) {
        const started = await startArticleGeneration({
          planId,
          requestedTopic: selectedPack.sampleTopic,
        });
        onboardingActions.dismiss();
        notifications.success("已启动首篇查证写作", "正在实时抓取原文并生成带出处母稿…");
        void navigate({ to: "/jobs/$runId", params: { runId: started.run.id } });
        return;
      }
      notifications.success(
        "行业套件已装好",
        `已自动创建「${selectedPack.planName}」与零配置数据源`,
      );
      setPhase("extension");
    } catch (error) {
      setStarterError(describeError(error));
    } finally {
      setStarterBusy(null);
    }
  };

  const handleOneClickPair = async () => {
    setPairBusy(true);
    setPairNotice(null);
    try {
      const ticketRes = await issueExtensionPairTicket();
      const origin = window.location.origin;
      const pairCode = formatQuickPairCode(origin, ticketRes.ticket);
      setQuickPairCode(pairCode);
      const liveBridge = extensionStatus?.detected
        ? extensionStatus
        : await pingCompanionExtension(500);
      if (liveBridge?.detected) {
        const bridgeRes = await pairCompanionExtension(origin, ticketRes.ticket);
        if (bridgeRes.ok) {
          setPairNotice({
            ok: true,
            text:
              bridgeRes.message ??
              `已完成一键配对（节点：${bridgeRes.nodeName ?? ticketRes.nodeName}）。现在打开扩展侧边栏「平台」页点「一键导入全部已登录平台」即可开用！`,
          });
          await qc.invalidateQueries({ queryKey: ["workspace"] });
          await qc.invalidateQueries({ queryKey: ["connections"] });
          void pingCompanionExtension().then(setExtensionStatus);
          return;
        }
        setPairNotice({
          ok: false,
          text:
            bridgeRes.error ??
            "扩展桥接未完成，可点击「复制 60 秒配对码」并粘贴到扩展「设置」页完成连接。",
        });
        return;
      }
      setPairNotice({
        ok: true,
        text: "已生成 60 秒一次性配对码！点击「复制 60 秒配对码」，粘贴到浏览器扩展「设置 → 60 秒配对码快速连接」即可立即完成配对。",
      });
      await qc.invalidateQueries({ queryKey: ["workspace"] });
      await qc.invalidateQueries({ queryKey: ["connections"] });
    } catch (error) {
      setPairNotice({ ok: false, text: describeError(error) });
    } finally {
      setPairBusy(false);
    }
  };

  const handleCopyQuickCode = () => {
    if (!quickPairCode) return;
    void navigator.clipboard?.writeText(quickPairCode);
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const phaseList: Array<{ id: WizardPhase; index: number; label: string; done: boolean }> = [
    { id: "model", index: 1, label: "连对话模型", done: hasModel || Boolean(createdModelId) },
    { id: "starter", index: 2, label: "选行业套件", done: hasPlan || Boolean(installedPlanId) },
    {
      id: "extension",
      index: 3,
      label: "配对浏览器扩展（可选）",
      done: Boolean(extensionStatus?.connected),
    },
  ];

  const completedSteps = steps.filter((s) => s.done).length;

  return (
    <AppDialog
      open
      size="medium"
      onOpenChange={(open) => {
        if (!open) onboardingActions.dismiss();
      }}
      title="3 分钟跑通第一篇带出处成稿"
      description={`无需跳页面逐项配置：贴 1 个模型 Key → 选 1 套零配置信息源 → 立刻产出首篇母稿（已完成 ${completedSteps}/${steps.length}）`}
    >
      {/* 3-Step Horizontal Segmented Stepper */}
      <div className="grid grid-cols-3 gap-1 rounded-[10px] bg-[rgba(17,24,39,0.048)] p-1 shadow-[inset_0_0.5px_1.5px_rgba(17,24,39,0.06)]">
        {phaseList.map((item) => {
          const active = phase === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setPhase(item.id)}
              className={`flex cursor-pointer items-center gap-2 rounded-[7.5px] px-3 py-2 text-left text-xs font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.985] ${
                active
                  ? "bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_3px_rgba(17,24,39,0.10),0_0.5px_1px_rgba(17,24,39,0.06)]"
                  : "text-[var(--muted-strong)] hover:bg-[rgba(255,255,255,0.5)] hover:text-[var(--ink)]"
              }`}
            >
              <span
                className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums transition-colors ${
                  item.done
                    ? "bg-[var(--success)] text-white"
                    : active
                      ? "bg-[var(--accent)] text-white shadow-[0_1px_2px_rgba(232,95,53,0.3)]"
                      : "bg-[rgba(17,24,39,0.08)] text-[var(--muted-strong)]"
                }`}
              >
                {item.done ? <Check className="size-3 stroke-[2.5]" /> : item.index}
              </span>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Phase 1: Model Presets + Paste 1 API Key */}
      {phase === "model" ? (
        <div className="mt-4 grid gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--ink)]">
                第 1 步：选择一个支持 Tool Calling 的模型服务
              </h3>
              <p className="mt-0.5 text-xs text-[var(--muted-strong)]">
                Endpoint 与推荐模型已预设完毕，你只需粘贴 1 个 API Key；系统将用真实 Tool Calling
                探针验证可用性。
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setShowDemoPreview((prev) => !prev)}>
              <Eye className="size-3.5" />
              {showDemoPreview ? "收起示例成稿" : "先看 0-Key 示例成稿"}
            </Button>
          </div>

          {showDemoPreview ? (
            <div className="grid gap-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <Badge>示例成稿预览（零 Key 可见）</Badge>
                <span className="text-[11px] text-[var(--muted)]">
                  母稿冻结 + 原句核验 + 一稿多平台自动适配
                </span>
              </div>
              <h4 className="text-sm font-semibold text-[var(--ink)]">
                {DEMO_GROUNDED_DRAFT.title}
              </h4>
              <p className="text-xs leading-5 text-[var(--muted-strong)]">
                {DEMO_GROUNDED_DRAFT.digest}
              </p>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {DEMO_GROUNDED_DRAFT.citations.map((item) => (
                  <div
                    key={item.label}
                    className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs"
                  >
                    <strong className="block text-[var(--ink)]">{item.label}</strong>
                    <span className="mt-0.5 block text-[11px] leading-4 text-[var(--muted-strong)]">
                      {item.detail}
                    </span>
                  </div>
                ))}
              </div>
              <div className="grid gap-1.5 sm:grid-cols-3">
                {DEMO_GROUNDED_DRAFT.adaptations.map((item) => (
                  <div
                    key={item.channel}
                    className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] p-2 text-[11px]"
                  >
                    <strong className="block text-[var(--ink)]">{item.channel}</strong>
                    <span className="mt-0.5 block leading-4 text-[var(--muted)]">
                      {item.preview}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {MODEL_PROVIDER_PRESETS.slice(0, 6).map((preset) => {
              const active = preset.id === selectedPreset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => selectPreset(preset)}
                  className={`grid cursor-pointer gap-1 rounded-[10px] border p-3 text-left transition-[border-color,background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.985] ${
                    active
                      ? "border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent-bg)_50%,white)] shadow-[0_0_0_1px_rgba(232,95,53,0.16),0_2px_8px_rgba(232,95,53,0.08)]"
                      : "border-[rgba(17,24,39,0.09)] bg-[var(--surface)] shadow-[0_1px_2px_rgba(17,24,39,0.03)] hover:border-[rgba(17,24,39,0.20)] hover:shadow-[0_2px_6px_rgba(17,24,39,0.05)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <strong className="text-xs font-semibold text-[var(--ink)]">
                      {preset.label}
                    </strong>
                    <span
                      className={`rounded-[5px] px-1.5 py-0.5 text-[10px] font-medium ${
                        active
                          ? "bg-[var(--accent-bg)] text-[var(--accent-strong)]"
                          : "bg-[rgba(17,24,39,0.05)] text-[var(--muted-strong)]"
                      }`}
                    >
                      {preset.badge}
                    </span>
                  </div>
                  <p className="text-[11px] leading-4 text-[var(--muted)]">{preset.summary}</p>
                </button>
              );
            })}
          </div>

          <div className="grid gap-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="wizard-api-key" className="text-xs font-medium text-[var(--ink)]">
                {selectedPreset.label} API Key
              </label>
              <div className="flex items-center gap-3 text-xs">
                {selectedPreset.keyHelpUrl ? (
                  <a
                    href={selectedPreset.keyHelpUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                  >
                    {selectedPreset.keyHelpLabel ?? "获取 API Key"}
                    <ExternalLink className="size-3" />
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => setShowAdvancedModel((prev) => !prev)}
                  className="text-[var(--muted-strong)] hover:text-[var(--ink)]"
                >
                  {showAdvancedModel ? "隐藏接口与模型" : "自定义地址 / 模型"}
                </button>
              </div>
            </div>
            <Input
              id="wizard-api-key"
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={selectedPreset.keyPlaceholder}
            />
            {showAdvancedModel ? (
              <div className="grid gap-2.5 pt-1 sm:grid-cols-2">
                <div className="grid gap-1">
                  <span className="text-[11px] text-[var(--muted-strong)]">API 地址</span>
                  <Input
                    type="url"
                    value={endpointUrl}
                    onChange={(event) => setEndpointUrl(event.target.value)}
                  />
                </div>
                <div className="grid gap-1">
                  <span className="text-[11px] text-[var(--muted-strong)]">默认模型</span>
                  <Input
                    type="text"
                    value={modelName}
                    onChange={(event) => setModelName(event.target.value)}
                  />
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-[var(--muted)]">
                将使用 <code className="font-mono">{modelName}</code>（
                <code className="font-mono">{endpointUrl}</code>），Key 仅加密保存在你本机数据库。
              </p>
            )}

            {modelStatus ? (
              <div
                role="status"
                aria-live="polite"
                className={`rounded border px-3 py-2 text-xs leading-5 ${
                  modelStatus.ok
                    ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]"
                    : "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger)]"
                }`}
              >
                {modelStatus.text}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Phase 2: 4 Zero-Key Starter Packs */}
      {phase === "starter" ? (
        <div className="mt-4 grid gap-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--ink)]">
              第 2 步：选 1 套零配置行业套件，一键装好并试跑首篇
            </h3>
            <p className="mt-0.5 text-xs text-[var(--muted-strong)]">
              所有数据源均已内置零 Key 抓取能力；一键自动建好「内容身份 + 数据源 +
              内容方案」，无需填任何复杂表单。
            </p>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {ONBOARDING_STARTER_PACKS.map((pack) => {
              const active = pack.id === selectedPack.id;
              return (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => {
                    setSelectedPackId(pack.id);
                    setInstalledPlanId(null);
                  }}
                  className={`grid cursor-pointer gap-1.5 rounded-[10px] border p-3 text-left transition-[border-color,background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.985] ${
                    active
                      ? "border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent-bg)_50%,white)] shadow-[0_0_0_1px_rgba(232,95,53,0.16),0_2px_8px_rgba(232,95,53,0.08)]"
                      : "border-[rgba(17,24,39,0.09)] bg-[var(--surface)] shadow-[0_1px_2px_rgba(17,24,39,0.03)] hover:border-[rgba(17,24,39,0.20)] hover:shadow-[0_2px_6px_rgba(17,24,39,0.05)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-xs font-semibold text-[var(--ink)]">{pack.name}</strong>
                    <Badge>{pack.badge}</Badge>
                  </div>
                  <p className="text-[11px] leading-4 text-[var(--muted-strong)]">{pack.summary}</p>
                  <span className="text-[11px] text-[var(--muted)]">
                    示例选题：{pack.sampleTopic}
                  </span>
                </button>
              );
            })}
          </div>

          {starterError ? <FormError error={new Error(starterError)} /> : null}
        </div>
      ) : null}

      {/* Phase 3: Optional 1-Click Browser Extension Pairing */}
      {phase === "extension" ? (
        <div className="mt-4 grid gap-3.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--ink)]">
                第 3 步（可选）：一键配对浏览器扩展，免 API 发布 20+ 平台
              </h3>
              <p className="mt-0.5 text-xs text-[var(--muted-strong)]">
                知乎、掘金、小红书、B 站、抖音、公众号网页版、Medium
                等均通过本机加密插件同步草稿，Cookie 绝不离机。
              </p>
            </div>
            {extensionStatus?.detected ? (
              <Badge>
                <CheckCircle2 className="mr-1 size-3 text-[var(--success)]" />
                已检测到扩展 v{extensionStatus.version}
              </Badge>
            ) : (
              <Badge>未检测到扩展（可稍后再装）</Badge>
            )}
          </div>

          <div className="grid gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs leading-5 text-[var(--muted-strong)]">
                <strong className="block text-[var(--ink)]">
                  推荐专用发布浏览器：Ego Browser（ego lite）
                </strong>
                独立工作区天然隔离高风控多账号矩阵，兼容 Chrome MV3 扩展，与 AI 剪藏工作流无缝配合。
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href={EXTENSION_CHROME_STORE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-2)]"
                >
                  <ExternalLink className="size-3.5" />
                  Chrome 商店一键安装
                </a>
                <a
                  href={EGO_BROWSER_OFFICIAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-2)]"
                >
                  <ExternalLink className="size-3.5" />
                  下载 Ego 浏览器
                </a>
                <a
                  href={EXTENSION_DIRECT_ZIP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-xs text-[var(--muted-strong)] hover:text-[var(--ink)]"
                >
                  <Download className="size-3.5" />
                  离线 ZIP（备选）
                </a>
                <a
                  href={EXTENSION_DOCS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1 rounded-[var(--radius-sm)] px-2 text-xs text-[var(--muted-strong)] hover:text-[var(--ink)]"
                >
                  安装图文指南
                </a>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
              <Button
                variant="primary"
                size="sm"
                loading={pairBusy}
                onClick={() => void handleOneClickPair()}
              >
                {!pairBusy && <Link2 className="size-3.5" />}
                {extensionStatus?.detected ? "一键零令牌配对扩展" : "生成 60 秒一键配对码"}
              </Button>
              {quickPairCode ? (
                <Button variant="secondary" size="sm" onClick={handleCopyQuickCode}>
                  {copiedCode ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  {copiedCode ? "已复制 60 秒配对码" : "复制 60 秒配对码"}
                </Button>
              ) : null}
            </div>

            {pairNotice ? (
              <div
                role="status"
                aria-live="polite"
                className={`rounded border px-3 py-2 text-xs leading-5 ${
                  pairNotice.ok
                    ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]"
                    : "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger)]"
                }`}
              >
                {pairNotice.text}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <AppDialogFooter className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={() => onboardingActions.dismiss()}>
          稍后再配，先逛工作台
        </Button>

        {phase === "model" ? (
          <div className="flex gap-2">
            {hasModel ? (
              <Button variant="secondary" size="sm" onClick={() => setPhase("starter")}>
                沿用已有模型，下一步
                <ArrowRight className="size-3.5" />
              </Button>
            ) : null}
            <Button
              variant="primary"
              size="sm"
              loading={modelBusy}
              disabled={!apiKey.trim()}
              onClick={() => void handleTestAndSaveModel()}
            >
              {!modelBusy && <FlaskConical className="size-3.5" />}
              验证 Tool Calling 并保存
            </Button>
          </div>
        ) : null}

        {phase === "starter" ? (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              loading={starterBusy === "install"}
              disabled={Boolean(starterBusy)}
              onClick={() => void installSelectedStarterPack(false)}
            >
              <Sparkles className="size-3.5" />
              仅装好套件，下一步配对扩展
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={starterBusy === "run"}
              disabled={Boolean(starterBusy)}
              onClick={() => void installSelectedStarterPack(true)}
            >
              {starterBusy !== "run" && <Play className="size-3.5" />}
              一键装好并生成第一篇
            </Button>
          </div>
        ) : null}

        {phase === "extension" ? (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onboardingActions.dismiss();
                void navigate({ to: "/content-plans", search: { page: 1 } });
              }}
            >
              去查看内容方案
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                onboardingActions.dismiss();
                void navigate({ to: "/workspace" });
              }}
            >
              完成引导
              <ArrowRight className="size-3.5" />
            </Button>
          </div>
        ) : null}
      </AppDialogFooter>
    </AppDialog>
  );
}
