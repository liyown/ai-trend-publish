import type { JsonObject, JsonValue } from "./json.ts";

type ValueOf<T> = T[keyof T];

export const ChatSessionStatus = {
  Active: "active",
  Generating: "generating",
  Completed: "completed",
  Interrupted: "interrupted",
  Incompatible: "incompatible",
  Archived: "archived",
} as const;
export type ChatSessionStatus = ValueOf<typeof ChatSessionStatus>;

export const ChatEventType = {
  UserMessage: "user_message",
  AssistantMessage: "assistant_message",
  Question: "question",
  Answer: "answer",
  ToolStarted: "tool_started",
  ToolCompleted: "tool_completed",
  ToolFailed: "tool_failed",
  ArtifactProposed: "artifact_proposed",
  ArtifactSelected: "artifact_selected",
  ArtifactPreviewed: "artifact_previewed",
  ArtifactConfirmed: "artifact_confirmed",
  TurnInterrupted: "turn_interrupted",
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

export interface ChatEvent {
  id: string;
  sessionId: string;
  sequence: number;
  type: ChatEventType;
  turnId?: string;
  content?: string;
  question?: { questions: ChatQuestion[] };
  answers?: ChatQuestionAnswer[];
  tool?: {
    callId: string;
    name: string;
    label: string;
    input?: JsonValue;
    observation?: JsonValue;
    error?: string;
  };
  artifactId?: string;
  data?: JsonValue;
  occurredAt: string;
}

export const ChatArtifactStatus = {
  Proposed: "proposed",
  Previewed: "previewed",
  Confirmed: "confirmed",
} as const;
export type ChatArtifactStatus = ValueOf<typeof ChatArtifactStatus>;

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
  preview?: {
    contentPackageId: string;
    receipt: string;
    expiresAt: string;
    result: JsonObject;
  };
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
  id: string;
  sessionId: string;
  clientTurnId: string;
  status: "running" | "completed" | "interrupted" | "failed";
  firstSequence?: number;
  lastSequence?: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatbotProfileCatalog {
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
  | { type: "assistant.started"; turnId: string; model?: string }
  | { type: "assistant.delta"; turnId: string; delta: string; accumulatedCharacters: number }
  | {
      type: "tool.arguments_delta";
      turnId: string;
      callIndex: number;
      callId?: string;
      name?: string;
      delta: string;
      accumulatedArguments: string;
    }
  | { type: "event"; event: ChatEvent }
  | { type: "artifact"; artifact: ChatArtifact }
  | { type: "completed"; turn: ChatTurnRecord; session: ChatSession }
  | { type: "error"; turnId: string; message: string };
