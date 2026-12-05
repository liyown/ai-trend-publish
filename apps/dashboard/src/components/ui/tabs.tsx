import { useId, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "#lib/utils.ts";

export function Tabs<T extends string>({
  value,
  onChange,
  items,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  items: Array<{ value: T; label: string; icon?: ReactNode }>;
  className?: string;
}) {
  const instanceId = useId();
  const reduceMotion = useReducedMotion();
  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex h-9 flex-wrap items-center gap-0.5 rounded-[9px] bg-[rgba(17,24,39,0.055)] p-[3px] shadow-[inset_0_0.5px_1.5px_rgba(17,24,39,0.06)]",
        className,
      )}
    >
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          aria-selected={value === item.value}
          onClick={() => onChange(item.value)}
          className={cn(
            "relative isolate inline-flex h-[30px] cursor-pointer items-center gap-1.5 overflow-hidden rounded-[6.5px] px-3 text-xs font-medium text-[var(--muted-strong)] transition-colors duration-[var(--motion-fast)] ease-[var(--ease-standard)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]",
            value === item.value && "font-semibold text-[var(--ink)]",
          )}
        >
          {value === item.value ? (
            <motion.span
              layoutId={`tab-active-${instanceId}`}
              className="absolute inset-0 -z-10 rounded-[6.5px] bg-[var(--surface)] shadow-[0_1px_3px_rgba(17,24,39,0.10),0_0.5px_1px_rgba(17,24,39,0.06)]"
              transition={{
                duration: reduceMotion ? 0 : 0.24,
                ease: [0.32, 0.72, 0, 1],
              }}
            />
          ) : null}
          <span className="relative z-10 contents">
            {item.icon}
            {item.label}
          </span>
        </button>
      ))}
    </div>
  );
}
