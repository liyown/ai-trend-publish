import { motion, useReducedMotion } from "motion/react";
import type { ChannelDefinition } from "#platform/api/types.ts";
import { cn } from "#lib/utils.ts";

export function PublishingChannelHeader({
  channels,
  value,
  onChange,
}: {
  channels: ChannelDefinition[];
  value?: string;
  onChange(channel: string): void;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <div className="border-t border-[color-mix(in_srgb,var(--border)_72%,transparent)] px-4 sm:px-5">
      <div className="flex min-h-11 min-w-0 items-stretch gap-5 overflow-x-auto scrollbar-stable">
        <span className="flex shrink-0 items-center text-sm font-medium text-[var(--muted-strong)]">
          渠道
        </span>
        <nav aria-label="发布渠道" className="flex min-w-max items-stretch gap-1">
          {channels.map((channel) => {
            const active = channel.id === value;
            return (
              <button
                key={channel.id}
                type="button"
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative min-w-20 px-3 text-sm font-medium text-[var(--muted)] transition-colors duration-[var(--motion-fast)] ease-[var(--ease-standard)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus)]",
                  active && "text-[var(--ink)]",
                )}
                onClick={() => onChange(channel.id)}
              >
                {channel.name}
                {active ? (
                  <motion.span
                    layoutId="publishing-channel-indicator"
                    aria-hidden
                    className="absolute inset-x-3 bottom-0 h-px bg-[var(--ink)]"
                    transition={{
                      duration: reduceMotion ? 0 : 0.24,
                      ease: [0.16, 1, 0.3, 1],
                    }}
                  />
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
