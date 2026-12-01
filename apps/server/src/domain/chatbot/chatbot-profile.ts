import type { InteractiveChatInterrupt, InteractiveChatTool } from "#agent";
import type { ChatClient } from "#connectors";
import type {
  ChatArtifact,
  ChatArtifactPreviewProgress,
  ChatContextCheckpoint,
  ChatEvent,
  ChatSession,
  ChatSessionSubject,
  JsonObject,
} from "@trendpublish/contracts";
import { profileKey } from "./turn-protocol.ts";

export interface ChatbotArtifactDraft {
  kind: string;
  schemaVersion: string;
  payload: JsonObject;
  basedOnArtifactId?: string;
}

export interface ChatbotToolContext {
  getArtifact(id: string): Promise<ChatArtifact | null>;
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
  tools(session: ChatSession, context: ChatbotToolContext): Promise<InteractiveChatTool[]>;
  reduceContext?(input: {
    session: ChatSession;
    events: ChatEvent[];
    artifacts: ChatArtifact[];
    throughSequence: number;
    prior: ChatContextCheckpoint | null;
  }): Promise<{ summary: string; facts: JsonObject }>;
  artifactInterrupt: InteractiveChatInterrupt<ChatbotArtifactDraft>;
  preview(input: {
    session: ChatSession;
    artifact: ChatArtifact;
    contentPackageId: string;
    signal?: AbortSignal;
    onProgress?(progress: ChatArtifactPreviewProgress): void;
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
