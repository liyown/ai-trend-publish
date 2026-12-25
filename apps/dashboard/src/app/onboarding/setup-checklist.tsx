import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  BookOpen,
  Check,
  Circle,
  Download,
  ExternalLink,
  MinusCircle,
  Sparkles,
} from "lucide-react";
import { Button } from "#components/ui/button.tsx";
import {
  EGO_BROWSER_OFFICIAL_URL,
  EXTENSION_CHROME_STORE_URL,
  EXTENSION_DIRECT_ZIP_URL,
  EXTENSION_DOCS_URL,
} from "#platform/extension-bridge.ts";
import { onboardingActions, useOnboarding } from "./use-onboarding.ts";

/** Persistent, resumable setup checklist shown on the workspace home after the wizard. */
export function SetupChecklist() {
  const navigate = useNavigate();
  const { steps, pending, state, ready } = useOnboarding();
  if (!ready || pending.length === 0) return null;

  return (
    <section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-[var(--accent)]" />
          <h2 className="text-sm font-semibold text-[var(--ink)]">完成配置，发布第一篇</h2>
        </div>
        <Button variant="primary" size="sm" onClick={() => onboardingActions.reopen()}>
          <Sparkles className="size-3.5" />
          打开 4 步首发向导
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
                <div className="flex items-center gap-1">
                  {step.optional && !skipped ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onboardingActions.skip(step.id)}
                    >
                      跳过
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="sm" onClick={() => void navigate({ to: step.to })}>
                    去配置
                    <ArrowRight className="size-3.5" />
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-3 text-xs text-[var(--muted-strong)]">
        <a
          href={EXTENSION_CHROME_STORE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium text-[var(--ink)] hover:underline"
        >
          <ExternalLink className="size-3.5" />
          Chrome 商店安装扩展
        </a>
        <a
          href={EXTENSION_DIRECT_ZIP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
        >
          <Download className="size-3.5" />
          离线 ZIP（备选）
        </a>
        <a
          href={EGO_BROWSER_OFFICIAL_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
        >
          <ExternalLink className="size-3.5" />
          推荐：Ego 浏览器
        </a>
        <a
          href={EXTENSION_DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
        >
          <BookOpen className="size-3.5" />
          使用文档
        </a>
      </div>
    </section>
  );
}
