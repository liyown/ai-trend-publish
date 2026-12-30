import type { ReactNode } from "react";
import { AudioLines, FileOutput, Newspaper, Send, Video } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  RunSessionKind,
  RunStatus,
  type ChannelPublicationPreview,
  type RunSession,
} from "#platform/api/types.ts";
import { Badge } from "#components/ui/badge.tsx";
import { AppDialog } from "#components/product/app-dialog.tsx";
import { EmptyState } from "#components/product/empty-state.tsx";
import { FormError } from "#components/product/form-error.tsx";
import { cn } from "#lib/utils.ts";
import { runStatusLabel, runStatusTone } from "./-run-presentation.ts";

const PUBLICATION_FLOW_NODE_HEIGHT = 68;
const PUBLICATION_FLOW_NODE_GAP = 10;

export function PublicationFlow({
  sessions,
  selected,
  sourceTitle,
  onSelect,
}: {
  sessions: RunSession[];
  selected?: string;
  sourceTitle: string;
  onSelect(id: string): void;
}) {
  const reduceMotion = useReducedMotion();
  const canvasHeight =
    sessions.length * PUBLICATION_FLOW_NODE_HEIGHT +
    Math.max(0, sessions.length - 1) * PUBLICATION_FLOW_NODE_GAP;
  const sourceY = canvasHeight / 2;
  const selectedIndex = sessions.findIndex((session) => session.id === selected);
  return (
    <section className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
        <strong className="text-sm">发布流程</strong>
        <span className="text-[11px] text-[var(--muted)]">
          {sessions.filter((session) => session.status === RunStatus.Succeeded).length}/
          {sessions.length} 个目的地完成
        </span>
      </div>
      <div className="publication-flow-canvas">
        <motion.div
          className="publication-flow-source-wrap"
          initial={{ opacity: 0, x: reduceMotion ? 0 : -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.32, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="publication-flow-source publication-flow-node">
            <span className="publication-flow-icon">
              <FileOutput className="size-4" />
            </span>
            <span className="min-w-0">
              <strong className="block truncate text-xs font-semibold">可发布内容包</strong>
              <span className="mt-0.5 block truncate text-[11px] text-[var(--muted)]">
                {sourceTitle}
              </span>
            </span>
          </div>
        </motion.div>

        <div className="publication-flow-rail" aria-hidden="true">
          <span
            className="publication-flow-line publication-flow-source-line"
            style={{ top: sourceY }}
          />
          <span
            className="publication-flow-line publication-flow-trunk"
            style={{
              top: PUBLICATION_FLOW_NODE_HEIGHT / 2,
              height: Math.max(0, canvasHeight - PUBLICATION_FLOW_NODE_HEIGHT),
            }}
          />
          {sessions.map((session, index) => {
            const targetY = publicationFlowTargetY(index);
            return (
              <span
                key={`branch-${session.id}`}
                className="publication-flow-line publication-flow-branch"
                data-status={session.status}
                style={{ top: targetY }}
              />
            );
          })}
          {selectedIndex >= 0 ? (
            <PublicationFlowPath
              className="publication-flow-selection-line"
              sourceY={sourceY}
              targetY={publicationFlowTargetY(selectedIndex)}
            />
          ) : null}
          {sessions.map((session, index) =>
            session.status === RunStatus.Running ? (
              <PublicationFlowPath
                key={`signal-${session.id}`}
                className="publication-flow-signal"
                sourceY={sourceY}
                targetY={publicationFlowTargetY(index)}
                animated
              />
            ) : null,
          )}
        </div>

        <div className="publication-flow-destinations">
          {sessions.map((session, index) => {
            const isSelected = selected === session.id;
            return (
              <motion.button
                layout="position"
                key={session.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelect(session.id)}
                initial={{ opacity: 0, x: reduceMotion ? 0 : 12 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{
                  duration: reduceMotion ? 0 : 0.3,
                  delay: reduceMotion ? 0 : Math.min(index * 0.045, 0.18),
                  ease: [0.16, 1, 0.3, 1],
                }}
                className={cn(
                  "publication-flow-channel publication-flow-node",
                  isSelected && "is-selected",
                )}
              >
                {isSelected ? (
                  <motion.span
                    layoutId="publication-flow-selected-node"
                    className="publication-flow-selection"
                    transition={{ duration: reduceMotion ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] }}
                  />
                ) : null}
                <span className="publication-flow-port" data-status={session.status} />
                <span className="publication-flow-icon">{publicationIcon(session)}</span>
                <span className="relative min-w-0 flex-1 text-left">
                  <span className="flex min-w-0 items-center justify-between gap-2">
                    <strong className="truncate text-xs font-semibold">
                      {session.destination?.accountName ?? "发布账号"}
                    </strong>
                    <Badge tone={runStatusTone(session.status)}>
                      {runStatusLabel(session.status)}
                    </Badge>
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-[var(--muted)]">
                    {publicationChannelLabel(session)} · {session.currentActivity ?? "等待开始"}
                  </span>
                </span>
              </motion.button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function PublicationFlowPath({
  className,
  sourceY,
  targetY,
  animated = false,
}: {
  className: string;
  sourceY: number;
  targetY: number;
  animated?: boolean;
}) {
  const verticalTop = Math.min(sourceY, targetY);
  const verticalHeight = Math.abs(sourceY - targetY);
  return (
    <>
      <span
        className={cn(className, "publication-flow-path-source", animated && "is-animated")}
        style={{ top: sourceY }}
      />
      {verticalHeight ? (
        <span
          className={cn(className, "publication-flow-path-vertical", animated && "is-animated")}
          data-direction={targetY < sourceY ? "up" : "down"}
          style={{ top: verticalTop, height: verticalHeight }}
        />
      ) : null}
      <span
        className={cn(className, "publication-flow-path-branch", animated && "is-animated")}
        style={{ top: targetY }}
      />
    </>
  );
}

function publicationFlowTargetY(index: number): number {
  return (
    PUBLICATION_FLOW_NODE_HEIGHT / 2 +
    index * (PUBLICATION_FLOW_NODE_HEIGHT + PUBLICATION_FLOW_NODE_GAP)
  );
}

const CHANNEL_DISPLAY_NAMES: Record<string, string> = {
  "weixin-official-account": "微信公众号",
  webhook: "通用 Webhook",
  "github-markdown": "GitHub Markdown",
  ghost: "Ghost",
  wordpress: "WordPress",
  "telegram-channel": "Telegram 频道",
  discord: "Discord",
  yuque: "语雀",
  notion: "Notion",
  postiz: "Postiz",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
  devto: "Dev.to",
  hashnode: "Hashnode",
  zhihu: "知乎",
  juejin: "稀土掘金",
  xiaohongshu: "小红书",
  toutiao: "今日头条",
  csdn: "CSDN",
  bilibili: "哔哩哔哩专栏",
  "weixin-web": "微信公众号（网页版）",
  weibo: "微博头条文章",
  douyin: "抖音图文",
  baijiahao: "百家号",
  sohu: "搜狐号",
  jianshu: "简书",
  cnblogs: "博客园",
  segmentfault: "思否 SegmentFault",
  oschina: "开源中国 OSChina",
  douban: "豆瓣日记",
  xueqiu: "雪球专栏",
  "weixin-channels": "微信视频号图文",
  medium: "Medium",
  substack: "Substack",
};

const PUBLICATION_TYPE_LABELS: Record<string, string> = {
  article: "图文",
  post: "动态",
  video: "视频",
  audio: "音频",
};

function publicationChannelLabel(session: RunSession): string {
  const channel = session.destination?.channel;
  const publicationType = session.destination?.publicationType;
  const channelName = (channel && CHANNEL_DISPLAY_NAMES[channel]) || channel || "发布渠道";
  const typeName =
    (publicationType && PUBLICATION_TYPE_LABELS[publicationType]) || publicationType || "内容";
  return `${channelName} · ${typeName}`;
}

function publicationIcon(session: RunSession): ReactNode {
  if (session.destination?.publicationType === "video") return <Video className="size-4" />;
  if (session.destination?.publicationType === "audio") return <AudioLines className="size-4" />;
  if (session.destination?.channel === "weixin-official-account") {
    return <Newspaper className="size-4" />;
  }
  return <Send className="size-4" />;
}

export function isWeixinArticleSession(session: RunSession): boolean {
  return (
    session.kind === RunSessionKind.Publication &&
    session.destination?.channel === "weixin-official-account" &&
    session.destination.publicationType === "article"
  );
}

export function ChannelPreviewDialog({
  mode,
  preview,
  pending,
  error,
  onOpenChange,
}: {
  mode: "cover" | "html" | null;
  preview?: ChannelPublicationPreview;
  pending: boolean;
  error: unknown;
  onOpenChange(open: boolean): void;
}) {
  const title = mode === "cover" ? "微信封面预览" : "微信 HTML 预览";
  return (
    <AppDialog
      open={mode !== null}
      onOpenChange={onOpenChange}
      title={preview?.title || title}
      description={title}
      size={mode === "html" ? "wide" : "medium"}
    >
      {pending ? (
        <div className="grid min-h-72 place-items-center" aria-live="polite">
          <span className="text-sm text-[var(--muted)]">正在读取渠道准备结果…</span>
        </div>
      ) : error ? (
        <div className="grid min-h-48 content-center gap-3">
          <FormError error={error} />
          <p className="text-center text-xs leading-5 text-[var(--muted)]">
            渠道内容准备完成后即可查看，不需要等待发布执行结束。
          </p>
        </div>
      ) : mode === "cover" ? (
        preview?.cover ? (
          <figure className="grid gap-3">
            <div className="grid aspect-video place-items-center overflow-hidden rounded-[var(--radius-sm)] bg-[var(--surface-2)]">
              <img
                src={preview.cover.source}
                alt={preview.cover.alt || `${preview.title}封面`}
                className="h-full w-full object-contain"
              />
            </div>
            <figcaption className="text-center text-xs leading-5 text-[var(--muted)]">
              {preview.cover.alt || preview.title}
            </figcaption>
          </figure>
        ) : (
          <EmptyState
            title="没有可预览的封面"
            description="渠道准备结果未包含安全的封面图片地址。"
          />
        )
      ) : preview?.body.format === "html" ? (
        <div className="grid gap-3">
          {preview.adaptation ? (
            <details className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium text-[var(--ink)]">
                已按写作风格「{preview.adaptation.styleName}」改写（点击查看改写文案）
              </summary>
              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-sans text-xs leading-5 text-[var(--muted-strong)]">
                {preview.adaptation.bodyMarkdown}
              </pre>
            </details>
          ) : null}
          <iframe
            title={`${preview.title}渠道 HTML 预览`}
            sandbox=""
            referrerPolicy="no-referrer"
            srcDoc={channelPreviewDocument(preview.body.content)}
            className="h-[min(680px,70dvh)] w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-white"
          />
        </div>
      ) : preview?.body.content ? (
        <div className="grid gap-3">
          {preview.adaptation ? (
            <details className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium text-[var(--ink)]">
                已按写作风格「{preview.adaptation.styleName}」改写（点击查看改写文案）
              </summary>
              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-sans text-xs leading-5 text-[var(--muted-strong)]">
                {preview.adaptation.bodyMarkdown}
              </pre>
            </details>
          ) : null}
          <pre className="max-h-[min(680px,70dvh)] overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-4 font-mono text-xs leading-6 text-[var(--ink)]">
            {preview.body.content}
          </pre>
        </div>
      ) : (
        <EmptyState title="没有可预览内容" description="该渠道准备结果暂无正文内容。" />
      )}
    </AppDialog>
  );
}

export function channelPreviewDocument(content: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="referrer" content="no-referrer">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: http: https:; style-src 'unsafe-inline'; font-src data: http: https:; base-uri 'none'; form-action 'none'">
  <style>*,*::before,*::after{box-sizing:border-box}html{background:#fff}body{max-width:677px;margin:0 auto;padding:24px 20px;color:#222;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}body *{max-width:100% !important}img{max-width:100% !important;height:auto}pre{overflow:auto;white-space:pre-wrap}table{max-width:100%;border-collapse:collapse}</style>
</head>
<body>${content}</body>
</html>`;
}
