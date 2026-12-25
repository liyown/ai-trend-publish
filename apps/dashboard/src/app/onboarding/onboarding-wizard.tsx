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
  Loader2,
  Play,
  RefreshCw,
  Send,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { describeError, FormError } from "#components/product/form-error.tsx";
import { notifications } from "#components/product/notifications.ts";
import { Badge } from "#components/ui/badge.tsx";
import { Button, buttonVariants } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { startArticleGeneration, startPublication } from "#platform/api/articles.ts";
import { formatBecomeOpcPlan, useBecomeOpcStatus } from "#platform/api/becomeopc.ts";
import { createChannelAccount, testChannelAccount } from "#platform/api/channel-accounts.ts";
import {
  createConnection,
  issueExtensionPairTicket,
  testConnection,
} from "#platform/api/connections.ts";
import { createContentPlan } from "#platform/api/content-plans.ts";
import { createIdentity } from "#platform/api/identities.ts";
import { applySourcePack } from "#platform/api/sources.ts";
import { JobStatus, JobType } from "#platform/api/types.ts";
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
  buildOnboardingDestinations,
  buildOnboardingWeixinAccountPayload,
  resolveInitialWizardPhase,
  type WeixinOnboardingMode,
  type WizardPhase,
} from "./onboarding-helpers.ts";
import {
  buildStarterContentPlanPayload,
  DEMO_GROUNDED_DRAFT,
  ONBOARDING_STARTER_PACKS,
} from "./starter-packs.ts";
import { onboardingActions, useOnboarding } from "./use-onboarding.ts";

type AccountSetupTab = "weixin" | "extension";

/**
 * 4-step end-to-end onboarding wizard:
 * 1. Pick a model preset + paste 1 API key (verified with real Tool Calling probe)
 * 2. One-click install a zero-key Starter Pack (& optionally kick off first grounded draft)
 * 3. Configure a publishing account (WeChat Official Account via Hosted Relay / Direct, or Browser Extension)
 * 4. Deliver the first draft to the publishing account
 */
export function OnboardingWizard() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: snapshot } = useWorkspaceSnapshot();
  const { data: becomeOpc } = useBecomeOpcStatus();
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
  const hasAccount = Boolean(snapshot?.channelAccounts.length);
  const hasPublished = Boolean(
    snapshot &&
    (snapshot.publications.length > 0 ||
      snapshot.jobs.some(
        (job) => job.type === JobType.PublishContent && job.status === JobStatus.Succeeded,
      )),
  );
  const initialPhase = resolveInitialWizardPhase({ hasModel, hasPlan, hasAccount });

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
  const [startedGenRunId, setStartedGenRunId] = useState<string | null>(null);

  const [accountTab, setAccountTab] = useState<AccountSetupTab>("weixin");
  const [weixinMode, setWeixinMode] = useState<WeixinOnboardingMode>("relay");
  const [accountName, setAccountName] = useState("我的公众号");
  const [weixinAppId, setWeixinAppId] = useState("");
  const [weixinAppSecret, setWeixinAppSecret] = useState("");
  const [relayUrl, setRelayUrl] = useState("");
  const [relayToken, setRelayToken] = useState("");
  const [httpProxy, setHttpProxy] = useState("");
  const [accountTestBusy, setAccountTestBusy] = useState(false);
  const [accountSaveBusy, setAccountSaveBusy] = useState(false);
  const [accountNotice, setAccountNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [createdAccountId, setCreatedAccountId] = useState<string | null>(null);

  const [extensionStatus, setExtensionStatus] = useState<ExtensionBridgeStatus | null>(null);
  const [pairBusy, setPairBusy] = useState(false);
  const [pairNotice, setPairNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [quickPairCode, setQuickPairCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const [selectedPackageId, setSelectedPackageId] = useState<string>("");
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [deliverBusy, setDeliverBusy] = useState(false);
  const [deliverError, setDeliverError] = useState<string | null>(null);
  const [generatingInFinalStep, setGeneratingInFinalStep] = useState(false);

  const managedRelayUrl = becomeOpc?.managedRelayUrl ?? "https://weixin.liuyaowen.cn";
  const relayUrlInitialized = useRef(false);
  const normalizeUrl = (value: string) => value.trim().replace(/\/+$/, "").toLowerCase();
  const effectiveRelayUrl = relayUrl.trim();
  const usesManagedRelayToken =
    weixinMode === "relay" &&
    Boolean(becomeOpc?.entitled) &&
    normalizeUrl(effectiveRelayUrl) === normalizeUrl(managedRelayUrl);

  const selectedPreset: ModelProviderPreset =
    MODEL_PROVIDER_PRESETS.find((item) => item.id === selectedPresetId) ??
    MODEL_PROVIDER_PRESETS[0]!;
  const selectedPack =
    ONBOARDING_STARTER_PACKS.find((item) => item.id === selectedPackId) ??
    ONBOARDING_STARTER_PACKS[0]!;

  const sortedPackages = useMemo(
    () =>
      [...(snapshot?.contentPackages ?? [])].sort((left, right) =>
        right.createdAt.localeCompare(left.createdAt),
      ),
    [snapshot?.contentPackages],
  );
  const enabledAccounts = useMemo(
    () => (snapshot?.channelAccounts ?? []).filter((account) => account.enabled !== false),
    [snapshot?.channelAccounts],
  );
  const activeGenerationJob = useMemo(
    () =>
      snapshot?.jobs.find(
        (job) =>
          (job.type === JobType.GenerateArticle || job.type === JobType.RunAutomation) &&
          (job.status === JobStatus.Queued || job.status === JobStatus.Running),
      ) ?? null,
    [snapshot?.jobs],
  );
  const trackedGenerationJob = useMemo(
    () =>
      startedGenRunId
        ? (snapshot?.jobs.find((job) => job.runId === startedGenRunId) ?? null)
        : null,
    [snapshot?.jobs, startedGenRunId],
  );
  const isGeneratingDraft = Boolean(
    activeGenerationJob ||
    (startedGenRunId &&
      (!trackedGenerationJob ||
        trackedGenerationJob.status === JobStatus.Queued ||
        trackedGenerationJob.status === JobStatus.Running)),
  );
  const generationTerminalError =
    trackedGenerationJob &&
    (trackedGenerationJob.status === JobStatus.Failed ||
      trackedGenerationJob.status === JobStatus.NeedsAttention)
      ? trackedGenerationJob.error || "首篇母稿生成未成功，请重试或查看运行详情。"
      : null;

  useEffect(() => {
    if (!relayUrlInitialized.current && becomeOpc?.entitled) {
      relayUrlInitialized.current = true;
      setRelayUrl((current) => current || managedRelayUrl);
    }
  }, [becomeOpc?.entitled, managedRelayUrl]);

  useEffect(() => {
    if (phase === "publish-account" && accountTab === "extension") {
      void pingCompanionExtension().then(setExtensionStatus);
    }
  }, [phase, accountTab]);

  useEffect(() => {
    if (!selectedPackageId && sortedPackages[0]) {
      setSelectedPackageId(sortedPackages[0].id);
    }
  }, [selectedPackageId, sortedPackages]);

  useEffect(() => {
    if (selectedAccountIds.length === 0) {
      const preferred =
        (createdAccountId && enabledAccounts.find((item) => item.id === createdAccountId)?.id) ||
        enabledAccounts[0]?.id;
      if (preferred) setSelectedAccountIds([preferred]);
    }
  }, [createdAccountId, enabledAccounts, selectedAccountIds.length]);

  useEffect(() => {
    if (phase !== "first-publish" || sortedPackages.length > 0) return;
    if (!isGeneratingDraft) return;
    const timer = window.setInterval(() => {
      void qc.invalidateQueries({ queryKey: ["workspace"] });
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [phase, sortedPackages.length, isGeneratingDraft, qc]);

  if (!pending.length) return null;

  const activeModelConnectionId = createdModelId ?? existingChatConnection?.id ?? null;
  const activePlanId = installedPlanId ?? snapshot?.contentPlans[0]?.id ?? null;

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
      setPhase(hasPlan ? (hasAccount ? "first-publish" : "publish-account") : "starter");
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
        setStartedGenRunId(started.run.id);
        await qc.invalidateQueries({ queryKey: ["workspace"] });
        notifications.success(
          "首篇母稿已在后台启动生成",
          "趁母稿生成的间隙，现在配好发布账号，即可完成首次草稿投递。",
        );
        setPhase(hasAccount ? "first-publish" : "publish-account");
        return;
      }
      notifications.success(
        "行业套件已装好",
        `已自动创建「${selectedPack.planName}」与零配置数据源`,
      );
      setPhase(hasAccount ? "first-publish" : "publish-account");
    } catch (error) {
      setStarterError(describeError(error));
    } finally {
      setStarterBusy(null);
    }
  };

  const buildWeixinPayload = () =>
    buildOnboardingWeixinAccountPayload({
      mode: weixinMode,
      name: accountName,
      appId: weixinAppId,
      appSecret: weixinAppSecret,
      relayUrl: effectiveRelayUrl,
      relayToken,
      usesManagedRelayToken,
      httpProxy,
    });

  const canSubmitWeixinAccount = Boolean(
    accountName.trim() &&
    weixinAppId.trim() &&
    weixinAppSecret.trim() &&
    (weixinMode === "direct" ||
      (effectiveRelayUrl && (usesManagedRelayToken || relayToken.trim()))),
  );

  const handleTestWeixinAccount = async () => {
    if (!canSubmitWeixinAccount) return;
    setAccountTestBusy(true);
    setAccountNotice(null);
    try {
      const response = await testChannelAccount(buildWeixinPayload());
      setAccountNotice({
        ok: response.test.success,
        text: `${response.test.message}（${response.test.latencyMs} ms）`,
      });
    } catch (error) {
      setAccountNotice({ ok: false, text: describeError(error) });
    } finally {
      setAccountTestBusy(false);
    }
  };

  const handleSaveWeixinAccount = async () => {
    if (!canSubmitWeixinAccount) return;
    setAccountSaveBusy(true);
    setAccountNotice(null);
    try {
      const saved = await createChannelAccount(buildWeixinPayload());
      setCreatedAccountId(saved.channelAccount.id);
      setSelectedAccountIds([saved.channelAccount.id]);
      await qc.invalidateQueries({ queryKey: ["workspace"] });
      await qc.invalidateQueries({ queryKey: ["channel-accounts"] });
      notifications.success(
        "发布账号已保存",
        `「${saved.channelAccount.name}」已就绪，现在可以完成首次草稿投递。`,
      );
      setPhase("first-publish");
    } catch (error) {
      setAccountNotice({ ok: false, text: describeError(error) });
    } finally {
      setAccountSaveBusy(false);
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
              `已完成一键配对（节点：${bridgeRes.nodeName ?? ticketRes.nodeName}）。打开扩展侧边栏「平台」页点「一键导入全部已登录平台」，再点下方「刷新账号列表」即可进入首次投递！`,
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

  const handleGenerateFirstDraftInFinalStep = async () => {
    if (!activePlanId) {
      setPhase("starter");
      return;
    }
    setGeneratingInFinalStep(true);
    setDeliverError(null);
    try {
      const started = await startArticleGeneration({
        planId: activePlanId,
        requestedTopic: selectedPack.sampleTopic,
      });
      setStartedGenRunId(started.run.id);
      await qc.invalidateQueries({ queryKey: ["workspace"] });
      notifications.success("已启动首篇母稿生成", "完成后将自动出现在下方列表中，可直接投递草稿。");
    } catch (error) {
      setDeliverError(describeError(error));
    } finally {
      setGeneratingInFinalStep(false);
    }
  };

  const handleDeliverFirstDraft = async () => {
    const packageId = selectedPackageId || sortedPackages[0]?.id;
    const destinations = buildOnboardingDestinations(
      selectedAccountIds,
      enabledAccounts,
      snapshot?.channelDefinitions ?? [],
    );
    if (!packageId || !destinations.length) return;
    setDeliverBusy(true);
    setDeliverError(null);
    try {
      const started = await startPublication({ packageId, destinations });
      await qc.invalidateQueries({ queryKey: ["workspace"] });
      onboardingActions.dismiss();
      notifications.success(
        "首篇草稿投递已启动",
        `正在向 ${destinations.length} 个发布账号送达草稿，请在运行详情页实时验收。`,
      );
      void navigate({ to: "/jobs/$runId", params: { runId: started.run.id } });
    } catch (error) {
      setDeliverError(describeError(error));
    } finally {
      setDeliverBusy(false);
    }
  };

  const toggleAccountSelection = (accountId: string) => {
    setSelectedAccountIds((prev) =>
      prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId],
    );
  };

  const phaseList: Array<{ id: WizardPhase; index: number; label: string; done: boolean }> = [
    { id: "model", index: 1, label: "连对话模型", done: hasModel || Boolean(createdModelId) },
    { id: "starter", index: 2, label: "选行业套件", done: hasPlan || Boolean(installedPlanId) },
    {
      id: "publish-account",
      index: 3,
      label: "配发布账号",
      done: hasAccount || Boolean(createdAccountId),
    },
    { id: "first-publish", index: 4, label: "首次投递", done: hasPublished },
  ];

  const completedSteps = steps.filter((s) => s.done).length;
  const channelById = useMemo(
    () => new Map((snapshot?.channelDefinitions ?? []).map((item) => [item.id, item])),
    [snapshot?.channelDefinitions],
  );

  return (
    <AppDialog
      open
      size="medium"
      onOpenChange={(open) => {
        if (!open) onboardingActions.dismiss();
      }}
      title="4 步跑通从首篇母稿到草稿箱首发"
      description={`贴 1 个模型 Key → 装 1 套零配置信息源 → 配好发布账号 → 完成首次草稿投递（已完成 ${completedSteps}/${steps.length}）`}
    >
      {/* 4-Step Horizontal Segmented Stepper */}
      <div className="grid grid-cols-2 gap-1 rounded-[10px] bg-[rgba(17,24,39,0.048)] p-1 shadow-[inset_0_0.5px_1.5px_rgba(17,24,39,0.06)] sm:grid-cols-4">
        {phaseList.map((item) => {
          const active = phase === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setPhase(item.id)}
              className={`flex cursor-pointer items-center gap-2 rounded-[7.5px] px-2.5 py-2 text-left text-xs font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.985] ${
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
              第 2 步：选 1 套零配置行业套件，一键装好并启动首篇母稿
            </h3>
            <p className="mt-0.5 text-xs text-[var(--muted-strong)]">
              所有数据源均已内置零 Key 抓取能力；装好后可在后台同步生成首篇母稿，同时继续第 3
              步配置发布账号。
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

      {/* Phase 3: Create Publishing Account (WeChat API / Hosted Relay or Browser Extension) */}
      {phase === "publish-account" ? (
        <div className="mt-4 grid gap-3.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--ink)]">
                第 3 步：配置你的首个发布账号（微信公众号 / 浏览器扩展）
              </h3>
              <p className="mt-0.5 text-xs text-[var(--muted-strong)]">
                微信公众号支持内置默认封面兜底，无需额外生图 Key 即可直接投递草稿箱。
              </p>
            </div>
            {enabledAccounts.length > 0 ? (
              <Badge tone="success">已有 {enabledAccounts.length} 个可用账号</Badge>
            ) : null}
          </div>

          {enabledAccounts.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-xs text-[var(--success)]">
              <span>已就绪账号：{enabledAccounts.map((item) => item.name).join("、")}</span>
              <Button variant="secondary" size="sm" onClick={() => setPhase("first-publish")}>
                直接去首次投递
                <ArrowRight className="size-3.5" />
              </Button>
            </div>
          ) : null}

          <div className="inline-flex w-fit gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1 text-xs">
            <button
              type="button"
              onClick={() => setAccountTab("weixin")}
              className={`cursor-pointer rounded-[6px] px-3 py-1.5 font-medium transition-colors ${
                accountTab === "weixin"
                  ? "bg-[var(--surface)] text-[var(--ink)] shadow-xs"
                  : "text-[var(--muted-strong)] hover:text-[var(--ink)]"
              }`}
            >
              微信公众号（官方 API / Relay）
            </button>
            <button
              type="button"
              onClick={() => setAccountTab("extension")}
              className={`cursor-pointer rounded-[6px] px-3 py-1.5 font-medium transition-colors ${
                accountTab === "extension"
                  ? "bg-[var(--surface)] text-[var(--ink)] shadow-xs"
                  : "text-[var(--muted-strong)] hover:text-[var(--ink)]"
              }`}
            >
              浏览器扩展（知乎 / 掘金 / 小红书等）
            </button>
          </div>

          {accountTab === "weixin" ? (
            <div className="grid gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3.5">
              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    setWeixinMode("relay");
                    setAccountNotice(null);
                  }}
                  className={`grid cursor-pointer gap-1 rounded-[8px] border p-2.5 text-left text-xs transition ${
                    weixinMode === "relay"
                      ? "border-[var(--accent)] bg-[var(--accent-bg)]"
                      : "border-[var(--border)] bg-[var(--surface-2)] hover:border-[rgba(17,24,39,0.2)]"
                  }`}
                >
                  <strong className="text-[var(--ink)]">托管 / 自建 Relay（免固定 IP）</strong>
                  <span className="text-[11px] text-[var(--muted-strong)]">
                    无需自备国内服务器，支持 BecomeOPC 托管 Relay 或自建 Relay。
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWeixinMode("direct");
                    setAccountNotice(null);
                  }}
                  className={`grid cursor-pointer gap-1 rounded-[8px] border p-2.5 text-left text-xs transition ${
                    weixinMode === "direct"
                      ? "border-[var(--accent)] bg-[var(--accent-bg)]"
                      : "border-[var(--border)] bg-[var(--surface-2)] hover:border-[rgba(17,24,39,0.2)]"
                  }`}
                >
                  <strong className="text-[var(--ink)]">微信公众号直连（固定 IP / 代理）</strong>
                  <span className="text-[11px] text-[var(--muted-strong)]">
                    适合服务器已有固定公网 IP 或使用账号级住宅 HTTP 代理。
                  </span>
                </button>
              </div>

              {weixinMode === "relay" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--accent-border)] bg-[var(--accent-bg)] px-3 py-2 text-xs">
                  <span className="leading-5 text-[var(--ink)]">
                    {becomeOpc?.entitled
                      ? `已连接 BecomeOPC（${formatBecomeOpcPlan(becomeOpc.plan)}），已自动填入托管 Relay 地址并免填 Token。`
                      : "使用 BecomeOPC 托管 Relay 可免自建 VPS；若已自建 Relay，直接填写下方 Relay 地址与 Token 即可。"}
                  </span>
                  {!becomeOpc?.entitled ? (
                    <a
                      href={
                        becomeOpc?.urls.subscribe ?? "https://becomeopc.com/trendpublish/zh#pricing"
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                    >
                      了解托管 Relay
                      <ExternalLink className="size-3" />
                    </a>
                  ) : null}
                </div>
              ) : null}

              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="grid gap-1 sm:col-span-2">
                  <label htmlFor="wizard-wx-name" className="text-xs font-medium text-[var(--ink)]">
                    账号名称
                  </label>
                  <Input
                    id="wizard-wx-name"
                    value={accountName}
                    onChange={(event) => setAccountName(event.target.value)}
                    placeholder="例如：我的科技观察公众号"
                  />
                </div>
                <div className="grid gap-1">
                  <label
                    htmlFor="wizard-wx-appid"
                    className="text-xs font-medium text-[var(--ink)]"
                  >
                    AppID
                  </label>
                  <Input
                    id="wizard-wx-appid"
                    value={weixinAppId}
                    onChange={(event) => setWeixinAppId(event.target.value)}
                    placeholder="wx..."
                  />
                </div>
                <div className="grid gap-1">
                  <label
                    htmlFor="wizard-wx-secret"
                    className="text-xs font-medium text-[var(--ink)]"
                  >
                    AppSecret
                  </label>
                  <Input
                    id="wizard-wx-secret"
                    type="password"
                    value={weixinAppSecret}
                    onChange={(event) => setWeixinAppSecret(event.target.value)}
                    placeholder="微信公众号开发者密钥"
                  />
                </div>
                {weixinMode === "relay" ? (
                  <>
                    <div className="grid gap-1">
                      <label
                        htmlFor="wizard-wx-relay-url"
                        className="text-xs font-medium text-[var(--ink)]"
                      >
                        Relay 地址
                      </label>
                      <Input
                        id="wizard-wx-relay-url"
                        type="url"
                        value={relayUrl}
                        onChange={(event) => setRelayUrl(event.target.value)}
                        placeholder={managedRelayUrl}
                      />
                    </div>
                    <div className="grid gap-1">
                      <label
                        htmlFor="wizard-wx-relay-token"
                        className="text-xs font-medium text-[var(--ink)]"
                      >
                        Relay Token{usesManagedRelayToken ? "（已自动托管）" : ""}
                      </label>
                      <Input
                        id="wizard-wx-relay-token"
                        type="password"
                        value={relayToken}
                        disabled={usesManagedRelayToken}
                        onChange={(event) => setRelayToken(event.target.value)}
                        placeholder={
                          usesManagedRelayToken
                            ? "已由 BecomeOPC 订阅自动托管（留空即可）"
                            : "填入 Relay 访问令牌"
                        }
                      />
                    </div>
                  </>
                ) : (
                  <div className="grid gap-1 sm:col-span-2">
                    <label
                      htmlFor="wizard-wx-proxy"
                      className="text-xs font-medium text-[var(--ink)]"
                    >
                      账号级 HTTP 代理（可选）
                    </label>
                    <Input
                      id="wizard-wx-proxy"
                      type="password"
                      value={httpProxy}
                      onChange={(event) => setHttpProxy(event.target.value)}
                      placeholder="http://user:pass@proxy.example.com:8080（有固定出口 IP 可留空）"
                    />
                  </div>
                )}
              </div>

              <p className="text-[11px] leading-4 text-[var(--muted)]">
                封面兜底说明：未配置生图连接时会自动使用内置默认封面生成并投递草稿；如需 AI
                定制封面，后续可在「设置 → 连接」添加 MiniMax 或通义万相（DashScope）。
              </p>

              {accountNotice ? (
                <div
                  role="status"
                  aria-live="polite"
                  className={`rounded border px-3 py-2 text-xs leading-5 ${
                    accountNotice.ok
                      ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]"
                      : "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger)]"
                  }`}
                >
                  {accountNotice.text}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="grid gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="text-xs leading-5 text-[var(--muted-strong)]">
                  <strong className="block text-[var(--ink)]">
                    配对浏览器扩展，导入已登录平台即可自动建号
                  </strong>
                  <span>
                    8 个专用驱动（知乎、掘金、简书、博客园、B
                    站、小红书、今日头条、CSDN）为稳定渠道；12
                    个通用编辑器注入渠道（公众号网页版、微博、抖音、Medium 等）为实验性渠道，Cookie
                    全程仅加密存于本机。
                  </span>
                </div>
                {extensionStatus?.detected ? (
                  <Badge>
                    <CheckCircle2 className="mr-1 size-3 text-[var(--success)]" />
                    已检测到扩展 v{extensionStatus.version}
                  </Badge>
                ) : (
                  <Badge>未检测到扩展</Badge>
                )}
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
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void qc.invalidateQueries({ queryKey: ["workspace"] })}
                >
                  <RefreshCw className="size-3.5" />
                  刷新账号列表
                </Button>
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
          )}
        </div>
      ) : null}

      {/* Phase 4: First Draft Delivery */}
      {phase === "first-publish" ? (
        <div className="mt-4 grid gap-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--ink)]">
              第 4 步：完成首次草稿投递，走通完整发布链路
            </h3>
            <p className="mt-0.5 text-xs text-[var(--muted-strong)]">
              选择已生成的母稿与目标发布账号，一键送达目标平台草稿箱验收（默认仅存草稿，不会误群发）。
            </p>
          </div>

          {hasPublished ? (
            <div className="flex items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2.5 text-xs text-[var(--success)]">
              <CheckCircle2 className="size-4 shrink-0" />
              <span>已完成首次草稿投递！你仍可在下方再次试投或直接完成引导进入工作台。</span>
            </div>
          ) : null}

          <div className="grid gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3.5">
            {/* Step 4A: Master draft readiness */}
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs font-semibold text-[var(--ink)]">
                  1. 选择要投递的母稿
                </strong>
                {sortedPackages.length > 0 ? (
                  <Badge tone="success">已就绪 {sortedPackages.length} 篇</Badge>
                ) : isGeneratingDraft ? (
                  <Badge>
                    <Loader2 className="mr-1 size-3 animate-spin" />
                    首篇母稿生成中…
                  </Badge>
                ) : generationTerminalError ? (
                  <Badge tone="danger">生成未成功</Badge>
                ) : (
                  <Badge tone="warning">尚未生成母稿</Badge>
                )}
              </div>

              {sortedPackages.length > 0 ? (
                <div className="grid gap-1.5">
                  {sortedPackages.slice(0, 3).map((pkg) => {
                    const checked = (selectedPackageId || sortedPackages[0]?.id) === pkg.id;
                    return (
                      <button
                        key={pkg.id}
                        type="button"
                        onClick={() => setSelectedPackageId(pkg.id)}
                        className={`flex cursor-pointer items-start justify-between gap-2 rounded-[8px] border px-3 py-2 text-left text-xs transition ${
                          checked
                            ? "border-[var(--accent)] bg-[var(--accent-bg)]"
                            : "border-[var(--border)] bg-[var(--surface-2)] hover:border-[rgba(17,24,39,0.2)]"
                        }`}
                      >
                        <span className="min-w-0">
                          <strong className="block truncate text-[var(--ink)]">
                            {pkg.contentPackage.document.title}
                          </strong>
                          <span className="mt-0.5 block truncate text-[11px] text-[var(--muted-strong)]">
                            {pkg.contentPackage.document.digest}
                          </span>
                        </span>
                        {checked ? (
                          <Check className="mt-0.5 size-3.5 shrink-0 text-[var(--accent)]" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : isGeneratingDraft ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-xs text-[var(--muted-strong)]">
                  <span>母稿正在后台抓取查证并成稿，完成后会自动出现在此处（每 3 秒刷新）。</span>
                  <div className="flex gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void qc.invalidateQueries({ queryKey: ["workspace"] })}
                    >
                      <RefreshCw className="size-3.5" />
                      立即刷新
                    </Button>
                    {startedGenRunId ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          onboardingActions.dismiss();
                          void navigate({ to: "/jobs/$runId", params: { runId: startedGenRunId } });
                        }}
                      >
                        查看生成实时进度
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-xs text-[var(--muted-strong)]">
                  <span className={generationTerminalError ? "text-[var(--danger)]" : undefined}>
                    {generationTerminalError ??
                      (startedGenRunId
                        ? "上次运行未产出新母稿，可查看运行详情或重新试跑一篇。"
                        : "还没有已生成的母稿，可立即基于当前内容方案试跑一篇。")}
                  </span>
                  <div className="flex gap-2">
                    {startedGenRunId ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          onboardingActions.dismiss();
                          void navigate({ to: "/jobs/$runId", params: { runId: startedGenRunId } });
                        }}
                      >
                        查看运行详情
                      </Button>
                    ) : null}
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={generatingInFinalStep}
                      onClick={() => void handleGenerateFirstDraftInFinalStep()}
                    >
                      {!generatingInFinalStep && <Play className="size-3.5" />}
                      立即生成首篇母稿
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* Step 4B: Publishing account selection */}
            <div className="grid gap-1.5 border-t border-[var(--border)] pt-3">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs font-semibold text-[var(--ink)]">
                  2. 选择投递的目标发布账号
                </strong>
                {enabledAccounts.length > 0 ? (
                  <span className="text-[11px] text-[var(--muted)]">
                    已选 {selectedAccountIds.length} 个
                  </span>
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => setPhase("publish-account")}>
                    去配置发布账号
                  </Button>
                )}
              </div>

              {enabledAccounts.length > 0 ? (
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {enabledAccounts.map((account) => {
                    const checked = selectedAccountIds.includes(account.id);
                    const ch = channelById.get(account.channel);
                    const experimental = ch?.tier === "experimental";
                    return (
                      <button
                        key={account.id}
                        type="button"
                        onClick={() => toggleAccountSelection(account.id)}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-left text-xs transition ${
                          checked
                            ? "border-[var(--accent)] bg-[var(--accent-bg)]"
                            : "border-[var(--border)] bg-[var(--surface-2)] hover:border-[rgba(17,24,39,0.2)]"
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5">
                            <strong className="truncate text-[var(--ink)]">{account.name}</strong>
                            <Badge tone={experimental ? "warning" : "success"}>
                              {experimental ? "实验性" : "稳定"}
                            </Badge>
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-[var(--muted)]">
                            {ch?.name ?? account.channel}
                          </span>
                        </span>
                        {checked ? (
                          <Check className="size-3.5 shrink-0 text-[var(--accent)]" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-xs text-[var(--muted-strong)]">
                  暂未检测到已启用的发布账号，请先返回第 3 步添加微信公众号或浏览器扩展账号。
                </p>
              )}
            </div>

            {deliverError ? <FormError error={new Error(deliverError)} /> : null}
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
              仅装好套件，下一步配账号
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={starterBusy === "run"}
              disabled={Boolean(starterBusy)}
              onClick={() => void installSelectedStarterPack(true)}
            >
              {starterBusy !== "run" && <Play className="size-3.5" />}
              装好并生成母稿，继续配账号
            </Button>
          </div>
        ) : null}

        {phase === "publish-account" ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onboardingActions.dismiss();
                void navigate({ to: "/publishing", search: { page: 1, channel: undefined } });
              }}
            >
              配置其他 API 渠道
            </Button>
            {accountTab === "weixin" ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={accountTestBusy}
                  disabled={!canSubmitWeixinAccount}
                  onClick={() => void handleTestWeixinAccount()}
                >
                  {!accountTestBusy && <FlaskConical className="size-3.5" />}
                  测试连接
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={accountSaveBusy}
                  disabled={!canSubmitWeixinAccount}
                  onClick={() => void handleSaveWeixinAccount()}
                >
                  保存并去首次投递
                  <ArrowRight className="size-3.5" />
                </Button>
              </>
            ) : (
              <Button variant="primary" size="sm" onClick={() => setPhase("first-publish")}>
                下一步：首次草稿投递
                <ArrowRight className="size-3.5" />
              </Button>
            )}
          </div>
        ) : null}

        {phase === "first-publish" ? (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onboardingActions.dismiss();
                void navigate({ to: "/workspace" });
              }}
            >
              {hasPublished ? "完成引导" : "稍后在内容包页投递"}
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={deliverBusy}
              disabled={!sortedPackages.length || !selectedAccountIds.length}
              onClick={() => void handleDeliverFirstDraft()}
            >
              {!deliverBusy && <Send className="size-3.5" />}
              投递首篇草稿
            </Button>
          </div>
        ) : null}
      </AppDialogFooter>
    </AppDialog>
  );
}
