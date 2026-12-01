import { InteractiveChatAgent } from "#agent";
import type { ChatMessage } from "#connectors";
import {
  CHATBOT_PROTOCOL_VERSION,
  ChatArtifactStatus,
  ChatEventType,
  ChatSessionStatus,
  ChatTurnErrorCode,
  ChatTurnStatus,
  type ChatArtifact,
  type ChatArtifactPreviewProgress,
  type ChatEvent,
  type ChatQuestion,
  type ChatQuestionAnswer,
  type ChatSession,
  type ChatTurnRecord,
  type ChatTurnStreamEvent,
  type ChatbotProfileCatalog,
  type JsonObject,
  type NewChatEvent,
} from "@trendpublish/contracts";
import { fingerprint, type RuntimeEventSource } from "#runtime";
import { proposedArtifact, type ChatSessionFilter, type ChatStore } from "./chatbot-store.ts";
import { signReceipt, verifyReceipt } from "./receipt.ts";
import {
  askUserInterrupt,
  chatError,
  defaultContextReduction,
  describe,
  emitModelEvent,
  eventToMessage,
  isExpiredTurn,
  nextSession,
  previewHistory,
  recentTurnEvents,
  reusableTools,
  toolEvent,
  turnError,
  validateAnswers,
  validateTurnInput,
} from "./turn-protocol.ts";
import {
  ChatbotProfileRegistry,
  type ChatbotArtifactDraft,
  type ChatbotProfile,
} from "./chatbot-profile.ts";

export {
  ChatbotProfileRegistry,
  type ChatbotArtifactDraft,
  type ChatbotToolContext,
  type ChatbotProfile,
} from "./chatbot-profile.ts";

export class ChatbotApplication {
  private readonly activeTurns = new Map<string, string>();
  private readonly activeTurnControllers = new Map<
    string,
    { turnId: string; controller: AbortController }
  >();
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
      protocolVersion: CHATBOT_PROTOCOL_VERSION,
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
      protocolVersion: CHATBOT_PROTOCOL_VERSION,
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
    if (session.activeTurnId) throw new Error("生成中的会话不能删除");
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

  stopTurn(sessionId: string, turnId: string): boolean {
    const active = this.activeTurnControllers.get(sessionId);
    if (!active || active.turnId !== turnId || active.controller.signal.aborted) return false;
    active.controller.abort(chatError(ChatTurnErrorCode.ClientCancelled, "用户已停止生成", true));
    return true;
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
    if (replay?.status === ChatTurnStatus.Completed) {
      const events = await this.store.listEvents(sessionId, {
        afterSequence: Math.max(0, (replay.firstSequence ?? 1) - 1),
        limit: 200,
      });
      for (const event of events.filter(
        (item) => item.sequence <= (replay.lastSequence ?? Infinity),
      )) {
        await options.emit({ type: "persistent.event", event });
      }
      await options.emit({ type: "turn.snapshot", turn: replay, session });
      return;
    }
    if (this.activeTurns.has(sessionId) || session.activeTurnId) {
      throw chatError(ChatTurnErrorCode.TurnConflict, "该会话已有正在生成的回复", true);
    }

    const timestamp = this.now().toISOString();
    let turn: ChatTurnRecord = replay
      ? {
          ...replay,
          protocolVersion: CHATBOT_PROTOCOL_VERSION,
          status: ChatTurnStatus.Running,
          error: undefined,
          outcome: undefined,
          heartbeatAt: timestamp,
          startedAt: timestamp,
          finishedAt: undefined,
          updatedAt: timestamp,
        }
      : {
          protocolVersion: CHATBOT_PROTOCOL_VERSION,
          id: `chat-turn-${crypto.randomUUID()}`,
          sessionId,
          clientTurnId: input.clientTurnId,
          status: ChatTurnStatus.Running,
          heartbeatAt: timestamp,
          startedAt: timestamp,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
    const execution = new AbortController();
    const interruptConnection = () => {
      if (!execution.signal.aborted) {
        execution.abort(chatError(ChatTurnErrorCode.ConnectionInterrupted, "连接已中断", true));
      }
    };
    if (options.signal.aborted) interruptConnection();
    else options.signal.addEventListener("abort", interruptConnection, { once: true });
    this.activeTurns.set(sessionId, turn.id);
    this.activeTurnControllers.set(sessionId, { turnId: turn.id, controller: execution });
    try {
      const started = await this.store.startTurn(
        nextSession(session, { activeTurnId: turn.id }, timestamp),
        turn,
        {
          sessionId,
          turnId: turn.id,
          type: ChatEventType.TurnStarted,
          turn: { status: ChatTurnStatus.Running },
          occurredAt: timestamp,
        },
      );
      session = started.session;
      turn = started.turn;
      this.publishEvent(started.event);
      await options.emit({ type: "persistent.event", event: started.event });
    } catch (error) {
      options.signal.removeEventListener("abort", interruptConnection);
      const activeController = this.activeTurnControllers.get(sessionId);
      if (activeController?.turnId === turn.id) this.activeTurnControllers.delete(sessionId);
      this.activeTurns.delete(sessionId);
      throw error;
    }
    let stopHeartbeat: (() => Promise<void>) | undefined = this.startTurnHeartbeat(
      sessionId,
      turn.id,
    );
    let outcome: ChatTurnRecord["outcome"] = { kind: "message" };
    let assistantMessageCount = 0;
    const persist = async (event: Parameters<ChatbotApplication["appendEvent"]>[0]) => {
      const saved = await this.appendEvent({ ...event, turnId: turn.id });
      turn = {
        ...turn,
        firstSequence: turn.firstSequence ?? saved.sequence,
        lastSequence: saved.sequence,
      };
      await options.emit({ type: "persistent.event", event: saved });
      return saved;
    };

    try {
      validateTurnInput(input);
      if (!replay && input.answers?.length) {
        await validateAnswers(this.store, sessionId, input.answers);
      }
      if (!replay && input.message?.trim()) {
        await persist({
          sessionId,
          type: ChatEventType.UserMessage,
          content: input.message.trim(),
          occurredAt: this.now().toISOString(),
        });
      }
      if (!replay && input.answers?.length) {
        await persist({
          sessionId,
          type: ChatEventType.Answer,
          answers: structuredClone(input.answers),
          occurredAt: this.now().toISOString(),
        });
      }

      const history = await this.buildMessages(session, profile);
      const tools = await reusableTools(
        await profile.tools(session, {
          getArtifact: async (id) => {
            const artifact = await this.store.getArtifact(id);
            return artifact?.sessionId === session.id ? artifact : null;
          },
        }),
        replay ? await this.store.listEvents(sessionId, { limit: 200 }) : [],
        turn.id,
      );
      const result = await new InteractiveChatAgent(await profile.resolveModel()).runTurn<
        ChatQuestion[] | ChatbotArtifactDraft
      >({
        messages: history,
        tools,
        interrupts: [askUserInterrupt(), profile.artifactInterrupt],
        signal: execution.signal,
        maxTurns: profile.budget.maxTurns,
        onEvent: async (event) => {
          if (event.type === "model") {
            await emitModelEvent(turn.id, event, options.emit);
            return;
          }
          if (event.type === "message.completed") {
            if (event.content.trim()) {
              await persist({
                sessionId,
                type: ChatEventType.AssistantMessage,
                content: event.content.trim(),
                occurredAt: this.now().toISOString(),
              });
              assistantMessageCount += 1;
            }
            return;
          }
          await persist(await toolEvent(sessionId, event));
        },
      });

      if (!assistantMessageCount && result.content.trim()) {
        await persist({
          sessionId,
          type: ChatEventType.AssistantMessage,
          content: result.content.trim(),
          occurredAt: this.now().toISOString(),
        });
      }
      if (result.outcome?.name === "ask_user") {
        const questions = result.outcome.value as ChatQuestion[];
        const questionEvent = await persist({
          sessionId,
          type: ChatEventType.Question,
          question: { questions },
          occurredAt: this.now().toISOString(),
        });
        outcome = { kind: "question", questionEventId: questionEvent.id };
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
          // 修订链参与指纹：相同 payload 但不同父候选必须是不同候选，避免按 checksum 误去重。
          basedOnArtifactId: draft.basedOnArtifactId ?? null,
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
        outcome = { kind: "artifact", artifactId: artifact.id };
        await options.emit({ type: "artifact.snapshot", artifact });
      }

      await stopHeartbeat();
      stopHeartbeat = undefined;
      const finishedAt = this.now().toISOString();
      const currentSession = await this.requireSession(sessionId);
      const completedTurn: ChatTurnRecord = {
        ...turn,
        status: ChatTurnStatus.Completed,
        outcome,
        heartbeatAt: finishedAt,
        finishedAt,
        updatedAt: finishedAt,
      };
      const settled = await this.store.settleTurn(
        nextSession(currentSession, { activeTurnId: undefined }, finishedAt),
        completedTurn,
        {
          sessionId,
          turnId: turn.id,
          type: ChatEventType.TurnCompleted,
          turn: { status: ChatTurnStatus.Completed, outcome },
          occurredAt: finishedAt,
        },
      );
      session = settled.session;
      turn = settled.turn;
      this.publishEvent(settled.event);
      await options.emit({ type: "persistent.event", event: settled.event });
      await this.maybeCheckpoint(session, profile);
      await options.emit({ type: "turn.snapshot", turn, session });
    } catch (error) {
      await stopHeartbeat?.();
      stopHeartbeat = undefined;
      const message = describe(error);
      const interruption = execution.signal.aborted
        ? turnError(execution.signal.reason, ChatTurnErrorCode.ConnectionInterrupted, message)
        : undefined;
      const structuredError =
        interruption ??
        ({ code: ChatTurnErrorCode.ExecutionFailed, message, retryable: true } as const);
      const interrupted = Boolean(interruption);
      const finishedAt = this.now().toISOString();
      const failedTurn: ChatTurnRecord = {
        ...turn,
        status: interrupted ? ChatTurnStatus.Interrupted : ChatTurnStatus.Failed,
        error: structuredError,
        heartbeatAt: finishedAt,
        finishedAt,
        updatedAt: finishedAt,
      };
      const currentSession = await this.requireSession(sessionId);
      const settled = await this.store.settleTurn(
        nextSession(currentSession, { activeTurnId: undefined }, finishedAt),
        failedTurn,
        {
          sessionId,
          turnId: turn.id,
          type: interrupted ? ChatEventType.TurnInterrupted : ChatEventType.TurnFailed,
          turn: { status: failedTurn.status, error: structuredError },
          occurredAt: finishedAt,
        },
      );
      this.publishEvent(settled.event);
      await options.emit({ type: "persistent.event", event: settled.event });
      await options.emit({ type: "stream.error", turnId: turn.id, error: structuredError });
    } finally {
      await stopHeartbeat?.();
      options.signal.removeEventListener("abort", interruptConnection);
      const activeController = this.activeTurnControllers.get(sessionId);
      if (activeController?.turnId === turn.id) this.activeTurnControllers.delete(sessionId);
      if (this.activeTurns.get(sessionId) === turn.id) this.activeTurns.delete(sessionId);
    }
  }

  async previewArtifact(
    sessionId: string,
    artifactId: string,
    contentPackageId: string,
    receiptSecret: string,
    options: {
      signal?: AbortSignal;
      onProgress?(progress: ChatArtifactPreviewProgress): void;
    } = {},
  ): Promise<ChatArtifact> {
    const session = await this.requireSession(sessionId);
    const artifact = await this.requireArtifact(sessionId, artifactId);
    const profile = this.requireProfile(session);
    const result = await profile.preview({
      session,
      artifact,
      contentPackageId,
      ...options,
    });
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
    const createdAt = this.now().toISOString();
    const preview = {
      id: `chat-preview-${crypto.randomUUID()}`,
      contentPackageId,
      receipt,
      expiresAt,
      result,
      createdAt,
    };
    // 原子追加，避免并发预览的读-改-写丢失回执；已确认候选状态不会被降级。
    const updated = await this.store.appendArtifactPreview(
      sessionId,
      artifactId,
      preview,
      createdAt,
    );
    if (!previewHistory(updated).some((item) => item.receipt === receipt)) {
      throw new Error("模板预览结果未能持久化，请重新生成");
    }
    await this.appendEvent({
      sessionId,
      type: ChatEventType.ArtifactPreviewed,
      artifactId,
      data: { previewId: preview.id, contentPackageId, expiresAt },
      occurredAt: createdAt,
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
    const preview = previewHistory(artifact).find((item) => item.receipt === input.receipt);
    if (!preview) {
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
      receipt.contentPackageId !== preview.contentPackageId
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
    const prior = await this.store.getCheckpoint(session.id);
    if (prior && through <= prior.throughSequence) return;
    // 只归约上次检查点之后的新事件；更早内容由 prior 摘要累积承载，避免覆盖丢失。
    const source = events.filter(
      (item) => item.sequence <= through && (!prior || item.sequence > prior.throughSequence),
    );
    const artifacts = await this.store.listArtifacts(session.id);
    const reduced = profile.reduceContext
      ? await profile.reduceContext({
          session,
          events: source,
          artifacts,
          throughSequence: through,
          prior,
        })
      : defaultContextReduction(source, artifacts, prior);
    await this.store.saveCheckpoint({
      sessionId: session.id,
      throughSequence: through,
      summary: reduced.summary,
      facts: reduced.facts,
      createdAt: this.now().toISOString(),
    });
  }

  private async appendEvent(event: NewChatEvent): Promise<ChatEvent> {
    const saved = await this.store.appendEvent(event);
    this.publishEvent(saved);
    return saved;
  }

  private publishEvent(event: ChatEvent): void {
    this.events.publish({ type: "chat.event", sessionId: event.sessionId, data: event });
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
      if (turn?.status === ChatTurnStatus.Running && !isExpiredTurn(turn, this.now()))
        return current;
      const timestamp = this.now().toISOString();
      if (turn?.status === ChatTurnStatus.Running) {
        const error = {
          code: ChatTurnErrorCode.RuntimeRestarted,
          message: "服务中断，回复未完成",
          retryable: true,
        };
        const settled = await this.store.settleTurn(
          nextSession(current, { activeTurnId: undefined }, timestamp),
          {
            ...turn,
            status: ChatTurnStatus.Interrupted,
            error,
            heartbeatAt: timestamp,
            finishedAt: timestamp,
            updatedAt: timestamp,
          },
          {
            sessionId: current.id,
            type: ChatEventType.TurnInterrupted,
            turnId,
            turn: { status: ChatTurnStatus.Interrupted, error },
            occurredAt: timestamp,
          },
        );
        this.publishEvent(settled.event);
        return settled.session;
      }
      return await this.updateSession(current, { activeTurnId: undefined });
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
          if (turn?.status !== ChatTurnStatus.Running) return;
          const heartbeatAt = this.now().toISOString();
          await this.store.updateTurn({ ...turn, heartbeatAt, updatedAt: heartbeatAt });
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
