import { useEffect, useState } from "react";
import { Check, Download, Eye, EyeOff, FlaskConical, ShieldCheck } from "lucide-react";
import type { BackgroundResponse } from "../lib/messages.ts";
import type { ExtensionRuntimeState, ExtensionSettings, SyncHistoryEntry } from "../lib/storage.ts";
import { normalizeServerUrl } from "../lib/storage.ts";
import { Button } from "./ui.tsx";

export function SettingsPanel({
  settings,
  runtime,
  history,
  busyAction,
  onSave,
  onTest,
}: {
  settings: ExtensionSettings;
  runtime: ExtensionRuntimeState;
  history: SyncHistoryEntry[];
  busyAction: string | null;
  onSave(patch: Partial<ExtensionSettings>): Promise<boolean>;
  onTest(serverUrl: string, pairingToken: string): Promise<BackgroundResponse>;
}) {
  const [serverUrl, setServerUrl] = useState(settings.serverUrl);
  const [pairingToken, setPairingToken] = useState(settings.pairingToken);
  const [autoSync, setAutoSync] = useState(settings.autoSync);
  const [pollIntervalSec, setPollIntervalSec] = useState(settings.pollIntervalSec);
  const [draftOnlyOverride, setDraftOnlyOverride] = useState(settings.draftOnlyOverride);
  const [desktopNotifications, setDesktopNotifications] = useState(settings.desktopNotifications);
  const [showToken, setShowToken] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testNotice, setTestNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [savedFlag, setSavedFlag] = useState(false);

  useEffect(() => {
    setServerUrl(settings.serverUrl);
    setPairingToken(settings.pairingToken);
    setAutoSync(settings.autoSync);
    setPollIntervalSec(settings.pollIntervalSec);
    setDraftOnlyOverride(settings.draftOnlyOverride);
    setDesktopNotifications(settings.desktopNotifications);
  }, [settings]);

  const ensureOriginPermission = async (urlString: string) => {
    try {
      const parsed = new URL(normalizeServerUrl(urlString));
      if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") return true;
      const originPattern = `${parsed.protocol}//${parsed.host}/*`;
      if (chrome.permissions?.request) {
        return await chrome.permissions.request({ origins: [originPattern] });
      }
      return true;
    } catch {
      return true;
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestNotice(null);
    await ensureOriginPermission(serverUrl);
    const res = await onTest(serverUrl, pairingToken);
    setTesting(false);
    setTestNotice(
      res.ok ? { ok: true, text: res.message ?? "连接测试成功" } : { ok: false, text: res.error },
    );
  };

  const handleSave = async () => {
    await ensureOriginPermission(serverUrl);
    const ok = await onSave({
      serverUrl,
      pairingToken,
      autoSync,
      pollIntervalSec,
      draftOnlyOverride,
      desktopNotifications,
    });
    if (ok) {
      setSavedFlag(true);
      setTimeout(() => setSavedFlag(false), 1800);
    }
  };

  const handleExportDiagnostics = () => {
    const report = {
      exportedAt: new Date().toISOString(),
      serverUrl: settings.serverUrl,
      connected: runtime.connected,
      nodeName: runtime.nodeName,
      serverVersion: runtime.serverVersion,
      lastSyncedAt: runtime.lastSyncedAt,
      lastError: runtime.lastError,
      platforms: runtime.platforms,
      pendingCount: runtime.pendingDeliveries.length,
      recentHistory: history.slice(0, 20),
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `trendpublish-extension-diagnostics-${Date.now()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="grid gap-4">
      <section className="grid gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3.5">
        <div>
          <h3 className="text-xs font-semibold text-[var(--ink)]">服务端配对</h3>
          <p className="mt-0.5 text-[11px] leading-4 text-[var(--muted)]">
            在 TrendPublish 后台「设置 → 连接 →
            发布扩展与网关」新建官方浏览器扩展连接后，将服务地址与配对令牌粘贴到下方。
          </p>
        </div>

        <label className="grid gap-1">
          <span className="text-xs font-medium text-[var(--ink-2)]">TrendPublish 服务地址</span>
          <input
            type="url"
            value={serverUrl}
            onChange={(event) => setServerUrl(event.target.value)}
            placeholder="http://127.0.0.1:3000 或 https://your-domain.com"
            className="h-9 w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] focus:border-[var(--ink)] focus:outline-none"
          />
        </label>

        <label className="grid gap-1">
          <span className="text-xs font-medium text-[var(--ink-2)]">配对令牌（Pairing Token）</span>
          <div className="relative">
            <input
              type={showToken ? "text" : "password"}
              value={pairingToken}
              onChange={(event) => setPairingToken(event.target.value)}
              placeholder="输入与后台一致的配对令牌"
              className="h-9 w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] pl-2.5 pr-9 font-mono text-xs text-[var(--ink)] focus:border-[var(--ink)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowToken((prev) => !prev)}
              aria-label={showToken ? "隐藏令牌" : "显示令牌"}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--ink)]"
            >
              {showToken ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            </button>
          </div>
        </label>

        {testNotice ? (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-[var(--radius-sm)] border px-2.5 py-2 text-xs leading-5 ${
              testNotice.ok
                ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]"
                : "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger)]"
            }`}
          >
            {testNotice.text}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Button
            variant="secondary"
            size="sm"
            disabled={testing || !serverUrl.trim() || !pairingToken.trim()}
            onClick={() => void handleTest()}
          >
            <FlaskConical className="size-3.5" />
            {testing ? "测试中…" : "测试连接"}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={busyAction === "save-settings" || !serverUrl.trim()}
            onClick={() => void handleSave()}
          >
            {savedFlag ? <Check className="size-3.5" /> : null}
            {savedFlag ? "已保存" : "保存并同步"}
          </Button>
        </div>
      </section>

      <section className="grid gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3.5">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5 text-[var(--success)]" />
          <h3 className="text-xs font-semibold text-[var(--ink)]">同步与安全策略</h3>
        </div>

        <label className="flex cursor-pointer items-start justify-between gap-3">
          <span>
            <strong className="block text-xs font-medium text-[var(--ink)]">
              强制草稿优先（Draft-First）
            </strong>
            <span className="text-[11px] text-[var(--muted)]">
              始终仅推入各平台草稿箱，由你在编辑器人工复核后再发布，规避误发与风控。
            </span>
          </span>
          <input
            type="checkbox"
            checked={draftOnlyOverride}
            onChange={(event) => setDraftOnlyOverride(event.target.checked)}
            className="mt-1 size-4 accent-[var(--ink)]"
          />
        </label>

        <label className="flex cursor-pointer items-start justify-between gap-3 border-t border-[var(--border)] pt-3">
          <span>
            <strong className="block text-xs font-medium text-[var(--ink)]">
              后台自动拉取并同步
            </strong>
            <span className="text-[11px] text-[var(--muted)]">
              定时检测服务端新任务并自动同步至草稿箱；关闭后需在队列手动点击执行。
            </span>
          </span>
          <input
            type="checkbox"
            checked={autoSync}
            onChange={(event) => setAutoSync(event.target.checked)}
            className="mt-1 size-4 accent-[var(--ink)]"
          />
        </label>

        <label className="flex cursor-pointer items-start justify-between gap-3 border-t border-[var(--border)] pt-3">
          <span>
            <strong className="block text-xs font-medium text-[var(--ink)]">桌面完成通知</strong>
            <span className="text-[11px] text-[var(--muted)]">
              草稿同步成功或登录态过期时弹出系统通知提醒。
            </span>
          </span>
          <input
            type="checkbox"
            checked={desktopNotifications}
            onChange={(event) => setDesktopNotifications(event.target.checked)}
            className="mt-1 size-4 accent-[var(--ink)]"
          />
        </label>

        <label className="grid gap-1 border-t border-[var(--border)] pt-3">
          <span className="text-xs font-medium text-[var(--ink-2)]">后台轮询周期</span>
          <select
            value={pollIntervalSec}
            onChange={(event) => setPollIntervalSec(Number(event.target.value))}
            className="h-8 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)]"
          >
            <option value={15}>每 15 秒</option>
            <option value={20}>每 20 秒（推荐）</option>
            <option value={30}>每 30 秒</option>
            <option value={60}>每 1 分钟</option>
            <option value={180}>每 3 分钟</option>
          </select>
        </label>
      </section>

      <section className="flex items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5">
        <span className="text-[11px] text-[var(--muted)]">
          所有登录态仅留存在本机浏览器，不上传至任何服务器。
        </span>
        <Button variant="ghost" size="sm" onClick={handleExportDiagnostics}>
          <Download className="size-3.5" />
          导出诊断
        </Button>
      </section>
    </div>
  );
}
