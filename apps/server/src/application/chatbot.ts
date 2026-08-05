import {
  InteractiveChatAgent,
  type InteractiveChatAgentEvent,
  type InteractiveChatInterrupt,
  type InteractiveChatTool,
} from "@trendpublish/agent";
import type { ChatClient, ChatMessage } from "@trendpublish/connectors";
import {
  ChatArtifactStatus,
  ChatEventType,
  ChatQuestionType,
  ChatSessionStatus,
  type ChatArtifact,
  type ChatEvent,
  type ChatQuestion,
  type ChatQuestionAnswer,
  type ChatSession,
  type ChatSessionSubject,
  type ChatTurnRecord,
  type ChatTurnStreamEvent,
  type ChatbotProfileCatalog,
  type JsonObject,
  type JsonValue,
} from "@trendpublish/contracts";
import { fingerprint, type RuntimeEventSource } from "@trendpublish/runtime";
import { proposedArtifact, type ChatSessionFilter, type ChatStore } from "./chatbot-store.ts";

export interface ChatbotArtifactDraft {
  kind: string;
  schemaVersion: string;
  payload: JsonObject;
  basedOnArtifactId?: string;
}

export interface ChatbotProfile {
  id: string;
  version: string;
  name: string;
  description: string;
  artifactKinds: string[];
  initializationSchema: JsonObject;
  budget: { maxTurns: number };
  validateContext(input: JsonObject): Promise<{
    title: string;
    subject: ChatSessionSubject;
    context: JsonObject;
  }>;
  readiness(): Promise<{ ready: boolean; missingCapabilities: string[] }>;
  resolveModel(): Promise<ChatClient>;
  systemPrompt(session: ChatSession): string;
  tools(session: ChatSession): Promise<InteractiveChatTool[]>;
  reduceContext?(input: {
    session: ChatSession;
    events: ChatEvent[];
    artifacts: ChatArtifact[];
    throughSequence: number;
  }): Promise<{ summary: string; facts: JsonObject }>;
  artifactInterrupt: InteractiveChatInterrupt<ChatbotArtifactDraft>;
  preview(input: {
    session: ChatSession;
    artifact: ChatArtifact;
    contentPackageId: string;
  }): Promise<JsonObject>;
  confirm(input: {
    session: ChatSession;
    artifact: ChatArtifact;
    name: string;
    description?: string;
    templateId?: string;
    revision?: number;
  }): Promise<{
    entityId: string;
    entityVersionId: string;
    result: JsonObject;
    session?: { subject?: ChatSessionSubject; context?: JsonObject };
  }>;
}

export class ChatbotProfileRegistry {
  private profiles = new Map<string, ChatbotProfile>();

  constructor(profiles: ChatbotProfile[] = []) {
    profiles.forEach((profile) => this.register(profile));
  }

  register(profile: ChatbotProfile): void {
    const key = profileKey(profile.id, profile.version);
    if (this.profiles.has(key)) throw new Error(`ChatBot Profile 重复注册：${key}`);
    this.profiles.set(key, profile);
  }

  latest(id: string): ChatbotProfile {
    const matches = [...this.profiles.values()].filter((item) => item.id === id);
    if (!matches.length) throw new Error(`ChatBot Profile 不存在：${id}`);
    return matches.sort((left, right) =>
      right.version.localeCompare(left.version, undefined, { numeric: true, sensitivity: "base" }),
    )[0]!;
  }

  resolve(id: string, version: string): ChatbotProfile | null {
    return this.profiles.get(profileKey(id, version)) ?? null;
  }
}

export class ChatbotApplication {
  private readonly activeTurns = new Map<string, string>();
  private readonly orphanRecoveries = new Map<string, Promise<ChatSession>>();

  constructor(
    readonly store: ChatStore,
    readonly profiles: ChatbotProfileRegistry,
    private readonly events: RuntimeEventSource,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async catalog(profileId: string): Promise<ChatbotProfileCatalog> {
    const profile = this.profiles.latest(profileId);
    const readiness = await profile.readiness();
    return {
      id: profile.id,
      version: profile.version,
      name: profile.name,
      description: profile.description,
      ready: readiness.ready,
      missingCapabilities: readiness.missingCapabilities,
      artifactKinds: [...profile.artifactKinds],
      initializationSchema: structuredClone(profile.initializationSchema),
      budget: structuredClone(profile.budget),
    };
  }

  async createSession(profileId: string, input: JsonObject): Promise<ChatSession> {
    const profile = this.profiles.latest(profileId);
    const readiness = await profile.readiness();
    if (!readiness.ready) {
      throw new Error(`ChatBot 缺少可用能力：${readiness.missingCapabilities.join("、")}`);
    }
    const validated = await profile.validateContext(input);
    const timestamp = this.now().toISOString();
    return await this.store.createSession({
      id: `chat-session-${crypto.randomUUID()}`,
      profileId: profile.id,
      profileVersion: profile.version,
      title: validated.title,
      status: ChatSessionStatus.Active,
      subject: structuredClone(validated.subject),
      context: structuredClone(validated.context),
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  }

  async getSession(
    id: string,
  ): Promise<{ session: ChatSession; artifacts: ChatArtifact[] } | null> {
    let session = await this.store.getSession(id);
    if (!session) return null;
    session = await this.recoverOrphanedTurn(session);
    const compatible = this.profiles.resolve(session.profileId, session.profileVersion);
    if (!compatible && session.status !== ChatSessionStatus.Incompatible) {
      const updated = await this.updateSession(session, { status: ChatSessionStatus.Incompatible });
      return { session: updated, artifacts: await this.store.listArtifacts(id) };
    }
    return { session, artifacts: await this.store.listArtifacts(id) };
  }

  async listSessions(filter: ChatSessionFilter, page: number, pageSize: number) {
    const offset = (page - 1) * pageSize;
    const sessions = await this.store.listSessions(filter, pageSize, offset);
    return {
      items: await Promise.all(sessions.map((session) => this.recoverOrphanedTurn(session))),
      total: await this.store.countSessions(filter),
      page,
      pageSize,
    };
  }

  async deleteSession(id: string): Promise<boolean> {
    const stored = await this.store.getSession(id);
    const session = stored ? await this.recoverOrphanedTurn(stored) : null;
    if (!session) return false;
    if (session.status === ChatSessionStatus.Generating) throw new Error("生成中的会话不能删除");
    return await this.store.deleteSession(id);
  }

  async selectArtifact(sessionId: string, artifactId: string): Promise<ChatSession> {
    const session = await this.requireSession(sessionId);
    const artifact = await this.requireArtifact(sessionId, artifactId);
    const updated = await this.updateSession(session, { currentArtifactId: artifact.id });
    await this.appendEvent({
      sessionId,
      type: ChatEventType.ArtifactSelected,
      artifactId,
      occurredAt: this.now().toISOString(),
    });
    return updated;
  }

  async executeTurn(
    sessionId: string,
    input: {
      clientTurnId: string;
      message?: string;
      answers?: ChatQuestionAnswer[];
    },
    options: { signal: AbortSignal; emit(event: ChatTurnStreamEvent): void | Promise<void> },
  ): Promise<void> {
    let session = await this.recoverOrphanedTurn(await this.requireSession(sessionId));
    const profile = this.profiles.resolve(session.profileId, session.profileVersion);
    if (!profile) throw new Error("该会话使用的 ChatBot Profile 版本已不可用");
    if (
      session.status === ChatSessionStatus.Archived ||
      session.status === ChatSessionStatus.Incompatible
    ) {
      throw new Error("该 ChatBot 会话当前不可继续");
    }
    let replay = await this.store.getTurnByClientId(sessionId, input.clientTurnId);
    if (replay?.status === "completed") {
      const events = await this.store.listEvents(sessionId, {
        afterSequence: Math.max(0, (replay.firstSequence ?? 1) - 1),
        limit: 200,
      });
      for (const event of events.filter(
        (item) => item.sequence <= (replay.lastSequence ?? Infinity),
      )) {
        await options.emit({ type: "event", event });
      }
      await options.emit({ type: "completed", turn: replay, session });
      return;
    }
    if (this.activeTurns.has(sessionId)) throw new Error("该会话已有正在生成的回复");
    if (replay?.status === "running") {
      replay = await this.store.updateTurn({
        ...replay,
        status: "interrupted",
        error: "上次回复在执行期间中断",
        updatedAt: this.now().toISOString(),
      });
    }
    if (session.activeTurnId) throw new Error("该会话已有正在生成的回复");

    const timestamp = this.now().toISOString();
    let turn: ChatTurnRecord = replay
      ? {
          ...replay,
          status: "running",
          error: undefined,
          updatedAt: timestamp,
        }
      : {
          id: `chat-turn-${crypto.randomUUID()}`,
          sessionId,
          clientTurnId: input.clientTurnId,
          status: "running",
          createdAt: timestamp,
          updatedAt: timestamp,
        };
    this.activeTurns.set(sessionId, turn.id);
    try {
      session = await this.updateSession(session, {
        status: ChatSessionStatus.Generating,
        activeTurnId: turn.id,
      });
      turn = replay ? await this.store.updateTurn(turn) : await this.store.createTurn(turn);
    } catch (error) {
      this.activeTurns.delete(sessionId);
      throw error;
    }
    let stopHeartbeat: (() => Promise<void>) | undefined = this.startTurnHeartbeat(
      sessionId,
      turn.id,
    );
    let firstSequence = replay?.firstSequence;
    let lastSequence = replay?.lastSequence;
    const persist = async (event: Parameters<ChatbotApplication["appendEvent"]>[0]) => {
      const saved = await this.appendEvent({ ...event, turnId: turn.id });
      firstSequence ??= saved.sequence;
      lastSequence = saved.sequence;
      await options.emit({ type: "event", event: saved });
      return saved;
    };

    try {
      validateTurnInput(input);
      if (!replay && input.message?.trim()) {
        await persist({
          sessionId,
          type: ChatEventType.UserMessage,
          content: input.message.trim(),
          occurredAt: this.now().toISOString(),
        });
      }
      if (!replay && input.answers?.length) {
        await validateAnswers(this.store, sessionId, input.answers);
        await persist({
          sessionId,
          type: ChatEventType.Answer,
          answers: structuredClone(input.answers),
          occurredAt: this.now().toISOString(),
        });
      }

      const history = await this.buildMessages(session, profile);
      const tools = await reusableTools(
        await profile.tools(session),
        replay ? await this.store.listEvents(sessionId, { limit: 200 }) : [],
        turn.id,
      );
      const result = await new InteractiveChatAgent(await profile.resolveModel()).runTurn<
        ChatQuestion[] | ChatbotArtifactDraft
      >({
        messages: history,
        tools,
        interrupts: [askUserInterrupt(), profile.artifactInterrupt],
        signal: options.signal,
        maxTurns: profile.budget.maxTurns,
        onEvent: async (event) => {
          if (event.type === "model") {
            await emitModelEvent(turn.id, event, options.emit);
            return;
          }
          await persist(toolEvent(sessionId, event));
        },
      });

      if (result.content.trim()) {
        await persist({
          sessionId,
          type: ChatEventType.AssistantMessage,
          content: result.content.trim(),
          occurredAt: this.now().toISOString(),
        });
      }
      if (result.outcome?.name === "ask_user") {
        const questions = result.outcome.value as ChatQuestion[];
        await persist({
          sessionId,
          type: ChatEventType.Question,
          question: { questions },
          occurredAt: this.now().toISOString(),
        });
      } else if (result.outcome?.name === profile.artifactInterrupt.name) {
        const draft = result.outcome.value as ChatbotArtifactDraft;
        if (draft.basedOnArtifactId) {
          await this.requireArtifact(sessionId, draft.basedOnArtifactId);
        }
        const artifacts = await this.store.listArtifacts(sessionId);
        const checksum = await fingerprint({
          profileId: profile.id,
          profileVersion: profile.version,
          kind: draft.kind,
          schemaVersion: draft.schemaVersion,
          payload: draft.payload,
        });
        const artifact = await this.store.createArtifact(
          proposedArtifact(
            {
              sessionId,
              kind: draft.kind,
              schemaVersion: draft.schemaVersion,
              checksum,
              payload: structuredClone(draft.payload),
              ...(draft.basedOnArtifactId ? { basedOnArtifactId: draft.basedOnArtifactId } : {}),
            },
            artifacts.length + 1,
            this.now().toISOString(),
          ),
        );
        session = await this.updateSession(await this.requireSession(sessionId), {
          currentArtifactId: artifact.id,
        });
        await persist({
          sessionId,
          type: ChatEventType.ArtifactProposed,
          artifactId: artifact.id,
          data: { ordinal: artifact.ordinal, kind: artifact.kind },
          occurredAt: this.now().toISOString(),
        });
        await options.emit({ type: "artifact", artifact });
      }

      await stopHeartbeat();
      stopHeartbeat = undefined;
      turn = await this.store.updateTurn({
        ...turn,
        status: "completed",
        firstSequence,
        lastSequence,
        updatedAt: this.now().toISOString(),
      });
      session = await this.updateSession(await this.requireSession(sessionId), {
        status: ChatSessionStatus.Active,
        activeTurnId: undefined,
      });
      await this.maybeCheckpoint(session, profile);
      await options.emit({ type: "completed", turn, session });
    } catch (error) {
      await stopHeartbeat?.();
      stopHeartbeat = undefined;
      const message = describe(error);
      const interrupted = options.signal.aborted;
      const event = await persist({
        sessionId,
        type: ChatEventType.TurnInterrupted,
        content: interrupted ? "本轮生成已停止" : message,
        occurredAt: this.now().toISOString(),
      });
      turn = await this.store.updateTurn({
        ...turn,
        status: interrupted ? "interrupted" : "failed",
        error: message,
        firstSequence,
        lastSequence: event.sequence,
        updatedAt: this.now().toISOString(),
      });
      await this.updateSession(await this.requireSession(sessionId), {
        status: ChatSessionStatus.Interrupted,
        activeTurnId: undefined,
      });
      await options.emit({ type: "error", turnId: turn.id, message });
    } finally {
      await stopHeartbeat?.();
      if (this.activeTurns.get(sessionId) === turn.id) this.activeTurns.delete(sessionId);
    }
  }

  async previewArtifact(
    sessionId: string,
    artifactId: string,
    contentPackageId: string,
    receiptSecret: string,
  ): Promise<ChatArtifact> {
    const session = await this.requireSession(sessionId);
    const artifact = await this.requireArtifact(sessionId, artifactId);
    const profile = this.requireProfile(session);
    const result = await profile.preview({ session, artifact, contentPackageId });
    const expiresAt = new Date(this.now().getTime() + 30 * 60_000).toISOString();
    const compilerVersion =
      typeof artifact.payload.compilerVersion === "string"
        ? artifact.payload.compilerVersion
        : undefined;
    const receipt = await signReceipt(
      {
        sessionId,
        artifactId,
        checksum: artifact.checksum,
        profileId: session.profileId,
        profileVersion: session.profileVersion,
        artifactSchemaVersion: artifact.schemaVersion,
        compilerVersion,
        contentPackageId,
        expiresAt,
      },
      receiptSecret,
    );
    const updated = await this.store.updateArtifact({
      ...artifact,
      status: ChatArtifactStatus.Previewed,
      preview: { contentPackageId, receipt, expiresAt, result },
      updatedAt: this.now().toISOString(),
    });
    await this.appendEvent({
      sessionId,
      type: ChatEventType.ArtifactPreviewed,
      artifactId,
      data: { contentPackageId, expiresAt },
      occurredAt: this.now().toISOString(),
    });
    return updated;
  }

  async confirmArtifact(
    sessionId: string,
    artifactId: string,
    input: {
      receipt: string;
      name: string;
      description?: string;
      templateId?: string;
      revision?: number;
    },
    receiptSecret: string,
  ): Promise<{ artifact: ChatArtifact; result: JsonObject }> {
    const session = await this.requireSession(sessionId);
    const artifact = await this.requireArtifact(sessionId, artifactId);
    if (artifact.confirmation) {
      const subject = artifact.confirmation.sessionSubject;
      const context = artifact.confirmation.sessionContext;
      if (
        (subject && JSON.stringify(subject) !== JSON.stringify(session.subject)) ||
        (context && JSON.stringify(context) !== JSON.stringify(session.context))
      ) {
        await this.updateSession(session, {
          ...(subject ? { subject } : {}),
          ...(context ? { context } : {}),
        });
      }
      return {
        artifact,
        result: {
          entityId: artifact.confirmation.entityId,
          entityVersionId: artifact.confirmation.entityVersionId,
        },
      };
    }
    if (!artifact.preview || artifact.preview.receipt !== input.receipt) {
      throw new Error("必须先完成当前候选的双预览");
    }
    const receipt = await verifyReceipt(input.receipt, receiptSecret);
    if (
      receipt.sessionId !== sessionId ||
      receipt.artifactId !== artifactId ||
      receipt.checksum !== artifact.checksum ||
      receipt.profileId !== session.profileId ||
      receipt.profileVersion !== session.profileVersion ||
      receipt.artifactSchemaVersion !== artifact.schemaVersion ||
      receipt.compilerVersion !==
        (typeof artifact.payload.compilerVersion === "string"
          ? artifact.payload.compilerVersion
          : undefined) ||
      receipt.contentPackageId !== artifact.preview.contentPackageId
    ) {
      throw new Error("预览回执与当前候选不匹配");
    }
    if (Date.parse(receipt.expiresAt) <= this.now().getTime()) throw new Error("预览回执已过期");
    const confirmed = await this.requireProfile(session).confirm({
      session,
      artifact,
      name: input.name,
      description: input.description,
      templateId: input.templateId,
      revision: input.revision,
    });
    const updated = await this.store.updateArtifact({
      ...artifact,
      status: ChatArtifactStatus.Confirmed,
      confirmation: {
        entityId: confirmed.entityId,
        entityVersionId: confirmed.entityVersionId,
        confirmedAt: this.now().toISOString(),
        ...(confirmed.session?.subject ? { sessionSubject: confirmed.session.subject } : {}),
        ...(confirmed.session?.context ? { sessionContext: confirmed.session.context } : {}),
      },
      updatedAt: this.now().toISOString(),
    });
    await this.appendEvent({
      sessionId,
      type: ChatEventType.ArtifactConfirmed,
      artifactId,
      data: confirmed.result,
      occurredAt: this.now().toISOString(),
    });
    await this.updateSession(await this.requireSession(sessionId), {
      status: ChatSessionStatus.Completed,
      currentArtifactId: artifactId,
      ...(confirmed.session?.subject ? { subject: confirmed.session.subject } : {}),
      ...(confirmed.session?.context ? { context: confirmed.session.context } : {}),
    });
    return { artifact: updated, result: confirmed.result };
  }

  private async buildMessages(
    session: ChatSession,
    profile: ChatbotProfile,
  ): Promise<ChatMessage[]> {
    const all = await this.store.listEvents(session.id, { limit: 200 });
    const checkpoint = await this.store.getCheckpoint(session.id);
    const recent = recentTurnEvents(
      checkpoint ? all.filter((item) => item.sequence > checkpoint.throughSequence) : all,
      8,
    );
    const messages: ChatMessage[] = [
      { role: "system", content: profile.systemPrompt(session) },
      {
        role: "user",
        content: `会话初始上下文：${JSON.stringify(session.context)}${checkpoint ? `\n较早对话摘要：${checkpoint.summary}\n结构化事实：${JSON.stringify(checkpoint.facts)}` : ""}`,
      },
    ];
    for (const event of recent) {
      const message = eventToMessage(event);
      if (message) messages.push(message);
    }
    return messages;
  }

  private async maybeCheckpoint(session: ChatSession, profile: ChatbotProfile): Promise<void> {
    const events = await this.store.listEvents(session.id, { limit: 200 });
    if (events.length < 120) return;
    const through = events.at(-40)?.sequence;
    if (!through) return;
    const source = events.filter((item) => item.sequence <= through);
    const artifacts = await this.store.listArtifacts(session.id);
    const reduced = profile.reduceContext
      ? await profile.reduceContext({
          session,
          events: source,
          artifacts,
          throughSequence: through,
        })
      : defaultContextReduction(source, artifacts);
    await this.store.saveCheckpoint({
      sessionId: session.id,
      throughSequence: through,
      summary: reduced.summary,
      facts: reduced.facts,
      createdAt: this.now().toISOString(),
    });
  }

  private async appendEvent(event: Omit<ChatEvent, "id" | "sequence">): Promise<ChatEvent> {
    const saved = await this.store.appendEvent(event);
    this.events.publish({ type: "chat.event", sessionId: saved.sessionId, data: saved });
    return saved;
  }

  private async requireSession(id: string): Promise<ChatSession> {
    const session = await this.store.getSession(id);
    if (!session) throw new Error("ChatBot 会话不存在");
    return session;
  }

  private async recoverOrphanedTurn(session: ChatSession): Promise<ChatSession> {
    const activeTurnId = session.activeTurnId;
    if (!activeTurnId || this.activeTurns.get(session.id) === activeTurnId) return session;
    const existing = this.orphanRecoveries.get(session.id);
    if (existing) return await existing;
    const recovery = (async () => {
      const current = await this.requireSession(session.id);
      const turnId = current.activeTurnId;
      if (!turnId || this.activeTurns.get(session.id) === turnId) return current;
      const turn = await this.store.getTurn(turnId);
      if (turn?.status === "running" && !isExpiredTurn(turn, this.now())) return current;
      const timestamp = this.now().toISOString();
      if (turn?.status === "running") {
        await this.store.updateTurn({
          ...turn,
          status: "interrupted",
          error: "服务中断，回复未完成",
          updatedAt: timestamp,
        });
        await this.appendEvent({
          sessionId: current.id,
          type: ChatEventType.TurnInterrupted,
          turnId,
          content: "上次回复因服务中断而停止，可以继续发送或重试",
          occurredAt: timestamp,
        });
      }
      return await this.updateSession(current, {
        status: ChatSessionStatus.Interrupted,
        activeTurnId: undefined,
      });
    })();
    this.orphanRecoveries.set(session.id, recovery);
    try {
      return await recovery;
    } finally {
      this.orphanRecoveries.delete(session.id);
    }
  }

  private startTurnHeartbeat(sessionId: string, turnId: string): () => Promise<void> {
    let stopped = false;
    let pending = Promise.resolve();
    const heartbeat = () => {
      pending = pending
        .then(async () => {
          if (stopped || this.activeTurns.get(sessionId) !== turnId) return;
          const turn = await this.store.getTurn(turnId);
          if (turn?.status !== "running") return;
          await this.store.updateTurn({ ...turn, updatedAt: this.now().toISOString() });
        })
        .catch(() => undefined);
    };
    const timer = setInterval(heartbeat, 10_000);
    return async () => {
      stopped = true;
      clearInterval(timer);
      await pending;
    };
  }

  private async requireArtifact(sessionId: string, artifactId: string): Promise<ChatArtifact> {
    const artifact = await this.store.getArtifact(artifactId);
    if (!artifact || artifact.sessionId !== sessionId) throw new Error("ChatBot 候选不存在");
    return artifact;
  }

  private requireProfile(session: ChatSession): ChatbotProfile {
    const profile = this.profiles.resolve(session.profileId, session.profileVersion);
    if (!profile) throw new Error("该会话使用的 ChatBot Profile 版本已不可用");
    return profile;
  }

  private async updateSession(
    session: ChatSession,
    changes: Partial<
      Pick<ChatSession, "status" | "currentArtifactId" | "activeTurnId" | "subject" | "context">
    >,
  ): Promise<ChatSession> {
    const next: ChatSession = {
      ...session,
      ...changes,
      revision: session.revision + 1,
      updatedAt: this.now().toISOString(),
    };
    if (changes.currentArtifactId === undefined && "currentArtifactId" in changes) {
      delete next.currentArtifactId;
    }
    if (changes.activeTurnId === undefined && "activeTurnId" in changes) delete next.activeTurnId;
    return await this.store.updateSession(next);
  }
}

function askUserInterrupt(): InteractiveChatInterrupt<ChatQuestion[]> {
  return {
    name: "ask_user",
    description:
      "需要用户决策或补充时调用。一次只能提出 1-3 个紧密相关的问题；结构化选项之外用户始终可以自由补充。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["questions"],
      properties: {
        questions: {
          type: "array",
          minItems: 1,
          maxItems: 3,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "prompt", "type"],
            properties: {
              id: { type: "string", minLength: 1, maxLength: 100 },
              prompt: { type: "string", minLength: 1, maxLength: 500 },
              description: { type: "string" },
              type: { enum: Object.values(ChatQuestionType) },
              options: {
                type: "array",
                maxItems: 12,
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["id", "label"],
                  properties: {
                    id: { type: "string", minLength: 1, maxLength: 100 },
                    label: { type: "string", minLength: 1, maxLength: 200 },
                    description: { type: "string", maxLength: 500 },
                    swatches: {
                      type: "array",
                      maxItems: 5,
                      items: { type: "string", minLength: 1, maxLength: 32 },
                    },
                  },
                },
              },
              minSelections: { type: "integer", minimum: 0 },
              maxSelections: { type: "integer", minimum: 1 },
            },
          },
        },
      },
    },
    parse: parseQuestions,
  };
}

function isExpiredTurn(turn: ChatTurnRecord, now: Date): boolean {
  const updatedAt = Date.parse(turn.updatedAt);
  return !Number.isFinite(updatedAt) || now.getTime() - updatedAt >= 45_000;
}

function parseQuestions(value: unknown): ChatQuestion[] {
  const raw = (value as { questions?: unknown })?.questions;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 3)
    throw new Error("ask_user 必须包含 1-3 个问题");
  const ids = new Set<string>();
  return raw.map((item) => {
    if (!item || typeof item !== "object") throw new Error("ask_user 问题格式无效");
    const input = item as Record<string, unknown>;
    const id = text(input.id, "问题 ID");
    if (ids.has(id)) throw new Error("ask_user 问题 ID 不能重复");
    ids.add(id);
    const type = text(input.type, "问题类型") as ChatQuestion["type"];
    if (!Object.values(ChatQuestionType).includes(type))
      throw new Error(`不支持的问题类型：${type}`);
    if (Array.isArray(input.options) && input.options.length > 12) {
      throw new Error("ask_user 每个问题最多包含 12 个选项");
    }
    const options = Array.isArray(input.options)
      ? input.options.map((option) => parseQuestionOption(option))
      : undefined;
    if (options && new Set(options.map((option) => option.id)).size !== options.length) {
      throw new Error("ask_user 选项 ID 不能重复");
    }
    if (
      (type === ChatQuestionType.SingleSelect || type === ChatQuestionType.MultiSelect) &&
      !options?.length
    ) {
      throw new Error("选择题必须提供选项");
    }
    if (
      Number.isInteger(input.minSelections) &&
      Number.isInteger(input.maxSelections) &&
      Number(input.minSelections) > Number(input.maxSelections)
    ) {
      throw new Error("ask_user 最少选择数不能大于最多选择数");
    }
    return {
      id,
      prompt: text(input.prompt, "问题"),
      type,
      ...(typeof input.description === "string" ? { description: input.description } : {}),
      ...(options ? { options } : {}),
      ...(Number.isInteger(input.minSelections)
        ? { minSelections: Number(input.minSelections) }
        : {}),
      ...(Number.isInteger(input.maxSelections)
        ? { maxSelections: Number(input.maxSelections) }
        : {}),
    };
  });
}

function parseQuestionOption(value: unknown) {
  if (!value || typeof value !== "object") throw new Error("ask_user 选项格式无效");
  const input = value as Record<string, unknown>;
  return {
    id: text(input.id, "选项 ID"),
    label: text(input.label, "选项名称"),
    ...(typeof input.description === "string" ? { description: input.description } : {}),
    ...(Array.isArray(input.swatches)
      ? {
          swatches: input.swatches
            .filter((item): item is string => typeof item === "string")
            .slice(0, 5),
        }
      : {}),
  };
}

async function validateAnswers(
  store: ChatStore,
  sessionId: string,
  answers: ChatQuestionAnswer[],
): Promise<void> {
  const events = await store.listEvents(sessionId, { limit: 100 });
  const latestQuestion = [...events].reverse().find((item) => item.type === ChatEventType.Question);
  if (!latestQuestion?.question) throw new Error("当前没有等待回答的问题");
  const alreadyAnswered = events.some(
    (item) => item.type === ChatEventType.Answer && item.sequence > latestQuestion.sequence,
  );
  if (alreadyAnswered) throw new Error("当前问题已经回答");
  const questions = new Map(latestQuestion.question.questions.map((item) => [item.id, item]));
  const answeredIds = new Set<string>();
  for (const answer of answers) {
    if (answeredIds.has(answer.questionId))
      throw new Error(`问题 ${answer.questionId} 不能重复回答`);
    answeredIds.add(answer.questionId);
    const question = questions.get(answer.questionId);
    if (!question) throw new Error(`问题不存在：${answer.questionId}`);
    if (answer.skipped) continue;
    const selected = [...new Set(answer.selectedOptionIds ?? [])];
    const allowed = new Set(question.options?.map((item) => item.id) ?? []);
    if (selected.some((id) => !allowed.has(id)))
      throw new Error(`问题 ${question.id} 包含无效选项`);
    if (selected.length !== (answer.selectedOptionIds?.length ?? 0)) {
      throw new Error(`问题 ${question.id} 不能重复选择同一选项`);
    }
    if (question.type === ChatQuestionType.SingleSelect && selected.length > 1) {
      throw new Error(`问题 ${question.id} 只能选择一项`);
    }
    if (question.type === ChatQuestionType.Text && !answer.text?.trim()) {
      throw new Error(`问题 ${question.id} 需要填写文本`);
    }
    if (question.type === ChatQuestionType.UrlList) {
      if (!answer.urls?.length) throw new Error(`问题 ${question.id} 需要填写 URL`);
      if (answer.urls.length > 10) throw new Error(`问题 ${question.id} 最多填写 10 个 URL`);
      for (const value of answer.urls) {
        try {
          new URL(value);
        } catch {
          throw new Error(`问题 ${question.id} 包含无效 URL`);
        }
      }
    }
    if (question.type === ChatQuestionType.Confirm && answer.confirmed === undefined) {
      throw new Error(`问题 ${question.id} 需要确认或拒绝`);
    }
    if (question.minSelections !== undefined && selected.length < question.minSelections) {
      throw new Error(`问题 ${question.id} 至少选择 ${question.minSelections} 项`);
    }
    if (question.maxSelections !== undefined && selected.length > question.maxSelections) {
      throw new Error(`问题 ${question.id} 最多选择 ${question.maxSelections} 项`);
    }
  }
}

function validateTurnInput(input: { message?: string; answers?: ChatQuestionAnswer[] }): void {
  if (!input.message?.trim() && !input.answers?.length) throw new Error("请输入消息或回答问题");
  if ((input.message?.length ?? 0) > 20_000) throw new Error("单条消息不能超过 20000 字符");
}

function toolEvent(
  sessionId: string,
  event: Exclude<InteractiveChatAgentEvent, { type: "model" }>,
): Omit<ChatEvent, "id" | "sequence" | "turnId"> {
  const base = {
    sessionId,
    occurredAt: new Date().toISOString(),
    tool: {
      callId: event.call.id,
      name: event.call.name,
      label: event.label,
      ...(event.input ? { input: event.input } : {}),
    },
  };
  if (event.type === "tool.started") return { ...base, type: ChatEventType.ToolStarted };
  if (event.type === "tool.completed") {
    return {
      ...base,
      type: ChatEventType.ToolCompleted,
      tool: { ...base.tool, observation: event.observation },
    };
  }
  return {
    ...base,
    type: ChatEventType.ToolFailed,
    tool: { ...base.tool, error: event.error },
  };
}

async function emitModelEvent(
  turnId: string,
  event: Extract<InteractiveChatAgentEvent, { type: "model" }>,
  emit: (event: ChatTurnStreamEvent) => void | Promise<void>,
): Promise<void> {
  const value = event.event;
  if (value.type === "response.started") {
    await emit({ type: "assistant.started", turnId, model: value.model });
  } else if (value.type === "response.delta") {
    await emit({
      type: "assistant.delta",
      turnId,
      delta: value.delta,
      accumulatedCharacters: value.accumulatedCharacters,
    });
  } else if (value.type === "response.tool_delta") {
    await emit({
      type: "tool.arguments_delta",
      turnId,
      callIndex: value.index,
      callId: value.id,
      name: value.name,
      delta: value.argumentsDelta,
      accumulatedArguments: value.accumulatedArguments,
    });
  }
}

function eventToMessage(event: ChatEvent): ChatMessage | null {
  if (event.type === ChatEventType.UserMessage && event.content)
    return { role: "user", content: event.content };
  if (event.type === ChatEventType.AssistantMessage && event.content) {
    return { role: "assistant", content: event.content };
  }
  if (event.type === ChatEventType.Question && event.question) {
    return {
      role: "assistant",
      content: `我向用户提出了问题：${JSON.stringify(event.question.questions)}`,
    };
  }
  if (event.type === ChatEventType.Answer && event.answers) {
    return { role: "user", content: `用户对结构化问题的回答：${JSON.stringify(event.answers)}` };
  }
  if (event.type === ChatEventType.ToolCompleted && event.tool) {
    return {
      role: "user",
      content: `此前工具 ${event.tool.name} 的安全观察：${JSON.stringify(event.tool.observation ?? null)}`,
    };
  }
  if (event.type === ChatEventType.ArtifactProposed && event.artifactId) {
    return { role: "user", content: `已生成候选 ${event.artifactId}，用户可以继续要求修订。` };
  }
  return null;
}

function defaultContextReduction(
  events: ChatEvent[],
  artifacts: ChatArtifact[],
): { summary: string; facts: JsonObject } {
  return {
    summary: events
      .filter((item) => item.content)
      .slice(-30)
      .map((item) => `${item.type}: ${item.content}`)
      .join("\n")
      .slice(-16_000),
    facts: {
      answers: events
        .filter((item) => item.type === ChatEventType.Answer)
        .flatMap((item) => item.answers ?? []) as unknown as JsonValue,
      artifacts: artifacts.map((item) => ({
        id: item.id,
        ordinal: item.ordinal,
        checksum: item.checksum,
        basedOnArtifactId: item.basedOnArtifactId ?? null,
      })),
    },
  };
}

function recentTurnEvents(events: ChatEvent[], maximumTurns: number): ChatEvent[] {
  const turnIds: string[] = [];
  for (const event of [...events].reverse()) {
    if (event.turnId && !turnIds.includes(event.turnId)) turnIds.push(event.turnId);
    if (turnIds.length === maximumTurns) break;
  }
  if (!turnIds.length) return events.slice(-40);
  const selected = new Set(turnIds);
  const firstSequence = Math.min(
    ...events
      .filter((event) => event.turnId && selected.has(event.turnId))
      .map((event) => event.sequence),
  );
  return events.filter((event) => event.sequence >= firstSequence);
}

async function signReceipt(payload: ReceiptPayload, secret: string): Promise<string> {
  const encoded = base64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`chat-preview.v1.${encoded}`)),
  );
  return `${encoded}.${base64Url(signature)}`;
}

async function verifyReceipt(receipt: string, secret: string): Promise<ReceiptPayload> {
  const [encoded, signature] = receipt.split(".");
  if (!encoded || !signature) throw new Error("预览回执格式无效");
  const expected = await signReceipt(
    JSON.parse(new TextDecoder().decode(fromBase64Url(encoded))) as ReceiptPayload,
    secret,
  );
  if (expected !== receipt) throw new Error("预览回执签名无效");
  return JSON.parse(new TextDecoder().decode(fromBase64Url(encoded))) as ReceiptPayload;
}

interface ReceiptPayload {
  sessionId: string;
  artifactId: string;
  checksum: string;
  profileId: string;
  profileVersion: string;
  artifactSchemaVersion: string;
  compilerVersion?: string;
  contentPackageId: string;
  expiresAt: string;
}

async function reusableTools(
  tools: InteractiveChatTool[],
  events: ChatEvent[],
  turnId: string,
): Promise<InteractiveChatTool[]> {
  const completed = new Map<string, JsonValue>();
  for (const event of events) {
    if (
      event.turnId !== turnId ||
      event.type !== ChatEventType.ToolCompleted ||
      !event.tool?.name ||
      !event.tool.input ||
      event.tool.observation === undefined
    ) {
      continue;
    }
    completed.set(
      await fingerprint({ name: event.tool.name, input: event.tool.input }),
      structuredClone(event.tool.observation),
    );
  }
  return tools.map((tool) => ({
    ...tool,
    async execute(input, context) {
      const previous = completed.get(await fingerprint({ name: tool.name, input }));
      return previous === undefined
        ? await tool.execute(input, context)
        : structuredClone(previous);
    },
  }));
}

function base64Url(value: Uint8Array): string {
  let binary = "";
  value.forEach((byte) => (binary += String.fromCharCode(byte)));
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function profileKey(id: string, version: string): string {
  return `${id}@${version}`;
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label}不能为空`);
  return value.trim();
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error) || "未知错误";
  } catch {
    return "未知错误";
  }
}
