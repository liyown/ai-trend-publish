import { useMemo, useSyncExternalStore } from "react";
import { useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import {
  deriveSetupSteps,
  pendingSteps,
  readOnboardingState,
  shouldShowWizard,
  writeOnboardingState,
  type OnboardingState,
  type SetupStep,
  type SetupStepId,
} from "./setup-progress.ts";

let currentState: OnboardingState = readOnboardingState();
const listeners = new Set<() => void>();

function setState(next: OnboardingState): void {
  currentState = next;
  writeOnboardingState(next);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): OnboardingState {
  return currentState;
}

export const onboardingActions = {
  skip(id: SetupStepId): void {
    if (currentState.skipped.includes(id)) return;
    setState({ ...currentState, skipped: [...currentState.skipped, id] });
  },
  dismiss(): void {
    setState({ ...currentState, dismissed: true });
  },
  reopen(): void {
    setState({ ...currentState, dismissed: false });
  },
};

export interface OnboardingModel {
  steps: SetupStep[];
  pending: SetupStep[];
  state: OnboardingState;
  showWizard: boolean;
  ready: boolean;
}

export function useOnboarding(): OnboardingModel {
  const snapshot = useWorkspaceSnapshot();
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const steps = useMemo(
    () => (snapshot.data ? deriveSetupSteps(snapshot.data) : []),
    [snapshot.data],
  );
  return {
    steps,
    pending: pendingSteps(steps, state),
    state,
    showWizard: snapshot.data ? shouldShowWizard(steps, state) : false,
    ready: Boolean(snapshot.data),
  };
}
