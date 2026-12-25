import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "#lib/utils.ts";
import { useSheetHost } from "./sheet-host.tsx";

export interface RiseSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  size?: "sm" | "md" | "lg";
  escapeDisabled?: boolean;
  contentClassName?: string;
  footerRef?: (node: HTMLDivElement | null) => void;
  children: ReactNode;
}

/** 退场时长：上层退场与下层复位共用，两者同时开始、同时结束。 */
const EXIT_MS = 240;

const SIZE_CLASS = {
  sm: "rise-sheet-sm",
  md: "rise-sheet-md",
  lg: "rise-sheet-lg",
} as const;

function usePresence(open: boolean, duration: number) {
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const timer = globalThis.setTimeout(() => setMounted(false), duration);
    return () => globalThis.clearTimeout(timer);
  }, [open, duration]);

  return { mounted: open || mounted, closing: !open && mounted };
}

/**
 * Apple / iPhone 风格层叠上浮面板（参考 database-release RiseSheet）。
 *
 * 挂在 SheetHost 下时按打开顺序叠层：上层以 iOS 曲线从底部升起，下层按深度递进
 * 上移 6%、缩小 6% 并压暗，顶部露出一条圆角边；下层让出焦点，Esc 与点击遮罩仅作用于顶层。
 */
export function RiseSheet({
  open,
  onClose,
  title,
  description,
  size = "md",
  escapeDisabled = false,
  contentClassName,
  footerRef,
  children,
}: RiseSheetProps) {
  const { mounted, closing } = usePresence(open, EXIT_MS);
  const sheetRef = useRef<HTMLElement>(null);
  const host = useSheetHost();
  const sheetId = useId();

  const registered = host?.layers.includes(sheetId) ?? false;
  // 关闭时立即注销让下层同步复位，但退场期间保持原 z-index 避免掉到下层后面
  const lastIndexRef = useRef(0);
  if (host && registered) {
    lastIndexRef.current = host.layers.indexOf(sheetId);
  }
  const layerIndex = lastIndexRef.current;
  const isTop = !host || !registered || host.layers[host.layers.length - 1] === sheetId;
  const behind = registered && !isTop;
  const depth = behind && host ? host.layers.length - 1 - layerIndex : 0;

  const register = host?.register;
  const unregister = host?.unregister;
  useEffect(() => {
    if (!open || !register || !unregister) return;
    register(sheetId);
    return () => unregister(sheetId);
  }, [open, register, unregister, sheetId]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open || !isTop) return;
    // preventScroll 避免浏览器把仍在 translateY(100%) 的面板滚入视口而抵消上浮动画
    sheetRef.current?.focus({ preventScroll: true });
  }, [open, isTop]);

  useEffect(() => {
    if (!open || !isTop) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape" && !escapeDisabled) {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    globalThis.addEventListener("keydown", handleKeyDown);
    return () => globalThis.removeEventListener("keydown", handleKeyDown);
  }, [open, isTop, escapeDisabled]);

  if (!mounted) return null;
  if (host && !host.host) return null;

  const layer = (
    <div
      data-slot="rise-sheet-layer"
      className={cn(
        "rise-sheet-layer",
        !host && "rise-sheet-layer-fixed",
        closing && "rise-sheet-closing",
      )}
      style={{ "--layer-index": layerIndex, "--sheet-exit": `${EXIT_MS}ms` } as CSSProperties}
      aria-hidden={behind || undefined}
      {...(behind ? { inert: "" as unknown as boolean } : {})}
    >
      <div className="rise-sheet-dismiss" onClick={isTop ? onClose : undefined} aria-hidden />
      <section
        ref={sheetRef}
        data-slot="rise-sheet"
        className={cn("rise-sheet-panel", SIZE_CLASS[size], behind && "rise-sheet-behind")}
        style={{ "--sheet-depth": depth } as CSSProperties}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <div className="flex flex-none justify-center pt-2 pb-0.5">
          <button
            type="button"
            tabIndex={-1}
            aria-label="收起面板"
            title="点击收起 (Esc)"
            onClick={onClose}
            className="rise-sheet-grip-hit group grid h-3 w-16 cursor-pointer place-items-center rounded-full focus:outline-none"
          >
            <span className="rise-sheet-grip" aria-hidden />
          </button>
        </div>
        <header className="flex flex-none items-start justify-between gap-4 border-b border-[rgba(17,24,39,0.07)] bg-[rgba(255,255,255,0.88)] px-6 pt-2.5 pb-3.5 backdrop-blur-md">
          <div className="min-w-0 flex-1 space-y-0.5">
            <h2 className="break-words text-[15px] font-semibold leading-6 tracking-[var(--tracking-heading)] text-[var(--ink)]">
              {title}
            </h2>
            {description ? (
              <p className="break-words text-xs leading-5 text-[var(--muted-strong)]">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            aria-label="关闭面板"
            title="关闭 (Esc)"
            onClick={onClose}
            className="mt-0.5 grid size-7 shrink-0 cursor-pointer place-items-center rounded-full bg-[rgba(17,24,39,0.055)] text-[var(--muted-strong)] transition-[background-color,color,transform] duration-[var(--duration-fast)] ease-[var(--ease-out)] hover:bg-[rgba(17,24,39,0.10)] hover:text-[var(--ink)] active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
          >
            <X className="size-3.5 stroke-[2.25]" />
          </button>
        </header>
        <div
          data-slot="app-dialog-content"
          className={cn(
            "scrollbar-stable min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[var(--surface)] px-6 py-5",
            contentClassName,
          )}
        >
          {children}
        </div>
        <div data-slot="app-dialog-footer-root" ref={footerRef} />
      </section>
    </div>
  );

  if (host?.host) return createPortal(layer, host.host);
  return typeof document !== "undefined" ? createPortal(layer, document.body) : layer;
}
