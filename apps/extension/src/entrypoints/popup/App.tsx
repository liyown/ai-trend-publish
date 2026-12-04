import { PanelRightOpen, RefreshCw, Settings, Wifi, WifiOff } from "lucide-react";
import { PLATFORM_META_LIST } from "../../drivers/index.ts";
import { Badge, BrandMark, Button, cn } from "../../components/ui.tsx";
import { useExtensionState } from "../../hooks/use-extension-state.ts";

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
            <strong className="block text-xs font-semibold">TrendPublish Companion</strong>
            <span className="text-[11px] text-[var(--muted)]">
              {state.runtime.nodeName ?? "官方浏览器发布伴侣"}
            </span>
          </div>
        </div>
        <Badge tone={state.runtime.connected ? "success" : "neutral"}>
          {state.runtime.connected ? <Wifi className="size-3" /> : <WifiOff className="size-3" />}
          {state.runtime.connected ? "在线" : "未连接"}
        </Badge>
      </div>

      <div className="grid grid-cols-3 gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2.5 text-center">
        <div>
          <span className="block text-base font-semibold text-[var(--ink)]">{pendingCount}</span>
          <span className="text-[10px] text-[var(--muted)]">待同步草稿</span>
        </div>
        <div className="border-l border-[var(--border)]">
          <span className="block text-base font-semibold text-[var(--ink)]">
            {readyCount}/{PLATFORM_META_LIST.length}
          </span>
          <span className="text-[10px] text-[var(--muted)]">已就绪平台</span>
        </div>
        <div className="border-l border-[var(--border)]">
          <span className="block text-base font-semibold text-[var(--ink)]">{vaultSlotCount}</span>
          <span className="text-[10px] text-[var(--muted)]">隔离账号</span>
        </div>
      </div>

      <div className="grid gap-1.5">
        <Button variant="primary" onClick={() => void openSidepanel()}>
          <PanelRightOpen className="size-3.5" />
          打开侧边栏工作台
        </Button>
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            disabled={state.busyAction === "sync"}
            onClick={() => void state.syncNow()}
          >
            <RefreshCw className={cn("size-3.5", state.busyAction === "sync" && "animate-spin")} />
            立即刷新
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void chrome.runtime.openOptionsPage()}
          >
            <Settings className="size-3.5" />
            配对设置
          </Button>
        </div>
      </div>
    </div>
  );
}
