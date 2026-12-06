import type { ExtensionPlatformSession } from "@trendpublish/contracts";
import { t } from "../i18n/index.ts";
import {
  delay,
  DocumentChangedError,
  injectIntoDocument,
  isDocumentChanged,
  isTabClosed,
  openPlatformTab,
} from "../lib/tab-injector.ts";
import {
  runEditorPage,
  type EditorContent,
  type EditorPageOptions,
  type NavigatingEditorOptions,
} from "./editor-page.ts";
import {
  PlatformDriverError,
  type DriverExecutionContext,
  type DriverPublishResult,
  type PlatformMeta,
} from "./types.ts";

export interface NavigatingEditorSpec extends NavigatingEditorOptions {
  draftIdParam: string;
}

export interface EditorSession {
  session: ExtensionPlatformSession;
  // The authenticated URL can contain session credentials and stays in the driver.
  editorUrl?: URL;
}

type DraftCheckpoint =
  | { accountKey: string; state: "pending"; updatedAt: number }
  | { accountKey: string; state: "saved"; draftId: string; updatedAt: number };

const editorTimeoutMs = 15_000;
const saveTimeoutMs = 12_000;
const retryDelaysMs = [300, 900];
const pollIntervalMs = 250;
const maxStoredCheckpoints = 200;

async function readCheckpoints(storageKey: string): Promise<Record<string, DraftCheckpoint>> {
  const raw = (await chrome.storage.local.get(storageKey))[storageKey];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return { ...(raw as Record<string, DraftCheckpoint>) };
}

function pruneCheckpoints(
  checkpoints: Record<string, DraftCheckpoint>,
): Record<string, DraftCheckpoint> {
  const entries = Object.entries(checkpoints);
  if (entries.length <= maxStoredCheckpoints) return checkpoints;
  entries.sort(([, a], [, b]) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return Object.fromEntries(entries.slice(0, maxStoredCheckpoints));
}

async function pollFor<T>(
  timeoutMs: number,
  read: () => Promise<T | undefined>,
): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs;
  do {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() >= deadline) break;
    await delay(pollIntervalMs);
  } while (Date.now() < deadline);
}

export async function publishInNavigatingEditor(input: {
  context: DriverExecutionContext;
  meta: PlatformMeta;
  options: EditorPageOptions;
  content: EditorContent;
  navigation: NavigatingEditorSpec;
  initialSession: EditorSession;
  checkSession(): Promise<EditorSession>;
}): Promise<DriverPublishResult> {
  const { context, meta, options, content, navigation, initialSession, checkSession } = input;
  const accountId =
    context.payload.targetAccount?.platformUserId ??
    context.verifiedSession?.platformUserId ??
    initialSession.session.platformUserId;
  const storageKey = `tp_editor_drafts_v1:${meta.id}`;
  const isIsolatedSlot = Boolean(context.payload.targetAccount?.slotId?.trim());
  const shouldSaveDraft = context.draftOnly || isIsolatedSlot;
  const writeCheckpoint = async (next: DraftCheckpoint) => {
    const all = await readCheckpoints(storageKey);
    all[context.deliveryId] = next;
    await chrome.storage.local.set({ [storageKey]: pruneCheckpoints(all) });
  };
  const clearCheckpoint = async () => {
    const all = await readCheckpoints(storageKey);
    if (!(context.deliveryId in all)) return;
    delete all[context.deliveryId];
    if (Object.keys(all).length === 0) {
      await chrome.storage.local.remove(storageKey);
    } else {
      await chrome.storage.local.set({ [storageKey]: all });
    }
  };
  const log = (phase: string, details: Record<string, string | number> = {}) =>
    console.info("[TrendPublish] Editor", {
      platform: meta.id,
      deliveryId: context.deliveryId,
      phase,
      ...details,
    });
  const progress = (message: Parameters<typeof t>[0], percent: number) =>
    context.reportProgress(t(message, { platform: meta.shortName }), percent);
  const loginRedirect = (): never => {
    log("login-required");
    throw new PlatformDriverError(
      "NOT_LOGGED_IN",
      t("drv.editor.notLoggedIn", { platform: meta.name }),
    );
  };
  const requireSession = ({ session, editorUrl }: EditorSession): URL => {
    if (session.error) {
      log("session-check-error");
      throw new PlatformDriverError(
        "API_ERROR",
        t("drv.editor.sessionCheckFailed", { platform: meta.name }),
      );
    }
    if (!session.loggedIn || !editorUrl) return loginRedirect();
    if (!accountId || session.platformUserId !== accountId) {
      log("account-mismatch");
      throw new PlatformDriverError("ACCOUNT_MISMATCH", t("drv.editor.sessionChanged"));
    }
    return editorUrl;
  };
  const uncertain = () => new PlatformDriverError("API_ERROR", t("drv.editor.saveUnconfirmed"));
  const savedResult = (draftId: string): DriverPublishResult => {
    progress("drv.editor.done", 100);
    return {
      externalId: draftId,
      url: meta.draftBoxUrl,
      stage: "draft",
      message: t("drv.editor.saveVerified", { platform: meta.name }),
    };
  };

  let editorUrl = requireSession(initialSession);
  const accountKey = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accountId))),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  const checkpoint = (await readCheckpoints(storageKey))[context.deliveryId];
  if (checkpoint) {
    if (checkpoint.accountKey !== accountKey) {
      throw new PlatformDriverError("ACCOUNT_MISMATCH", t("drv.editor.sessionChanged"));
    }
    log("save-checkpoint", { state: checkpoint.state });
    if (checkpoint.state === "saved") return savedResult(checkpoint.draftId);
    throw uncertain();
  }

  const isEditor = (url: URL) =>
    url.origin === editorUrl.origin &&
    url.pathname === editorUrl.pathname &&
    url.searchParams.get("t") === editorUrl.searchParams.get("t") &&
    url.searchParams.get("action") === editorUrl.searchParams.get("action") &&
    url.searchParams.get("token") === editorUrl.searchParams.get("token");
  const isLogin = (url: URL) =>
    options.loginUrlPattern && new RegExp(options.loginUrlPattern, "i").test(url.href);
  const readTab = async (tabId: number) => {
    try {
      return await chrome.tabs.get(tabId);
    } catch (error) {
      if (isTabClosed(error))
        throw new PlatformDriverError("EDITOR_NOT_FOUND", t("lib.tabClosedEarly"));
      throw error;
    }
  };
  let observedLocation = "";
  const tabUrl = (tab: chrome.tabs.Tab): URL | undefined => {
    const url = tab.url ? URL.parse(tab.url) : null;
    const location = url ? url.origin + url.pathname : "";
    if (location !== observedLocation) {
      observedLocation = location;
      log("navigation", { tabId: tab.id!, location });
    }
    return url ?? undefined;
  };
  const inject = async (
    target: chrome.scripting.InjectionTarget,
    command: Parameters<typeof runEditorPage>[1] & { guard: { url: string } },
  ) => {
    try {
      return await injectIntoDocument(target, runEditorPage, [options, command]);
    } catch (error) {
      if (isDocumentChanged(error)) throw error;
      const tab = await readTab(target.tabId);
      if (tab.url !== command.guard.url || (tab.pendingUrl && tab.pendingUrl !== tab.url)) {
        throw new DocumentChangedError();
      }
      throw error;
    }
  };

  progress("drv.editor.openEditor", 50);
  const tabId = await openPlatformTab(editorUrl.href);
  let saveAttempted = false;
  let keepTab = false;

  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        if (attempt > 0) {
          editorUrl = requireSession(await checkSession());
          const current = tabUrl(await readTab(tabId));
          if (current && isLogin(current)) loginRedirect();
          if (current?.origin === editorUrl.origin && !isEditor(current)) {
            await chrome.tabs.update(tabId, { url: editorUrl.href });
          }
        }
        const ready = await pollFor(editorTimeoutMs, async () => {
          const tab = await readTab(tabId);
          const url = tabUrl(tab);
          if (!url || (tab.pendingUrl && tab.pendingUrl !== tab.url)) return;
          if (!isEditor(url)) {
            if (tab.status !== "complete") return;
            if (isLogin(url)) loginRedirect();
            if (url.origin === editorUrl.origin) {
              if (url.pathname === "/") requireSession(await checkSession());
              throw new DocumentChangedError();
            }
            if (url.protocol === "about:") return;
            throw new PlatformDriverError(
              "EDITOR_NOT_FOUND",
              options.notFoundHint || options.messages.bodyNotFound,
            );
          }
          if (url.searchParams.has(navigation.draftIdParam)) {
            throw new PlatformDriverError("EDITOR_NOT_FOUND", t("drv.editor.unexpectedDraft"));
          }
          const guard = {
            loginSelectors: navigation.loginSelectors,
            bodyFrameSelectors: navigation.bodyFrameSelectors,
            imageHostPattern: navigation.imageHostPattern,
            url: url.href,
            documentKey: crypto.randomUUID(),
          };
          const injection = await inject({ tabId, frameIds: [0] }, { phase: "probe", guard });
          if (injection.result.status === "login") loginRedirect();
          if (injection.result.status === "changed") throw new DocumentChangedError();
          if (injection.result.status === "ready") return { guard, target: injection.target };
        });
        if (!ready) {
          requireSession(await checkSession());
          throw new PlatformDriverError(
            "EDITOR_NOT_FOUND",
            options.notFoundHint || options.messages.bodyNotFound,
          );
        }
        const { guard, target } = ready;
        log("editor-ready", {
          tabId,
          document: target.documentIds?.[0] ?? "top-frame",
          attempt: attempt + 1,
        });
        if (requireSession(await checkSession()).href !== editorUrl.href)
          throw new DocumentChangedError();

        progress("drv.editor.inject", 75);
        log("inject", { tabId });
        const filled = await inject(target, { phase: "fill", guard, content });
        if (filled.result.status === "login") loginRedirect();
        if (filled.result.status !== "filled") throw new DocumentChangedError();
        if (!shouldSaveDraft) {
          keepTab = true;
          await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
          return {
            externalId: `${meta.id}-${context.deliveryId.slice(-10)}`,
            url: meta.draftBoxUrl,
            stage: "draft",
            message: t("drv.editor.filled", { platform: meta.name }),
          };
        }

        const { imageCount } = filled.result;
        if (imageCount) {
          log("image-upload-wait", { tabId, imageCount });
          progress("drv.editor.assets", 80);
        }
        let waitingForImages = false;
        const canSave = await pollFor(editorTimeoutMs, async () => {
          const { result } = await inject(target, { phase: "check", guard, title: content.title });
          if (result.status === "login") loginRedirect();
          if (result.status === "changed") throw new DocumentChangedError();
          waitingForImages = result.status === "images";
          if (result.status === "ready") return true;
        });
        if (!canSave) {
          requireSession(await checkSession());
          log(waitingForImages ? "image-upload-timeout" : "editor-not-ready", { tabId });
          throw new PlatformDriverError(
            waitingForImages ? "ASSET_ERROR" : "EDITOR_NOT_FOUND",
            t(waitingForImages ? "drv.editor.imageUploadUnconfirmed" : "drv.editor.saveNotReady"),
          );
        }
        if (imageCount) log("image-upload-ready", { tabId, imageCount });
        if (requireSession(await checkSession()).href !== editorUrl.href)
          throw new DocumentChangedError();
        // Arm the checkpoint before the click. A rejected injection may have run the click
        // and lost its response when the editor navigated.
        await writeCheckpoint({ accountKey, state: "pending", updatedAt: Date.now() });
        saveAttempted = true;
        log("save-dispatch", { tabId });
        progress("drv.editor.saveChecking", 88);
        const dispatched = await inject(target, {
          phase: "save",
          guard,
          title: content.title,
        }).catch((error) => {
          log("save-response-lost", {
            tabId,
            navigation: isDocumentChanged(error) ? "yes" : "unknown",
          });
          return undefined;
        });
        if (dispatched && dispatched.result.status !== "dispatched") {
          // A returned DOM precondition failure proves that this injection never clicked.
          await clearCheckpoint();
          saveAttempted = false;
          if (dispatched.result.status === "login") loginRedirect();
          throw new DocumentChangedError();
        }

        const draftId = await pollFor(saveTimeoutMs, async () => {
          const tab = await readTab(tabId);
          const url = tabUrl(tab);
          if (!url || (tab.pendingUrl && tab.pendingUrl !== tab.url)) return;
          if (isLogin(url)) loginRedirect();
          if (
            tab.status === "complete" &&
            url.origin === editorUrl.origin &&
            url.pathname === "/"
          ) {
            const checked = await checkSession();
            if (!checked.session.error) requireSession(checked);
            return;
          }
          const id = url.searchParams.get(navigation.draftIdParam);
          if (tab.status !== "complete" || !isEditor(url) || !id || !/^[1-9][0-9]*$/.test(id))
            return;
          try {
            const { result } = await inject(
              { tabId, frameIds: [0] },
              {
                phase: "verify",
                guard: { ...guard, url: url.href },
                title: content.title,
                html: content.html,
              },
            );
            if (result.status === "login") loginRedirect();
            if (result.status === "ready") return id;
          } catch (error) {
            if (!isDocumentChanged(error)) throw error;
            log("save-verification-navigation", { tabId });
          }
        });
        if (!draftId) {
          requireSession(await checkSession());
          throw uncertain();
        }
        const postSaveSession = await checkSession();
        if (!postSaveSession.session.error) {
          requireSession(postSaveSession);
        } else {
          log("post-save-session-check-skipped", { tabId, draftId });
        }
        await writeCheckpoint({ accountKey, state: "saved", draftId, updatedAt: Date.now() });
        log("save-verified", { tabId, draftId });
        return savedResult(draftId);
      } catch (error) {
        if (saveAttempted) {
          log("save-unconfirmed", { tabId });
          if (
            error instanceof PlatformDriverError &&
            ["NOT_LOGGED_IN", "ACCOUNT_MISMATCH"].includes(error.code)
          ) {
            throw error;
          }
          throw uncertain();
        }
        if (!isDocumentChanged(error)) throw error;
        const backoff = retryDelaysMs[attempt];
        if (backoff === undefined) {
          requireSession(await checkSession());
          throw new PlatformDriverError("EDITOR_NOT_FOUND", t("drv.editor.recoveryExhausted"));
        }
        log("navigation-retry", { tabId, attempt: attempt + 1, backoff });
        await delay(backoff);
      }
    }
  } finally {
    // Do not leave a background editor running when the vault restores the original cookies.
    if (!keepTab) {
      await chrome.tabs.remove(tabId).catch((error) => {
        if (!isTabClosed(error)) log("tab-close-failed", { tabId });
      });
    }
  }
}
