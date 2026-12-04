import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="inline-flex items-center gap-2.5 font-semibold tracking-tight">
          <span className="inline-flex size-6 items-center justify-center rounded-md bg-fd-primary font-mono text-[11px] font-bold text-fd-primary-foreground shadow-xs">
            TP
          </span>
          <span>TrendPublish</span>
          <span className="rounded-full border border-fd-border bg-fd-card px-1.5 py-0.5 font-mono text-[10px] font-medium text-fd-muted-foreground">
            v4
          </span>
        </span>
      ),
    },
    githubUrl: "https://github.com/liyown/ai-trend-publish",
    links: [
      {
        text: "快速开始",
        url: "/docs/getting-started",
      },
      {
        text: "浏览器插件",
        url: "/docs/browser-extension",
      },
      {
        text: "34 渠道",
        url: "/docs/connectors",
      },
      {
        text: "部署与代理",
        url: "/docs/deployment",
      },
      {
        text: "REST API",
        url: "/docs/api/rest-api",
      },
    ],
  };
}
