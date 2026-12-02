import type {
  ChatArtifact,
  ChatArtifactPreviewProgress,
  ChatArtifactPreviewStreamEvent,
  ChatEvent,
  ChatQuestionAnswer,
  ChatSession,
  ChatTurnStreamEnvelope,
  ChatTurnStreamEvent,
  ChatbotProfileCatalog,
  JsonObject,
} from "./types.ts";
import { CHATBOT_PROTOCOL_VERSION } from "./types.ts";
import type { PageResult } from "./content-plans.ts";
import { sessionAuthStore } from "../storage/session-auth-store.ts";
import { api, parseJson } from "./client.ts";
import { ApiError, EventStreamError } from "./errors.ts";
import { consumeSse, isEventStreamContentType } from "./sse.ts";

export const getChatbotProfile = (profileId: string): Promise<ChatbotProfileCatalog> =>
  parseJson(
    api.api["chatbot-profiles"][":profileId"].$get({
      param: { profileId: encodeURIComponent(profileId) },
    }),
  );

export const createChatSession = (profileId: string, context: JsonObject) =>
  parseJson<{ session: ChatSession }>(
    api.api["chat-sessions"].$post({ json: { profileId, context } }),
  );

export const listChatSessions = (input: {
  profileId?: string;
  subjectKind?: string;
  subjectId?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}): Promise<PageResult<ChatSession>> =>
  parseJson(
    api.api["chat-sessions"].$get({
      query: {
        page: String(input.page ?? 1),
        pageSize: String(input.pageSize ?? 20),
        ...(input.profileId ? { profileId: input.profileId } : {}),
        ...(input.subjectKind ? { subjectKind: input.subjectKind } : {}),
        ...(input.subjectId ? { subjectId: input.subjectId } : {}),
        ...(input.status ? { status: input.status } : {}),
      },
    }),
  );

export const getChatSession = (sessionId: string) =>
  parseJson<{ session: ChatSession; artifacts: ChatArtifact[] }>(
    api.api["chat-sessions"][":sessionId"].$get({ param: { sessionId } }),
  );

export const listChatTimeline = (
  sessionId: string,
  input: { beforeSequence?: number; afterSequence?: number; limit?: number } = {},
) =>
  parseJson<{ events: ChatEvent[]; hasMore: boolean; nextBeforeSequence?: number }>(
    api.api["chat-sessions"][":sessionId"].timeline.$get(
      {
        param: { sessionId },
        query: {
          limit: String(input.limit ?? 100),
          ...(input.beforeSequence !== undefined
            ? { beforeSequence: String(input.beforeSequence) }
            : {}),
          ...(input.afterSequence !== undefined
            ? { afterSequence: String(input.afterSequence) }
            : {}),
        },
      },
      { headers: chatbotProtocolHeaders() },
    ),
  );

export const deleteChatSession = (sessionId: string) =>
  parseJson<{ success: boolean }>(
    api.api["chat-sessions"][":sessionId"].$delete({ param: { sessionId } }),
  );

export const selectChatArtifact = (sessionId: string, artifactId: string) =>
  parseJson<{ session: ChatSession }>(
    api.api["chat-sessions"][":sessionId"].artifacts[":artifactId"].select.$post({
      param: { sessionId, artifactId },
    }),
  );

export async function previewChatArtifact(
  sessionId: string,
  artifactId: string,
  contentPackageId: string,
  options: { signal?: AbortSignal; onProgress?(progress: ChatArtifactPreviewProgress): void } = {},
): Promise<{ artifact: ChatArtifact }> {
  const path = `/api/chat-sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(artifactId)}/preview`;
  const response = await fetch(path, {
    method: "POST",
    signal: options.signal,
    headers: {
      Authorization: `Bearer ${sessionAuthStore.read()}`,
      Accept: "text/event-stream",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ contentPackageId }),
  });
  if (!response.ok) {
    throw new ApiError({
      message: (await response.text()) || `${response.status}`,
      status: response.status,
      statusText: response.statusText,
      path,
    });
  }
  if (!isEventStreamContentType(response.headers.get("content-type")) || !response.body) {
    throw new EventStreamError("模板预览接口没有返回实时进度流", true);
  }
  let artifact: ChatArtifact | undefined;
  await consumeSse(response.body, (data) => {
    const event = JSON.parse(data) as ChatArtifactPreviewStreamEvent;
    if (event.type === "progress") options.onProgress?.(event.progress);
    else if (event.type === "completed") artifact = event.artifact;
    else throw new EventStreamError(event.message, true);
  });
  if (!artifact) throw new EventStreamError("模板预览连接结束但没有返回结果", true);
  return { artifact };
}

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
  parseJson<{ artifact: ChatArtifact; result: JsonObject }>(
    api.api["chat-sessions"][":sessionId"].artifacts[":artifactId"].confirm.$post({
      param: { sessionId, artifactId },
      json: input,
    }),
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
    "X-Chatbot-Protocol": String(CHATBOT_PROTOCOL_VERSION),
  });
  if (options.lastEventId) headers.set("Last-Event-ID", options.lastEventId);
  const response = await fetch(path, { signal: options.signal, headers });
  if (!response.ok) {
    throw new EventStreamError(`ChatBot 活动流连接失败：${response.status}`, true);
  }
  if (!isEventStreamContentType(response.headers.get("content-type")) || !response.body) {
    throw new EventStreamError("ChatBot 活动流返回了无效响应", false);
  }
  await consumeSse(response.body, (data) => {
    const envelope = parseEnvelope(data);
    if (envelope.event.type === "persistent.event") options.onEvent(envelope.event.event);
  });
}

export async function streamChatTurn(
  sessionId: string,
  input: {
    clientTurnId: string;
    message?: string;
    answers?: ChatQuestionAnswer[];
  },
  options: {
    signal: AbortSignal;
    onEvent(event: ChatTurnStreamEvent): void | Promise<void>;
  },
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
      "X-Chatbot-Protocol": String(CHATBOT_PROTOCOL_VERSION),
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const message = (await response.text()) || `${response.status}`;
    throw new ApiError({
      message,
      status: response.status,
      statusText: response.statusText,
      path,
    });
  }
  if (!isEventStreamContentType(response.headers.get("content-type"))) {
    throw new EventStreamError("ChatBot 实时接口返回了无效的 Content-Type", false);
  }
  if (!response.body) throw new EventStreamError("浏览器没有提供 ChatBot 响应流", false);
  await consumeSse(response.body, async (data) => {
    const { event } = parseEnvelope(data);
    if (event.type === "stream.error") {
      await options.onEvent(event);
      throw new EventStreamError(event.error.message, event.error.retryable);
    }
    await options.onEvent(event);
  });
}

export const stopChatTurn = (sessionId: string, turnId: string) =>
  parseJson<{ stopped: boolean }>(
    api.api["chat-sessions"][":sessionId"].turns[":turnId"].stop.$post(
      { param: { sessionId, turnId } },
      { headers: chatbotProtocolHeaders() },
    ),
  );

function parseEnvelope(data: string): ChatTurnStreamEnvelope {
  const envelope = JSON.parse(data) as ChatTurnStreamEnvelope;
  if (envelope.protocolVersion !== CHATBOT_PROTOCOL_VERSION) {
    throw new EventStreamError(
      `ChatBot 实时协议不兼容：需要 v${String(CHATBOT_PROTOCOL_VERSION)}`,
      false,
    );
  }
  return envelope;
}

function chatbotProtocolHeaders(): Record<string, string> {
  return { "X-Chatbot-Protocol": String(CHATBOT_PROTOCOL_VERSION) };
}
