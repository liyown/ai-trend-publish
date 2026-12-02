import { expect, test } from "vitest";
import { JobStatus, JobType } from "@trendpublish/contracts";
import type { WorkspaceSnapshot } from "#platform/api/types.ts";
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

test("image step is optional for setup completion", () => {
  const steps = deriveSetupSteps(
    snapshot({
      connections: [connection("chat-c")],
      channelAccounts: [{ id: "acc" } as never],
      contentPlans: [{ id: "plan" } as never],
      jobs: [{ type: JobType.GenerateArticle, status: JobStatus.Succeeded } as never],
    }),
  );
  expect(steps.find((step) => step.id === "image")?.done).toBe(false);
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
      jobs: [{ type: JobType.RunAutomation, status: JobStatus.Succeeded } as never],
    }),
  );
  expect(shouldShowWizard(done, { skipped: [], dismissed: false })).toBe(false);
});

test("skipped steps are excluded from pending", () => {
  const steps = deriveSetupSteps(snapshot());
  const pending = pendingSteps(steps, { skipped: ["model", "image"], dismissed: false });
  expect(pending.map((step) => step.id)).toEqual(["channel", "plan", "trial"]);
});
