import {
  CHATBOT_PROTOCOL_VERSION,
  ChatArtifactStatus,
  ChatEventType,
  ChatTurnStatus,
  type ChatArtifact,
  type ChatArtifactPreview,
  type ChatContextCheckpoint,
  type ChatEvent,
  type ChatSession,
  type ChatSessionStatus,
  type ChatTurnRecord,
  type NewChatEvent,
} from "@trendpublish/contracts";
export type { NewChatEvent } from "@trendpublish/contracts";

export interface ChatSessionFilter {
  profileId?: string;
  subjectKind?: string;
  subjectId?: string;
  status?: ChatSessionStatus;
}

export interface ChatTurnLifecycleResult {
  session: ChatSession;
  turn: ChatTurnRecord;
  event: ChatEvent;
}

export function assertChatTurnLifecycle(
  mode: "start" | "settle",
  session: ChatSession,
  turn: ChatTurnRecord,
  event: NewChatEvent,
): void {
  if (turn.sessionId !== session.id || event.sessionId !== session.id || event.turnId !== turn.id) {
    throw new Error("ChatBot Turn 生命周期引用不一致");
  }
  if (mode === "start") {
    if (
      turn.status !== ChatTurnStatus.Running ||
      session.activeTurnId !== turn.id ||
      event.type !== ChatEventType.TurnStarted ||
      event.turn.status !== ChatTurnStatus.Running
    ) {
      throw new Error("ChatBot Turn 启动转换不合法");
    }
    return;
  }
  const expectedEvent =
    turn.status === ChatTurnStatus.Completed
      ? ChatEventType.TurnCompleted
      : turn.status === ChatTurnStatus.Interrupted
        ? ChatEventType.TurnInterrupted
        : turn.status === ChatTurnStatus.Failed
          ? ChatEventType.TurnFailed
          : undefined;
  if (
    session.activeTurnId !== undefined ||
    !expectedEvent ||
    event.type !== expectedEvent ||
    event.turn.status !== turn.status
  ) {
    throw new Error("ChatBot Turn 结算转换不合法");
  }
}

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
  /** 原子追加一次预览回执，避免并发预览的读-改-写互相覆盖；已确认候选不会被降级。 */
  appendArtifactPreview(
    sessionId: string,
    artifactId: string,
    preview: ChatArtifactPreview,
    updatedAt: string,
  ): Promise<ChatArtifact>;
  createTurn(turn: ChatTurnRecord): Promise<ChatTurnRecord>;
  getTurn(id: string): Promise<ChatTurnRecord | null>;
  getTurnByClientId(sessionId: string, clientTurnId: string): Promise<ChatTurnRecord | null>;
  updateTurn(turn: ChatTurnRecord): Promise<ChatTurnRecord>;
  startTurn(
    session: ChatSession,
    turn: ChatTurnRecord,
    event: NewChatEvent,
  ): Promise<ChatTurnLifecycleResult>;
  settleTurn(
    session: ChatSession,
    turn: ChatTurnRecord,
    event: NewChatEvent,
  ): Promise<ChatTurnLifecycleResult>;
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
      protocolVersion: CHATBOT_PROTOCOL_VERSION,
      id: `chat-event-${crypto.randomUUID()}`,
      sequence: (events.at(-1)?.sequence ?? 0) + 1,
    } as ChatEvent;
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

  appendArtifactPreview(
    sessionId: string,
    artifactId: string,
    preview: ChatArtifactPreview,
    updatedAt: string,
  ): Promise<ChatArtifact> {
    const artifact = this.artifacts.get(artifactId);
    if (!artifact || artifact.sessionId !== sessionId) {
      throw new Error(`ChatBot 候选不存在：${artifactId}`);
    }
    const next = appendArtifactPreviewState(artifact, preview, updatedAt);
    this.artifacts.set(artifactId, structuredClone(next));
    return Promise.resolve(structuredClone(next));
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

  startTurn(
    session: ChatSession,
    turn: ChatTurnRecord,
    input: NewChatEvent,
  ): Promise<ChatTurnLifecycleResult> {
    assertChatTurnLifecycle("start", session, turn, input);
    const current = this.sessions.get(session.id);
    if (!current || session.revision !== current.revision + 1) {
      throw new Error("ChatBot 会话已被其他操作更新");
    }
    if (current.activeTurnId && current.activeTurnId !== turn.id) {
      throw new Error("该会话已有正在生成的回复");
    }
    const key = turnKey(turn.sessionId, turn.clientTurnId);
    const existingTurn = this.turns.get(key);
    if (existingTurn?.status === "running") throw new Error("ChatBot Turn 已在执行");
    const events = this.events.get(session.id) ?? [];
    const event = lifecycleEvent(input, (events.at(-1)?.sequence ?? 0) + 1);
    const savedTurn = {
      ...structuredClone(turn),
      firstSequence: event.sequence,
      lastSequence: event.sequence,
    };
    this.sessions.set(session.id, structuredClone(session));
    this.turns.set(key, savedTurn);
    events.push(event);
    this.events.set(session.id, events);
    return Promise.resolve({
      session: structuredClone(session),
      turn: structuredClone(savedTurn),
      event: structuredClone(event),
    });
  }

  settleTurn(
    session: ChatSession,
    turn: ChatTurnRecord,
    input: NewChatEvent,
  ): Promise<ChatTurnLifecycleResult> {
    assertChatTurnLifecycle("settle", session, turn, input);
    const current = this.sessions.get(session.id);
    // 结算只以 Turn 归属做 CAS，不依赖全局 revision；基于当前会话仅清除 activeTurnId。
    if (!current || current.activeTurnId !== turn.id) {
      throw new Error("ChatBot Turn 生命周期写入冲突");
    }
    const persistedSession = clearActiveTurn(current, session.updatedAt);
    const key = turnKey(turn.sessionId, turn.clientTurnId);
    if (!this.turns.has(key)) throw new Error(`ChatBot Turn 不存在：${turn.id}`);
    const events = this.events.get(session.id) ?? [];
    const event = lifecycleEvent(input, (events.at(-1)?.sequence ?? 0) + 1);
    const savedTurn = { ...structuredClone(turn), lastSequence: event.sequence };
    this.sessions.set(session.id, structuredClone(persistedSession));
    this.turns.set(key, savedTurn);
    events.push(event);
    this.events.set(session.id, events);
    return Promise.resolve({
      session: structuredClone(persistedSession),
      turn: structuredClone(savedTurn),
      event: structuredClone(event),
    });
  }

  getCheckpoint(sessionId: string): Promise<ChatContextCheckpoint | null> {
    return Promise.resolve(structuredClone(this.checkpoints.get(sessionId) ?? null));
  }

  saveCheckpoint(checkpoint: ChatContextCheckpoint): Promise<ChatContextCheckpoint> {
    this.checkpoints.set(checkpoint.sessionId, structuredClone(checkpoint));
    return Promise.resolve(structuredClone(checkpoint));
  }
}

function lifecycleEvent(input: NewChatEvent, sequence: number): ChatEvent {
  return {
    ...structuredClone(input),
    protocolVersion: CHATBOT_PROTOCOL_VERSION,
    id: `chat-event-${crypto.randomUUID()}`,
    sequence,
  } as ChatEvent;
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

function clearActiveTurn(current: ChatSession, updatedAt: string): ChatSession {
  const next: ChatSession = { ...current, revision: current.revision + 1, updatedAt };
  delete next.activeTurnId;
  return next;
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

/** 预览历史上限：只保留最近若干次，避免长会话候选预览无限膨胀。 */
export const CHAT_ARTIFACT_PREVIEW_HISTORY_LIMIT = 50;

/** 纯函数：把一次预览并入候选的不可变历史；状态单调（Confirmed 不回退），按 receipt 去重。 */
export function appendArtifactPreviewState(
  artifact: ChatArtifact,
  preview: ChatArtifactPreview,
  updatedAt: string,
): ChatArtifact {
  const previews = artifact.previews ?? [];
  const history =
    artifact.preview && !previews.some((item) => item.receipt === artifact.preview?.receipt)
      ? [...previews, artifact.preview]
      : previews;
  const nextPreviews = (
    history.some((item) => item.receipt === preview.receipt) ? history : [...history, preview]
  ).slice(-CHAT_ARTIFACT_PREVIEW_HISTORY_LIMIT);
  const status =
    artifact.status === ChatArtifactStatus.Confirmed
      ? ChatArtifactStatus.Confirmed
      : ChatArtifactStatus.Previewed;
  return { ...artifact, status, preview, previews: nextPreviews, updatedAt };
}
