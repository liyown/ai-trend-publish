import type {
  PublicConnection,
  PublicConnectorDefinition,
  StoredPublication,
} from "@trendpublish/contracts";

export * from "@trendpublish/contracts";

/** Dashboard-facing compatibility names for public HTTP resources. */
export type Connection = PublicConnection;
export type ConnectorDefinition = PublicConnectorDefinition;
export type Publication = StoredPublication;

export interface HealthResponse {
  ok: boolean;
  mode: "local";
  timestamp: string;
  checks: Record<string, { ok: boolean; detail: string }>;
}

export type HealthCheckSeverity = "ok" | "warning" | "error";

export interface HealthReportCheck {
  id: string;
  severity: HealthCheckSeverity;
  title: string;
  detail: string;
  suggestion?: string;
}

export interface HealthReportSummary {
  total: number;
  ok: number;
  warning: number;
  error: number;
}

export interface HealthReportResponse {
  ok: boolean;
  generatedAt: string;
  checks: HealthReportCheck[];
  summary: HealthReportSummary;
}

export interface ApiErrorPayload {
  error?: string;
  issues?: Array<{ path?: string; message?: string }>;
}
