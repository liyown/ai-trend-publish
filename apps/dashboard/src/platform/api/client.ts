import { hc } from "hono/client";
import type { AppType } from "@trendpublish/server/http";
import { sessionAuthStore } from "../storage/session-auth-store.ts";
import { ApiError } from "./errors.ts";
import type { ApiErrorPayload } from "./types.ts";

function authorizedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const apiKey = sessionAuthStore.read();
  const headers = new Headers(init?.headers);
  if (apiKey && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${apiKey}`);
  }
  return globalThis.fetch(input, { ...init, headers });
}

export const api = hc<AppType>("/", { fetch: authorizedFetch });

/** Structural subset of a fetch Response shared by Hono client calls and raw uploads. */
interface ApiResponse {
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export async function readApiErrorMessage(
  response: Pick<Response, "status" | "statusText" | "text">,
): Promise<string> {
  const text = await response.text();
  if (!text) return `${response.status} ${response.statusText}`;
  try {
    const parsed = JSON.parse(text) as ApiErrorPayload;
    const base = parsed.error ?? "请求失败";
    const issues = parsed.issues
      ?.map((issue) => [issue.path, issue.message].filter(Boolean).join(": "))
      .filter(Boolean);
    return issues?.length ? `${base}：${issues.join("；")}` : base;
  } catch {
    return text;
  }
}

export async function parseJson<T>(request: Promise<ApiResponse>): Promise<T> {
  const response = await request;
  if (!response.ok) {
    throw new ApiError({
      message: await readApiErrorMessage(response),
      status: response.status,
      statusText: response.statusText,
      path: response.url,
    });
  }
  return (await response.json()) as T;
}

export async function uploadFormData<T>(path: string, body: FormData): Promise<T> {
  const response = await authorizedFetch(path, { method: "POST", body });
  if (!response.ok) {
    throw new ApiError({
      message: await readApiErrorMessage(response),
      status: response.status,
      statusText: response.statusText,
      path,
    });
  }
  return (await response.json()) as T;
}
