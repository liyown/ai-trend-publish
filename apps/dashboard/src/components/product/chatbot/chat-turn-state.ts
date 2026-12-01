import {
  ChatEventType,
  ChatTurnErrorCode,
  ChatTurnStatus,
  splitAssistantContent,
  type ChatEvent,
  type ChatQuestion,
  type ChatTurnStreamEvent,
} from "#platform/api/types.ts";

export type ChatTurnPhase =
  | "idle"
  | "receiving_model"
  | "receiving_tool_call"
  | "running_tool"
  | "settling"
  | "completed"
  | "awaiting_user"
  | "artifact_ready"
  | "interrupted"
  | "failed";

export interface LiveToolCall {
  key: string;
  callId?: string;
  name?: string;
  argumentsText: string;
}

export interface ChatTurnViewState {
  phase: ChatTurnPhase;
  turnId?: string;
  modelCallId?: string;
  liveText: string;
  liveToolCalls: LiveToolCall[];
  lastPersistentSequence?: number;
  error?: { message: string; retryable: boolean };
}

export const initialChatTurnState: ChatTurnViewState = {
  phase: "idle",
  liveText: "",
  liveToolCalls: [],
};

export type ChatTurnAction =
  | { type: "reset" }
  | { type: "submitting"; turnId?: string }
  | { type: "event"; event: ChatTurnStreamEvent };

export function chatTurnReducer(
  state: ChatTurnViewState,
  action: ChatTurnAction,
): ChatTurnViewState {
  if (action.type === "reset") return initialChatTurnState;
  if (action.type === "submitting") {
    return {
      phase: "settling",
      turnId: action.turnId,
      liveText: "",
      liveToolCalls: [],
    };
  }
  const event = action.event;
  if (event.type === "model.started") {
    return {
      ...state,
      phase: "receiving_model",
      turnId: event.turnId,
      modelCallId: event.modelCallId,
      liveText: "",
      liveToolCalls: [],
      error: undefined,
    };
  }
  if (event.type === "model.delta") {
    return {
      ...state,
      phase: "receiving_model",
      turnId: event.turnId,
      modelCallId: event.modelCallId,
      liveText: state.liveText + event.delta,
    };
  }
  if (event.type === "tool_call.delta") {
    const key = `${event.modelCallId}:${event.callIndex}`;
    const existing = state.liveToolCalls.find((item) => item.key === key);
    const next: LiveToolCall = {
      key,
      callId: event.callId ?? existing?.callId,
      name: event.name ?? existing?.name,
      argumentsText:
        !existing || event.accumulatedArguments.length >= existing.argumentsText.length
          ? event.accumulatedArguments
          : existing.argumentsText,
    };
    return {
      ...state,
      phase: "receiving_tool_call",
      turnId: event.turnId,
      modelCallId: event.modelCallId,
      liveToolCalls: existing
        ? state.liveToolCalls.map((item) => (item.key === key ? next : item))
        : [...state.liveToolCalls, next],
    };
  }
  if (event.type === "model.completed") {
    return { ...state, phase: "settling" };
  }
  if (event.type === "artifact.snapshot") {
    return { ...clearTransient(state), phase: "artifact_ready" };
  }
  if (event.type === "stream.error") {
    return {
      ...clearTransient(state),
      phase: isInterruptedError(event.error.code) ? "interrupted" : "failed",
      error: { message: event.error.message, retryable: event.error.retryable },
    };
  }
  if (event.type === "turn.snapshot") {
    const phase =
      event.turn.status === ChatTurnStatus.Interrupted
        ? "interrupted"
        : event.turn.status === ChatTurnStatus.Failed
          ? "failed"
          : event.turn.outcome?.kind === "question"
            ? "awaiting_user"
            : event.turn.outcome?.kind === "artifact"
              ? "artifact_ready"
              : "completed";
    return { ...clearTransient(state), phase, turnId: event.turn.id };
  }
  const persisted = event.event;
  if (
    state.lastPersistentSequence !== undefined &&
    persisted.sequence <= state.lastPersistentSequence
  ) {
    return state;
  }
  const current = { ...state, lastPersistentSequence: persisted.sequence };
  if (persisted.type === ChatEventType.TurnStarted) {
    return { ...current, phase: "settling", turnId: persisted.turnId, error: undefined };
  }
  if (persisted.type === ChatEventType.ToolStarted) {
    return {
      ...current,
      phase: "running_tool",
      liveText: "",
      modelCallId: undefined,
      liveToolCalls: current.liveToolCalls.filter((item) => item.callId !== persisted.tool.callId),
    };
  }
  if (
    persisted.type === ChatEventType.ToolCompleted ||
    persisted.type === ChatEventType.ToolFailed
  ) {
    return { ...current, phase: "settling" };
  }
  if (persisted.type === ChatEventType.AssistantMessage) {
    return { ...current, liveText: "" };
  }
  if (persisted.type === ChatEventType.Question) {
    return { ...clearTransient(current), phase: "awaiting_user" };
  }
  if (persisted.type === ChatEventType.ArtifactProposed) {
    return { ...clearTransient(current), phase: "artifact_ready" };
  }
  if (persisted.type === ChatEventType.TurnCompleted) {
    const phase =
      persisted.turn.outcome?.kind === "question"
        ? "awaiting_user"
        : persisted.turn.outcome?.kind === "artifact"
          ? "artifact_ready"
          : "completed";
    return { ...clearTransient(current), phase };
  }
  if (persisted.type === ChatEventType.TurnInterrupted) {
    return {
      ...clearTransient(current),
      phase: "interrupted",
      error: persisted.turn.error
        ? { message: persisted.turn.error.message, retryable: persisted.turn.error.retryable }
        : undefined,
    };
  }
  if (persisted.type === ChatEventType.TurnFailed) {
    return {
      ...clearTransient(current),
      phase: "failed",
      error: persisted.turn.error
        ? { message: persisted.turn.error.message, retryable: persisted.turn.error.retryable }
        : undefined,
    };
  }
  return current;
}

export function isChatTurnActive(phase: ChatTurnPhase): boolean {
  return (
    phase === "receiving_model" ||
    phase === "receiving_tool_call" ||
    phase === "running_tool" ||
    phase === "settling"
  );
}

export function findPendingQuestions(
  events: ChatEvent[],
): { eventId: string; questions: ChatQuestion[] } | undefined {
  const question = [...events].reverse().find((event) => event.type === ChatEventType.Question);
  if (!question?.question) return undefined;
  const resolved = events.some(
    (event) =>
      event.sequence > question.sequence &&
      (event.type === ChatEventType.Answer || event.type === ChatEventType.UserMessage),
  );
  return resolved ? undefined : { eventId: question.id, questions: question.question.questions };
}

export { splitAssistantContent };

function clearTransient(state: ChatTurnViewState): ChatTurnViewState {
  return { ...state, liveText: "", liveToolCalls: [], modelCallId: undefined };
}

function isInterruptedError(code: ChatTurnErrorCode): boolean {
  return (
    code === ChatTurnErrorCode.ClientCancelled ||
    code === ChatTurnErrorCode.ConnectionInterrupted ||
    code === ChatTurnErrorCode.RuntimeRestarted
  );
}
