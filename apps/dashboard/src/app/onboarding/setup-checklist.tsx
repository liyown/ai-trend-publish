import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, Check, Circle, MinusCircle, Sparkles } from "lucide-react";
import { Button } from "#components/ui/button.tsx";
import { onboardingActions, useOnboarding } from "./use-onboarding.ts";

/** Persistent, resumable setup checklist shown on the workspace home after the wizard. */
export function SetupChecklist() {
  const navigate = useNavigate();
  const { steps, pending, state, ready } = useOnboarding();
  if (!ready || pending.length === 0) return null;

  return (
    <section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-[var(--accent)]" />
          <h2 className="text-sm font-semibold text-[var(--ink)]">完成配置，发布第一篇</h2>
        </div>
        <Button variant="ghost" size="sm" onClick={() => onboardingActions.reopen()}>
          重新引导
        </Button>
      </div>
      <ol className="mt-3 grid gap-1.5">
        {steps.map((step) => {
          const skipped = state.skipped.includes(step.id);
          return (
            <li
              key={step.id}
              className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm"
            >
              <span className="flex items-center gap-2 text-[var(--ink)]">
                {step.done ? (
                  <Check className="size-4 text-[var(--success)]" />
                ) : skipped ? (
                  <MinusCircle className="size-4 text-[var(--muted-strong)]" />
                ) : (
                  <Circle className="size-3.5 text-[var(--muted-strong)]" />
                )}
                <span className={step.done ? "line-through opacity-70" : ""}>{step.title}</span>
                {step.optional ? <span className="text-xs opacity-60">可选</span> : null}
                {skipped && !step.done ? <span className="text-xs opacity-60">已跳过</span> : null}
              </span>
              {!step.done ? (
                <Button variant="ghost" size="sm" onClick={() => void navigate({ to: step.to })}>
                  去配置
                  <ArrowRight className="size-3.5" />
                </Button>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
