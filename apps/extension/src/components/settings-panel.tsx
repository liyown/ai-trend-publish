import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  FlaskConical,
  Link2,
  ShieldCheck,
} from "lucide-react";
import type { BackgroundResponse } from "../lib/messages.ts";
import { t } from "../i18n/index.ts";
import { toOriginPattern } from "../lib/permissions.ts";
import type { ExtensionRuntimeState, ExtensionSettings, SyncHistoryEntry } from "../lib/storage.ts";
import { normalizeServerUrl } from "../lib/storage.ts";
import { Button, Switch } from "./ui.tsx";

export function parseQuickPairCode(raw: string): { serverUrl: string; ticket: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const sep = trimmed.lastIndexOf("|");
  if (sep <= 0) return null;
  const serverUrl = normalizeServerUrl(trimmed.slice(0, sep));
  const ticket = trimmed.slice(sep + 1).trim();
  if (!serverUrl || !ticket.startsWith("tp_pair_")) return null;
  try {
    const parsed = new URL(serverUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return { serverUrl, ticket };
  } catch {
    return null;
  }
}

export function SettingsPanel({
  settings,
  runtime,
  history,
  busyAction,
  onSave,
  onTest,
  onPairWithTicket,
}: {
  settings: ExtensionSettings;
  runtime: ExtensionRuntimeState;
  history: SyncHistoryEntry[];
  busyAction: string | null;
  onSave(patch: Partial<ExtensionSettings>): Promise<boolean>;
  onTest(serverUrl: string, pairingToken: string): Promise<BackgroundResponse>;
  onPairWithTicket?(serverUrl: string, ticket: string): Promise<boolean>;
}) {
  const [quickCode, setQuickCode] = useState("");
  const [quickError, setQuickError] = useState<string | null>(null);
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
      const normalized = normalizeServerUrl(urlString);
      const parsed = new URL(normalized);
      if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") return true;
      const originPattern = toOriginPattern(normalized);
      if (originPattern && chrome.permissions?.request) {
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
      res.ok
        ? { ok: true, text: res.message ?? t("settings.test.success") }
        : { ok: false, text: res.error },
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

  const handleQuickPair = async () => {
    setQuickError(null);
    const parsed = parseQuickPairCode(quickCode);
    if (!parsed) {
      setQuickError(t("settings.quick.invalid"));
      return;
    }
    const granted = await ensureOriginPermission(parsed.serverUrl);
    if (!granted) {
      setQuickError(t("settings.quick.noPermission"));
      return;
    }
    if (!onPairWithTicket) return;
    const ok = await onPairWithTicket(parsed.serverUrl, parsed.ticket);
    if (ok) {
      setQuickCode("");
    }
  };

  return (
    <div className="grid gap-4">
      {onPairWithTicket ? (
        <section className="grid gap-2.5 rounded-[12px] border border-[rgba(17,24,39,0.08)] bg-[var(--surface)] p-3.5 shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
          <div className="flex items-center gap-1.5">
            <Link2 className="size-3.5 text-[var(--accent)]" />
            <h3 className="text-xs font-semibold text-[var(--ink)]">{t("settings.quick.title")}</h3>
          </div>
          <p className="text-[11px] leading-4 text-[var(--muted)]">{t("settings.quick.desc")}</p>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={quickCode}
              onChange={(event) => {
                setQuickCode(event.target.value);
                if (quickError) setQuickError(null);
              }}
              placeholder={t("settings.quick.placeholder")}
              className="h-8 min-w-0 flex-1 rounded-[7px] border border-[rgba(17,24,39,0.12)] bg-[var(--surface)] px-2.5 font-mono text-xs text-[var(--ink)] shadow-[0_1px_1.5px_rgba(17,24,39,0.025)] outline-none transition-[border-color,box-shadow] duration-150 hover:border-[rgba(17,24,39,0.22)] focus:border-[rgba(17,24,39,0.42)] focus:ring-[3px] focus:ring-[rgba(17,24,39,0.07)]"
            />
            <Button
              variant="primary"
              size="sm"
              disabled={!quickCode.trim() || busyAction === "pair-ticket"}
              onClick={() => void handleQuickPair()}
            >
              {busyAction === "pair-ticket"
                ? t("settings.quick.pairing")
                : t("settings.quick.pair")}
            </Button>
          </div>
          {quickError ? (
            <p className="text-[11px] leading-4 text-[var(--danger)]">{quickError}</p>
          ) : null}
        </section>
      ) : null}

      <section className="grid gap-3 rounded-[12px] border border-[rgba(17,24,39,0.08)] bg-[var(--surface)] p-3.5 shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
        <div>
          <h3 className="text-xs font-semibold text-[var(--ink)]">{t("settings.server.title")}</h3>
          <p className="mt-0.5 text-[11px] leading-4 text-[var(--muted)]">
            {t("settings.server.desc")}
          </p>
        </div>

        <label className="grid gap-1">
          <span className="text-xs font-medium text-[var(--ink-2)]">
            {t("settings.server.urlLabel")}
          </span>
          <input
            type="url"
            value={serverUrl}
            onChange={(event) => setServerUrl(event.target.value)}
            placeholder={t("settings.server.urlPlaceholder")}
            className="h-9 w-full rounded-[7px] border border-[rgba(17,24,39,0.12)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] shadow-[0_1px_1.5px_rgba(17,24,39,0.025)] outline-none transition-[border-color,box-shadow] duration-150 hover:border-[rgba(17,24,39,0.22)] focus:border-[rgba(17,24,39,0.42)] focus:ring-[3px] focus:ring-[rgba(17,24,39,0.07)]"
          />
        </label>

        <label className="grid gap-1">
          <span className="text-xs font-medium text-[var(--ink-2)]">
            {t("settings.token.label")}
          </span>
          <div className="relative">
            <input
              type={showToken ? "text" : "password"}
              value={pairingToken}
              onChange={(event) => setPairingToken(event.target.value)}
              placeholder={t("settings.token.placeholder")}
              className="h-9 w-full rounded-[7px] border border-[rgba(17,24,39,0.12)] bg-[var(--surface)] pl-2.5 pr-9 font-mono text-xs text-[var(--ink)] shadow-[0_1px_1.5px_rgba(17,24,39,0.025)] outline-none transition-[border-color,box-shadow] duration-150 hover:border-[rgba(17,24,39,0.22)] focus:border-[rgba(17,24,39,0.42)] focus:ring-[3px] focus:ring-[rgba(17,24,39,0.07)]"
            />
            <button
              type="button"
              onClick={() => setShowToken((prev) => !prev)}
              aria-label={showToken ? t("settings.token.hide") : t("settings.token.show")}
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
            {testing ? t("settings.test.testing") : t("settings.test.action")}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={busyAction === "save-settings" || !serverUrl.trim()}
            onClick={() => void handleSave()}
          >
            {savedFlag ? <Check className="size-3.5" /> : null}
            {savedFlag ? t("settings.save.saved") : t("settings.save.action")}
          </Button>
        </div>
      </section>

      <section className="grid gap-3 rounded-[12px] border border-[rgba(17,24,39,0.08)] bg-[var(--surface)] p-3.5 shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5 text-[var(--success)]" />
          <h3 className="text-xs font-semibold text-[var(--ink)]">{t("settings.policy.title")}</h3>
        </div>

        <div className="flex items-center justify-between gap-3">
          <label htmlFor="tp-switch-draft-only" className="min-w-0 flex-1 cursor-pointer">
            <strong className="block text-xs font-medium text-[var(--ink)]">
              {t("settings.draftFirst.label")}
            </strong>
            <span className="text-[11px] text-[var(--muted)]">{t("settings.draftFirst.desc")}</span>
          </label>
          <Switch
            id="tp-switch-draft-only"
            checked={draftOnlyOverride}
            onCheckedChange={setDraftOnlyOverride}
            ariaLabel={t("settings.draftFirst.label")}
          />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
          <label htmlFor="tp-switch-auto-sync" className="min-w-0 flex-1 cursor-pointer">
            <strong className="block text-xs font-medium text-[var(--ink)]">
              {t("settings.autoSync.label")}
            </strong>
            <span className="text-[11px] text-[var(--muted)]">{t("settings.autoSync.desc")}</span>
          </label>
          <Switch
            id="tp-switch-auto-sync"
            checked={autoSync}
            onCheckedChange={setAutoSync}
            ariaLabel={t("settings.autoSync.label")}
          />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
          <label htmlFor="tp-switch-notifications" className="min-w-0 flex-1 cursor-pointer">
            <strong className="block text-xs font-medium text-[var(--ink)]">
              {t("settings.notify.label")}
            </strong>
            <span className="text-[11px] text-[var(--muted)]">{t("settings.notify.desc")}</span>
          </label>
          <Switch
            id="tp-switch-notifications"
            checked={desktopNotifications}
            onCheckedChange={setDesktopNotifications}
            ariaLabel={t("settings.notify.label")}
          />
        </div>

        <label className="grid gap-1.5 border-t border-[rgba(17,24,39,0.07)] pt-3">
          <span className="text-xs font-medium text-[var(--ink-2)]">
            {t("settings.poll.label")}
          </span>
          <div className="relative">
            <select
              value={pollIntervalSec}
              onChange={(event) => setPollIntervalSec(Number(event.target.value))}
              className="h-8.5 w-full cursor-pointer appearance-none rounded-[7px] border border-[rgba(17,24,39,0.12)] bg-[var(--surface)] pl-2.5 pr-8 text-xs text-[var(--ink)] shadow-[0_1px_1.5px_rgba(17,24,39,0.025)] outline-none transition-[border-color,box-shadow] duration-150 hover:border-[rgba(17,24,39,0.22)] focus:border-[rgba(17,24,39,0.42)] focus:ring-[3px] focus:ring-[rgba(17,24,39,0.07)]"
            >
              <option value={15}>{t("settings.poll.15")}</option>
              <option value={20}>{t("settings.poll.20")}</option>
              <option value={30}>{t("settings.poll.30")}</option>
              <option value={60}>{t("settings.poll.60")}</option>
              <option value={180}>{t("settings.poll.180")}</option>
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--muted)]"
            />
          </div>
        </label>
      </section>

      <section className="flex items-center justify-between gap-2 rounded-[12px] border border-[rgba(17,24,39,0.08)] bg-[var(--surface)] px-3.5 py-2.5 shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
        <span className="text-[11px] text-[var(--muted)]">{t("settings.privacy")}</span>
        <Button variant="ghost" size="sm" onClick={handleExportDiagnostics}>
          <Download className="size-3.5" />
          {t("settings.exportDiagnostics")}
        </Button>
      </section>
    </div>
  );
}
