import { afterEach, beforeEach, expect, test } from "vitest";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  clearRelayCredential,
  inspectRelayCredential,
  readRelayCredential,
  relayCredentialPath,
  writeRelayCredential,
  type RelayCredential,
} from "./credential.ts";

let home: string;
let previousHome: string | undefined;

const credential: RelayCredential = {
  token: "header.eyJhbGciOiJub25lIn0.signature",
  expiresAt: "2099-01-01T00:00:00.000Z",
  product: "trendpublish",
  plan: "trendpublish-monthly",
  status: "active",
};

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "tp-credential-"));
  previousHome = process.env.TRENDPUBLISH_HOME;
  process.env.TRENDPUBLISH_HOME = home;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.TRENDPUBLISH_HOME;
  else process.env.TRENDPUBLISH_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

test("writeRelayCredential replaces the file atomically and leaves no temp files", () => {
  writeRelayCredential(credential);
  writeRelayCredential({ ...credential, token: "second" });

  expect(readRelayCredential()?.token).toBe("second");
  expect(readdirSync(home)).toEqual(["relay.json"]);
});

test("readRelayCredential treats a truncated file as absent", () => {
  writeFileSync(relayCredentialPath(), '{"token": "half');
  expect(readRelayCredential()).toBeNull();
  expect(clearRelayCredential()).toBe(true);
  expect(clearRelayCredential()).toBe(false);
});

test("inspectRelayCredential flags expired and non-live subscriptions", () => {
  const now = Date.parse("2026-12-04T00:00:00.000Z");
  expect(inspectRelayCredential(credential, now)).toMatchObject({ expired: false, entitled: true });
  expect(
    inspectRelayCredential({ ...credential, expiresAt: "2020-01-01T00:00:00.000Z" }, now),
  ).toMatchObject({ expired: true, entitled: false });
  expect(inspectRelayCredential({ ...credential, status: "canceled" }, now)).toMatchObject({
    entitled: false,
  });
});
