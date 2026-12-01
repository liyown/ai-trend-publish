import { expect, test } from "vite-plus/test";
import {
  CHATBOT_PROTOCOL_VERSION,
  ChatArtifactStatus,
  ChatSessionStatus,
  type ChatArtifact,
  type ChatSession,
} from "#platform/api/types.ts";
import { mergeChatArtifacts, mergeChatSessionDetail } from "./use-chat-session-controller.ts";

function artifact(input: Partial<ChatArtifact> = {}): ChatArtifact {
  return {
    id: "artifact-1",
    sessionId: "session-1",
    ordinal: 1,
    kind: "template",
    schemaVersion: "v1",
    checksum: "checksum-1",
    payload: {},
    status: ChatArtifactStatus.Proposed,
    createdAt: "2026-08-06T00:00:00.000Z",
    updatedAt: "2026-08-06T00:00:00.000Z",
    ...input,
  };
}

test("preview completion merges into the cached ChatBot artifact immediately", () => {
  const firstPreview = {
    id: "preview-1",
    contentPackageId: "package-1",
    receipt: "receipt-1",
    expiresAt: "2026-08-06T01:00:00.000Z",
    result: {},
  };
  const secondPreview = {
    id: "preview-2",
    contentPackageId: "package-2",
    receipt: "receipt-2",
    expiresAt: "2026-08-06T01:10:00.000Z",
    result: {},
  };
  const current = artifact({
    status: ChatArtifactStatus.Previewed,
    preview: firstPreview,
    previews: [firstPreview],
    updatedAt: "2026-08-06T00:01:00.000Z",
  });
  const completed = artifact({
    status: ChatArtifactStatus.Previewed,
    preview: secondPreview,
    previews: [firstPreview, secondPreview],
    updatedAt: "2026-08-06T00:02:00.000Z",
  });

  const [merged] = mergeChatArtifacts([current], completed);

  expect(merged?.preview?.id).toBe("preview-2");
  expect(merged?.previews?.map((preview) => preview.id)).toEqual(["preview-1", "preview-2"]);
});

test("an older session response cannot remove a completed preview", () => {
  const preview = {
    id: "preview-1",
    contentPackageId: "package-1",
    receipt: "receipt-1",
    expiresAt: "2026-08-06T01:00:00.000Z",
    result: {},
  };
  const completed = artifact({
    status: ChatArtifactStatus.Previewed,
    preview,
    previews: [preview],
    updatedAt: "2026-08-06T00:02:00.000Z",
  });
  const stale = artifact({ updatedAt: "2026-08-06T00:01:00.000Z" });

  expect(mergeChatArtifacts([completed], stale)).toEqual([completed]);
});

test("a stale session refetch keeps the completed preview and newer candidate selection", () => {
  const preview = {
    id: "preview-1",
    contentPackageId: "package-1",
    receipt: "receipt-1",
    expiresAt: "2026-08-06T01:00:00.000Z",
    result: {},
  };
  const completed = artifact({
    status: ChatArtifactStatus.Previewed,
    preview,
    previews: [preview],
    updatedAt: "2026-08-06T00:02:00.000Z",
  });
  const session = {
    protocolVersion: CHATBOT_PROTOCOL_VERSION,
    id: "session-1",
    profileId: "profile-1",
    profileVersion: "1",
    subject: { kind: "template" },
    context: {},
    title: "模板制作",
    status: ChatSessionStatus.Active,
    revision: 3,
    currentArtifactId: completed.id,
    createdAt: "2026-08-06T00:00:00.000Z",
    updatedAt: "2026-08-06T00:02:00.000Z",
  } satisfies ChatSession;

  const merged = mergeChatSessionDetail(
    { session, artifacts: [completed] },
    {
      session: { ...session, revision: 2, currentArtifactId: undefined },
      artifacts: [artifact({ updatedAt: "2026-08-06T00:01:00.000Z" })],
    },
  );

  expect(merged.session.currentArtifactId).toBe(completed.id);
  expect(merged.artifacts[0]?.preview?.id).toBe(preview.id);
});
