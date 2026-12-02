import { HomeLayout } from "fumadocs-ui/layouts/home";
import { ArrowRight, BookOpen, Layers, Server } from "lucide-react";
import { Link } from "react-router";
import { baseOptions } from "~/lib/layout.shared";

export function meta() {
  return [
    { title: "TrendPublish 文档" },
    {
      name: "description",
      content: "以原生 Tool Calling ReAct 为核心的自动化内容生产与多渠道发布系统",
    },
  ];
}

export default function Home() {
  return (
    <HomeLayout {...baseOptions()}>
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center gap-10 px-6 py-16">
        <section className="space-y-4">
          <p className="text-sm font-medium text-fd-muted-foreground">TrendPublish v4.0</p>
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
            自动化内容生产与多渠道发布系统
          </h1>
          <p className="max-w-2xl text-base leading-relaxed text-fd-muted-foreground">
            共享 ReAct Agent 将内容身份、内容策略与冻结证据编译为平台中立的{" "}
            <code>ContentPackage v5</code>，再按目标账号的写作风格（<code>WritingStyle</code>
            ）与排版模板（<code>ChannelTemplate</code>）以有界并发独立发布到多个渠道。
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              to="/docs/getting-started"
              className="inline-flex items-center gap-2 rounded-lg bg-fd-primary px-4 py-2.5 text-sm font-medium text-fd-primary-foreground transition hover:opacity-90"
            >
              快速开始
              <ArrowRight className="size-4" />
            </Link>
            <Link
              to="/docs"
              className="inline-flex items-center gap-2 rounded-lg border border-fd-border px-4 py-2.5 text-sm font-medium transition hover:bg-fd-accent"
            >
              浏览全部文档
            </Link>
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-3">
          <Link
            to="/docs/architecture"
            className="rounded-xl border border-fd-border p-5 transition hover:bg-fd-accent/50"
          >
            <Layers className="mb-3 size-5 text-fd-primary" />
            <h2 className="mb-1 text-base font-semibold">三层正交架构</h2>
            <p className="text-sm text-fd-muted-foreground">
              ContentIdentity × WritingStyle × ChannelTemplate，兼顾表达复用与渠道视觉隔离。
            </p>
          </Link>
          <Link
            to="/docs/connectors"
            className="rounded-xl border border-fd-border p-5 transition hover:bg-fd-accent/50"
          >
            <BookOpen className="mb-3 size-5 text-fd-primary" />
            <h2 className="mb-1 text-base font-semibold">纯粹 Connector 契约</h2>
            <p className="text-sm text-fd-muted-foreground">
              一调用协议映射、SSRF 策略保护，以及检查点驱动的异步生图 submit / poll 编排。
            </p>
          </Link>
          <Link
            to="/docs/deployment"
            className="rounded-xl border border-fd-border p-5 transition hover:bg-fd-accent/50"
          >
            <Server className="mb-3 size-5 text-fd-primary" />
            <h2 className="mb-1 text-base font-semibold">可恢复本地与容器部署</h2>
            <p className="text-sm text-fd-muted-foreground">
              SQLite + Drizzle、私有对象存储、回执台账防重，以及微信住宅代理与固定 IP Relay。
            </p>
          </Link>
        </section>
      </main>
    </HomeLayout>
  );
}
