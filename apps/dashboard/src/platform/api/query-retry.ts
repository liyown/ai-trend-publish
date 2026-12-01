import { isUnauthorizedError } from "./errors.ts";

export function shouldRetryDashboardQuery(failureCount: number, error: unknown): boolean {
  if (isUnauthorizedError(error)) return false;
  return failureCount < 1;
}
