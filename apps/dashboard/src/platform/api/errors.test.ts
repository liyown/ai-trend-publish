import { expect, test } from "vitest";
import { ApiError, EventStreamError, isPermanentEventStreamError } from "./errors.ts";

test("event stream retry classification stops on permanent protocol and client errors", () => {
  expect(isPermanentEventStreamError(new EventStreamError("invalid content type", false))).toBe(
    true,
  );
  expect(isPermanentEventStreamError(new EventStreamError("temporary", true))).toBe(false);
  expect(isPermanentEventStreamError(createApiError(404))).toBe(true);
  expect(isPermanentEventStreamError(createApiError(401))).toBe(true);
  expect(isPermanentEventStreamError(createApiError(429))).toBe(false);
  expect(isPermanentEventStreamError(createApiError(503))).toBe(false);
});

function createApiError(status: number): ApiError {
  return new ApiError({
    message: `HTTP ${status}`,
    status,
    statusText: "",
    path: "/api/jobs/job-1/events",
  });
}
