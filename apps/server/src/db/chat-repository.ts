import { and, asc, count, desc, eq, gt, lt, sql } from "drizzle-orm";
import {
  CHATBOT_PROTOCOL_VERSION,
  type ChatArtifact,
  type ChatContextCheckpoint,
  type ChatEvent,
  type ChatSession,
  type ChatTurnRecord,
  type NewChatEvent,
} from "@trendpublish/contracts";
import {
  appendArtifactPreviewState,
  assertChatTurnLifecycle,
  type ChatSessionFilter,
  type ChatStore,
  type ChatTurnLifecycleResult,
} from "#chatbot";
import type { SqliteDatabaseHandle } from "./client.ts";
import {
  chatArtifacts,
  chatContextCheckpoints,
  chatEvents,
  chatEventSequences,
  chatSessions,
  chatTurns,
} from "./schema.ts";

export class DrizzleChatStore implements ChatStore {
  constructor(private readonly handle: SqliteDatabaseHandle) {}

  createSession(session: ChatSession): Promise<ChatSession> {
    this.handle.db
      .insert(chatSessions)
      .values({
        id: session.id,
        profileId: session.profileId,
        status: session.status,
        subjectKind: session.subject.kind,
        subjectId: session.subject.id ?? null,
        revision: session.revision,
        data: session,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
      })
      .run();
    return Promise.resolve(structuredClone(session));
  }

  getSession(id: string): Promise<ChatSession | null> {
    const row = this.handle.db.select().from(chatSessions).where(eq(chatSessions.id, id)).get();
    return Promise.resolve(row ? structuredClone(row.data) : null);
  }

  listSessions(filter: ChatSessionFilter = {}, limit = 50, offset = 0): Promise<ChatSession[]> {
    const conditions = sessionConditions(filter);
    const rows = conditions.length
      ? this.handle.db
          .select()
          .from(chatSessions)
          .where(and(...conditions))
          .orderBy(desc(chatSessions.updatedAt))
          .limit(limit)
          .offset(offset)
          .all()
      : this.handle.db
          .select()
          .from(chatSessions)
          .orderBy(desc(chatSessions.updatedAt))
          .limit(limit)
          .offset(offset)
          .all();
    return Promise.resolve(rows.map((row) => structuredClone(row.data)));
  }

  countSessions(filter: ChatSessionFilter = {}): Promise<number> {
    const conditions = sessionConditions(filter);
    const row = conditions.length
      ? this.handle.db
          .select({ total: count() })
          .from(chatSessions)
          .where(and(...conditions))
          .get()
      : this.handle.db.select({ total: count() }).from(chatSessions).get();
    return Promise.resolve(row?.total ?? 0);
  }

  updateSession(session: ChatSession): Promise<ChatSession> {
    const result = this.handle.db
      .update(chatSessions)
      .set({
        status: session.status,
        subjectKind: session.subject.kind,
        subjectId: session.subject.id ?? null,
        revision: session.revision,
        data: session,
        updatedAt: session.updatedAt,
      })
      .where(and(eq(chatSessions.id, session.id), eq(chatSessions.revision, session.revision - 1)))
      .run();
    if (!result.changes) throw new Error("ChatBot 会话已被其他操作更新");
    return Promise.resolve(structuredClone(session));
  }

  deleteSession(id: string): Promise<boolean> {
    // Foreign key ON DELETE CASCADE cleans up turns, events, sequences, artifacts and checkpoints.
    const result = this.handle.db.delete(chatSessions).where(eq(chatSessions.id, id)).run();
    return Promise.resolve(result.changes > 0);
  }

  appendEvent(input: NewChatEvent): Promise<ChatEvent> {
    const event = this.handle.db.transaction(
      (tx) => {
        const sequence = nextSequence(tx, input.sessionId);
        const saved: ChatEvent = {
          ...structuredClone(input),
          protocolVersion: CHATBOT_PROTOCOL_VERSION,
          id: `chat-event-${crypto.randomUUID()}`,
          sequence,
        } as ChatEvent;
        tx.insert(chatEvents)
          .values({
            id: saved.id,
            sessionId: saved.sessionId,
            sequence: saved.sequence,
            type: saved.type,
            data: saved,
            occurredAt: saved.occurredAt,
          })
          .run();
        return saved;
      },
      { behavior: "immediate" },
    );
    return Promise.resolve(structuredClone(event));
  }

  listEvents(
    sessionId: string,
    options: { afterSequence?: number; beforeSequence?: number; limit?: number } = {},
  ): Promise<ChatEvent[]> {
    const limit = Math.max(1, Math.min(options.limit ?? 100, 200));
    const afterSeq = options.afterSequence ?? 0;
    if (options.beforeSequence) {
      const rows = this.handle.db
        .select()
        .from(chatEvents)
        .where(
          and(
            eq(chatEvents.sessionId, sessionId),
            gt(chatEvents.sequence, afterSeq),
            lt(chatEvents.sequence, options.beforeSequence),
          ),
        )
        .orderBy(desc(chatEvents.sequence))
        .limit(limit)
        .all()
        .reverse();
      return Promise.resolve(rows.map((row) => structuredClone(row.data)));
    }
    if (options.afterSequence !== undefined) {
      const rows = this.handle.db
        .select()
        .from(chatEvents)
        .where(and(eq(chatEvents.sessionId, sessionId), gt(chatEvents.sequence, afterSeq)))
        .orderBy(asc(chatEvents.sequence))
        .limit(limit)
        .all();
      return Promise.resolve(rows.map((row) => structuredClone(row.data)));
    }
    const rows = this.handle.db
      .select()
      .from(chatEvents)
      .where(eq(chatEvents.sessionId, sessionId))
      .orderBy(desc(chatEvents.sequence))
      .limit(limit)
      .all()
      .reverse();
    return Promise.resolve(rows.map((row) => structuredClone(row.data)));
  }

  createArtifact(artifact: ChatArtifact): Promise<ChatArtifact> {
    const existing = this.handle.db
      .select()
      .from(chatArtifacts)
      .where(
        and(
          eq(chatArtifacts.sessionId, artifact.sessionId),
          eq(chatArtifacts.checksum, artifact.checksum),
        ),
      )
      .get();
    if (existing) return Promise.resolve(structuredClone(existing.data));
    this.handle.db
      .insert(chatArtifacts)
      .values({
        id: artifact.id,
        sessionId: artifact.sessionId,
        ordinal: artifact.ordinal,
        checksum: artifact.checksum,
        status: artifact.status,
        data: artifact,
        createdAt: artifact.createdAt,
        updatedAt: artifact.updatedAt,
      })
      .run();
    return Promise.resolve(structuredClone(artifact));
  }

  getArtifact(id: string): Promise<ChatArtifact | null> {
    const row = this.handle.db.select().from(chatArtifacts).where(eq(chatArtifacts.id, id)).get();
    return Promise.resolve(row ? structuredClone(row.data) : null);
  }

  findArtifactByChecksum(sessionId: string, checksum: string): Promise<ChatArtifact | null> {
    const row = this.handle.db
      .select()
      .from(chatArtifacts)
      .where(and(eq(chatArtifacts.sessionId, sessionId), eq(chatArtifacts.checksum, checksum)))
      .get();
    return Promise.resolve(row ? structuredClone(row.data) : null);
  }

  listArtifacts(sessionId: string): Promise<ChatArtifact[]> {
    const rows = this.handle.db
      .select()
      .from(chatArtifacts)
      .where(eq(chatArtifacts.sessionId, sessionId))
      .orderBy(asc(chatArtifacts.ordinal))
      .all();
    return Promise.resolve(rows.map((row) => structuredClone(row.data)));
  }

  updateArtifact(artifact: ChatArtifact): Promise<ChatArtifact> {
    const result = this.handle.db
      .update(chatArtifacts)
      .set({
        status: artifact.status,
        data: artifact,
        updatedAt: artifact.updatedAt,
      })
      .where(eq(chatArtifacts.id, artifact.id))
      .run();
    if (!result.changes) throw new Error(`ChatBot 候选不存在：${artifact.id}`);
    return Promise.resolve(structuredClone(artifact));
  }

  appendArtifactPreview(
    sessionId: string,
    artifactId: string,
    preview: import("@trendpublish/contracts").ChatArtifactPreview,
    updatedAt: string,
  ): Promise<ChatArtifact> {
    const next = this.handle.db.transaction(
      (tx) => {
        const row = tx.select().from(chatArtifacts).where(eq(chatArtifacts.id, artifactId)).get();
        const artifact = row?.data;
        if (!artifact || artifact.sessionId !== sessionId) {
          throw new Error(`ChatBot 候选不存在：${artifactId}`);
        }
        const updated = appendArtifactPreviewState(artifact, preview, updatedAt);
        tx.update(chatArtifacts)
          .set({ status: updated.status, data: updated, updatedAt: updated.updatedAt })
          .where(eq(chatArtifacts.id, artifactId))
          .run();
        return updated;
      },
      { behavior: "immediate" },
    );
    return Promise.resolve(structuredClone(next));
  }

  createTurn(turn: ChatTurnRecord): Promise<ChatTurnRecord> {
    this.handle.db
      .insert(chatTurns)
      .values({
        id: turn.id,
        sessionId: turn.sessionId,
        clientTurnId: turn.clientTurnId,
        status: turn.status,
        data: turn,
        createdAt: turn.createdAt,
        updatedAt: turn.updatedAt,
      })
      .onConflictDoNothing()
      .run();
    return this.getTurnByClientId(turn.sessionId, turn.clientTurnId).then((stored) => stored!);
  }

  getTurn(id: string): Promise<ChatTurnRecord | null> {
    const row = this.handle.db.select().from(chatTurns).where(eq(chatTurns.id, id)).get();
    return Promise.resolve(row ? structuredClone(row.data) : null);
  }

  getTurnByClientId(sessionId: string, clientTurnId: string): Promise<ChatTurnRecord | null> {
    const row = this.handle.db
      .select()
      .from(chatTurns)
      .where(and(eq(chatTurns.sessionId, sessionId), eq(chatTurns.clientTurnId, clientTurnId)))
      .get();
    return Promise.resolve(row ? structuredClone(row.data) : null);
  }

  updateTurn(turn: ChatTurnRecord): Promise<ChatTurnRecord> {
    const result = this.handle.db
      .update(chatTurns)
      .set({
        status: turn.status,
        data: turn,
        updatedAt: turn.updatedAt,
      })
      .where(eq(chatTurns.id, turn.id))
      .run();
    if (!result.changes) throw new Error(`ChatBot Turn 不存在：${turn.id}`);
    return Promise.resolve(structuredClone(turn));
  }

  async startTurn(
    session: ChatSession,
    turn: ChatTurnRecord,
    event: NewChatEvent,
  ): Promise<ChatTurnLifecycleResult> {
    return this.writeLifecycle("start", session, turn, event);
  }

  async settleTurn(
    session: ChatSession,
    turn: ChatTurnRecord,
    event: NewChatEvent,
  ): Promise<ChatTurnLifecycleResult> {
    return this.writeLifecycle("settle", session, turn, event);
  }

  getCheckpoint(sessionId: string): Promise<ChatContextCheckpoint | null> {
    const row = this.handle.db
      .select()
      .from(chatContextCheckpoints)
      .where(eq(chatContextCheckpoints.sessionId, sessionId))
      .get();
    return Promise.resolve(row ? structuredClone(row.data) : null);
  }

  saveCheckpoint(checkpoint: ChatContextCheckpoint): Promise<ChatContextCheckpoint> {
    this.handle.db
      .insert(chatContextCheckpoints)
      .values({
        sessionId: checkpoint.sessionId,
        throughSequence: checkpoint.throughSequence,
        data: checkpoint,
        createdAt: checkpoint.createdAt,
      })
      .onConflictDoUpdate({
        target: chatContextCheckpoints.sessionId,
        set: {
          throughSequence: checkpoint.throughSequence,
          data: checkpoint,
          createdAt: checkpoint.createdAt,
        },
      })
      .run();
    return Promise.resolve(structuredClone(checkpoint));
  }

  private writeLifecycle(
    mode: "start" | "settle",
    session: ChatSession,
    turn: ChatTurnRecord,
    input: NewChatEvent,
  ): ChatTurnLifecycleResult {
    assertChatTurnLifecycle(mode, session, turn, input);
    return this.handle.db.transaction(
      (tx) => {
        const row = tx.select().from(chatSessions).where(eq(chatSessions.id, session.id)).get();
        const current = row?.data;
        if (!current) throw new Error("ChatBot 会话已被其他操作更新");
        if (mode === "start") {
          if (session.revision !== current.revision + 1) {
            throw new Error("ChatBot 会话已被其他操作更新");
          }
          if (current.activeTurnId && current.activeTurnId !== turn.id) {
            throw new Error("该会话已有正在生成的回复");
          }
        } else if (current.activeTurnId !== turn.id) {
          // 结算只以 Turn 归属做 CAS；不依赖全局 revision，避免与候选选择/预览等并发写互相误伤。
          throw new Error("ChatBot Turn 生命周期写入冲突");
        }
        // 结算基于事务内重读的 current 仅清除 activeTurnId，保留并发写入的候选/上下文等字段。
        const persistedSession: ChatSession =
          mode === "settle" ? clearActiveTurn(current, session.updatedAt) : session;
        const sequence = nextSequence(tx, session.id);
        const savedEvent = {
          ...structuredClone(input),
          protocolVersion: CHATBOT_PROTOCOL_VERSION,
          id: `chat-event-${crypto.randomUUID()}`,
          sequence,
        } as ChatEvent;
        const savedTurn: ChatTurnRecord = {
          ...structuredClone(turn),
          ...(mode === "start" ? { firstSequence: sequence } : {}),
          lastSequence: sequence,
        };
        if (mode === "start") {
          tx.insert(chatTurns)
            .values({
              id: savedTurn.id,
              sessionId: savedTurn.sessionId,
              clientTurnId: savedTurn.clientTurnId,
              status: savedTurn.status,
              data: savedTurn,
              createdAt: savedTurn.createdAt,
              updatedAt: savedTurn.updatedAt,
            })
            .onConflictDoUpdate({
              target: chatTurns.id,
              set: {
                status: savedTurn.status,
                data: savedTurn,
                updatedAt: savedTurn.updatedAt,
              },
            })
            .run();
        } else {
          const updatedTurn = tx
            .update(chatTurns)
            .set({
              status: savedTurn.status,
              data: savedTurn,
              updatedAt: savedTurn.updatedAt,
            })
            .where(eq(chatTurns.id, savedTurn.id))
            .run();
          if (!updatedTurn.changes) throw new Error(`ChatBot Turn 不存在：${savedTurn.id}`);
        }
        const updatedSession = tx
          .update(chatSessions)
          .set({
            status: persistedSession.status,
            subjectKind: persistedSession.subject.kind,
            subjectId: persistedSession.subject.id ?? null,
            revision: persistedSession.revision,
            data: persistedSession,
            updatedAt: persistedSession.updatedAt,
          })
          .where(
            and(
              eq(chatSessions.id, persistedSession.id),
              eq(chatSessions.revision, persistedSession.revision - 1),
            ),
          )
          .run();
        if (!updatedSession.changes) throw new Error("ChatBot 会话已被其他操作更新");
        tx.insert(chatEvents)
          .values({
            id: savedEvent.id,
            sessionId: savedEvent.sessionId,
            sequence: savedEvent.sequence,
            type: savedEvent.type,
            data: savedEvent,
            occurredAt: savedEvent.occurredAt,
          })
          .run();
        return {
          session: structuredClone(persistedSession),
          turn: structuredClone(savedTurn),
          event: structuredClone(savedEvent),
        };
      },
      { behavior: "immediate" },
    );
  }
}

function nextSequence(
  tx: Parameters<Parameters<SqliteDatabaseHandle["db"]["transaction"]>[0]>[0],
  sessionId: string,
): number {
  const row = tx
    .insert(chatEventSequences)
    .values({ sessionId, lastSequence: 1 })
    .onConflictDoUpdate({
      target: chatEventSequences.sessionId,
      set: { lastSequence: sql`${chatEventSequences.lastSequence} + 1` },
    })
    .returning({ lastSequence: chatEventSequences.lastSequence })
    .get();
  return row.lastSequence;
}

function clearActiveTurn(current: ChatSession, updatedAt: string): ChatSession {
  const next: ChatSession = { ...current, revision: current.revision + 1, updatedAt };
  delete next.activeTurnId;
  return next;
}

function sessionConditions(filter: ChatSessionFilter) {
  const conditions = [];
  if (filter.profileId) conditions.push(eq(chatSessions.profileId, filter.profileId));
  if (filter.subjectKind) conditions.push(eq(chatSessions.subjectKind, filter.subjectKind));
  if (filter.subjectId) conditions.push(eq(chatSessions.subjectId, filter.subjectId));
  if (filter.status) conditions.push(eq(chatSessions.status, filter.status));
  return conditions;
}
