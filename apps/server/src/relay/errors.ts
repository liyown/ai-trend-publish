import { ConnectorError, ConnectorOutcome } from "#connectors";
import { redactSensitiveText } from "#shared/utilities";
import { RelayRequestError } from "./payloads.ts";

/**
 * Maps relay failures to HTTP responses that keep side-effect safety across client versions:
 * - 4xx => deterministic/known failure (safe for the client to retry intentionally)
 * - 5xx => outcome unknown (client must reconcile, never blindly retry unsafe writes)
 * Structured fields let newer clients restore the original error kind/provider code.
 */
export function relayErrorResponse(error: unknown): Response {
  const message = redactSensitiveText(error instanceof Error ? error.message : String(error));
  if (error instanceof RelayRequestError) {
    return Response.json(
      { success: false, error: message, outcome: "known" },
      { status: error.status },
    );
  }
  if (error instanceof ConnectorError) {
    const unknown = error.outcome === ConnectorOutcome.Unknown;
    const status = unknown ? 502 : relayStatusForConnectorError(error);
    return Response.json(
      {
        success: false,
        error: message,
        kind: error.kind,
        ...(error.providerCode ? { providerCode: error.providerCode } : {}),
        retryable: error.retryable,
        outcome: error.outcome,
      },
      { status },
    );
  }
  return Response.json({ success: false, error: message, outcome: "unknown" }, { status: 500 });
}

function relayStatusForConnectorError(error: ConnectorError): number {
  if (error.kind === "quota") return 402;
  if (error.kind === "rate_limit") return 429;
  if (error.kind === "authentication" || error.kind === "permission") return 403;
  if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500)
    return error.statusCode;
  return 422;
}
