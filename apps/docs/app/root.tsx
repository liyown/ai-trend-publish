import { RootProvider } from "fumadocs-ui/provider/react-router";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";
import type { Route } from "./+types/root";
import "./app.css";

const baseUrl = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

export const links: Route.LinksFunction = () => [{ rel: "icon", href: `${baseUrl}favicon.ico` }];

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body className="flex min-h-screen flex-col">
        <RootProvider
          search={{
            options: {
              type: "static",
              api: `${baseUrl}api/search`,
            },
          }}
        >
          {children}
        </RootProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = "页面出错";
  let details = "发生了未预期的错误。";

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "错误";
    details = error.status === 404 ? "未找到请求的文档页面。" : error.statusText || details;
  } else if (import.meta.env.DEV && error instanceof Error) {
    details = error.message;
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-3 p-8">
      <h1 className="text-2xl font-semibold">{message}</h1>
      <p className="text-fd-muted-foreground">{details}</p>
    </main>
  );
}
