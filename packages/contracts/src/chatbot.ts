import type { JsonObject, JsonValue } from "./json.ts";

type ValueOf<T> = T[keyof T];

export const CHATBOT_PROTOCOL_VERSION = 2 as const;

export const ChatSessionStatus = {
  Active: "active",
  Completed: "completed",
  Incompatible: "incompatible",
  Archived: "archived",
} as const;
export type ChatSessionStatus = ValueOf<typeof ChatSessionStatus>;

export const ChatTurnStatus = {
  Running: "running",
  Completed: "completed",
  Interrupted: "interrupted",
  Failed: "failed",
} as const;
export type ChatTurnStatus = ValueOf<typeof ChatTurnStatus>;

export const ChatTurnErrorCode = {
  ClientCancelled: "client_cancelled",
  ConnectionInterrupted: "connection_interrupted",
  ExecutionFailed: "execution_failed",
  RuntimeRestarted: "runtime_restarted",
  TurnConflict: "turn_conflict",
  ProtocolMismatch: "protocol_mismatch",
} as const;
export type ChatTurnErrorCode = ValueOf<typeof ChatTurnErrorCode>;

export const ChatEventType = {
  TurnStarted: "turn.started",
  TurnCompleted: "turn.completed",
  TurnInterrupted: "turn.interrupted",
  TurnFailed: "turn.failed",
  UserMessage: "message.user",
  AssistantMessage: "message.assistant",
  Question: "question.proposed",
  Answer: "answer.user",
  ToolStarted: "tool.started",
  ToolCompleted: "tool.completed",
  ToolFailed: "tool.failed",
  ArtifactProposed: "artifact.proposed",
  ArtifactSelected: "artifact.selected",
  ArtifactPreviewed: "artifact.previewed",
  ArtifactConfirmed: "artifact.confirmed",
} as const;
export type ChatEventType = ValueOf<typeof ChatEventType>;

export const ChatQuestionType = {
  SingleSelect: "single_select",
  MultiSelect: "multi_select",
  Text: "text",
  UrlList: "url_list",
  Confirm: "confirm",
} as const;
export type ChatQuestionType = ValueOf<typeof ChatQuestionType>;

export interface ChatQuestionOption {
  id: string;
  label: string;
  description?: string;
  swatches?: string[];
}

export interface ChatQuestion {
  id: string;
  prompt: string;
  description?: string;
  type: ChatQuestionType;
  options?: ChatQuestionOption[];
  minSelections?: number;
  maxSelections?: number;
}

export interface ChatQuestionAnswer {
  questionId: string;
  selectedOptionIds?: string[];
  text?: string;
  urls?: string[];
  confirmed?: boolean;
  skipped?: boolean;
}

export interface ChatSessionSubject {
  kind: string;
  id?: string;
}

export interface ChatSession {
  protocolVersion: typeof CHATBOT_PROTOCOL_VERSION;
  id: string;
  profileId: string;
  profileVersion: string;
  title: string;
  status: ChatSessionStatus;
  subject: ChatSessionSubject;
  context: JsonObject;
  currentArtifactId?: string;
  activeTurnId?: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

interface ChatEventBase {
  protocolVersion: typeof CHATBOT_PROTOCOL_VERSION;
  id: string;
  sessionId: string;
  sequence: number;
  type: ChatEventType;
  turnId?: string;
  occurredAt: string;
}

export interface ChatToolActivity {
  callId: string;
  name: string;
  label: string;
  category: "action" | "interaction" | "artifact";
  inputFingerprint?: string;
  inputSummary?: JsonValue;
  observation?: JsonValue;
  error?: string;
}

export type ChatTurnOutcome =
  | { kind: "message" }
  | { kind: "question"; questionEventId: string }
  | { kind: "artifact"; artifactId: string };

type ChatEventVariant =
  | {
      type:
        | typeof ChatEventType.TurnStarted
        | typeof ChatEventType.TurnCompleted
        | typeof ChatEventType.TurnInterrupted
        | typeof ChatEventType.TurnFailed;
      turn: {
        status: ChatTurnStatus;
        outcome?: ChatTurnOutcome;
        error?: { code: ChatTurnErrorCode; message: string; retryable: boolean };
      };
    }
  | {
      type: typeof ChatEventType.UserMessage | typeof ChatEventType.AssistantMessage;
      content: string;
    }
  | { type: typeof ChatEventType.Question; question: { questions: ChatQuestion[] } }
  | { type: typeof ChatEventType.Answer; answers: ChatQuestionAnswer[] }
  | {
      type:
        | typeof ChatEventType.ToolStarted
        | typeof ChatEventType.ToolCompleted
        | typeof ChatEventType.ToolFailed;
      tool: ChatToolActivity;
    }
  | {
      type:
        | typeof ChatEventType.ArtifactProposed
        | typeof ChatEventType.ArtifactSelected
        | typeof ChatEventType.ArtifactPreviewed
        | typeof ChatEventType.ArtifactConfirmed;
      artifactId: string;
      data?: JsonValue;
    };

type UnionKeys<T> = T extends T ? keyof T : never;
type StrictUnionHelper<T, TAll> = T extends T
  ? T & Partial<Record<Exclude<UnionKeys<TAll>, keyof T>, never>>
  : never;
type StrictUnion<T> = StrictUnionHelper<T, T>;

export type ChatEvent = ChatEventBase & StrictUnion<ChatEventVariant>;
export type NewChatEvent = ChatEvent extends infer Event
  ? Event extends ChatEvent
    ? Omit<Event, "id" | "sequence" | "protocolVersion">
    : never
  : never;

export const ChatArtifactStatus = {
  Proposed: "proposed",
  Previewed: "previewed",
  Confirmed: "confirmed",
} as const;
export type ChatArtifactStatus = ValueOf<typeof ChatArtifactStatus>;

export interface ChatArtifactPreview {
  id?: string;
  contentPackageId: string;
  receipt: string;
  expiresAt: string;
  result: JsonObject;
  createdAt?: string;
}

export const ChatArtifactPreviewStage = {
  LoadingContent: "loading_content",
  ResolvingCapabilities: "resolving_capabilities",
  Planning: "planning",
  ReadingHtmlSpec: "reading_html_spec",
  ReadingTemplate: "reading_template",
  GeneratingLayoutAsset: "generating_layout_asset",
  RenderingHtml: "rendering_html",
  RenderingDsl: "rendering_dsl",
  GeneratingCover: "generating_cover",
  ValidatingArticle: "validating_article",
  PreparingAssets: "preparing_assets",
} as const;
export type ChatArtifactPreviewStage = ValueOf<typeof ChatArtifactPreviewStage>;

export interface ChatArtifactPreviewProgress {
  stage: ChatArtifactPreviewStage;
  label: string;
}

export type ChatArtifactPreviewStreamEvent =
  | { type: "progress"; progress: ChatArtifactPreviewProgress }
  | { type: "completed"; artifact: ChatArtifact }
  | { type: "error"; message: string };

export interface ChatArtifact {
  id: string;
  sessionId: string;
  ordinal: number;
  kind: string;
  schemaVersion: string;
  checksum: string;
  basedOnArtifactId?: string;
  payload: JsonObject;
  status: ChatArtifactStatus;
  /** Latest preview, retained for clients that only need the confirmation receipt. */
  preview?: ChatArtifactPreview;
  /** Immutable preview history in creation order. */
  previews?: ChatArtifactPreview[];
  confirmation?: {
    entityId: string;
    entityVersionId: string;
    confirmedAt: string;
    sessionSubject?: ChatSessionSubject;
    sessionContext?: JsonObject;
  };
  createdAt: string;
  updatedAt: string;
}

export interface ChatContextCheckpoint {
  sessionId: string;
  throughSequence: number;
  summary: string;
  facts: JsonObject;
  createdAt: string;
}

export interface ChatTurnRecord {
  protocolVersion: typeof CHATBOT_PROTOCOL_VERSION;
  id: string;
  sessionId: string;
  clientTurnId: string;
  status: ChatTurnStatus;
  firstSequence?: number;
  lastSequence?: number;
  outcome?: ChatTurnOutcome;
  error?: { code: ChatTurnErrorCode; message: string; retryable: boolean };
  heartbeatAt: string;
  startedAt: string;
  finishedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatbotProfileCatalog {
  protocolVersion: typeof CHATBOT_PROTOCOL_VERSION;
  id: string;
  version: string;
  name: string;
  description: string;
  ready: boolean;
  missingCapabilities: string[];
  artifactKinds: string[];
  initializationSchema: JsonObject;
  budget: { maxTurns: number };
}

export type ChatTurnStreamEvent =
  | {
      type: "model.started";
      turnId: string;
      modelCallId: string;
      round: number;
      model?: string;
    }
  | {
      type: "model.delta";
      turnId: string;
      modelCallId: string;
      round: number;
      delta: string;
      accumulatedCharacters: number;
    }
  | {
      type: "model.completed";
      turnId: string;
      modelCallId: string;
      round: number;
      model?: string;
      finishReason?: string;
      usage?: {
        inputTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
        cachedInputTokens?: number;
      };
      accumulatedCharacters: number;
    }
  | {
      type: "tool_call.delta";
      turnId: string;
      modelCallId: string;
      round: number;
      callIndex: number;
      callId?: string;
      name?: string;
      delta: string;
      accumulatedArguments: string;
    }
  | { type: "persistent.event"; event: ChatEvent }
  | { type: "artifact.snapshot"; artifact: ChatArtifact }
  | { type: "turn.snapshot"; turn: ChatTurnRecord; session: ChatSession }
  | {
      type: "stream.error";
      turnId: string;
      error: { code: ChatTurnErrorCode; message: string; retryable: boolean };
    };

export interface ChatTurnStreamEnvelope {
  protocolVersion: typeof CHATBOT_PROTOCOL_VERSION;
  streamSequence: number;
  event: ChatTurnStreamEvent;
}

export function splitAssistantContent(value: string): { message: string; thinking: string } {
  const message: string[] = [];
  const thinking: string[] = [];
  const tags = /<\/?think>/gi;
  let cursor = 0;
  let insideThinking = false;
  for (const match of value.matchAll(tags)) {
    const index = match.index ?? cursor;
    (insideThinking ? thinking : message).push(value.slice(cursor, index));
    insideThinking = !match[0].startsWith("</");
    cursor = index + match[0].length;
  }
  (insideThinking ? thinking : message).push(value.slice(cursor));
  return { message: message.join(""), thinking: thinking.join("\n").trim() };
}
