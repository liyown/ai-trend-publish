import type {
  ChatClient,
  ChatMessage,
  ChatToolCall,
  ChatToolDefinition,
  ConnectorCallEvent,
} from "@trendpublish/connectors";
import type { JsonObject, JsonValue } from "@trendpublish/contracts";

export interface InteractiveChatTool {
  name: string;
  description: string;
  inputSchema: JsonObject;
  label: string;
  execute(input: JsonObject, context: { signal: AbortSignal }): Promise<JsonValue>;
  observation?(result: JsonValue): JsonValue;
}

export interface InteractiveChatInterrupt<T = unknown> {
  name: string;
  description: string;
  inputSchema: JsonObject;
  parse(input: JsonObject): T | Promise<T>;
}

export type InteractiveChatAgentEvent =
  | { type: "model"; event: ConnectorCallEvent; turn: number }
  | { type: "tool.started"; turn: number; call: ChatToolCall; input: JsonObject; label: string }
  | {
      type: "tool.completed";
      turn: number;
      call: ChatToolCall;
      input: JsonObject;
      observation: JsonValue;
      label: string;
    }
  | {
      type: "tool.failed";
      turn: number;
      call: ChatToolCall;
      input?: JsonObject;
      error: string;
      label: string;
    };

export interface InteractiveChatResult<T = unknown> {
  content: string;
  messages: ChatMessage[];
  outcome?: { name: string; value: T };
}

export class InteractiveChatAgent {
  constructor(private readonly model: ChatClient) {}

  async runTurn<T>(input: {
    messages: ChatMessage[];
    tools: InteractiveChatTool[];
    interrupts: InteractiveChatInterrupt<T>[];
    signal: AbortSignal;
    maxTurns?: number;
    onEvent?: (event: InteractiveChatAgentEvent) => void | Promise<void>;
  }): Promise<InteractiveChatResult<T>> {
    const maxTurns = bounded(input.maxTurns ?? 8, 1, 30);
    const tools = new Map(input.tools.map((item) => [item.name, item]));
    const interrupts = new Map(input.interrupts.map((item) => [item.name, item]));
    const names = [...tools.keys(), ...interrupts.keys()];
    if (new Set(names).size !== names.length) throw new Error("ChatBot 工具名称不能重复");
    names.forEach(assertToolName);
    const definitions = [...input.tools.map(toDefinition), ...input.interrupts.map(toDefinition)];
    const messages = structuredClone(input.messages);
    let visibleContent = "";
    let continuedContent = "";

    for (let turn = 1; turn <= maxTurns; turn += 1) {
      const finalTurn = turn === maxTurns;
      if (finalTurn) {
        messages.push({
          role: "user",
          content:
            "这是本次请求的最后一个模型轮次。不要继续研究；请直接给出当前最佳可见回复，或调用合适的候选/提问工具。信息不足时明确说明缺少什么，不要失败。",
        });
      }
      const availableDefinitions = finalTurn
        ? definitions.filter((item) => interrupts.has(item.name))
        : definitions;
      const streamedToolArguments = new Map<number, string>();
      let modelEventDelivery = Promise.resolve();
      const output = await this.model.complete(
        {
          messages: structuredClone(messages),
          tools: availableDefinitions,
          toolChoice: "auto",
        },
        {
          signal: input.signal,
          onEvent: (event) => {
            if (event.type === "response.tool_delta") {
              streamedToolArguments.set(event.index, event.accumulatedArguments);
            }
            modelEventDelivery = modelEventDelivery.then(() =>
              input.onEvent?.({ type: "model", event, turn }),
            );
          },
        },
      );
      await modelEventDelivery;
      const combinedContent = continuedContent + output.content;
      visibleContent = combinedContent || visibleContent;
      const calls = output.toolCalls ?? [];
      for (const [index, call] of calls.entries()) {
        const streamed = streamedToolArguments.get(index) ?? "";
        if (streamed === call.arguments) continue;
        await input.onEvent?.({
          type: "model",
          turn,
          event: {
            type: "response.tool_delta",
            index,
            id: call.id,
            name: call.name,
            argumentsDelta: call.arguments.startsWith(streamed)
              ? call.arguments.slice(streamed.length)
              : call.arguments,
            accumulatedArguments: call.arguments,
          },
        });
      }
      messages.push({
        role: "assistant",
        content: output.content || undefined,
        toolCalls: structuredClone(calls),
      });
      if (!calls.length) {
        if (output.finishReason === "length" && !finalTurn) {
          continuedContent = combinedContent;
          messages.push({
            role: "user",
            content:
              "上一条回复因为模型输出长度上限而中断。请从中断处直接继续，不要重复已经输出的内容；需要执行动作时在本轮直接调用对应工具。",
          });
          continue;
        }
        return {
          content: combinedContent || "当前信息还不足以继续，请补充你希望调整的方向。",
          messages,
        };
      }

      continuedContent = "";
      for (const call of calls) {
        let parsed: JsonObject;
        try {
          parsed = parseArguments(call);
        } catch (error) {
          messages.push(toolObservation(call, { ok: false, error: describe(error) }));
          continue;
        }
        const interrupt = interrupts.get(call.name);
        if (interrupt) {
          try {
            return {
              content: combinedContent,
              messages,
              outcome: { name: call.name, value: await interrupt.parse(parsed) },
            };
          } catch (error) {
            messages.push(toolObservation(call, { ok: false, error: describe(error) }));
            continue;
          }
        }
        const tool = tools.get(call.name);
        if (!tool) {
          messages.push(toolObservation(call, { ok: false, error: `未知工具：${call.name}` }));
          continue;
        }
        await input.onEvent?.({
          type: "tool.started",
          turn,
          call: structuredClone(call),
          input: structuredClone(parsed),
          label: tool.label,
        });
        try {
          const result = await tool.execute(parsed, { signal: input.signal });
          const observation = tool.observation?.(structuredClone(result)) ?? result;
          await input.onEvent?.({
            type: "tool.completed",
            turn,
            call: structuredClone(call),
            input: structuredClone(parsed),
            observation: structuredClone(observation),
            label: tool.label,
          });
          messages.push(toolObservation(call, { ok: true, result: observation }));
        } catch (error) {
          const description = describe(error);
          await input.onEvent?.({
            type: "tool.failed",
            turn,
            call: structuredClone(call),
            input: structuredClone(parsed),
            error: description,
            label: tool.label,
          });
          messages.push(toolObservation(call, { ok: false, error: description }));
        }
      }
    }
    return { content: visibleContent || "当前信息还不足以生成结果，请继续补充。", messages };
  }
}

function toDefinition(value: {
  name: string;
  description: string;
  inputSchema: JsonObject;
}): ChatToolDefinition {
  return { name: value.name, description: value.description, inputSchema: value.inputSchema };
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

function toolObservation(call: ChatToolCall, value: JsonValue): ChatMessage {
  return { role: "tool", toolCallId: call.id, content: JSON.stringify(value) };
}

function assertToolName(name: string): void {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) throw new Error(`ChatBot 工具名称不合法：${name}`);
}

function bounded(value: number, minimum: number, maximum: number): number {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`ChatBot 最大轮次必须是 ${minimum}-${maximum} 的整数`);
  }
  return value;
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
