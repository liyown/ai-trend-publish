import { api, parseJson } from "./client.ts";
import type { HealthReportResponse } from "./types.ts";

export const healthReportQueryKey = () => ["health", "report"] as const;

export const getHealthReport = (): Promise<HealthReportResponse> =>
  parseJson<HealthReportResponse>(api.api.health.report.$get());
