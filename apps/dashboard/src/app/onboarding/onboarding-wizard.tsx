import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, Check, Circle } from "lucide-react";
import { AppDialog, AppDialogFooter } from "#components/product/app-dialog.tsx";
import { Button } from "#components/ui/button.tsx";
import { onboardingActions, useOnboarding } from "./use-onboarding.ts";

/** First-run, step-by-step guide to the shortest path to a first publish. Skippable. */
export function OnboardingWizard() {
  const navigate = useNavigate();
  const { steps, pending } = useOnboarding();
  const current = pending[0];
  if (!current) return null;

  const currentIndex = steps.findIndex((step) => step.id === current.id);
  const goConfigure = () => {
    onboardingActions.dismiss();
    if (current.to === "/connections") {
      void navigate({ to: "/connections", search: { page: 1 } });
      return;
    }
    if (current.to === "/publishing") {
      void navigate({ to: "/publishing", search: { page: 1, channel: undefined } });
      return;
    }
    if (current.to === "/content-plans") {
      void navigate({ to: "/content-plans", search: { page: 1 } });
      return;
    }
    if (current.to === "/automations") {
      void navigate({ to: "/automations", search: { page: 1 } });
      return;
    }
    void navigate({ to: current.to });
  };

  return (
    <AppDialog
      open
      variant="dialog"
      onOpenChange={(open) => {
        if (!open) onboardingActions.dismiss();
      }}
      title="开始配置 TrendPublish"
      description={`第 ${currentIndex + 1} / ${steps.length} 步 · 走完即可发布第一篇`}
    >
      <ol className="grid gap-1.5">
        {steps.map((step) => {
          const isCurrent = step.id === current.id;
          return (
            <li
              key={step.id}
              className={
                isCurrent
                  ? "flex items-center gap-2 rounded-[var(--radius-sm)] bg-[var(--surface-2)] px-2.5 py-2 text-sm font-medium text-[var(--ink)]"
                  : "flex items-center gap-2 px-2.5 py-1.5 text-sm text-[var(--muted-strong)]"
              }
            >
              {step.done ? (
                <Check className="size-4 shrink-0 text-[var(--success)]" />
              ) : (
                <Circle className="size-3.5 shrink-0" />
              )}
              <span className={step.done ? "line-through opacity-70" : ""}>{step.title}</span>
              {step.optional ? <span className="text-xs opacity-60">可选</span> : null}
            </li>
          );
        })}
      </ol>

      <div className="mt-4 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3.5">
        <h3 className="text-sm font-semibold text-[var(--ink)]">{current.title}</h3>
        <p className="mt-1 text-xs leading-5 text-[var(--muted-strong)]">{current.description}</p>
      </div>

      <AppDialogFooter className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={() => onboardingActions.dismiss()}>
          退出引导
        </Button>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => onboardingActions.skip(current.id)}>
            跳过此步
          </Button>
          <Button variant="primary" size="sm" onClick={goConfigure}>
            去配置
            <ArrowRight className="size-3.5" />
          </Button>
        </div>
      </AppDialogFooter>
    </AppDialog>
  );
}
