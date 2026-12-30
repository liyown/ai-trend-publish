import type { ChatClient, ChatMessage, ChatToolCall, ChatToolDefinition } from "#connectors";
import type { JsonObject, JsonValue } from "@trendpublish/contracts";
import {
  describeUnknown,
  fingerprint,
  TaskBusyError,
  TaskEffect,
  TaskFingerprintConflictError,
  TaskNeedsAttentionError,
  type TaskContext,
} from "#runtime";
import { completeWithRetry, type ModelRetryOptions } from "./model-retry.ts";
import { defaultMetrics, METRIC_NAMES } from "#shared/observability";

export interface AgentToolContext {
  signal: AbortSignal;
  task: TaskContext;
}

export interface AgentToolFailure {
  message: string;
  hint?: string;
  nextAction?: string;
}

/** Optional structured error tools can throw to give the model actionable recovery guidance. */
export class AgentToolError extends Error {
  readonly hint?: string;
  readonly nextAction?: string;
  readonly retryable?: boolean;

  constructor(
    message: string,
    options: {
      hint?: string;
      nextAction?: string;
      retryable?: boolean;
      cause?: unknown;
    } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "AgentToolError";
    this.hint = options.hint;
    this.nextAction = options.nextAction;
    this.retryable = options.retryable;
  }
}

export interface AgentTool {
  name: string;
  description: string;
  inputSchema: JsonObject;
  version: string;
  effect?: TaskEffect;
  execute(input: JsonObject, context: AgentToolContext): Promise<JsonValue>;
  /** Rehydrates process-local indexes from both fresh and replayed durable tool results. */
  observe?(result: JsonValue): void | Promise<void>;
  /** Keeps durable output rich while limiting what is sent back into the model context. */
  observation?(result: JsonValue): JsonValue;
  /** Classifies a returned value as a recoverable tool failure with actionable guidance. */
  failureOf?(result: JsonValue): AgentToolFailure | undefined;
}

export interface AgentTerminal<T> {
  name: string;
  description: string;
  inputSchema: JsonObject;
  parse(input: JsonObject): T | Promise<T>;
  repair?: {
    name: string;
    description: string;
    inputSchema: JsonObject;
    apply(candidate: JsonObject, patch: JsonObject): JsonObject | Promise<JsonObject>;
  };
}

export interface ReactAgentBudget {
  maxTurns?: number;
}

export interface RunReactAgentInput<T> {
  system: string;
  user: string;
  tools: AgentTool[];
  terminal: AgentTerminal<T>;
  task: TaskContext;
  budget?: ReactAgentBudget;
}

export class ReactAgentFinalizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReactAgentFinalizationError";
  }
}

const DEFAULT_CONTEXT_WINDOW_TARGET_TOKENS = 64_000;
const MIN_CONTEXT_WINDOW_TARGET_TOKENS = 4_000;
const CONTEXT_WINDOW_UTILIZATION = 0.75;
/** Hard cap for a single tool observation sent back into the model context. Durable output is untouched. */
const MAX_OBSERVATION_CHARS = 24_000;
const OMITTED_TOOL_DIGEST_MAX_ENTRIES = 12;
const OMITTED_TOOL_ARGUMENT_PREVIEW_CHARS = 160;

/** A durable native-tool-calling loop. It stores public actions and observations, never hidden reasoning. */
export class ReactAgent {
  constructor(
    private readonly model: ChatClient,
    private readonly retryOptions?: ModelRetryOptions,
  ) {}

  async run<T>(input: RunReactAgentInput<T>): Promise<T> {
    const maxTurns = bounded(input.budget?.maxTurns, 24, 1, 100);
    const toolsByName = new Map(input.tools.map((tool) => [tool.name, tool]));
    if (toolsByName.size !== input.tools.length) throw new Error("Agent 工具名称不能重复");
    if (toolsByName.has(input.terminal.name)) throw new Error("终止工具不能与普通工具重名");
    if (
      input.terminal.repair &&
      (toolsByName.has(input.terminal.repair.name) ||
        input.terminal.repair.name === input.terminal.name)
    ) {
      throw new Error("修复工具不能与普通工具或终止工具重名");
    }
    for (const name of [
      ...toolsByName.keys(),
      input.terminal.name,
      ...(input.terminal.repair ? [input.terminal.repair.name] : []),
    ])
      assertToolName(name);

    const definitions: ChatToolDefinition[] = [
      ...input.tools.map(toolDefinition),
      {
        name: input.terminal.name,
        description: input.terminal.description,
        inputSchema: input.terminal.inputSchema,
      },
      ...(input.terminal.repair
        ? [
            {
              name: input.terminal.repair.name,
              description: input.terminal.repair.description,
              inputSchema: input.terminal.repair.inputSchema,
            },
          ]
        : []),
    ];
    const messages: ChatMessage[] = [
      { role: "system", content: input.system },
      { role: "user", content: input.user },
    ];
    let terminalCandidate: JsonObject | undefined;
    let finalizationFailure: string | undefined;
    let lastFailure: string | undefined;
    const failedToolCalls = new Map<
      string,
      { count: number; payload: JsonObject; retryable: boolean }
    >();
    const contextTargetTokens = contextWindowTargetTokens(
      this.model.capabilities?.contextWindowTokens,
    );

    for (let turn = 1; turn <= maxTurns; turn += 1) {
      const finalTurn = turn === maxTurns;
      const finalToolName =
        terminalCandidate && input.terminal.repair
          ? input.terminal.repair.name
          : input.terminal.name;
      const remainingTurns = maxTurns - turn;
      if (finalTurn) {
        messages.push({
          role: "user",
          content: `这是最后一个允许轮次。停止继续研究，不要调用普通工具；现在必须调用 ${finalToolName} 提交当前最佳结构化结果。`,
        });
      } else if (remainingTurns === 2) {
        messages.push({
          role: "user",
          content: `只剩最后 ${remainingTurns} 轮。停止扩展研究，先整理已有材料，尽快调用 ${finalToolName} 提交结构化结果；剩余轮次只用于修补校验错误。`,
        });
      }
      const availableDefinitions = finalTurn
        ? definitions.filter((definition) => definition.name === finalToolName)
        : terminalCandidate && input.terminal.repair
          ? definitions.filter((definition) => definition.name !== input.terminal.name)
          : definitions;
      const modelMessages = fitContext(messages, contextTargetTokens, availableDefinitions);
      const output = await input.task.run(
        {
          id: `agent/turn/${turn}`,
          // Model turns are read-only; checkpointing them lets a resumed run replay completed
          // turns and retry only the failed one instead of re-calling (and re-paying for) every
          // turn from the beginning.
          version: "2",
          input: {
            messages: modelMessages,
            tools: availableDefinitions,
            toolChoice: finalTurn ? finalToolName : "auto",
          },
          // Final-turn failures must be retryable on resume; never cache a failed finalization.
          ...(finalTurn ? { transient: true } : {}),
        },
        async (signal, task) => {
          const output = await completeWithToolChoiceFallback(
            this.model,
            {
              messages: structuredClone(modelMessages),
              tools: availableDefinitions,
            },
            {
              signal,
              traceId: task.jobId,
              taskId: task.taskId,
              onEvent: (event) => {
                if (event.type === "response.started") {
                  task.emit("agent.response.started", { turn, model: event.model });
                } else if (event.type === "response.completed") {
                  task.emit("agent.response.completed", {
                    turn,
                    model: event.model,
                    usage: event.usage,
                    accumulatedCharacters: event.accumulatedCharacters,
                  });
                } else if (event.type === "response.delta") {
                  task.emit("agent.response.delta", {
                    turn,
                    delta: event.delta,
                    accumulatedCharacters: event.accumulatedCharacters,
                  });
                } else if (event.type === "response.tool_delta") {
                  task.emit("agent.tool_call.delta", { turn, ...event });
                }
              },
            },
            finalTurn ? finalToolName : undefined,
            this.retryOptions,
          );
          // Keep only the public assistant message parts in the checkpoint; never persist raw
          // provider payloads or hidden reasoning fields.
          return {
            content: output.content,
            ...(output.toolCalls ? { toolCalls: structuredClone(output.toolCalls) } : {}),
            ...(output.model ? { model: output.model } : {}),
            ...(output.usage ? { usage: structuredClone(output.usage) } : {}),
          };
        },
      );
      const calls = output.toolCalls ?? [];
      messages.push({
        role: "assistant",
        content: output.content || undefined,
        toolCalls: structuredClone(calls),
      });
      if (!calls.length) {
        if (finalTurn) {
          finalizationFailure = `模型最后一轮没有调用 ${finalToolName}`;
          continue;
        }
        messages.push({
          role: "user",
          content: `请继续使用可用工具，并最终调用 ${finalToolName} 提交结构化结果。`,
        });
        continue;
      }

      for (const [index, call] of calls.entries()) {
        let parsed: JsonObject;
        try {
          parsed = parseArguments(call);
        } catch (error) {
          const message = describeUnknown(error);
          lastFailure = message;
          messages.push(toolObservation(call, { ok: false, error: message }));
          continue;
        }
        const allowedNames = new Set(availableDefinitions.map((definition) => definition.name));
        if (!allowedNames.has(call.name)) {
          messages.push(
            toolObservation(call, {
              ok: false,
              error: `当前轮次只能调用：${[...allowedNames].join("、")}，不能调用 ${call.name}`,
            }),
          );
          continue;
        }
        // Include the arguments digest in task IDs so a resumed run whose model repeats a
        // different call at the same turn/index executes it instead of colliding with the
        // previous checkpoint fingerprint.
        const argsDigest = (await fingerprint(parsed)).slice(0, 12);
        const callKey = `${turn}/${index + 1}-${call.name}/${argsDigest}`;
        if (call.name === input.terminal.name) {
          terminalCandidate = structuredClone(parsed);
          try {
            return await input.task.run(
              {
                id: `agent/submission/${callKey}`,
                version: "1",
                input: parsed,
              },
              async () => await input.terminal.parse(terminalCandidate!),
            );
          } catch (error) {
            lastFailure = describeUnknown(error);
            if (finalTurn) finalizationFailure = lastFailure;
            messages.push(terminalFailureObservation(call, error, input.terminal.repair?.name));
            continue;
          }
        }
        if (input.terminal.repair && call.name === input.terminal.repair.name) {
          if (!terminalCandidate) {
            messages.push(
              toolObservation(call, {
                ok: false,
                error: `尚无失败候选稿，请先调用 ${input.terminal.name} 完整提交`,
              }),
            );
            continue;
          }
          try {
            const repaired = await input.terminal.repair.apply(
              structuredClone(terminalCandidate),
              parsed,
            );
            terminalCandidate = structuredClone(repaired);
            // Repair checkpoints must key on both the retained candidate and the patch, otherwise a
            // replayed patch could return a cached parse result from a different candidate.
            const repairKey = (
              await fingerprint({ candidate: terminalCandidate, patch: parsed })
            ).slice(0, 12);
            return await input.task.run(
              {
                id: `agent/repair/${turn}/${index + 1}-${input.terminal.repair.name}/${repairKey}`,
                version: "1",
                input: { candidate: terminalCandidate, patch: parsed },
              },
              async () => await input.terminal.parse(terminalCandidate!),
            );
          } catch (error) {
            lastFailure = describeUnknown(error);
            if (finalTurn) finalizationFailure = lastFailure;
            messages.push(terminalFailureObservation(call, error, input.terminal.repair.name));
            continue;
          }
        }
        const tool = toolsByName.get(call.name);
        if (!tool) {
          messages.push(toolObservation(call, { ok: false, error: `未知工具：${call.name}` }));
          continue;
        }
        const failureSignature = `${call.name}:${(
          await fingerprint(failureSignatureInput(call.name, parsed))
        ).slice(0, 12)}`;
        const previousFailure = failedToolCalls.get(failureSignature);
        if (previousFailure && previousFailure.count >= 2 && !previousFailure.retryable) {
          const repeatWarning = repeatedFailureWarning(tool.name, previousFailure.count);
          messages.push(
            toolObservation(call, {
              ...previousFailure.payload,
              repeated: true,
              repeatWarning,
            }),
          );
          continue;
        }
        const recordToolFailure = (payload: JsonObject) => {
          defaultMetrics.increment(METRIC_NAMES.ToolFailures, { tool: tool.name });
          const count = (previousFailure?.count ?? 0) + 1;
          const nextPayload =
            count > 1
              ? { ...payload, repeatWarning: repeatedFailureWarning(tool.name, count) }
              : payload;
          failedToolCalls.set(failureSignature, {
            count,
            payload: nextPayload,
            retryable: payload.retryable === true,
          });
          lastFailure =
            typeof nextPayload.error === "string"
              ? nextPayload.error
              : describeUnknown(nextPayload);
          messages.push(toolObservation(call, nextPayload));
        };
        try {
          const result = await input.task.run(
            {
              id: `agent/tool/${callKey}`,
              version: tool.version,
              input: parsed,
              effect: tool.effect ?? TaskEffect.Pure,
            },
            (signal, task) => tool.execute(parsed, { signal, task }),
          );
          await tool.observe?.(structuredClone(result));
          const observedResult = tool.observation
            ? tool.observation(structuredClone(result))
            : result;
          const failure = tool.failureOf?.(structuredClone(result));
          if (failure) {
            recordToolFailure({
              ok: false,
              error: failure.message,
              ...(failure.hint ? { hint: failure.hint } : {}),
              ...(failure.nextAction ? { nextAction: failure.nextAction } : {}),
              result: observedResult,
            });
            continue;
          }
          // Any successful tool call may change the world (e.g. fetch_url adds a new material),
          // so stale failure signatures must not block a retry of an earlier call.
          failedToolCalls.clear();
          messages.push(toolObservation(call, { ok: true, result: observedResult }));
        } catch (error) {
          // Task-level recovery signals must not be converted into tool observations: retrying the
          // tool call with a new task id could repeat an unsafe external side effect.
          if (
            error instanceof TaskNeedsAttentionError ||
            error instanceof TaskBusyError ||
            error instanceof TaskFingerprintConflictError
          ) {
            throw error;
          }
          recordToolFailure({ ok: false, ...toolFailureDetails(error) });
        }
      }
    }
    throw new ReactAgentFinalizationError(
      finalizationFailure
        ? `Agent 最后一轮未能提交有效结果：${finalizationFailure}`
        : `Agent 最后一轮未能通过 ${input.terminal.name} 提交有效结果${
            lastFailure ? `（最近一次错误：${truncate(lastFailure, 500)}）` : ""
          }`,
    );
  }
}

function toolDefinition(tool: AgentTool): ChatToolDefinition {
  return { name: tool.name, description: tool.description, inputSchema: tool.inputSchema };
}

/**
 * The final turn forces a named tool choice so the model submits. Some OpenAI-compatible relays
 * reject named `tool_choice` with HTTP 400; retry that turn once with `auto` (the final-turn
 * instruction already tells the model which tool to call) instead of failing a whole run at the
 * finish line.
 */
async function completeWithToolChoiceFallback(
  model: ChatClient,
  input: { messages: ChatMessage[]; tools: ChatToolDefinition[] },
  context: Parameters<typeof completeWithRetry>[2],
  forcedToolName: string | undefined,
  retryOptions?: ModelRetryOptions,
): Promise<Awaited<ReturnType<ChatClient["complete"]>>> {
  if (!forcedToolName) {
    return await completeWithRetry(model, { ...input, toolChoice: "auto" }, context, retryOptions);
  }
  try {
    return await completeWithRetry(
      model,
      { ...input, toolChoice: { name: forcedToolName } },
      context,
      retryOptions,
    );
  } catch (error) {
    if (!isUnsupportedNamedToolChoice(error)) throw error;
    return await completeWithRetry(model, { ...input, toolChoice: "auto" }, context, retryOptions);
  }
}

function isUnsupportedNamedToolChoice(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { kind?: unknown; statusCode?: unknown; message?: unknown };
  const status = typeof candidate.statusCode === "number" ? candidate.statusCode : undefined;
  const kind = typeof candidate.kind === "string" ? candidate.kind : "";
  if (!(status === 400 || status === 422 || kind === "invalid_request")) return false;
  const message = typeof candidate.message === "string" ? candidate.message : "";
  return /tool_choice|tool choice|tool[_\s-]?(?:calls?|functions?).*(?:not\s+support|unsupported|invalid|unknown)|(?:not\s+support|unsupported).*tool/i.test(
    message,
  );
}

function parseArguments(call: ChatToolCall): JsonObject {
  let value: unknown;
  try {
    value = JSON.parse(call.arguments || "{}") as unknown;
  } catch (cause) {
    throw new Error(`工具 ${call.name} 参数不是有效 JSON`, { cause });
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`工具 ${call.name} 参数必须是 JSON 对象`);
  }
  return value as JsonObject;
}

function toolFailureDetails(error: unknown): JsonObject {
  const record =
    error && typeof error === "object" ? (error as Record<string, unknown>) : undefined;
  return {
    error: describeUnknown(error),
    ...(typeof record?.hint === "string" ? { hint: record.hint } : {}),
    ...(typeof record?.nextAction === "string" ? { nextAction: record.nextAction } : {}),
    ...(typeof record?.retryable === "boolean" ? { retryable: record.retryable } : {}),
  } as JsonObject;
}

function repeatedFailureWarning(toolName: string, count: number): string {
  return `相同参数的 ${toolName} 调用已连续失败 ${count} 次，结果不会改变；请停止重复该调用，改用其他参数或工具、换一个来源，或调用终止工具提交当前最佳结果。`;
}

function contextWindowTargetTokens(contextWindowTokens: number | undefined): number {
  if (!contextWindowTokens || contextWindowTokens <= 0) {
    return DEFAULT_CONTEXT_WINDOW_TARGET_TOKENS;
  }
  return Math.min(
    DEFAULT_CONTEXT_WINDOW_TARGET_TOKENS,
    Math.max(
      MIN_CONTEXT_WINDOW_TARGET_TOKENS,
      Math.floor(contextWindowTokens * CONTEXT_WINDOW_UTILIZATION),
    ),
  );
}

function toolObservation(call: ChatToolCall, value: JsonValue): ChatMessage {
  return {
    role: "tool",
    toolCallId: call.id,
    content: JSON.stringify(limitObservationValue(value, MAX_OBSERVATION_CHARS)),
  };
}

function terminalFailureObservation(
  call: ChatToolCall,
  error: unknown,
  repairToolName?: string,
): ChatMessage {
  return toolObservation(call, {
    ok: false,
    error: describeUnknown(error),
    candidateRetained: true,
    ...(repairToolName
      ? {
          nextAction: `只修正失败字段后调用 ${repairToolName}；未列出的字段保持不变，可修补 evidence、bodyMarkdown、title、digest、topic、claims、outline 等失败字段，不要丢弃已通过的其他字段`,
        }
      : {}),
  });
}

function truncate(value: string, maximum: number): string {
  return value.length > maximum ? `${value.slice(0, maximum)}…` : value;
}

function assertToolName(name: string): void {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) {
    throw new Error(`Agent 工具名称不合法：${name}`);
  }
}

function bounded(value: number | undefined, fallback: number, minimum: number, maximum: number) {
  const resolved = value ?? fallback;
  if (!Number.isInteger(resolved) || resolved < minimum || resolved > maximum) {
    throw new Error(`Agent 最大轮次必须是 ${minimum}-${maximum} 的整数`);
  }
  return resolved;
}

function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    } else {
      other += 1;
    }
  }
  // CJK is roughly 1 token/char in common tokenizers; latin text is conservatively ~4 chars/token.
  return Math.ceil(cjk + other / 4);
}

function fitContext(
  messages: ChatMessage[],
  maxTokens: number,
  tools: ChatToolDefinition[] = [],
): ChatMessage[] {
  const toolTokens = estimateTokens(JSON.stringify(tools));
  if (estimateTokens(JSON.stringify(messages)) + toolTokens <= maxTokens) {
    return structuredClone(messages);
  }
  const noticeReserveTokens = 220;
  let fixed = structuredClone(messages.slice(0, 2));
  const fixedBudget = Math.max(128, maxTokens - toolTokens - noticeReserveTokens);
  if (estimateTokens(JSON.stringify(fixed)) > fixedBudget) {
    fixed = shrinkMessageGroup(fixed, fixedBudget);
  }
  if (estimateTokens(JSON.stringify(fixed)) > fixedBudget) {
    // Only when the system prompt itself overflows a tiny context window do we trim it.
    fixed = shrinkMessageGroup(fixed, fixedBudget, { allowSystem: true });
  }
  const fixedTokens = estimateTokens(JSON.stringify(fixed));
  const availableTokens = Math.max(256, maxTokens - toolTokens - fixedTokens - noticeReserveTokens);
  const groups: ChatMessage[][] = [];
  for (const message of messages.slice(2)) {
    if (message.role === "assistant" || !groups.length) groups.push([message]);
    else groups.at(-1)!.push(message);
  }
  const selected: ChatMessage[][] = [];
  let usedTokens = 0;
  let selectedStart = groups.length;
  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const group = groups[index]!;
    const size = estimateTokens(JSON.stringify(group));
    if (usedTokens + size <= availableTokens) {
      selected.unshift(group);
      selectedStart = index;
      usedTokens += size;
      continue;
    }
    if (!selected.length) {
      const shrunk = shrinkMessageGroup(group, availableTokens);
      selected.unshift(shrunk);
      selectedStart = index;
      usedTokens += estimateTokens(JSON.stringify(shrunk));
    }
    break;
  }
  const omittedGroups = groups.slice(0, selectedStart);
  const remainingForNotice = Math.max(80, maxTokens - toolTokens - fixedTokens - usedTokens - 20);
  const notice = fitNotice(omittedContextNotice(omittedGroups), remainingForNotice);
  const combined: ChatMessage[] = [
    ...fixed,
    { role: "user", content: notice },
    ...structuredClone(selected.flat()),
  ];
  if (estimateTokens(JSON.stringify(combined)) + toolTokens > maxTokens) {
    return shrinkMessageGroup(combined, Math.max(128, maxTokens - toolTokens), {
      allowSystem: true,
    });
  }
  return combined;
}

function fitNotice(text: string, maxTokens: number): string {
  if (estimateTokens(text) <= maxTokens) return text;
  let current = text;
  for (let iteration = 0; iteration < 8 && estimateTokens(current) > maxTokens; iteration += 1) {
    if (current.length <= 80) break;
    const keep = Math.max(60, Math.floor(current.length * 0.7));
    current = `${current.slice(0, keep)}…`;
  }
  return current;
}

/**
 * Keeps a compact, recoverable index of dropped turns so long sessions can tell which calls were
 * already made (and with what material IDs / queries) instead of blindly repeating them.
 */
function omittedContextNotice(omittedGroups: ChatMessage[][]): string {
  const base = "较早的公开 Agent turn 已因上下文长度限制省略；请使用保留的最近 observation 继续。";
  const entries: string[] = [];
  for (const group of omittedGroups) {
    for (const message of group) {
      if (message.role !== "assistant" || !message.toolCalls?.length) continue;
      for (const call of message.toolCalls) {
        const args = call.arguments.replace(/\s+/g, " ").trim();
        entries.push(
          `${call.name} ${
            args.length > OMITTED_TOOL_ARGUMENT_PREVIEW_CHARS
              ? `${args.slice(0, OMITTED_TOOL_ARGUMENT_PREVIEW_CHARS)}…`
              : args
          }`,
        );
      }
    }
  }
  if (!entries.length) return base;
  const kept = entries.slice(-OMITTED_TOOL_DIGEST_MAX_ENTRIES);
  const truncated = entries.length - kept.length;
  return `${base}已省略的工具调用${
    truncated > 0 ? `（仅列最近 ${kept.length}/${entries.length} 次）` : ""
  }：${kept.join("；")}。如仍需原始结果，请按相同参数重试，或复用其中已返回的材料 ID，不要重复无效查询。`;
}

function limitObservationValue(value: JsonValue, maxChars: number): JsonValue {
  const root = structuredClone(value);
  if (JSON.stringify(root).length <= maxChars) return root;
  if (typeof root === "string") {
    return truncateText(root, Math.max(60, maxChars));
  }
  shrinkLongestObservationStrings(root, maxChars);
  if (JSON.stringify(root).length <= maxChars) return root;
  trimObservationArrays(root, maxChars);
  if (JSON.stringify(root).length <= maxChars) return root;
  const serialized = JSON.stringify(root) ?? "";
  const wrapper: JsonObject = {
    truncated: true,
    originalChars: serialized.length,
    preview: "",
  };
  const overhead = JSON.stringify(wrapper).length;
  let previewBudget = Math.max(0, maxChars - overhead - 10);
  wrapper.preview = serialized.slice(0, previewBudget);
  while (JSON.stringify(wrapper).length > maxChars && previewBudget > 0) {
    previewBudget = Math.floor(previewBudget * 0.8);
    wrapper.preview = serialized.slice(0, previewBudget);
  }
  return wrapper;
}

function shrinkLongestObservationStrings(root: JsonValue, maxChars: number): void {
  for (let iteration = 0; iteration < 24; iteration += 1) {
    const serialized = JSON.stringify(root);
    if (serialized.length <= maxChars) break;
    const slots = stringSlots(root).filter((slot) => slot.value.length >= 60);
    if (!slots.length) break;
    slots.sort((left, right) => right.value.length - left.value.length);
    const largest = slots[0]!;
    const ratio = Math.max(0.1, Math.min(0.6, maxChars / Math.max(1, serialized.length)));
    const marker = `…[已截断，原长 ${largest.value.length} 字符；请缩小参数或分段读取]…`;
    const keep = Math.max(marker.length + 40, Math.floor(largest.value.length * ratio));
    const headLength = Math.floor((keep - marker.length) * 0.65);
    const tailLength = Math.max(0, keep - marker.length - headLength);
    largest.set(
      `${largest.value.slice(0, headLength)}${marker}${
        tailLength ? largest.value.slice(-tailLength) : ""
      }`,
    );
  }
}

function trimObservationArrays(root: JsonValue, maxChars: number): void {
  for (let iteration = 0; iteration < 40; iteration += 1) {
    if (JSON.stringify(root).length <= maxChars) break;
    const arrays = collectArrays(root)
      .filter((entry) => entry.array.length > 1 && entry.size > 80)
      .sort((left, right) => right.size - left.size);
    const largest = arrays[0];
    if (!largest) break;
    const keep = Math.max(0, Math.floor(largest.array.length * 0.7));
    const removed = largest.array.length - keep;
    const nextItems = largest.array.slice(0, keep);
    nextItems.push("…[已省略 " + removed + " 项]");
    largest.array.splice(0, largest.array.length, ...nextItems);
  }
}

function collectArrays(value: JsonValue): Array<{ array: JsonValue[]; size: number }> {
  const arrays: Array<{ array: JsonValue[]; size: number }> = [];
  const visit = (current: JsonValue): void => {
    if (Array.isArray(current)) {
      arrays.push({ array: current, size: JSON.stringify(current).length });
      for (const item of current) visit(item);
      return;
    }
    if (current && typeof current === "object") {
      for (const item of Object.values(current as JsonObject)) visit(item);
    }
  };
  visit(value);
  return arrays;
}

function truncateText(value: string, keep: number): string {
  if (value.length <= keep) return value;
  const marker = `…[已截断，原长 ${value.length} 字符；请缩小参数或分段读取]…`;
  const target = Math.max(marker.length + 20, keep - marker.length);
  const head = Math.floor(target * 0.65);
  const tail = Math.max(0, target - head);
  return `${value.slice(0, head)}${marker}${tail ? value.slice(-tail) : ""}`;
}

function stringSlots(value: JsonValue): Array<{ value: string; set(next: string): void }> {
  const slots: Array<{ value: string; set(next: string): void }> = [];
  const visit = (current: JsonValue, assign: (next: JsonValue) => void): void => {
    if (typeof current === "string") {
      let stored = current;
      slots.push({
        get value() {
          return stored;
        },
        set(next: string) {
          stored = next;
          assign(next);
        },
      });
      return;
    }
    if (Array.isArray(current)) {
      for (let index = 0; index < current.length; index += 1) {
        visit(current[index]!, (next) => {
          current[index] = next;
        });
      }
      return;
    }
    if (current && typeof current === "object") {
      const record = current as JsonObject;
      for (const key of Object.keys(record)) {
        visit(record[key]!, (next) => {
          record[key] = next;
        });
      }
    }
  };
  visit(value, () => undefined);
  return slots;
}

function shrinkMessageGroup(
  group: ChatMessage[],
  maxTokens: number,
  options: { allowSystem?: boolean } = {},
): ChatMessage[] {
  const cloned = structuredClone(group);
  for (let iteration = 0; iteration < 32; iteration += 1) {
    const tokens = estimateTokens(JSON.stringify(cloned));
    if (tokens <= maxTokens) break;
    const fields: Array<{ length: number; shrink(ratio: number): void }> = [];
    for (const message of cloned) {
      if (message.role === "system" && !options.allowSystem) continue;
      if (typeof message.content === "string" && message.content.length >= 60) {
        fields.push({
          length: message.content.length,
          shrink(ratio) {
            const original = message.content as string;
            const keep = Math.max(50, Math.floor(original.length * ratio));
            const head = Math.floor(keep * 0.6);
            const tail = Math.max(0, keep - head);
            message.content = `${original.slice(0, head)}\n…[已截断，共 ${original.length} 字符]…\n${
              tail ? original.slice(-tail) : ""
            }`;
          },
        });
      }
      if (message.role === "assistant") {
        for (const call of message.toolCalls ?? []) {
          if (call.arguments.length < 60) continue;
          fields.push({
            length: call.arguments.length,
            shrink(ratio) {
              const original = call.arguments;
              const keep = Math.max(50, Math.floor(original.length * ratio));
              const head = Math.floor(keep * 0.6);
              const tail = Math.max(0, keep - head);
              call.arguments = `${original.slice(0, head)}…[已截断，共 ${original.length} 字符]…${
                tail ? original.slice(-tail) : ""
              }`;
            },
          });
        }
      }
    }
    if (!fields.length) break;
    fields.sort((left, right) => right.length - left.length);
    const ratio = Math.max(0.08, Math.min(0.75, maxTokens / Math.max(1, tokens)));
    fields[0]!.shrink(ratio);
  }
  return cloned;
}

function failureSignatureInput(toolName: string, parsed: JsonObject): JsonObject {
  if (toolName !== "locate_material_quotes") return parsed;
  const requests = parsed.requests;
  if (!Array.isArray(requests)) return parsed;
  return {
    ...parsed,
    requests: requests.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const { key: _key, ...rest } = item as JsonObject;
      return rest;
    }),
  };
}
