import type {
  InteractiveChatAgentEvent,
  InteractiveChatInterrupt,
  InteractiveChatTool,
} from "#agent";
import type { ChatMessage } from "#connectors";
import {
  CHATBOT_PROTOCOL_VERSION,
  ChatEventType,
  ChatQuestionType,
  ChatTurnErrorCode,
  type ChatArtifact,
  type ChatEvent,
  type ChatQuestion,
  type ChatQuestionAnswer,
  type ChatSession,
  type ChatTurnRecord,
  type ChatTurnStreamEvent,
  type JsonObject,
  type JsonValue,
  type NewChatEvent,
} from "@trendpublish/contracts";
import { fingerprint } from "#runtime";
import type { ChatStore } from "./chatbot-store.ts";

export function previewHistory(artifact: ChatArtifact): NonNullable<ChatArtifact["previews"]> {
  const previews = artifact.previews ?? [];
  if (!artifact.preview || previews.some((item) => item.receipt === artifact.preview?.receipt)) {
    return previews;
  }
  return [...previews, artifact.preview];
}

export function askUserInterrupt(): InteractiveChatInterrupt<ChatQuestion[]> {
  return {
    name: "ask_user",
    label: "向用户提问",
    category: "interaction",
    description:
      "需要用户决策或补充时必须在当前轮实际调用，不能只用文字宣布稍后提问。一次提出 1-3 个紧密相关的问题；调用成功即等待用户回答，结构化选项之外用户仍可自由补充。",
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

export function isExpiredTurn(turn: ChatTurnRecord, now: Date): boolean {
  const updatedAt = Date.parse(turn.heartbeatAt);
  return !Number.isFinite(updatedAt) || now.getTime() - updatedAt >= 45_000;
}

export async function validateAnswers(
  store: ChatStore,
  sessionId: string,
  answers: ChatQuestionAnswer[],
): Promise<void> {
  const events = await store.listEvents(sessionId, { limit: 100 });
  const latestQuestion = [...events].reverse().find((item) => item.type === ChatEventType.Question);
  if (!latestQuestion?.question) throw new Error("当前没有等待回答的问题");
  const alreadyAnswered = events.some(
    (item) =>
      item.sequence > latestQuestion.sequence &&
      (item.type === ChatEventType.Answer || item.type === ChatEventType.UserMessage),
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

export function validateTurnInput(input: {
  message?: string;
  answers?: ChatQuestionAnswer[];
}): void {
  if (!input.message?.trim() && !input.answers?.length) throw new Error("请输入消息或回答问题");
  if ((input.message?.length ?? 0) > 20_000) throw new Error("单条消息不能超过 20000 字符");
}

export async function toolEvent(
  sessionId: string,
  event: Extract<InteractiveChatAgentEvent, { type: `tool.${string}` }>,
): Promise<NewChatEvent> {
  const inputFingerprint = await fingerprint({
    name: event.call.name,
    input: event.input ?? { rawArguments: event.call.arguments },
  });
  const base = {
    sessionId,
    occurredAt: new Date().toISOString(),
    tool: {
      callId: event.call.id,
      name: event.call.name,
      label: event.label,
      category: event.category,
      inputFingerprint,
      ...(event.inputSummary === undefined ? {} : { inputSummary: event.inputSummary }),
    },
  };
  if (event.type === "tool.started") {
    return { ...base, type: ChatEventType.ToolStarted } as NewChatEvent;
  }
  if (event.type === "tool.completed") {
    return {
      ...base,
      type: ChatEventType.ToolCompleted,
      tool: { ...base.tool, observation: event.observation },
    } as NewChatEvent;
  }
  return {
    ...base,
    type: ChatEventType.ToolFailed,
    tool: { ...base.tool, error: event.error },
  } as NewChatEvent;
}

export async function emitModelEvent(
  turnId: string,
  event: Extract<InteractiveChatAgentEvent, { type: "model" }>,
  emit: (event: ChatTurnStreamEvent) => void | Promise<void>,
): Promise<void> {
  const value = event.event;
  const modelCallId = `${turnId}:model:${event.turn}`;
  if (value.type === "response.started") {
    await emit({
      type: "model.started",
      turnId,
      modelCallId,
      round: event.turn,
      model: value.model,
    });
  } else if (value.type === "response.delta") {
    await emit({
      type: "model.delta",
      turnId,
      modelCallId,
      round: event.turn,
      delta: value.delta,
      accumulatedCharacters: value.accumulatedCharacters,
    });
  } else if (value.type === "response.tool_delta") {
    await emit({
      type: "tool_call.delta",
      turnId,
      modelCallId,
      round: event.turn,
      callIndex: value.index,
      callId: value.id,
      name: value.name,
      delta: value.argumentsDelta,
      accumulatedArguments: value.accumulatedArguments,
    });
  } else if (value.type === "response.completed") {
    await emit({
      type: "model.completed",
      turnId,
      modelCallId,
      round: event.turn,
      model: value.model,
      finishReason: value.finishReason,
      usage: value.usage,
      accumulatedCharacters: value.accumulatedCharacters,
    });
  }
}

export function eventToMessage(event: ChatEvent): ChatMessage | null {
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

export function defaultContextReduction(
  events: ChatEvent[],
  artifacts: ChatArtifact[],
  prior?: { summary: string; facts: JsonObject } | null,
): { summary: string; facts: JsonObject } {
  const recentSummary = events
    .filter((item) => item.content)
    .slice(-30)
    .map((item) => `${item.type}: ${item.content}`)
    .join("\n");
  // 累积上次检查点摘要，避免窗口滑动后早期对话被覆盖丢失。
  const summary = (prior?.summary ? `${prior.summary}\n${recentSummary}` : recentSummary).slice(
    -16_000,
  );
  const priorAnswers = Array.isArray(prior?.facts?.answers) ? prior.facts.answers : [];
  const newAnswers = events
    .filter((item) => item.type === ChatEventType.Answer)
    .flatMap((item) => item.answers ?? []) as unknown as JsonValue[];
  return {
    summary,
    facts: {
      answers: [...priorAnswers, ...newAnswers] as unknown as JsonValue,
      artifacts: artifacts.map((item) => ({
        id: item.id,
        ordinal: item.ordinal,
        checksum: item.checksum,
        basedOnArtifactId: item.basedOnArtifactId ?? null,
      })),
    },
  };
}

export function recentTurnEvents(events: ChatEvent[], maximumTurns: number): ChatEvent[] {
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

export async function reusableTools(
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
      !event.tool.inputFingerprint ||
      event.tool.observation === undefined
    ) {
      continue;
    }
    completed.set(event.tool.inputFingerprint, structuredClone(event.tool.observation));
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

export function profileKey(id: string, version: string): string {
  return `${id}@${version}`;
}

export function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error) || "未知错误";
  } catch {
    return "未知错误";
  }
}

export function chatError(code: ChatTurnErrorCode, message: string, retryable: boolean): Error {
  return Object.assign(new Error(message), { code, retryable });
}

export function turnError(
  error: unknown,
  fallbackCode: ChatTurnErrorCode,
  fallbackMessage: string,
): { code: ChatTurnErrorCode; message: string; retryable: boolean } {
  const candidate = error as { code?: unknown; message?: unknown; retryable?: unknown } | undefined;
  const code = Object.values(ChatTurnErrorCode).includes(candidate?.code as ChatTurnErrorCode)
    ? (candidate!.code as ChatTurnErrorCode)
    : fallbackCode;
  return {
    code,
    message: typeof candidate?.message === "string" ? candidate.message : fallbackMessage,
    retryable: typeof candidate?.retryable === "boolean" ? candidate.retryable : true,
  };
}

export function nextSession(
  session: ChatSession,
  changes: Pick<Partial<ChatSession>, "activeTurnId">,
  timestamp: string,
): ChatSession {
  const next: ChatSession = {
    ...session,
    ...changes,
    protocolVersion: CHATBOT_PROTOCOL_VERSION,
    revision: session.revision + 1,
    updatedAt: timestamp,
  };
  if (changes.activeTurnId === undefined && "activeTurnId" in changes) delete next.activeTurnId;
  return next;
}

function parseQuestions(value: unknown): ChatQuestion[] {
  const raw = (value as { questions?: unknown })?.questions;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 3)
    throw new Error("ask_user 必须包含 1-3 个问题");
  const ids = new Set<string>();
  return raw.map((item) => {
    if (!item || typeof item !== "object") throw new Error("ask_user 问题格式无效");
    const input = item as Record<string, unknown>;
    const id = requireText(input.id, "问题 ID");
    if (ids.has(id)) throw new Error("ask_user 问题 ID 不能重复");
    ids.add(id);
    const type = requireText(input.type, "问题类型") as ChatQuestion["type"];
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
      prompt: requireText(input.prompt, "问题"),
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
    id: requireText(input.id, "选项 ID"),
    label: requireText(input.label, "选项名称"),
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

function requireText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label}不能为空`);
  return value.trim();
}
