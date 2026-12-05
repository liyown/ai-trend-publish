import { BookOpen, PanelRightOpen, RefreshCw, Settings, Wifi, WifiOff } from "lucide-react";
import { PLATFORM_META_LIST } from "../../drivers/index.ts";
import { Badge, BrandMark, Button, cn } from "../../components/ui.tsx";
import { useExtensionState } from "../../hooks/use-extension-state.ts";
import { getLocale, t } from "../../i18n/index.ts";
import { getExtensionVersion } from "../../lib/permissions.ts";

function getExtensionDocsUrl(): string {
  return getLocale() === "zh"
    ? "https://becomeopc.com/trendpublish/zh/docs/browser-extension"
    : "https://becomeopc.com/trendpublish/docs/browser-extension";
}

export function PopupApp() {
  const state = useExtensionState();
  const pendingCount = state.runtime.pendingDeliveries.length;
  const vaultSlotCount = state.runtime.accountSlots.length;
  const readyCount = PLATFORM_META_LIST.filter(
    (item) =>
      state.runtime.platforms[item.id]?.loggedIn ||
      state.runtime.accountSlots.some((slot) => slot.platform === item.id),
  ).length;

  const openSidepanel = async () => {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab?.windowId !== undefined && chrome.sidePanel?.open) {
      await chrome.sidePanel.open({ windowId: activeTab.windowId });
      window.close();
      return;
    }
    await chrome.runtime.openOptionsPage();
  };

  return (
    <div className="grid w-[320px] gap-3 bg-[var(--surface-chrome)] p-3.5 text-[var(--ink)]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BrandMark />
          <div>
            <strong className="block text-xs font-semibold">
              TrendPublish Companion{" "}
              <span className="font-mono text-[10px] font-normal text-[var(--muted)]">
                v{getExtensionVersion()}
              </span>
            </strong>
            <span className="text-[11px] text-[var(--muted)]">
              {state.runtime.nodeName ?? t("popup.pairHint")}
            </span>
          </div>
        </div>
        <Badge tone={state.runtime.connected ? "success" : "neutral"}>
          {state.runtime.connected ? <Wifi className="size-3" /> : <WifiOff className="size-3" />}
          {state.runtime.connected ? t("popup.online") : t("popup.disconnected")}
        </Badge>
      </div>

      <div className="grid grid-cols-3 gap-2 rounded-[12px] border border-[rgba(17,24,39,0.08)] bg-[var(--surface)] p-2.5 text-center shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
        <div>
          <span className="block text-base font-semibold tabular-nums text-[var(--ink)]">
            {pendingCount}
          </span>
          <span className="text-[10px] text-[var(--muted)]">{t("popup.stat.pending")}</span>
        </div>
        <div className="border-l border-[rgba(17,24,39,0.08)]">
          <span className="block text-base font-semibold tabular-nums text-[var(--ink)]">
            {readyCount}/{PLATFORM_META_LIST.length}
          </span>
          <span className="text-[10px] text-[var(--muted)]">{t("popup.stat.ready")}</span>
        </div>
        <div className="border-l border-[rgba(17,24,39,0.08)]">
          <span className="block text-base font-semibold tabular-nums text-[var(--ink)]">
            {vaultSlotCount}
          </span>
          <span className="text-[10px] text-[var(--muted)]">{t("popup.stat.accounts")}</span>
        </div>
      </div>

      <div className="grid gap-1.5">
        <Button variant="primary" onClick={() => void openSidepanel()}>
          <PanelRightOpen className="size-3.5" />
          {t("popup.openSidepanel")}
        </Button>
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            disabled={state.busyAction === "sync"}
            onClick={() => void state.syncNow()}
          >
            <RefreshCw className={cn("size-3.5", state.busyAction === "sync" && "animate-spin")} />
            {t("popup.refresh")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void chrome.runtime.openOptionsPage()}
          >
            <Settings className="size-3.5" />
            {t("popup.pairingSettings")}
          </Button>
        </div>
        <button
          type="button"
          onClick={() => void chrome.tabs.create({ url: getExtensionDocsUrl() })}
          className="flex items-center justify-center gap-1 pt-0.5 text-[11px] text-[var(--muted)] hover:text-[var(--ink)]"
        >
          <BookOpen className="size-3" />
          {t("popup.docs")}
        </button>
      </div>
    </div>
  );
}
