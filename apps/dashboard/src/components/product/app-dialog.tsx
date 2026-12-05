import { createContext, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#components/ui/dialog.tsx";
import { RiseSheet } from "#components/ui/rise-sheet.tsx";
import { cn } from "#lib/utils.ts";

interface AppDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  size?: "default" | "medium" | "wide";
  /** sheet：默认 iOS 层叠上浮面板；dialog：居中浮层（如 ⌘K 命令面板）。 */
  variant?: "sheet" | "dialog";
  children: ReactNode;
  contentClassName?: string;
}

const AppDialogFooterRootContext = createContext<HTMLElement | null>(null);

export function AppDialog({
  open,
  onOpenChange,
  title,
  description,
  size = "default",
  variant = "sheet",
  children,
  contentClassName,
}: AppDialogProps) {
  const [footerRoot, setFooterRoot] = useState<HTMLDivElement | null>(null);

  if (variant === "sheet") {
    const sheetSize = size === "wide" ? "lg" : size === "medium" ? "md" : "sm";
    return (
      <RiseSheet
        open={open}
        onClose={() => onOpenChange(false)}
        title={title}
        description={description}
        size={sheetSize}
        contentClassName={contentClassName}
        footerRef={setFooterRoot}
      >
        <AppDialogFooterRootContext.Provider value={footerRoot}>
          {children}
        </AppDialogFooterRootContext.Provider>
      </RiseSheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "grid max-h-[min(800px,calc(100dvh-24px))] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-[var(--radius)] border-[var(--border)] bg-[var(--surface)] p-0 shadow-[0_12px_32px_rgba(17,24,39,0.14)]",
          size === "wide"
            ? "sm:max-w-[min(1080px,calc(100vw-32px))]"
            : size === "medium"
              ? "sm:max-w-[min(800px,calc(100vw-32px))]"
              : "sm:max-w-xl",
        )}
      >
        <AppDialogFooterRootContext.Provider value={footerRoot}>
          <DialogHeader className="grid min-w-0 gap-1 border-b border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 pr-14 text-left">
            <DialogTitle className="min-w-0 break-words text-base font-semibold leading-6 tracking-[var(--tracking-heading)] text-[var(--ink)]">
              {title}
            </DialogTitle>
            {description ? (
              <DialogDescription className="min-w-0 break-words text-xs leading-5 text-[var(--muted-strong)]">
                {description}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          <div
            data-slot="app-dialog-content"
            className={cn(
              "scrollbar-stable min-h-0 overflow-y-auto overscroll-contain bg-[var(--surface)] p-5",
              contentClassName,
            )}
          >
            {children}
          </div>
          <div data-slot="app-dialog-footer-root" ref={setFooterRoot} />
        </AppDialogFooterRootContext.Provider>
      </DialogContent>
    </Dialog>
  );
}

export function AppDialogFooter({ className, ...props }: ComponentProps<"div">) {
  const footerRoot = useContext(AppDialogFooterRootContext);
  if (!footerRoot) return null;

  return createPortal(
    <div
      data-slot="app-dialog-footer"
      className={cn(
        "border-t border-[rgba(17,24,39,0.07)] bg-[rgba(250,250,251,0.92)] px-6 py-3 backdrop-blur-md [&_button]:min-h-8 [&_button]:px-3.5 [&_button]:text-xs",
        className,
      )}
      {...props}
    />,
    footerRoot,
  );
}
