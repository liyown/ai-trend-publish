import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { cn } from "#lib/utils.ts";

export interface SheetHostContextValue {
  host: HTMLElement | null;
  layers: string[];
  register: (id: string) => void;
  unregister: (id: string) => void;
}

const SheetHostContext = createContext<SheetHostContextValue | null>(null);

/** 读取当前内容岛的面板宿主；不在宿主内时返回 null，RiseSheet 退回视口定位。 */
export function useSheetHost(): SheetHostContextValue | null {
  return useContext(SheetHostContext);
}

/**
 * 面板层级宿主：把内容岛内所有 RiseSheet 收集到同一容器中，按打开顺序叠层，
 * 并在任意面板打开时让底层页面平滑下沉（iOS Sheet 层次感）。
 */
export function SheetHost({
  children,
  ariaLabel,
  outletClassName,
}: {
  children: ReactNode;
  ariaLabel?: string;
  outletClassName?: string;
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [layers, setLayers] = useState<string[]>([]);

  const register = useCallback((id: string) => {
    setLayers((current) => (current.includes(id) ? current : [...current, id]));
  }, []);

  const unregister = useCallback((id: string) => {
    setLayers((current) => current.filter((item) => item !== id));
  }, []);

  const value = useMemo<SheetHostContextValue>(
    () => ({ host, layers, register, unregister }),
    [host, layers, register, unregister],
  );

  const hasLayers = layers.length > 0;

  return (
    <SheetHostContext.Provider value={value}>
      <div className="sheet-host-stage">
        <section
          aria-label={ariaLabel}
          className={cn(
            "sheet-surface-outlet min-h-0 flex-1 overflow-y-auto overscroll-contain",
            hasLayers && "sheet-surface-receded",
            outletClassName,
          )}
          aria-hidden={hasLayers || undefined}
        >
          {children}
        </section>
        <div ref={setHost} className="sheet-host-portal" />
      </div>
    </SheetHostContext.Provider>
  );
}
