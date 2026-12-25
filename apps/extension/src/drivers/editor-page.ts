import type { SerializedFileAsset } from "../lib/tab-injector.ts";

export interface EditorPageOptions {
  mode: "html" | "markdown" | "short-note";
  loginUrlPattern?: string;
  tabSwitchText?: string;
  fileInputSelectors?: string[];
  titleSelectors: string[];
  bodySelectors: string[];
  draftButtonPattern?: string;
  notFoundHint?: string;
  messages: { loginRedirect: string; titleNotFound: string; bodyNotFound: string };
}

export interface EditorContent {
  title: string;
  html: string;
  markdown: string;
  plain: string;
  files: SerializedFileAsset[];
}

export interface NavigatingEditorOptions {
  loginSelectors: string[];
  bodyFrameSelectors: string[];
  imageHostPattern: string;
}

interface PageGuard extends NavigatingEditorOptions {
  url: string;
  documentKey: string;
}

type EditorCommand =
  | { phase: "legacy"; content: EditorContent; draftOnly: boolean }
  | { phase: "probe"; guard: PageGuard }
  | { phase: "fill"; guard: PageGuard; content: EditorContent }
  | { phase: "check" | "save"; guard: PageGuard; title: string }
  | { phase: "verify"; guard: PageGuard; title: string; html: string };

type PageResult =
  | { status: "complete"; url: string; draftSaved?: boolean }
  | { status: "missing" | "login"; message: string }
  | { status: "filled"; imageCount: number }
  | { status: "ready" | "changed" | "waiting" | "images" | "dispatched" };

// Chrome serializes this function. All runtime dependencies must live inside it.
export async function runEditorPage(
  options: EditorPageOptions,
  command: EditorCommand,
): Promise<PageResult> {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const find = <T extends Element>(selectors: string[], root: Document = document): T | null => {
    for (const selector of selectors) {
      const element = root.querySelector<T>(selector);
      if (element) return element;
    }
    return null;
  };
  const waitFor = async <T extends Element>(selectors: string[], timeoutMs: number) => {
    const deadline = Date.now() + timeoutMs;
    do {
      const element = find<T>(selectors);
      if (element) return element;
      await sleep(300);
    } while (Date.now() < deadline);
    return null;
  };
  const login = () => ({
    status: "login" as const,
    message: options.messages.loginRedirect,
  });
  const matchesLoginUrl = () =>
    !!options.loginUrlPattern && new RegExp(options.loginUrlPattern, "i").test(location.href);
  const enabled = (element: HTMLElement) =>
    element.getClientRects().length > 0 &&
    !element.closest(
      "[hidden], [inert], [aria-hidden='true'], [aria-disabled='true'], .weui-desktop-btn_disabled",
    ) &&
    !element.matches(":disabled, [readonly]");
  const draftButton = (requireEnabled: boolean) => {
    if (!options.draftButtonPattern) return;
    const regex = new RegExp(options.draftButtonPattern, "i");
    const buttons = document.querySelectorAll<HTMLElement>(
      requireEnabled
        ? "button, a[role='button'], [role='button'], #js_submit"
        : "button, a[role='button']",
    );
    for (const candidate of buttons) {
      const target = candidate.matches("button, a[role='button'], [role='button']")
        ? candidate
        : (candidate.querySelector<HTMLElement>("button, a[role='button'], [role='button']") ??
          candidate);
      if (regex.test(target.textContent?.trim() ?? "") && (!requireEnabled || enabled(target))) {
        return target;
      }
    }
  };
  const setText = (element: HTMLElement, value: string) => {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      const proto =
        element instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(element, value);
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      element.focus();
      element.textContent = value;
      element.dispatchEvent(new InputEvent("input", { bubbles: true, data: value }));
    }
  };
  const fillBody = async (element: HTMLElement, content: EditorContent, replace: boolean) => {
    if (
      element.tagName === "TEXTAREA" ||
      element.tagName === "INPUT" ||
      options.mode === "markdown"
    ) {
      setText(element, options.mode === "markdown" ? content.markdown : content.plain);
    } else if (options.mode === "html") {
      element.focus();
      if (replace) {
        const owner = element.ownerDocument;
        const range = owner.createRange();
        range.selectNodeContents(element);
        const selection = owner.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      const original = element.innerHTML;
      const clipboard = new DataTransfer();
      clipboard.setData("text/html", content.html);
      clipboard.setData("text/plain", content.plain);
      const useDefault = element.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }),
      );
      if (!replace) await sleep(400);
      if (replace ? useDefault && original === element.innerHTML : !element.textContent?.trim()) {
        element.innerHTML = content.html;
        element.dispatchEvent(new InputEvent("input", { bubbles: true }));
      }
    } else {
      element.focus();
      element.replaceChildren();
      for (const paragraph of content.plain.split(/\n{2,}/)) {
        const p = document.createElement("p");
        p.textContent = paragraph;
        element.appendChild(p);
      }
      element.dispatchEvent(new InputEvent("input", { bubbles: true, data: content.plain }));
    }
  };

  if (matchesLoginUrl()) return login();

  if (command.phase !== "legacy") {
    const { guard } = command;
    const pageState = window as Window & {
      trendPublishEditor?: {
        key: string;
        body?: HTMLElement;
        expectedChunks?: string[];
        imageCount?: number;
      };
    };
    const loginVisible = () => {
      const marker = find<HTMLElement>(guard.loginSelectors);
      return !!marker?.getClientRects().length;
    };
    if (loginVisible()) return login();
    if (location.href !== guard.url) return { status: "changed" };
    // The isolated-world marker also protects browsers without InjectionResult.documentId.
    if (
      command.phase !== "probe" &&
      command.phase !== "verify" &&
      pageState.trendPublishEditor?.key !== guard.documentKey
    ) {
      return { status: "changed" };
    }
    const title = find<HTMLElement>(options.titleSelectors);
    const body =
      find<HTMLElement>(options.bodySelectors) ??
      (guard.bodyFrameSelectors.length > 0
        ? [...document.querySelectorAll<HTMLIFrameElement>(guard.bodyFrameSelectors.join(","))]
            .map((frame) => frame.contentDocument?.body)
            .find((candidate) => candidate?.isContentEditable)
        : undefined);
    if (
      !title ||
      !enabled(title) ||
      !body ||
      !enabled(body) ||
      title.contains(body) ||
      body.contains(title)
    ) {
      return { status: command.phase === "probe" ? "waiting" : "changed" };
    }
    const normalize = (value: string) => value.replace(/[\s\u200b\ufeff]/g, "");
    const parseBody = (html: string) => {
      const template = document.createElement("template");
      template.innerHTML = html;
      return template.content;
    };
    const extractTextChunks = (root: DocumentFragment): string[] => {
      const chunks: string[] = [];
      const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          const normalized = normalize(node.nodeValue ?? "");
          if (normalized) chunks.push(normalized);
          return;
        }
        if (node.nodeType === Node.ELEMENT_NODE) {
          const tag = (node as Element).tagName;
          if (tag === "STYLE" || tag === "SCRIPT" || tag === "NOSCRIPT") return;
        }
        for (const child of node.childNodes) walk(child);
      };
      walk(root);
      return chunks;
    };
    const imagesReady = (expectedCount: number) => {
      if (!expectedCount) return true;
      const imageHost = new RegExp(guard.imageHostPattern, "i");
      const uploaded = [...body.querySelectorAll("img")].filter((image) =>
        [image.getAttribute("data-src"), image.getAttribute("src")].some((source) => {
          if (!source) return false;
          const url = URL.parse(source, location.href);
          return url?.protocol === "https:" && imageHost.test(url.hostname);
        }),
      );
      return uploaded.length >= expectedCount;
    };
    const textMatches = (expectedChunks: string[]) => {
      if (!expectedChunks.length) return true;
      const actual = normalize(body.textContent ?? "");
      let cursor = 0;
      for (const chunk of expectedChunks) {
        const index = actual.indexOf(chunk, cursor);
        if (index < 0) return false;
        cursor = index + chunk.length;
      }
      return true;
    };
    const titleValue =
      title instanceof HTMLInputElement || title instanceof HTMLTextAreaElement
        ? title.value
        : (title.textContent ?? "");
    if (command.phase === "verify") {
      const expectedBody = parseBody(command.html);
      const expectedChunks = extractTextChunks(expectedBody);
      return {
        status:
          normalize(titleValue) === normalize(command.title) &&
          textMatches(expectedChunks) &&
          imagesReady(expectedBody.querySelectorAll("img").length)
            ? "ready"
            : "waiting",
      };
    }
    if (command.phase === "probe") {
      pageState.trendPublishEditor = { key: guard.documentKey };
      return { status: "ready" };
    }
    const state = pageState.trendPublishEditor!;
    if (command.phase === "fill") {
      const expectedBody = parseBody(command.content.html);
      state.body = body;
      state.expectedChunks = extractTextChunks(expectedBody);
      state.imageCount = expectedBody.querySelectorAll("img").length;
      setText(title, command.content.title);
      if (!body.isConnected || location.href !== guard.url) return { status: "changed" };
      await fillBody(body, command.content, true);
      return { status: "filled", imageCount: state.imageCount };
    }
    if (state.body !== body) {
      return { status: "changed" };
    }
    if (!imagesReady(state.imageCount ?? 0)) return { status: "images" };
    const button = draftButton(true);
    const expectedChunks = state.expectedChunks ?? [];
    if (
      !button ||
      normalize(titleValue) !== normalize(command.title) ||
      !textMatches(expectedChunks) ||
      (!expectedChunks.length && !state.imageCount)
    ) {
      return { status: "waiting" };
    }
    if (command.phase === "check") return { status: "ready" };
    button.click();
    return { status: "dispatched" };
  }

  // Keep the existing workflow for platforms that use tab switches and file inputs.
  const { content } = command;
  if (options.tabSwitchText) {
    const candidates = [
      ...document.querySelectorAll<HTMLElement>("[role='tab'], button, a, span, div"),
    ];
    const match = candidates.find((el) => el.textContent?.trim() === options.tabSwitchText);
    if (match) {
      match.click();
      await sleep(600);
    }
  }
  if (content.files.length > 0 && options.fileInputSelectors?.length) {
    const fileInput = await waitFor<HTMLInputElement>(options.fileInputSelectors, 12_000);
    if (fileInput) {
      const clipboard = new DataTransfer();
      for (const item of content.files) {
        const bin = atob(item.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        clipboard.items.add(new File([bytes], item.filename, { type: item.mimeType }));
      }
      fileInput.files = clipboard.files;
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(2000);
    }
  }
  if (options.titleSelectors.length > 0) {
    const title = await waitFor<HTMLElement>(options.titleSelectors, 15_000);
    if (!title)
      return { status: "missing", message: options.notFoundHint || options.messages.titleNotFound };
    setText(title, content.title);
  }
  const body = await waitFor<HTMLElement>(options.bodySelectors, 12_000);
  if (!body)
    return { status: "missing", message: options.notFoundHint || options.messages.bodyNotFound };
  await fillBody(body, content, false);
  await sleep(900);
  let draftSaved = false;
  if (command.draftOnly) {
    const button = draftButton(false);
    if (button) {
      button.click();
      draftSaved = true;
      await sleep(1500);
    } else {
      // Allow autosave-only editors (Medium, Substack, etc.) to flush before closing isolated tabs.
      await sleep(2000);
    }
  }
  return { status: "complete", url: location.href, draftSaved };
}
