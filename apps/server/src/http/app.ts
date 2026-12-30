import { Hono } from "hono";
import { type AppVariables, type HttpDeps, factory } from "./deps.ts";
import { requireBearer } from "./middleware/auth.ts";
import { errorMapper } from "./middleware/errors.ts";
import { requestContext } from "./middleware/logger.ts";
import { automationRoutes } from "./routes/automations.ts";
import { createBecomeOpcRoutes } from "./routes/becomeopc.ts";
import { chatbotRoutes } from "./routes/chatbots.ts";
import { createCliOAuthRoutes, type OAuthCallbackHub } from "./routes/cli-oauth.ts";
import { connectionRoutes } from "./routes/connections.ts";
import { contentConfigRoutes } from "./routes/content-config.ts";
import { executionRoutes } from "./routes/executions.ts";
import { executorRoutes } from "./routes/executors.ts";
import { healthRoutes } from "./routes/health.ts";
import { mcpRoutes } from "./routes/mcp.ts";
import { publishingConfigRoutes } from "./routes/publishing-config.ts";
import { runRoutes } from "./routes/runs.ts";
import { scheduleRoutes } from "./routes/schedules.ts";

export function createApiRoutes(oauthHub: OAuthCallbackHub) {
  return new Hono<{ Variables: AppVariables }>()
    .route("/", healthRoutes)
    .route("/", createBecomeOpcRoutes(oauthHub))
    .route("/", connectionRoutes)
    .route("/", chatbotRoutes)
    .route("/", contentConfigRoutes)
    .route("/", publishingConfigRoutes)
    .route("/", automationRoutes)
    .route("/", executionRoutes)
    .route("/", executorRoutes)
    .route("/", runRoutes)
    .route("/", scheduleRoutes)
    .route("/", mcpRoutes);
}

export type AppType = ReturnType<typeof createApiRoutes>;

export function createHttpApp(deps: HttpDeps): Hono<{ Variables: AppVariables }> {
  const inject = factory.createMiddleware(async (c, next) => {
    c.set("deps", deps);
    return next();
  });
  const cliOAuth = createCliOAuthRoutes();

  return new Hono<{ Variables: AppVariables }>()
    .use("*", requestContext)
    .use("*", inject)
    .use("/api/*", requireBearer)
    .onError(errorMapper)
    .route("/", deps.dashboardApp)
    .route("/", cliOAuth.callbackRoute)
    .route("/", cliOAuth.apiRoutes)
    .route("/", createApiRoutes(cliOAuth.hub))
    .notFound((c) =>
      c.json({ error: "无效的 API 路径", data: { path: c.req.path, method: c.req.method } }, 404),
    );
}
