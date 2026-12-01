import {
  CHATBOT_PROTOCOL_VERSION,
  type NewChatEvent,
  ChatArtifact,
  ChatContextCheckpoint,
  ChatEvent,
  ChatSession,
  ChatTurnRecord,
} from "@trendpublish/contracts";
import type {
  ChatTurnLifecycleResult,
  ChatSessionFilter,
  ChatStore,
} from "../../application/chatbot-store.ts";
import { assertChatTurnLifecycle } from "../../application/chatbot-store.ts";
import type { CloudflareD1Database } from "./cloudflare-bindings.ts";

export class D1ChatStore implements ChatStore {
  constructor(private readonly db: CloudflareD1Database) {}

  async createSession(session: ChatSession): Promise<ChatSession> {
    await this.db
      .prepare(
        `INSERT INTO chat_sessions
         (id, profile_id, status, subject_kind, subject_id, revision, session_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        session.id,
        session.profileId,
        session.status,
        session.subject.kind,
        session.subject.id ?? null,
        session.revision,
        JSON.stringify(session),
        session.createdAt,
        session.updatedAt,
      )
      .run();
    return structuredClone(session);
  }

  async getSession(id: string): Promise<ChatSession | null> {
    const row = await this.db
      .prepare("SELECT session_json FROM chat_sessions WHERE id = ?")
      .bind(id)
      .first<{ session_json: string }>();
    return row ? parseJson(row.session_json) : null;
  }

  async listSessions(
    filter: ChatSessionFilter = {},
    limit = 50,
    offset = 0,
  ): Promise<ChatSession[]> {
    const query = chatSessionWhere(filter);
    const rows = await this.db
      .prepare(
        `SELECT session_json FROM chat_sessions ${query.where}
         ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
      )
      .bind(...query.values, limit, offset)
      .all<{ session_json: string }>();
    return rows.results.map((row) => parseJson(row.session_json));
  }

  async countSessions(filter: ChatSessionFilter = {}): Promise<number> {
    const query = chatSessionWhere(filter);
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM chat_sessions ${query.where}`)
      .bind(...query.values)
      .first<{ total: number }>();
    return row?.total ?? 0;
  }

  async updateSession(session: ChatSession): Promise<ChatSession> {
    const result = await this.db
      .prepare(
        `UPDATE chat_sessions SET status = ?, subject_kind = ?, subject_id = ?, revision = ?,
         session_json = ?, updated_at = ? WHERE id = ? AND revision = ?`,
      )
      .bind(
        session.status,
        session.subject.kind,
        session.subject.id ?? null,
        session.revision,
        JSON.stringify(session),
        session.updatedAt,
        session.id,
        session.revision - 1,
      )
      .run();
    if ((result.meta as { changes?: number }).changes === 0) {
      throw new Error("ChatBot 会话已被其他操作更新");
    }
    return structuredClone(session);
  }

  async deleteSession(id: string): Promise<boolean> {
    await this.db
      .prepare("DELETE FROM chat_context_checkpoints WHERE session_id = ?")
      .bind(id)
      .run();
    await this.db.prepare("DELETE FROM chat_turns WHERE session_id = ?").bind(id).run();
    await this.db.prepare("DELETE FROM chat_artifacts WHERE session_id = ?").bind(id).run();
    await this.db.prepare("DELETE FROM chat_events WHERE session_id = ?").bind(id).run();
    await this.db.prepare("DELETE FROM chat_event_sequences WHERE session_id = ?").bind(id).run();
    const result = await this.db.prepare("DELETE FROM chat_sessions WHERE id = ?").bind(id).run();
    return (result.meta as { changes?: number }).changes !== 0;
  }

  async appendEvent(input: NewChatEvent): Promise<ChatEvent> {
    const sequenceRow = await this.db
      .prepare("SELECT last_sequence FROM chat_event_sequences WHERE session_id = ?")
      .bind(input.sessionId)
      .first<{ last_sequence: number }>();
    const sequence = (sequenceRow?.last_sequence ?? 0) + 1;
    const event: ChatEvent = {
      ...structuredClone(input),
      protocolVersion: CHATBOT_PROTOCOL_VERSION,
      id: `chat-event-${crypto.randomUUID()}`,
      sequence,
    } as ChatEvent;
    const sequenceStatement = this.db
      .prepare(
        `INSERT INTO chat_event_sequences(session_id, last_sequence) VALUES (?, ?)
         ON CONFLICT(session_id) DO UPDATE SET last_sequence = excluded.last_sequence
         WHERE chat_event_sequences.last_sequence = ?`,
      )
      .bind(input.sessionId, sequence, sequence - 1);
    const eventStatement = this.db
      .prepare(
        `INSERT INTO chat_events(id, session_id, sequence, type, event_json, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        event.id,
        event.sessionId,
        event.sequence,
        event.type,
        JSON.stringify(event),
        event.occurredAt,
      );
    await this.db.batch([sequenceStatement, eventStatement]);
    return event;
  }

  async listEvents(
    sessionId: string,
    options: { afterSequence?: number; beforeSequence?: number; limit?: number } = {},
  ): Promise<ChatEvent[]> {
    const limit = Math.max(1, Math.min(options.limit ?? 100, 200));
    const result = options.beforeSequence
      ? await this.db
          .prepare(
            `SELECT event_json FROM chat_events WHERE session_id = ? AND sequence > ? AND sequence < ?
             ORDER BY sequence DESC LIMIT ?`,
          )
          .bind(sessionId, options.afterSequence ?? 0, options.beforeSequence, limit)
          .all<{ event_json: string }>()
      : options.afterSequence !== undefined
        ? await this.db
            .prepare(
              `SELECT event_json FROM chat_events WHERE session_id = ? AND sequence > ?
             ORDER BY sequence ASC LIMIT ?`,
            )
            .bind(sessionId, options.afterSequence ?? 0, limit)
            .all<{ event_json: string }>()
        : await this.db
            .prepare(
              `SELECT event_json FROM chat_events WHERE session_id = ?
               ORDER BY sequence DESC LIMIT ?`,
            )
            .bind(sessionId, limit)
            .all<{ event_json: string }>();
    const events = result.results.map((row) => parseJson<ChatEvent>(row.event_json));
    return options.beforeSequence || options.afterSequence === undefined
      ? events.reverse()
      : events;
  }

  async createArtifact(artifact: ChatArtifact): Promise<ChatArtifact> {
    const existing = await this.findArtifactByChecksum(artifact.sessionId, artifact.checksum);
    if (existing) return existing;
    await this.db
      .prepare(
        `INSERT INTO chat_artifacts
         (id, session_id, ordinal, checksum, status, artifact_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        artifact.id,
        artifact.sessionId,
        artifact.ordinal,
        artifact.checksum,
        artifact.status,
        JSON.stringify(artifact),
        artifact.createdAt,
        artifact.updatedAt,
      )
      .run();
    return structuredClone(artifact);
  }

  async getArtifact(id: string): Promise<ChatArtifact | null> {
    const row = await this.db
      .prepare("SELECT artifact_json FROM chat_artifacts WHERE id = ?")
      .bind(id)
      .first<{ artifact_json: string }>();
    return row ? parseJson(row.artifact_json) : null;
  }

  async findArtifactByChecksum(sessionId: string, checksum: string): Promise<ChatArtifact | null> {
    const row = await this.db
      .prepare("SELECT artifact_json FROM chat_artifacts WHERE session_id = ? AND checksum = ?")
      .bind(sessionId, checksum)
      .first<{ artifact_json: string }>();
    return row ? parseJson(row.artifact_json) : null;
  }

  async listArtifacts(sessionId: string): Promise<ChatArtifact[]> {
    const result = await this.db
      .prepare("SELECT artifact_json FROM chat_artifacts WHERE session_id = ? ORDER BY ordinal ASC")
      .bind(sessionId)
      .all<{ artifact_json: string }>();
    return result.results.map((row) => parseJson(row.artifact_json));
  }

  async updateArtifact(artifact: ChatArtifact): Promise<ChatArtifact> {
    const result = await this.db
      .prepare(
        "UPDATE chat_artifacts SET status = ?, artifact_json = ?, updated_at = ? WHERE id = ?",
      )
      .bind(artifact.status, JSON.stringify(artifact), artifact.updatedAt, artifact.id)
      .run();
    if ((result.meta as { changes?: number }).changes === 0) {
      throw new Error(`ChatBot 候选不存在：${artifact.id}`);
    }
    const saved = await this.getArtifact(artifact.id);
    if (!saved) throw new Error(`ChatBot 候选写入后无法读取：${artifact.id}`);
    return saved;
  }

  async createTurn(turn: ChatTurnRecord): Promise<ChatTurnRecord> {
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO chat_turns
         (id, session_id, client_turn_id, status, turn_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        turn.id,
        turn.sessionId,
        turn.clientTurnId,
        turn.status,
        JSON.stringify(turn),
        turn.createdAt,
        turn.updatedAt,
      )
      .run();
    return (await this.getTurnByClientId(turn.sessionId, turn.clientTurnId))!;
  }

  async getTurnByClientId(sessionId: string, clientTurnId: string): Promise<ChatTurnRecord | null> {
    const row = await this.db
      .prepare("SELECT turn_json FROM chat_turns WHERE session_id = ? AND client_turn_id = ?")
      .bind(sessionId, clientTurnId)
      .first<{ turn_json: string }>();
    return row ? parseJson(row.turn_json) : null;
  }

  async getTurn(id: string): Promise<ChatTurnRecord | null> {
    const row = await this.db
      .prepare("SELECT turn_json FROM chat_turns WHERE id = ?")
      .bind(id)
      .first<{ turn_json: string }>();
    return row ? parseJson(row.turn_json) : null;
  }

  async updateTurn(turn: ChatTurnRecord): Promise<ChatTurnRecord> {
    const result = await this.db
      .prepare("UPDATE chat_turns SET status = ?, turn_json = ?, updated_at = ? WHERE id = ?")
      .bind(turn.status, JSON.stringify(turn), turn.updatedAt, turn.id)
      .run();
    if ((result.meta as { changes?: number }).changes === 0) {
      throw new Error(`ChatBot Turn 不存在：${turn.id}`);
    }
    return structuredClone(turn);
  }

  async startTurn(
    session: ChatSession,
    turn: ChatTurnRecord,
    event: NewChatEvent,
  ): Promise<ChatTurnLifecycleResult> {
    return await this.writeTurnLifecycle("start", session, turn, event);
  }

  async settleTurn(
    session: ChatSession,
    turn: ChatTurnRecord,
    event: NewChatEvent,
  ): Promise<ChatTurnLifecycleResult> {
    return await this.writeTurnLifecycle("settle", session, turn, event);
  }

  private async writeTurnLifecycle(
    mode: "start" | "settle",
    session: ChatSession,
    turn: ChatTurnRecord,
    input: NewChatEvent,
  ): Promise<ChatTurnLifecycleResult> {
    assertChatTurnLifecycle(mode, session, turn, input);
    const current = await this.getSession(session.id);
    if (!current || session.revision !== current.revision + 1) {
      throw new Error("ChatBot 会话已被其他操作更新");
    }
    if (mode === "start" && current.activeTurnId && current.activeTurnId !== turn.id) {
      throw new Error("该会话已有正在生成的回复");
    }
    if (mode === "settle" && current.activeTurnId !== turn.id) {
      throw new Error("ChatBot Turn 生命周期写入冲突");
    }
    const sequenceRow = await this.db
      .prepare("SELECT last_sequence FROM chat_event_sequences WHERE session_id = ?")
      .bind(session.id)
      .first<{ last_sequence: number }>();
    const sequence = (sequenceRow?.last_sequence ?? 0) + 1;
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
    const sequenceStatement = this.db
      .prepare(
        `INSERT INTO chat_event_sequences(session_id, last_sequence) VALUES (?, ?)
         ON CONFLICT(session_id) DO UPDATE SET last_sequence = excluded.last_sequence
         WHERE chat_event_sequences.last_sequence = ?`,
      )
      .bind(session.id, sequence, sequence - 1);
    const turnStatement =
      mode === "start"
        ? this.db
            .prepare(
              `INSERT INTO chat_turns
               (id, session_id, client_turn_id, status, turn_json, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET status = excluded.status,
                 turn_json = excluded.turn_json, updated_at = excluded.updated_at`,
            )
            .bind(
              savedTurn.id,
              savedTurn.sessionId,
              savedTurn.clientTurnId,
              savedTurn.status,
              JSON.stringify(savedTurn),
              savedTurn.createdAt,
              savedTurn.updatedAt,
            )
        : this.db
            .prepare("UPDATE chat_turns SET status = ?, turn_json = ?, updated_at = ? WHERE id = ?")
            .bind(savedTurn.status, JSON.stringify(savedTurn), savedTurn.updatedAt, savedTurn.id);
    const sessionStatement = this.db
      .prepare(
        `UPDATE chat_sessions SET status = ?, subject_kind = ?, subject_id = ?, revision = ?,
         session_json = ?, updated_at = ? WHERE id = ? AND revision = ?`,
      )
      .bind(
        session.status,
        session.subject.kind,
        session.subject.id ?? null,
        session.revision,
        JSON.stringify(session),
        session.updatedAt,
        session.id,
        session.revision - 1,
      );
    const eventStatement = this.db
      .prepare(
        `INSERT INTO chat_events(id, session_id, sequence, type, event_json, occurred_at)
         VALUES (?, ?, ?, ?,
           CASE WHEN (SELECT revision FROM chat_sessions WHERE id = ?) = ? THEN ? ELSE NULL END,
           ?)`,
      )
      .bind(
        savedEvent.id,
        savedEvent.sessionId,
        savedEvent.sequence,
        savedEvent.type,
        session.id,
        session.revision,
        JSON.stringify(savedEvent),
        savedEvent.occurredAt,
      );
    await this.db.batch([sequenceStatement, turnStatement, sessionStatement, eventStatement]);
    return {
      session: structuredClone(session),
      turn: structuredClone(savedTurn),
      event: structuredClone(savedEvent),
    };
  }

  async getCheckpoint(sessionId: string): Promise<ChatContextCheckpoint | null> {
    const row = await this.db
      .prepare("SELECT checkpoint_json FROM chat_context_checkpoints WHERE session_id = ?")
      .bind(sessionId)
      .first<{ checkpoint_json: string }>();
    return row ? parseJson(row.checkpoint_json) : null;
  }

  async saveCheckpoint(checkpoint: ChatContextCheckpoint): Promise<ChatContextCheckpoint> {
    await this.db
      .prepare(
        `INSERT INTO chat_context_checkpoints(session_id, through_sequence, checkpoint_json, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET through_sequence = excluded.through_sequence,
           checkpoint_json = excluded.checkpoint_json, created_at = excluded.created_at`,
      )
      .bind(
        checkpoint.sessionId,
        checkpoint.throughSequence,
        JSON.stringify(checkpoint),
        checkpoint.createdAt,
      )
      .run();
    return structuredClone(checkpoint);
  }
}

function chatSessionWhere(filter: ChatSessionFilter): { where: string; values: string[] } {
  const clauses: string[] = [];
  const values: string[] = [];
  if (filter.profileId) {
    clauses.push("profile_id = ?");
    values.push(filter.profileId);
  }
  if (filter.subjectKind) {
    clauses.push("subject_kind = ?");
    values.push(filter.subjectKind);
  }
  if (filter.subjectId) {
    clauses.push("subject_id = ?");
    values.push(filter.subjectId);
  }
  if (filter.status) {
    clauses.push("status = ?");
    values.push(filter.status);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", values };
}

function parseJson<T>(value: string): T {
  return JSON.parse(value) as T;
}
