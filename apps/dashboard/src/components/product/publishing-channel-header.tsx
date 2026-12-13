import { motion, useReducedMotion } from "motion/react";
import type { ChannelAccount, ChannelDefinition } from "#platform/api/types.ts";
import { cn } from "#lib/utils.ts";

const GROUP_LABELS: Record<string, string> = {
  blog: "博客与长文",
  broadcast: "频道与快讯",
  knowledge: "知识库",
  gateway: "网关与出口",
  community: "社区",
};

export function PublishingChannelHeader({
  channels,
  accounts = [],
  value,
  onChange,
}: {
  channels: ChannelDefinition[];
  accounts?: ChannelAccount[];
  value?: string;
  onChange(channel: string): void;
}) {
  const reduceMotion = useReducedMotion();
  const countByChannel = new Map<string, number>();
  for (const account of accounts) {
    countByChannel.set(account.channel, (countByChannel.get(account.channel) ?? 0) + 1);
  }

  return (
    <div className="border-t border-[color-mix(in_srgb,var(--border)_72%,transparent)] px-4 sm:px-5">
      <div className="flex min-h-11 min-w-0 items-stretch gap-4 overflow-x-auto scrollbar-stable">
        <span className="flex shrink-0 items-center text-sm font-medium text-[var(--muted-strong)]">
          渠道
        </span>
        <nav aria-label="发布渠道" className="flex min-w-max items-stretch gap-1">
          {channels.map((channel, index) => {
            const active = channel.id === value;
            const accountCount = countByChannel.get(channel.id) ?? 0;
            const previousGroup = index > 0 ? channels[index - 1]?.group : undefined;
            const showGroupDivider =
              index > 0 && Boolean(channel.group) && channel.group !== previousGroup;
            return (
              <div key={channel.id} className="flex items-stretch">
                {showGroupDivider ? (
                  <span
                    aria-hidden
                    title={channel.group ? GROUP_LABELS[channel.group] : undefined}
                    className="mx-1.5 my-3 w-px shrink-0 bg-[var(--border)]"
                  />
                ) : null}
                <button
                  type="button"
                  aria-current={active ? "page" : undefined}
                  title={
                    channel.tier === "experimental"
                      ? `${channel.name}（实验性 · 通用编辑器注入，平台改版时可能失效）`
                      : channel.name
                  }
                  className={cn(
                    "relative flex shrink-0 cursor-pointer items-center gap-1.5 px-3 text-sm font-medium text-[var(--muted)] transition-colors duration-[var(--motion-fast)] ease-[var(--ease-standard)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus)]",
                    active && "font-semibold text-[var(--ink)]",
                  )}
                  onClick={() => onChange(channel.id)}
                >
                  <span>{channel.name}</span>
                  {channel.tier === "experimental" ? (
                    <span className="rounded bg-[var(--warning-bg)] px-1 py-0.5 text-[10px] font-medium leading-none text-[var(--warning)]">
                      实验
                    </span>
                  ) : null}
                  {accountCount > 0 ? (
                    <span className="text-[11px] font-normal tabular-nums text-[var(--muted)]">
                      {accountCount}
                    </span>
                  ) : null}
                  {active ? (
                    <motion.span
                      layoutId="publishing-channel-indicator"
                      aria-hidden
                      className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-[var(--accent)]"
                      transition={{
                        duration: reduceMotion ? 0 : 0.24,
                        ease: [0.32, 0.72, 0, 1],
                      }}
                    />
                  ) : null}
                </button>
              </div>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
