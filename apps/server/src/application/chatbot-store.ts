import {
  ChatArtifactStatus,
  type ChatArtifact,
  type ChatContextCheckpoint,
  type ChatEvent,
  type ChatSession,
  type ChatSessionStatus,
  type ChatTurnRecord,
} from "@trendpublish/contracts";

export interface ChatSessionFilter {
  profileId?: string;
  subjectKind?: string;
  subjectId?: string;
  status?: ChatSessionStatus;
}

export interface NewChatEvent extends Omit<ChatEvent, "id" | "sequence"> {}

export interface ChatStore {
  createSession(session: ChatSession): Promise<ChatSession>;
  getSession(id: string): Promise<ChatSession | null>;
  listSessions(filter?: ChatSessionFilter, limit?: number, offset?: number): Promise<ChatSession[]>;
  countSessions(filter?: ChatSessionFilter): Promise<number>;
  updateSession(session: ChatSession): Promise<ChatSession>;
  deleteSession(id: string): Promise<boolean>;
  appendEvent(event: NewChatEvent): Promise<ChatEvent>;
  listEvents(
    sessionId: string,
    options?: { afterSequence?: number; beforeSequence?: number; limit?: number },
  ): Promise<ChatEvent[]>;
  createArtifact(artifact: ChatArtifact): Promise<ChatArtifact>;
  getArtifact(id: string): Promise<ChatArtifact | null>;
  findArtifactByChecksum(sessionId: string, checksum: string): Promise<ChatArtifact | null>;
  listArtifacts(sessionId: string): Promise<ChatArtifact[]>;
  updateArtifact(artifact: ChatArtifact): Promise<ChatArtifact>;
  createTurn(turn: ChatTurnRecord): Promise<ChatTurnRecord>;
  getTurn(id: string): Promise<ChatTurnRecord | null>;
  getTurnByClientId(sessionId: string, clientTurnId: string): Promise<ChatTurnRecord | null>;
  updateTurn(turn: ChatTurnRecord): Promise<ChatTurnRecord>;
  getCheckpoint(sessionId: string): Promise<ChatContextCheckpoint | null>;
  saveCheckpoint(checkpoint: ChatContextCheckpoint): Promise<ChatContextCheckpoint>;
}

export class MemoryChatStore implements ChatStore {
  private sessions = new Map<string, ChatSession>();
  private events = new Map<string, ChatEvent[]>();
  private artifacts = new Map<string, ChatArtifact>();
  private turns = new Map<string, ChatTurnRecord>();
  private checkpoints = new Map<string, ChatContextCheckpoint>();

  createSession(session: ChatSession): Promise<ChatSession> {
    if (this.sessions.has(session.id)) throw new Error(`ChatBot 会话已存在：${session.id}`);
    this.sessions.set(session.id, structuredClone(session));
    return Promise.resolve(structuredClone(session));
  }

  getSession(id: string): Promise<ChatSession | null> {
    return Promise.resolve(structuredClone(this.sessions.get(id) ?? null));
  }

  listSessions(filter: ChatSessionFilter = {}, limit = 50, offset = 0): Promise<ChatSession[]> {
    return Promise.resolve(
      [...this.sessions.values()]
        .filter((item) => matchesSession(item, filter))
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
        .slice(offset, offset + limit)
        .map((item) => structuredClone(item)),
    );
  }

  countSessions(filter: ChatSessionFilter = {}): Promise<number> {
    return Promise.resolve(
      [...this.sessions.values()].filter((item) => matchesSession(item, filter)).length,
    );
  }

  updateSession(session: ChatSession): Promise<ChatSession> {
    const current = this.sessions.get(session.id);
    if (!current) throw new Error(`ChatBot 会话不存在：${session.id}`);
    if (session.revision !== current.revision + 1) throw new Error("ChatBot 会话已被其他操作更新");
    this.sessions.set(session.id, structuredClone(session));
    return Promise.resolve(structuredClone(session));
  }

  deleteSession(id: string): Promise<boolean> {
    const removed = this.sessions.delete(id);
    this.events.delete(id);
    this.checkpoints.delete(id);
    for (const [artifactId, artifact] of this.artifacts) {
      if (artifact.sessionId === id) this.artifacts.delete(artifactId);
    }
    for (const [key, turn] of this.turns) {
      if (turn.sessionId === id) this.turns.delete(key);
    }
    return Promise.resolve(removed);
  }

  appendEvent(input: NewChatEvent): Promise<ChatEvent> {
    const events = this.events.get(input.sessionId) ?? [];
    const event: ChatEvent = {
      ...structuredClone(input),
      id: `chat-event-${crypto.randomUUID()}`,
      sequence: (events.at(-1)?.sequence ?? 0) + 1,
    };
    events.push(event);
    this.events.set(input.sessionId, events);
    return Promise.resolve(structuredClone(event));
  }

  listEvents(
    sessionId: string,
    options: { afterSequence?: number; beforeSequence?: number; limit?: number } = {},
  ): Promise<ChatEvent[]> {
    const limit = Math.max(1, Math.min(options.limit ?? 100, 200));
    const filtered = (this.events.get(sessionId) ?? [])
      .filter((item) => item.sequence > (options.afterSequence ?? 0))
      .filter((item) => !options.beforeSequence || item.sequence < options.beforeSequence);
    const page =
      options.afterSequence !== undefined && !options.beforeSequence
        ? filtered.slice(0, limit)
        : filtered.slice(-limit);
    return Promise.resolve(page.map((item) => structuredClone(item)));
  }

  createArtifact(artifact: ChatArtifact): Promise<ChatArtifact> {
    const existing = [...this.artifacts.values()].find(
      (item) => item.sessionId === artifact.sessionId && item.checksum === artifact.checksum,
    );
    if (existing) return Promise.resolve(structuredClone(existing));
    this.artifacts.set(artifact.id, structuredClone(artifact));
    return Promise.resolve(structuredClone(artifact));
  }

  getArtifact(id: string): Promise<ChatArtifact | null> {
    return Promise.resolve(structuredClone(this.artifacts.get(id) ?? null));
  }

  findArtifactByChecksum(sessionId: string, checksum: string): Promise<ChatArtifact | null> {
    const artifact = [...this.artifacts.values()].find(
      (item) => item.sessionId === sessionId && item.checksum === checksum,
    );
    return Promise.resolve(structuredClone(artifact ?? null));
  }

  listArtifacts(sessionId: string): Promise<ChatArtifact[]> {
    return Promise.resolve(
      [...this.artifacts.values()]
        .filter((item) => item.sessionId === sessionId)
        .sort((left, right) => left.ordinal - right.ordinal)
        .map((item) => structuredClone(item)),
    );
  }

  updateArtifact(artifact: ChatArtifact): Promise<ChatArtifact> {
    if (!this.artifacts.has(artifact.id)) throw new Error(`ChatBot 候选不存在：${artifact.id}`);
    this.artifacts.set(artifact.id, structuredClone(artifact));
    return Promise.resolve(structuredClone(artifact));
  }

  createTurn(turn: ChatTurnRecord): Promise<ChatTurnRecord> {
    const key = turnKey(turn.sessionId, turn.clientTurnId);
    const existing = this.turns.get(key);
    if (existing) return Promise.resolve(structuredClone(existing));
    this.turns.set(key, structuredClone(turn));
    return Promise.resolve(structuredClone(turn));
  }

  getTurnByClientId(sessionId: string, clientTurnId: string): Promise<ChatTurnRecord | null> {
    return Promise.resolve(
      structuredClone(this.turns.get(turnKey(sessionId, clientTurnId)) ?? null),
    );
  }

  getTurn(id: string): Promise<ChatTurnRecord | null> {
    const turn = [...this.turns.values()].find((item) => item.id === id);
    return Promise.resolve(structuredClone(turn ?? null));
  }

  updateTurn(turn: ChatTurnRecord): Promise<ChatTurnRecord> {
    const key = turnKey(turn.sessionId, turn.clientTurnId);
    if (!this.turns.has(key)) throw new Error(`ChatBot Turn 不存在：${turn.id}`);
    this.turns.set(key, structuredClone(turn));
    return Promise.resolve(structuredClone(turn));
  }

  getCheckpoint(sessionId: string): Promise<ChatContextCheckpoint | null> {
    return Promise.resolve(structuredClone(this.checkpoints.get(sessionId) ?? null));
  }

  saveCheckpoint(checkpoint: ChatContextCheckpoint): Promise<ChatContextCheckpoint> {
    this.checkpoints.set(checkpoint.sessionId, structuredClone(checkpoint));
    return Promise.resolve(structuredClone(checkpoint));
  }
}

function matchesSession(session: ChatSession, filter: ChatSessionFilter): boolean {
  return (
    (!filter.profileId || session.profileId === filter.profileId) &&
    (!filter.subjectKind || session.subject.kind === filter.subjectKind) &&
    (!filter.subjectId || session.subject.id === filter.subjectId) &&
    (!filter.status || session.status === filter.status)
  );
}

function turnKey(sessionId: string, clientTurnId: string): string {
  return `${sessionId}:${clientTurnId}`;
}

export function proposedArtifact(
  input: Omit<ChatArtifact, "id" | "ordinal" | "status" | "createdAt" | "updatedAt">,
  ordinal: number,
  now = new Date().toISOString(),
): ChatArtifact {
  return {
    ...structuredClone(input),
    id: `chat-artifact-${crypto.randomUUID()}`,
    ordinal,
    status: ChatArtifactStatus.Proposed,
    createdAt: now,
    updatedAt: now,
  };
}
