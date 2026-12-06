import { ExternalLink, Plus } from "lucide-react";
import { Badge } from "#components/ui/badge.tsx";
import { Button, buttonVariants } from "#components/ui/button.tsx";
import { cn } from "#lib/utils.ts";

export const TWITTER_API_IO_APP_REFERRAL_URL =
  "https://twitterapi.io/?ref=0uos0u4v&utm_source=ai_trend_publish_app&utm_medium=config_badge&utm_campaign=ai_trend_publish";

export const TWITTER_API_IO_BENEFITS = [
  "新用户免费 $0.10 启动额度 = 10,000 credits，约 660 条推文，免信用卡，机器人验证后即得。",
  "通过推荐链接注册的用户，首次充值额外 +10% credits，31 天内有效。",
] as const;

export function TwitterApiSponsorBadge({ className }: { className?: string }) {
  return (
    <Badge tone="warning" className={className}>
      Sponsor
    </Badge>
  );
}

export function TwitterApiSponsorCard({
  compact = false,
  onConfigure,
  configureLabel = "配置 X / Twitter 连接",
}: {
  compact?: boolean;
  onConfigure?(): void;
  configureLabel?: string;
}) {
  return (
    <section
      aria-label="twitterapi.io Sponsor 福利说明"
      className={cn(
        "grid gap-2.5 rounded-[var(--radius-sm)] border border-[var(--warning-border)] bg-[var(--warning-bg)]/55",
        compact ? "p-3" : "rounded-[var(--radius)] p-4",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-[var(--ink)]">
              twitterapi.io · Prism Data API
            </h3>
            <TwitterApiSponsorBadge />
          </div>
          <p className="mt-0.5 text-xs leading-5 text-[var(--muted-strong)]">
            X / Twitter 数据源默认支持 twitterapi.io（Prism Data API），也可在连接设置中切换为官方 X
            API。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onConfigure ? (
            <Button type="button" variant="secondary" size="sm" onClick={onConfigure}>
              <Plus className="size-3.5" aria-hidden />
              {configureLabel}
            </Button>
          ) : null}
          <a
            href={TWITTER_API_IO_APP_REFERRAL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants({ variant: "primary", size: "sm" }))}
          >
            前往 twitterapi.io 获取 API Key
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
      </div>
      <ul className="grid gap-1 pl-4 text-xs leading-5 text-[var(--ink-2)] list-disc">
        {TWITTER_API_IO_BENEFITS.map((benefit) => (
          <li key={benefit}>{benefit}</li>
        ))}
      </ul>
    </section>
  );
}
