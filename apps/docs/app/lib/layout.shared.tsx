import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: "TrendPublish",
    },
    githubUrl: "https://github.com/caol64/ai-trend-publish",
    links: [
      {
        text: "快速开始",
        url: "/docs/getting-started",
      },
      {
        text: "架构",
        url: "/docs/architecture",
      },
      {
        text: "REST API",
        url: "/docs/api/rest-api",
      },
    ],
  };
}
