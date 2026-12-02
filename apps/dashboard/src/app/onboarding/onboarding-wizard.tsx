import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, Check, Circle, Sparkles, X } from "lucide-react";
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
    void navigate({ to: current.to });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-[var(--accent)]" />
            <h2 className="text-sm font-semibold text-[var(--ink)]">开始配置 TrendPublish</h2>
          </div>
          <button
            type="button"
            aria-label="退出引导"
            className="text-[var(--muted-strong)] hover:text-[var(--ink)]"
            onClick={() => onboardingActions.dismiss()}
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs text-[var(--muted-strong)]">
            第 {currentIndex + 1} / {steps.length} 步 · 走完即可发布第一篇
          </p>
          <ol className="mt-3 grid gap-1.5">
            {steps.map((step) => {
              const isCurrent = step.id === current.id;
              return (
                <li
                  key={step.id}
                  className={
                    isCurrent
                      ? "flex items-center gap-2 rounded-md bg-[var(--surface-2)] px-2 py-1.5 text-sm text-[var(--ink)]"
                      : "flex items-center gap-2 px-2 py-1.5 text-sm text-[var(--muted-strong)]"
                  }
                >
                  {step.done ? (
                    <Check className="size-4 text-[var(--success)]" />
                  ) : (
                    <Circle className="size-3.5" />
                  )}
                  <span className={step.done ? "line-through opacity-70" : ""}>{step.title}</span>
                  {step.optional ? <span className="text-xs opacity-60">可选</span> : null}
                </li>
              );
            })}
          </ol>

          <div className="mt-4 rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-3">
            <h3 className="text-sm font-medium text-[var(--ink)]">{current.title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted-strong)]">
              {current.description}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] px-5 py-3">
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
        </div>
      </div>
    </div>
  );
}
