import { expect, test } from "vitest";
import { ChannelId, JobStatus, JobType, PublicationLayoutMode } from "@trendpublish/contracts";
import type { WorkspaceSnapshot } from "#platform/api/types.ts";
import {
  buildOnboardingDestinations,
  buildOnboardingWeixinAccountPayload,
  resolveInitialWizardPhase,
} from "./onboarding-helpers.ts";
import {
  deriveSetupSteps,
  isSetupComplete,
  pendingSteps,
  shouldShowWizard,
} from "./setup-progress.ts";

function snapshot(overrides: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  return {
    connections: [],
    connectorDefinitions: [
      { id: "chat-c", capabilities: ["chat"] } as never,
      { id: "image-c", capabilities: ["image"] } as never,
    ],
    channelAccounts: [],
    contentPlans: [],
    publications: [],
    jobs: [],
    ...overrides,
  } as WorkspaceSnapshot;
}

function connection(connectorId: string) {
  return { id: `conn-${connectorId}`, connectorId, enabled: true } as never;
}

test("derives path-to-first-publish steps from the workspace snapshot", () => {
  const empty = deriveSetupSteps(snapshot());
  expect(empty.map((step) => step.id)).toEqual(["model", "image", "channel", "plan", "trial"]);
  expect(empty.every((step) => !step.done)).toBe(true);

  // Generating a master draft alone (whether GenerateArticle or draft-only RunAutomation)
  // does not satisfy first draft delivery when no publication exists.
  const onlyGenerated = deriveSetupSteps(
    snapshot({
      connections: [connection("chat-c")],
      channelAccounts: [{ id: "acc" } as never],
      contentPlans: [{ id: "plan" } as never],
      jobs: [
        { type: JobType.GenerateArticle, status: JobStatus.Succeeded } as never,
        { type: JobType.RunAutomation, status: JobStatus.Succeeded } as never,
      ],
    }),
  );
  expect(onlyGenerated.find((step) => step.id === "trial")?.done).toBe(false);
  expect(isSetupComplete(onlyGenerated)).toBe(false);

  const configured = deriveSetupSteps(
    snapshot({
      connections: [connection("chat-c"), connection("image-c")],
      channelAccounts: [{ id: "acc" } as never],
      contentPlans: [{ id: "plan" } as never],
      jobs: [{ type: JobType.PublishContent, status: JobStatus.Succeeded } as never],
    }),
  );
  expect(configured.every((step) => step.done)).toBe(true);
  expect(isSetupComplete(configured)).toBe(true);
});

test("image step is optional for setup completion and WeChat uses default cover fallback", () => {
  const steps = deriveSetupSteps(
    snapshot({
      connections: [connection("chat-c")],
      channelAccounts: [{ id: "acc" } as never],
      contentPlans: [{ id: "plan" } as never],
      publications: [{ id: "pub-1" } as never],
    }),
  );
  const imageStep = steps.find((step) => step.id === "image");
  expect(imageStep?.done).toBe(false);
  expect(imageStep?.optional).toBe(true);
  expect(imageStep?.description).toContain("默认封面");
  expect(isSetupComplete(steps)).toBe(true);
});

test("wizard shows while incomplete and not dismissed, hides when dismissed or complete", () => {
  const steps = deriveSetupSteps(snapshot());
  expect(shouldShowWizard(steps, { skipped: [], dismissed: false })).toBe(true);
  expect(shouldShowWizard(steps, { skipped: [], dismissed: true })).toBe(false);

  const done = deriveSetupSteps(
    snapshot({
      connections: [connection("chat-c"), connection("image-c")],
      channelAccounts: [{ id: "acc" } as never],
      contentPlans: [{ id: "plan" } as never],
      publications: [{ id: "pub-1" } as never],
    }),
  );
  expect(shouldShowWizard(done, { skipped: [], dismissed: false })).toBe(false);
});

test("skipped steps are excluded from pending", () => {
  const steps = deriveSetupSteps(snapshot());
  const pending = pendingSteps(steps, { skipped: ["model", "image"], dismissed: false });
  expect(pending.map((step) => step.id)).toEqual(["channel", "plan", "trial"]);
});

test("resolveInitialWizardPhase guides user through model -> starter -> publish-account -> first-publish", () => {
  expect(resolveInitialWizardPhase({ hasModel: false, hasPlan: false, hasAccount: false })).toBe(
    "model",
  );
  expect(resolveInitialWizardPhase({ hasModel: true, hasPlan: false, hasAccount: false })).toBe(
    "starter",
  );
  expect(resolveInitialWizardPhase({ hasModel: true, hasPlan: true, hasAccount: false })).toBe(
    "publish-account",
  );
  expect(resolveInitialWizardPhase({ hasModel: true, hasPlan: true, hasAccount: true })).toBe(
    "first-publish",
  );
});

test("buildOnboardingWeixinAccountPayload supports managed relay, custom relay, and direct modes without requiring image tools", () => {
  const managedRelay = buildOnboardingWeixinAccountPayload({
    mode: "relay",
    name: "我的公众号",
    appId: "wx123",
    appSecret: "sec456",
    relayUrl: "https://weixin.liuyaowen.cn",
    usesManagedRelayToken: true,
  });
  expect(managedRelay).toEqual({
    name: "我的公众号",
    enabled: true,
    channel: ChannelId.WeixinOfficialAccount,
    connectorId: "weixin-relay",
    settings: { relayUrl: "https://weixin.liuyaowen.cn" },
    credentials: { appId: "wx123", appSecret: "sec456" },
    publisher: {
      toolConnectionIds: [],
      layouts: { article: { mode: PublicationLayoutMode.Adaptive } },
      writingStyles: {},
    },
  });

  const directWithProxy = buildOnboardingWeixinAccountPayload({
    mode: "direct",
    name: "直连号",
    appId: "wx999",
    appSecret: "sec999",
    httpProxy: "http://u:p@proxy.local:8080",
  });
  expect(directWithProxy.connectorId).toBe(ChannelId.WeixinOfficialAccount);
  expect(directWithProxy.credentials).toEqual({
    appId: "wx999",
    appSecret: "sec999",
    proxyUrl: "http://u:p@proxy.local:8080",
  });
});

test("buildOnboardingDestinations resolves publicationType from channel definitions", () => {
  const destinations = buildOnboardingDestinations(
    ["acc-1", "acc-2"],
    [
      { id: "acc-1", channel: ChannelId.WeixinOfficialAccount, enabled: true } as never,
      { id: "acc-2", channel: ChannelId.TelegramChannel, enabled: true } as never,
      { id: "acc-3", channel: ChannelId.Zhihu, enabled: false } as never,
    ],
    [
      { id: ChannelId.WeixinOfficialAccount, defaultPublicationType: "article" } as never,
      { id: ChannelId.TelegramChannel, defaultPublicationType: "post" } as never,
    ],
  );
  expect(destinations).toEqual([
    { accountId: "acc-1", publicationType: "article" },
    { accountId: "acc-2", publicationType: "post" },
  ]);
});
