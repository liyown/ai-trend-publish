import { AlertCircle, CheckCircle2, X } from "lucide-react";
import { SettingsPanel } from "../../components/settings-panel.tsx";
import { Badge, BrandMark } from "../../components/ui.tsx";
import { useExtensionState } from "../../hooks/use-extension-state.ts";
import { t } from "../../i18n/index.ts";

export function OptionsApp() {
  const state = useExtensionState();
  return (
    <div className="min-h-dvh bg-[var(--surface-chrome)] px-4 py-8 text-[var(--ink)]">
      <div className="mx-auto grid max-w-[560px] gap-5">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BrandMark />
            <div>
              <h1 className="text-base font-semibold tracking-tight">TrendPublish Companion</h1>
              <p className="text-xs text-[var(--muted)]">{t("options.subtitle")}</p>
            </div>
          </div>
          <Badge tone={state.runtime.connected ? "success" : "neutral"}>
            {state.runtime.connected ? t("options.pairedOnline") : t("options.disconnected")}
          </Badge>
        </header>

        {state.bannerError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]"
          >
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
            <span className="flex-1 leading-5">{state.bannerError}</span>
            <button
              type="button"
              aria-label={t("options.dismissError")}
              onClick={() => state.setBannerError(null)}
              className="shrink-0 opacity-70 hover:opacity-100"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ) : null}

        {state.bannerNotice ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-xs text-[var(--success)]"
          >
            <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
            <span className="flex-1 leading-5">{state.bannerNotice}</span>
            <button
              type="button"
              aria-label={t("options.dismissNotice")}
              onClick={() => state.setBannerNotice(null)}
              className="shrink-0 opacity-70 hover:opacity-100"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ) : null}

        <SettingsPanel
          settings={state.settings}
          runtime={state.runtime}
          history={state.history}
          busyAction={state.busyAction}
          onSave={state.saveConfig}
          onTest={state.testConnection}
          onPairWithTicket={state.exchangePairingTicket}
        />
      </div>
    </div>
  );
}
