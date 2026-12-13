import type {
  ExtensionDeliveryAsset,
  ExtensionDeliveryPayload,
  ExtensionPlatformId,
  ExtensionPlatformSession,
} from "@trendpublish/contracts";

export type DriverEngine = "web-api" | "editor-inject";

export type PlatformCategory = "content" | "tech" | "global";

export type DriverErrorCode =
  | "NOT_LOGGED_IN"
  | "ACCOUNT_MISMATCH"
  | "CAPTCHA_REQUIRED"
  | "API_ERROR"
  | "EDITOR_NOT_FOUND"
  | "ASSET_ERROR"
  | "UNKNOWN";

export class PlatformDriverError extends Error {
  constructor(
    readonly code: DriverErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PlatformDriverError";
  }
}

export interface PlatformMeta {
  id: ExtensionPlatformId;
  name: string;
  shortName: string;
  category: PlatformCategory;
  engine: DriverEngine;
  engineLabel: string;
  tier?: "stable" | "experimental";
  loginUrl: string;
  draftBoxUrl: string;
  editorUrl: string;
  cookieDomains: readonly string[];
  highRiskMultiAccount?: boolean;
  description: string;
  accentColor: string;
}

export interface LoadedDeliveryAsset extends ExtensionDeliveryAsset {
  bytes: Uint8Array;
}

export interface DriverExecutionContext {
  deliveryId: string;
  payload: ExtensionDeliveryPayload;
  draftOnly: boolean;
  loadAsset(assetId: string): Promise<LoadedDeliveryAsset>;
  reportProgress(stepLabel: string, progress: number): void;
  verifiedSession?: ExtensionPlatformSession;
  fetcher?: typeof fetch;
}

export interface DriverPublishResult {
  externalId?: string;
  url?: string;
  stage: "draft" | "published";
  message: string;
}

export interface PlatformDriver {
  readonly meta: PlatformMeta;
  checkSession(fetcher?: typeof fetch): Promise<ExtensionPlatformSession>;
  publish(context: DriverExecutionContext): Promise<DriverPublishResult>;
}
