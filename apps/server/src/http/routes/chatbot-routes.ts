import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import {
  ChatSessionStatus,
  type ChatEvent,
  type ChatTurnStreamEvent,
  type JsonObject,
} from "@trendpublish/contracts";
import { factory, type AppVariables } from "../deps.ts";
import { HttpError, jsonValidator } from "../middleware/errors.ts";

const id = z.string().trim().min(1).max(300);
const profileParam = z.object({ profileId: id });
const sessionParam = z.object({ sessionId: id });
const artifactParam = z.object({ sessionId: id, artifactId: id });
const createSessionSchema = z.object({ profileId: id, context: z.record(z.unknown()).default({}) });
const turnSchema = z
  .object({
    clientTurnId: id,
    message: z.string().max(20_000).optional(),
    answers: z
      .array(
        z.object({
          questionId: id,
          selectedOptionIds: z.array(id).max(12).optional(),
          text: z.string().max(10_000).optional(),
          urls: z.array(z.string().url().max(4_000)).max(10).optional(),
          confirmed: z.boolean().optional(),
          skipped: z.boolean().optional(),
        }),
      )
      .max(3)
      .optional(),
  })
  .refine((value) => Boolean(value.message?.trim() || value.answers?.length), {
    message: "请输入消息或回答问题",
  });
const previewSchema = z.object({ contentPackageId: id });
const confirmSchema = z.object({
  receipt: z.string().min(1).max(20_000),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  templateId: id.optional(),
  revision: z.number().int().positive().optional(),
});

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
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const sessionId = c.req.valid("param").sessionId;
    if (!(await runtime.chatbots.store.getSession(sessionId))) {
      throw new HttpError("ChatBot 会话不存在", 404);
    }
    const beforeSequence = optionalNonNegativeInteger(c.req.query("beforeSequence"));
    const afterSequence = optionalNonNegativeInteger(c.req.query("afterSequence"));
    const limit = Math.min(200, positiveInteger(c.req.query("limit"), 80));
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
    const runtime = await c.var.deps.getRuntime();
    const sessionId = c.req.valid("param").sessionId;
    if (!(await runtime.chatbots.store.getSession(sessionId))) {
      throw new HttpError("ChatBot 会话不存在", 404);
    }
    const afterSequence = Math.max(
      optionalNonNegativeInteger(c.req.query("afterSequence")) ?? 0,
      optionalNonNegativeInteger(c.req.header("Last-Event-ID")) ?? 0,
    );
    const encoder = new TextEncoder();
    let unsubscribe = () => {};
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        let replaying = true;
        const pending: ChatEvent[] = [];
        const delivered = new Set<number>();
        const write = (value: string) => controller.enqueue(encoder.encode(value));
        const deliver = (event: ChatEvent) => {
          if (event.sequence <= afterSequence || delivered.has(event.sequence)) return;
          delivered.add(event.sequence);
          write(formatSse(event.sequence, "event", { type: "event", event }));
        };
        unsubscribe = runtime.events.subscribe(
          (event) => {
            if (event.type !== "chat.event" || !isChatEvent(event.data)) return;
            if (replaying) pending.push(event.data);
            else deliver(event.data);
          },
          { sessionId },
        );
        let cursor = afterSequence;
        while (true) {
          const stored = await runtime.chatbots.store.listEvents(sessionId, {
            afterSequence: cursor,
            limit: 200,
          });
          stored.forEach(deliver);
          if (stored.length < 200) break;
          cursor = stored.at(-1)!.sequence;
        }
        replaying = false;
        pending.forEach(deliver);
        heartbeat = setInterval(() => write(": heartbeat\n\n"), 15_000);
      },
      cancel() {
        unsubscribe();
        if (heartbeat) clearInterval(heartbeat);
      },
    });
    return eventStream(body);
  },
);

const executeTurn = factory.createHandlers(
  zValidator("param", sessionParam, jsonValidator),
  zValidator("json", turnSchema, jsonValidator),
  async (c) => {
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
    const encoder = new TextEncoder();
    const abort = new AbortController();
    let sequence = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const emit = (event: ChatTurnStreamEvent) => {
          if (cancelled) return;
          controller.enqueue(encoder.encode(formatSse(++sequence, "chat", event)));
        };
        void runtime.chatbots
          .executeTurn(sessionId, input, { signal: abort.signal, emit })
          .catch((error) => {
            if (!cancelled) {
              emit({
                type: "error",
                turnId: input.clientTurnId,
                message: asHttpError(error, 500).message,
              });
            }
          })
          .finally(() => {
            if (!cancelled) controller.close();
          });
      },
      cancel() {
        cancelled = true;
        abort.abort(new Error("用户停止生成"));
      },
    });
    return eventStream(body);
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
    try {
      const artifact = await (
        await c.var.deps.getRuntime()
      ).chatbots.previewArtifact(
        sessionId,
        artifactId,
        c.req.valid("json").contentPackageId,
        await c.var.deps.getApiKey(),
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
          await c.var.deps.getApiKey(),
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
  .post("/api/chat-sessions/:sessionId/artifacts/:artifactId/select", ...selectArtifact)
  .post("/api/chat-sessions/:sessionId/artifacts/:artifactId/preview", ...previewArtifact)
  .post("/api/chat-sessions/:sessionId/artifacts/:artifactId/confirm", ...confirmArtifact);

function eventStream(body: ReadableStream<Uint8Array>): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

function formatSse(id: string | number, event: string, data: unknown): string {
  return `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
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
