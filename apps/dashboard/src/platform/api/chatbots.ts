import type {
  ChatArtifact,
  ChatEvent,
  ChatQuestionAnswer,
  ChatSession,
  ChatTurnStreamEvent,
  ChatbotProfileCatalog,
  JsonObject,
} from "./types.ts";
import type { PageResult } from "./content-plans.ts";
import { apiJson, mutation } from "./http.ts";
import { sessionAuthStore } from "../storage/session-auth-store.ts";
import { DashboardApiError, DashboardEventStreamError } from "./dashboard-errors.ts";
import { consumeSse, isEventStreamContentType } from "./sse.ts";

export const getChatbotProfile = (profileId: string) =>
  apiJson<ChatbotProfileCatalog>(`/api/chatbot-profiles/${encodeURIComponent(profileId)}`);

export const createChatSession = (profileId: string, context: JsonObject) =>
  mutation<{ session: ChatSession }>("/api/chat-sessions", "POST", { profileId, context });

export const listChatSessions = (input: {
  profileId?: string;
  subjectKind?: string;
  subjectId?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}) => {
  const query = new URLSearchParams({
    page: String(input.page ?? 1),
    pageSize: String(input.pageSize ?? 20),
  });
  for (const key of ["profileId", "subjectKind", "subjectId", "status"] as const) {
    if (input[key]) query.set(key, input[key]!);
  }
  return apiJson<PageResult<ChatSession>>(`/api/chat-sessions?${query}`);
};

export const getChatSession = (sessionId: string) =>
  apiJson<{ session: ChatSession; artifacts: ChatArtifact[] }>(
    `/api/chat-sessions/${encodeURIComponent(sessionId)}`,
  );

export const listChatTimeline = (
  sessionId: string,
  input: { beforeSequence?: number; afterSequence?: number; limit?: number } = {},
) => {
  const query = new URLSearchParams({ limit: String(input.limit ?? 100) });
  if (input.beforeSequence !== undefined) query.set("beforeSequence", String(input.beforeSequence));
  if (input.afterSequence !== undefined) query.set("afterSequence", String(input.afterSequence));
  return apiJson<{ events: ChatEvent[]; hasMore: boolean; nextBeforeSequence?: number }>(
    `/api/chat-sessions/${encodeURIComponent(sessionId)}/timeline?${query}`,
  );
};

export const deleteChatSession = (sessionId: string) =>
  mutation<{ success: boolean }>(`/api/chat-sessions/${encodeURIComponent(sessionId)}`, "DELETE");

export const selectChatArtifact = (sessionId: string, artifactId: string) =>
  mutation<{ session: ChatSession }>(
    `/api/chat-sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(artifactId)}/select`,
    "POST",
  );

export const previewChatArtifact = (
  sessionId: string,
  artifactId: string,
  contentPackageId: string,
) =>
  mutation<{ artifact: ChatArtifact }>(
    `/api/chat-sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(artifactId)}/preview`,
    "POST",
    { contentPackageId },
  );

export const confirmChatArtifact = (
  sessionId: string,
  artifactId: string,
  input: {
    receipt: string;
    name: string;
    description?: string;
    templateId?: string;
    revision?: number;
  },
) =>
  mutation<{ artifact: ChatArtifact; result: JsonObject }>(
    `/api/chat-sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(artifactId)}/confirm`,
    "POST",
    input,
  );

export async function streamChatEvents(
  sessionId: string,
  options: {
    signal: AbortSignal;
    afterSequence?: number;
    lastEventId?: string;
    onEvent(event: ChatEvent): void;
  },
): Promise<void> {
  const query = new URLSearchParams({
    afterSequence: String(options.afterSequence ?? 0),
  });
  const path = `/api/chat-sessions/${encodeURIComponent(sessionId)}/events?${query}`;
  const headers = new Headers({
    Authorization: `Bearer ${sessionAuthStore.read()}`,
    Accept: "text/event-stream",
  });
  if (options.lastEventId) headers.set("Last-Event-ID", options.lastEventId);
  const response = await fetch(path, { signal: options.signal, headers });
  if (!response.ok) {
    throw new DashboardEventStreamError(`ChatBot 活动流连接失败：${response.status}`, true);
  }
  if (!isEventStreamContentType(response.headers.get("content-type")) || !response.body) {
    throw new DashboardEventStreamError("ChatBot 活动流返回了无效响应", false);
  }
  await consumeSse(response.body, (data) => {
    const value = JSON.parse(data) as { type?: string; event?: ChatEvent };
    if (value.type === "event" && value.event) options.onEvent(value.event);
  });
}

export async function streamChatTurn(
  sessionId: string,
  input: {
    clientTurnId: string;
    message?: string;
    answers?: ChatQuestionAnswer[];
  },
  options: { signal: AbortSignal; onEvent(event: ChatTurnStreamEvent): void },
): Promise<void> {
  const path = `/api/chat-sessions/${encodeURIComponent(sessionId)}/turns`;
  const apiKey = sessionAuthStore.read();
  const response = await fetch(path, {
    method: "POST",
    signal: options.signal,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "text/event-stream",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const message = (await response.text()) || `${response.status}`;
    throw new DashboardApiError({
      message,
      status: response.status,
      statusText: response.statusText,
      path,
    });
  }
  if (!isEventStreamContentType(response.headers.get("content-type"))) {
    throw new DashboardEventStreamError("ChatBot 实时接口返回了无效的 Content-Type", false);
  }
  if (!response.body) throw new DashboardEventStreamError("浏览器没有提供 ChatBot 响应流", false);
  await consumeSse(response.body, (data) => {
    const event = JSON.parse(data) as ChatTurnStreamEvent;
    if (event.type === "error") throw new DashboardEventStreamError(event.message, true);
    options.onEvent(event);
  });
}
