import { JobStatus, JobType } from "@trendpublish/contracts";
import type { PublicConnection, WorkspaceSnapshot } from "#platform/api/types.ts";
import type { DashboardRoute } from "../navigation.ts";

export type SetupStepId = "model" | "image" | "channel" | "plan" | "trial";

export interface SetupStep {
  id: SetupStepId;
  title: string;
  description: string;
  to: DashboardRoute;
  done: boolean;
  optional?: boolean;
}

const STORAGE_KEY = "trendpublish.onboarding.v1";

export interface OnboardingState {
  skipped: SetupStepId[];
  dismissed: boolean;
}

function connectionCapabilities(
  snapshot: WorkspaceSnapshot,
  connection: PublicConnection,
): string[] {
  return (
    snapshot.connectorDefinitions.find((definition) => definition.id === connection.connectorId)
      ?.capabilities ?? []
  );
}

/** Derives the path-to-first-publish steps from the live workspace snapshot. */
export function deriveSetupSteps(snapshot: WorkspaceSnapshot): SetupStep[] {
  const hasCapability = (capability: string) =>
    snapshot.connections.some(
      (connection) =>
        connection.enabled && connectionCapabilities(snapshot, connection).includes(capability),
    );
  const trialed = snapshot.jobs.some(
    (job) =>
      (job.type === JobType.GenerateArticle ||
        job.type === JobType.PublishContent ||
        job.type === JobType.RunAutomation) &&
      job.status === JobStatus.Succeeded,
  );
  return [
    {
      id: "model",
      title: "连接生成模型",
      description:
        "内容生成需要一个支持 Tool Calling 的聊天模型连接（如 OpenAI Compatible / Google Gemini）。",
      to: "/connections",
      done: hasCapability("chat"),
    },
    {
      id: "image",
      title: "连接图片来源",
      description: "封面与正文配图需要图片生成连接（如 MiniMax / DashScope）。可跳过，后续再配。",
      to: "/connections",
      done: hasCapability("image"),
      optional: true,
    },
    {
      id: "channel",
      title: "配置发布渠道",
      description: "添加微信公众号等发布账号，选择托管 Relay / 直连 / 自部署。",
      to: "/publishing",
      done: snapshot.channelAccounts.length > 0,
    },
    {
      id: "plan",
      title: "创建内容方案",
      description: "绑定身份、来源与生成模型，定义选题与发布目的地。",
      to: "/content-plans",
      done: snapshot.contentPlans.length > 0,
    },
    {
      id: "trial",
      title: "试跑一篇",
      description: "运行一次内容方案，产出真实草稿，验证整条链路。",
      to: "/automations",
      done: trialed,
    },
  ];
}

export function readOnboardingState(): OnboardingState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { skipped: [], dismissed: false };
    const parsed = JSON.parse(raw) as Partial<OnboardingState>;
    return {
      skipped: Array.isArray(parsed.skipped) ? (parsed.skipped as SetupStepId[]) : [],
      dismissed: parsed.dismissed === true,
    };
  } catch {
    return { skipped: [], dismissed: false };
  }
}

export function writeOnboardingState(state: OnboardingState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // localStorage unavailable (private mode etc.); onboarding simply re-shows.
  }
}

export function pendingSteps(steps: SetupStep[], state: OnboardingState): SetupStep[] {
  return steps.filter((step) => !step.done && !state.skipped.includes(step.id));
}

/** First-run wizard shows while setup is incomplete and the user has not dismissed it. */
export function shouldShowWizard(steps: SetupStep[], state: OnboardingState): boolean {
  return !state.dismissed && pendingSteps(steps, state).length > 0;
}

export function isSetupComplete(steps: SetupStep[]): boolean {
  return steps.filter((step) => !step.optional).every((step) => step.done);
}
