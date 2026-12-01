import { Hono } from "hono";
import { createFactory } from "hono/factory";
import type { ApplicationRuntime } from "../application/runtime.ts";

export interface HttpDeps {
  getApiKey(): Promise<string>;
  /** 预览回执 HMAC 密钥；必须是服务端独有秘密，不能复用客户端持有的 API Key。 */
  getReceiptSecret(): Promise<string>;
  getRuntime(): Promise<ApplicationRuntime>;
  readonly mode: "local";
  dashboardApp: Hono<{ Variables: AppVariables }>;
}

export type AppVariables = {
  deps: HttpDeps;
  requestId: string;
};

export const factory = createFactory<{ Variables: AppVariables }>();
