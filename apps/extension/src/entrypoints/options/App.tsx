import { SettingsPanel } from "../../components/settings-panel.tsx";
import { Badge, BrandMark } from "../../components/ui.tsx";
import { useExtensionState } from "../../hooks/use-extension-state.ts";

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
              <p className="text-xs text-[var(--muted)]">官方多平台发布伴侣设置与配对中心</p>
            </div>
          </div>
          <Badge tone={state.runtime.connected ? "success" : "neutral"}>
            {state.runtime.connected ? "已配对在线" : "未连接"}
          </Badge>
        </header>

        <SettingsPanel
          settings={state.settings}
          runtime={state.runtime}
          history={state.history}
          busyAction={state.busyAction}
          onSave={state.saveConfig}
          onTest={state.testConnection}
        />
      </div>
    </div>
  );
}
