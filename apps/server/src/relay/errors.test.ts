import { expect, test } from "vitest";
import { ConnectorError, ConnectorOutcome } from "#connectors";
import { relayErrorResponse } from "./errors.ts";
import { RelayRequestError } from "./payloads.ts";

test("relay error responses keep known WeChat business errors as 4xx", async () => {
  const response = relayErrorResponse(
    new ConnectorError({
      kind: "authentication",
      message: "微信 API 错误 48001: api unauthorized",
      providerCode: "48001",
      outcome: ConnectorOutcome.Known,
    }),
  );
  expect(response.status).toBe(403);
  const body = (await response.json()) as Record<string, unknown>;
  expect(body).toMatchObject({
    success: false,
    error: "微信 API 错误 48001: api unauthorized",
    kind: "authentication",
    providerCode: "48001",
    outcome: "known",
  });
});

test("relay error responses map unknown outcomes to 5xx and input errors to RelayRequestError status", async () => {
  const unknown = relayErrorResponse(
    new ConnectorError({
      kind: "provider",
      message: "微信 API 错误 -1: system busy",
      providerCode: "-1",
      outcome: ConnectorOutcome.Unknown,
    }),
  );
  expect(unknown.status).toBe(502);
  expect(await unknown.json()).toMatchObject({ outcome: "unknown", providerCode: "-1" });

  const invalid = relayErrorResponse(new RelayRequestError("title 必填", 400));
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toMatchObject({ success: false, error: "title 必填" });
});
