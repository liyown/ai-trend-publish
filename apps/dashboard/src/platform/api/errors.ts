export class ApiError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly path: string;

  constructor({
    message,
    status,
    statusText,
    path,
  }: {
    message: string;
    status: number;
    statusText: string;
    path: string;
  }) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.statusText = statusText;
    this.path = path;
  }
}

/**
 * Signals a permanent event-stream contract problem. Network failures and server errors remain
 * retryable, while an HTTP endpoint that does not speak SSE should fall back to snapshot polling
 * instead of reconnecting forever.
 */
export class EventStreamError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = "EventStreamError";
    this.retryable = retryable;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function isPermanentEventStreamError(error: unknown): boolean {
  if (error instanceof EventStreamError) return !error.retryable;
  if (!isApiError(error)) return false;
  return error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status);
}

export function isUnauthorizedError(error: unknown): boolean {
  return isApiError(error) && (error.status === 401 || error.status === 403);
}

export function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "请求失败";
}
