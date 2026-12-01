import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { zValidator } from "@hono/zod-validator";
import {
  CHATBOT_PROTOCOL_VERSION,
  chatArtifactParamSchema,
  chatProfileParamSchema,
  chatSessionParamSchema,
  ChatSessionStatus,
  chatTimelineQuerySchema,
  ChatTurnErrorCode,
  chatTurnInputSchema,
  chatTurnParamSchema,
  confirmChatArtifactSchema,
  createChatSessionSchema,
  previewChatArtifactSchema,
  type ChatArtifactPreviewStreamEvent,
  type ChatEvent,
  type ChatTurnStreamEnvelope,
  type ChatTurnStreamEvent,
  type JsonObject,
} from "@trendpublish/contracts";
import { factory, type AppVariables } from "../deps.ts";
import { HttpError, jsonValidator } from "../middleware/errors.ts";
import { keepSseAlive } from "./sse.ts";

const profileParam = chatProfileParamSchema;
const sessionParam = chatSessionParamSchema;
const artifactParam = chatArtifactParamSchema;
const turnParam = chatTurnParamSchema;
const createSessionSchema = createChatSessionSchema;
const turnSchema = chatTurnInputSchema;
const previewSchema = previewChatArtifactSchema;
const confirmSchema = confirmChatArtifactSchema;

const getProfile = factory.createHandlers(
  zValidator("param", profileParam, jsonValidator),
  async (c) => {
    const profileId = decodeURIComponent(c.req.valid("param").profileId);
    try {
      return c.json(await (await c.var.deps.getRuntime()).chatbots.catalog(profileId));
    } catch (error) {
      throw asHttpError(error, 404);
    }
  },
);

const createSession = factory.createHandlers(
  zValidator("json", createSessionSchema, jsonValidator),
  async (c) => {
    const body = c.req.valid("json");
    try {
      const session = await (
        await c.var.deps.getRuntime()
      ).chatbots.createSession(body.profileId, body.context as JsonObject);
      return c.json({ session }, 201);
    } catch (error) {
      throw asHttpError(error, 400);
    }
  },
);

const listSessions = factory.createHandlers(async (c) => {
  const page = positiveInteger(c.req.query("page"), 1);
  const pageSize = Math.min(100, positiveInteger(c.req.query("pageSize"), 20));
  const status = c.req.query("status");
  if (status && !Object.values(ChatSessionStatus).includes(status as ChatSessionStatus)) {
    throw new HttpError("未知 ChatBot 会话状态", 400);
  }
  const result = await (
    await c.var.deps.getRuntime()
  ).chatbots.listSessions(
    {
      profileId: c.req.query("profileId") || undefined,
      subjectKind: c.req.query("subjectKind") || undefined,
      subjectId: c.req.query("subjectId") || undefined,
      status: status as ChatSessionStatus | undefined,
    },
    page,
    pageSize,
  );
  return c.json(result);
});

const getSession = factory.createHandlers(
  zValidator("param", sessionParam, jsonValidator),
  async (c) => {
    const result = await (
      await c.var.deps.getRuntime()
    ).chatbots.getSession(c.req.valid("param").sessionId);
    if (!result) throw new HttpError("ChatBot 会话不存在", 404);
    return c.json(result);
  },
);

const listTimeline = factory.createHandlers(
  zValidator("param", sessionParam, jsonValidator),
  zValidator("query", chatTimelineQuerySchema, jsonValidator),
  async (c) => {
    requireChatbotProtocol(c.req.header("X-Chatbot-Protocol"));
    const runtime = await c.var.deps.getRuntime();
    const sessionId = c.req.valid("param").sessionId;
    if (!(await runtime.chatbots.store.getSession(sessionId))) {
      throw new HttpError("ChatBot 会话不存在", 404);
    }
    const query = c.req.valid("query");
    const beforeSequence = optionalNonNegativeInteger(query.beforeSequence);
    const afterSequence = optionalNonNegativeInteger(query.afterSequence);
    const limit = Math.min(200, positiveInteger(query.limit, 80));
    const events = await runtime.chatbots.store.listEvents(sessionId, {
      beforeSequence,
      afterSequence,
      limit,
    });
    return c.json({
      events,
      hasMore: events.length === limit,
      nextBeforeSequence: events[0]?.sequence,
    });
  },
);

const streamEvents = factory.createHandlers(
  zValidator("param", sessionParam, jsonValidator),
  async (c) => {
    requireChatbotProtocol(c.req.header("X-Chatbot-Protocol"));
    const runtime = await c.var.deps.getRuntime();
    const sessionId = c.req.valid("param").sessionId;
    if (!(await runtime.chatbots.store.getSession(sessionId))) {
      throw new HttpError("ChatBot 会话不存在", 404);
    }
    const afterSequence = Math.max(
      optionalNonNegativeInteger(c.req.query("afterSequence")) ?? 0,
      optionalNonNegativeInteger(c.req.header("Last-Event-ID")) ?? 0,
    );
    return streamSSE(c, async (stream) => {
      let replaying = true;
      const pending: ChatEvent[] = [];
      const delivered = new Set<number>();
      const deliver = async (event: ChatEvent) => {
        if (stream.aborted || event.sequence <= afterSequence || delivered.has(event.sequence))
          return;
        delivered.add(event.sequence);
        const envelope: ChatTurnStreamEnvelope = {
          protocolVersion: CHATBOT_PROTOCOL_VERSION,
          streamSequence: event.sequence,
          event: { type: "persistent.event", event },
        };
        await stream.writeSSE({
          id: String(event.sequence),
          event: "event",
          data: JSON.stringify(envelope),
        });
      };
      const unsubscribe = runtime.events.subscribe(
        (event) => {
          if (event.type !== "chat.event" || !isChatEvent(event.data)) return;
          if (replaying) pending.push(event.data);
          else void deliver(event.data);
        },
        { sessionId },
      );
      stream.onAbort(() => unsubscribe());
      let cursor = afterSequence;
      while (true) {
        const stored = await runtime.chatbots.store.listEvents(sessionId, {
          afterSequence: cursor,
          limit: 200,
        });
        for (const event of stored) await deliver(event);
        if (stored.length < 200) break;
        cursor = stored.at(-1)!.sequence;
      }
      replaying = false;
      for (const event of pending) await deliver(event);
      await keepSseAlive(stream);
    });
  },
);

const executeTurn = factory.createHandlers(
  zValidator("param", sessionParam, jsonValidator),
  zValidator("json", turnSchema, jsonValidator),
  async (c) => {
    requireChatbotProtocol(c.req.header("X-Chatbot-Protocol"));
    const runtime = await c.var.deps.getRuntime();
    const sessionId = c.req.valid("param").sessionId;
    if (!(await runtime.chatbots.store.getSession(sessionId))) {
      throw new HttpError("ChatBot 会话不存在", 404);
    }
    const input = c.req.valid("json") as {
      clientTurnId: string;
      message?: string;
      answers?: Array<{
        questionId: string;
        selectedOptionIds?: string[];
        text?: string;
        urls?: string[];
        confirmed?: boolean;
        skipped?: boolean;
      }>;
    };
    const abort = new AbortController();
    return streamSSE(c, async (stream) => {
      let sequence = 0;
      let cancelled = false;
      let writes = Promise.resolve();
      stream.onAbort(() => {
        cancelled = true;
        abort.abort(new Error("用户停止生成"));
      });
      const emit = (event: ChatTurnStreamEvent) => {
        if (cancelled) return;
        sequence += 1;
        const envelope: ChatTurnStreamEnvelope = {
          protocolVersion: CHATBOT_PROTOCOL_VERSION,
          streamSequence: sequence,
          event,
        };
        const message = { id: String(sequence), event: "chat", data: JSON.stringify(envelope) };
        writes = writes.then(() => stream.writeSSE(message));
      };
      try {
        await runtime.chatbots.executeTurn(sessionId, input, { signal: abort.signal, emit });
      } catch (error) {
        if (!cancelled) {
          emit({
            type: "stream.error",
            turnId: input.clientTurnId,
            error: {
              code:
                (error as { code?: ChatTurnErrorCode }).code ?? ChatTurnErrorCode.ExecutionFailed,
              message: asHttpError(error, 500).message,
              retryable: (error as { retryable?: boolean }).retryable ?? true,
            },
          });
        }
      }
      await writes;
    });
  },
);

const stopTurn = factory.createHandlers(
  zValidator("param", turnParam, jsonValidator),
  async (c) => {
    requireChatbotProtocol(c.req.header("X-Chatbot-Protocol"));
    const { sessionId, turnId } = c.req.valid("param");
    const stopped = (await c.var.deps.getRuntime()).chatbots.stopTurn(sessionId, turnId);
    return c.json({ stopped });
  },
);

const selectArtifact = factory.createHandlers(
  zValidator("param", artifactParam, jsonValidator),
  async (c) => {
    const { sessionId, artifactId } = c.req.valid("param");
    try {
      return c.json({
        session: await (
          await c.var.deps.getRuntime()
        ).chatbots.selectArtifact(sessionId, artifactId),
      });
    } catch (error) {
      throw asHttpError(error, 400);
    }
  },
);

const previewArtifact = factory.createHandlers(
  zValidator("param", artifactParam, jsonValidator),
  zValidator("json", previewSchema, jsonValidator),
  async (c) => {
    const { sessionId, artifactId } = c.req.valid("param");
    if (c.req.header("Accept")?.includes("text/event-stream")) {
      const runtime = await c.var.deps.getRuntime();
      const receiptSecret = await c.var.deps.getReceiptSecret();
      const contentPackageId = c.req.valid("json").contentPackageId;
      const abort = new AbortController();
      return streamSSE(c, async (stream) => {
        let sequence = 0;
        let cancelled = false;
        let writes = Promise.resolve();
        stream.onAbort(() => {
          cancelled = true;
          abort.abort(new Error("预览连接已断开"));
        });
        const emit = (event: ChatArtifactPreviewStreamEvent) => {
          if (cancelled) return;
          sequence += 1;
          const message = {
            id: String(sequence),
            event: "preview",
            data: JSON.stringify(event),
          };
          writes = writes.then(() => stream.writeSSE(message));
        };
        try {
          const artifact = await runtime.chatbots.previewArtifact(
            sessionId,
            artifactId,
            contentPackageId,
            receiptSecret,
            {
              signal: abort.signal,
              onProgress: (progress) => emit({ type: "progress", progress }),
            },
          );
          emit({ type: "completed", artifact });
        } catch (error) {
          emit({ type: "error", message: asHttpError(error, 400).message });
        }
        await writes;
      });
    }
    try {
      const artifact = await (
        await c.var.deps.getRuntime()
      ).chatbots.previewArtifact(
        sessionId,
        artifactId,
        c.req.valid("json").contentPackageId,
        await c.var.deps.getReceiptSecret(),
      );
      return c.json({ artifact });
    } catch (error) {
      throw asHttpError(error, 400);
    }
  },
);

const confirmArtifact = factory.createHandlers(
  zValidator("param", artifactParam, jsonValidator),
  zValidator("json", confirmSchema, jsonValidator),
  async (c) => {
    const { sessionId, artifactId } = c.req.valid("param");
    try {
      return c.json(
        await (
          await c.var.deps.getRuntime()
        ).chatbots.confirmArtifact(
          sessionId,
          artifactId,
          c.req.valid("json") as {
            receipt: string;
            name: string;
            description?: string;
            templateId?: string;
            revision?: number;
          },
          await c.var.deps.getReceiptSecret(),
        ),
      );
    } catch (error) {
      throw asHttpError(error, 400);
    }
  },
);

const deleteSession = factory.createHandlers(
  zValidator("param", sessionParam, jsonValidator),
  async (c) => {
    try {
      const deleted = await (
        await c.var.deps.getRuntime()
      ).chatbots.deleteSession(c.req.valid("param").sessionId);
      if (!deleted) throw new HttpError("ChatBot 会话不存在", 404);
      return c.json({ success: true });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw asHttpError(error, 400);
    }
  },
);

export const chatbotRoutes = new Hono<{ Variables: AppVariables }>()
  .get("/api/chatbot-profiles/:profileId", ...getProfile)
  .post("/api/chat-sessions", ...createSession)
  .get("/api/chat-sessions", ...listSessions)
  .get("/api/chat-sessions/:sessionId", ...getSession)
  .delete("/api/chat-sessions/:sessionId", ...deleteSession)
  .get("/api/chat-sessions/:sessionId/timeline", ...listTimeline)
  .get("/api/chat-sessions/:sessionId/events", ...streamEvents)
  .post("/api/chat-sessions/:sessionId/turns", ...executeTurn)
  .post("/api/chat-sessions/:sessionId/turns/:turnId/stop", ...stopTurn)
  .post("/api/chat-sessions/:sessionId/artifacts/:artifactId/select", ...selectArtifact)
  .post("/api/chat-sessions/:sessionId/artifacts/:artifactId/preview", ...previewArtifact)
  .post("/api/chat-sessions/:sessionId/artifacts/:artifactId/confirm", ...confirmArtifact);

function requireChatbotProtocol(value: string | undefined): void {
  if (value === String(CHATBOT_PROTOCOL_VERSION)) return;
  throw new HttpError(`ChatBot Protocol ${CHATBOT_PROTOCOL_VERSION} required`, 426);
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value ?? fallback);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function optionalNonNegativeInteger(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function isChatEvent(value: unknown): value is ChatEvent {
  return (
    Boolean(value) && typeof value === "object" && "sessionId" in value! && "sequence" in value!
  );
}

function asHttpError(error: unknown, status: number): HttpError {
  if (error instanceof Error) return new HttpError(error.message, status);
  if (typeof error === "string") return new HttpError(error, status);
  try {
    return new HttpError(JSON.stringify(error) || "未知错误", status);
  } catch {
    return new HttpError("未知错误", status);
  }
}
