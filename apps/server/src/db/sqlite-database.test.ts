import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  ChatArtifactStatus,
  ChatEventType,
  ChatSessionStatus,
  ChatTurnStatus,
  RunKind,
  RunTriggerKind,
  WorkspaceKind,
} from "@trendpublish/contracts";
import { createWorkspaceEntity } from "#workspace";
import { createJob, RunManager, RuntimeEventHub } from "#runtime";
import { createSqliteDatabase } from "./index.ts";

test("Drizzle SQLite state persists normalized entities, cascades child tables, and survives restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "trendpublish-drizzle-state-"));
  const databasePath = join(directory, "state.sqlite3");
  try {
    const first = createSqliteDatabase(databasePath);
    await first.ensureSchema();

    const identity = createWorkspaceEntity({
      id: "identity-1",
      name: "Test",
      enabled: true,
      positioning: "Positioning",
      audience: "Audience",
      tone: "Tone",
      forbiddenTopics: ["spam"],
    });
    await first.workspace.save(WorkspaceKind.Identity, identity);

    const kb = createWorkspaceEntity({
      id: "kb-1",
      name: "Research KB",
      enabled: true,
      documents: [
        { id: "doc-1", title: "Doc A", content: "Body A" },
        { id: "doc-2", title: "Doc B", content: "Body B", fileName: "b.md" },
      ],
    });
    await first.workspace.save(WorkspaceKind.KnowledgeBase, kb);

    const style = createWorkspaceEntity({
      id: "style-1",
      name: "Custom Voice",
      enabled: true,
      rules: {
        register: "conversational",
        sentenceRhythm: "balanced",
        structure: "narrative",
        emojiDensity: "none",
        lengthTarget: "medium",
        titlePattern: "结论先行",
      },
      samples: [{ title: "样文一", text: "第一段保留原文语感的样本摘录。" }],
    });
    await first.workspace.save(WorkspaceKind.WritingStyle, style);

    const initial = await first.tasks.claim({
      jobId: "job-1",
      taskId: "external-publish",
      fingerprint: "same-input",
      version: "1",
      effect: "unsafe",
      leaseMs: 1,
      now: "2026-07-14T00:00:00.000Z",
    });
    expect(initial.kind).toBe("claimed");
    first.close();

    const reopened = createSqliteDatabase(databasePath);
    await reopened.ensureSchema();
    const restoredIdentity = await reopened.workspace.get(WorkspaceKind.Identity, identity.id);
    expect(restoredIdentity?.forbiddenTopics).toEqual(["spam"]);

    const restoredKb = await reopened.workspace.get(WorkspaceKind.KnowledgeBase, kb.id);
    expect(restoredKb?.documents).toHaveLength(2);
    expect(restoredKb?.documents[1]?.fileName).toBe("b.md");

    const restoredStyle = await reopened.workspace.get(WorkspaceKind.WritingStyle, style.id);
    expect(restoredStyle?.samples).toEqual([
      { title: "样文一", text: "第一段保留原文语感的样本摘录。" },
    ]);

    // Removing parent knowledge base cascades child documents cleanly
    expect(await reopened.workspace.remove(WorkspaceKind.KnowledgeBase, kb.id)).toBe(true);
    expect(await reopened.workspace.get(WorkspaceKind.KnowledgeBase, kb.id)).toBeNull();

    const resumed = await reopened.tasks.claim({
      jobId: "job-1",
      taskId: "external-publish",
      fingerprint: "same-input",
      version: "1",
      effect: "unsafe",
      leaseMs: 1,
      now: "2026-07-14T00:00:01.000Z",
    });
    expect(resumed.kind).toBe("unknown");
    expect((await reopened.tasks.get("job-1", "external-publish"))?.status).toBe("unknown");
    reopened.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Drizzle SQLite job claims use atomic compare-and-set transition", async () => {
  const db = createSqliteDatabase(":memory:");
  await db.ensureSchema();
  try {
    const job = await db.jobs.create(createJob("article.generate", { planId: "plan-1" }));
    const input = { id: job.id, type: job.type, now: "2026-07-18T12:00:00.000Z" };

    const claims = await Promise.all([db.jobs.claim(input), db.jobs.claim(input)]);

    expect(claims.filter((claim) => claim.kind === "claimed")).toHaveLength(1);
    expect(claims.filter((claim) => claim.kind === "active")).toHaveLength(1);
    expect((await db.jobs.get(job.id))?.status).toBe("running");
  } finally {
    db.close();
  }
});

test("Drizzle SQLite run activities update in place and survive restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "trendpublish-drizzle-run-"));
  const databasePath = join(directory, "state.sqlite3");
  try {
    const first = createSqliteDatabase(databasePath);
    await first.ensureSchema();
    const runs = new RunManager(first.runs, first.jobs, new RuntimeEventHub());
    const run = await runs.createRun({
      kind: RunKind.Content,
      trigger: { kind: RunTriggerKind.Debug },
    });
    const session = await runs.createMainSession(run.id);
    const job = await first.jobs.create(
      createJob("article.generate", {}, new Date(), { runId: run.id, sessionId: session.id }),
    );
    await runs.onTaskActivity({
      jobId: job.id,
      taskId: "react/agent/tool/1/1-search_sources",
      attempt: 1,
      effect: "pure",
      input: { query: "AI" },
      status: "running",
      occurredAt: "2026-08-04T12:00:00.000Z",
    });
    await runs.onTaskActivity({
      jobId: job.id,
      taskId: "react/agent/tool/1/1-search_sources",
      attempt: 1,
      effect: "pure",
      output: { count: 3 },
      status: "succeeded",
      occurredAt: "2026-08-04T12:00:01.000Z",
    });
    await first.runs.setSchemaVersion?.("react-run-records", "1", "2026-08-04T12:00:02.000Z");
    first.close();

    const reopened = createSqliteDatabase(databasePath);
    await reopened.ensureSchema();
    const activities = await reopened.runs.listActivities(run.id);
    expect(activities).toHaveLength(1);
    expect(activities[0]?.sequence).toBe(2);
    expect(activities[0]?.status).toBe("succeeded");
    expect(activities[0]?.output).toEqual({ count: 3 });
    expect(await reopened.runs.getSchemaVersion?.("react-run-records")).toBe("1");
    reopened.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Drizzle SQLite ChatBot sessions, events, artifacts and cascade delete work atomically", async () => {
  const db = createSqliteDatabase(":memory:");
  await db.ensureSchema();
  try {
    const now = "2026-08-05T00:00:00.000Z";
    const session = await db.chats.createSession({
      protocolVersion: 2,
      id: "chat-lifecycle",
      profileId: "test/chat",
      profileVersion: "1",
      title: "测试",
      status: ChatSessionStatus.Active,
      subject: { kind: "test" },
      context: {},
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
    const turn = {
      protocolVersion: 2 as const,
      id: "turn-lifecycle-1",
      sessionId: session.id,
      clientTurnId: "client-lifecycle-1",
      status: ChatTurnStatus.Running,
      heartbeatAt: now,
      startedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    const started = await db.chats.startTurn(
      { ...session, activeTurnId: turn.id, revision: 2 },
      turn,
      {
        sessionId: session.id,
        turnId: turn.id,
        type: ChatEventType.TurnStarted,
        turn: { status: ChatTurnStatus.Running },
        occurredAt: now,
      },
    );
    const competing = { ...turn, id: "turn-lifecycle-2", clientTurnId: "client-lifecycle-2" };
    await expect(
      db.chats.startTurn(
        { ...started.session, activeTurnId: competing.id, revision: 3 },
        competing,
        {
          sessionId: session.id,
          turnId: competing.id,
          type: ChatEventType.TurnStarted,
          turn: { status: ChatTurnStatus.Running },
          occurredAt: now,
        },
      ),
    ).rejects.toThrow();

    await db.chats.settleTurn(
      { ...started.session, activeTurnId: undefined, revision: 3 },
      {
        ...started.turn,
        status: ChatTurnStatus.Completed,
        outcome: { kind: "message" },
        heartbeatAt: now,
        finishedAt: now,
        updatedAt: now,
      },
      {
        sessionId: session.id,
        turnId: turn.id,
        type: ChatEventType.TurnCompleted,
        turn: { status: ChatTurnStatus.Completed, outcome: { kind: "message" } },
        occurredAt: now,
      },
    );

    const artifact = await db.chats.createArtifact({
      id: "artifact-1",
      sessionId: session.id,
      ordinal: 1,
      kind: "template",
      schemaVersion: "template.v1",
      checksum: "checksum-1",
      payload: { prompt: "排版提示词" },
      status: ChatArtifactStatus.Proposed,
      createdAt: now,
      updatedAt: now,
    });
    expect((await db.chats.listEvents(session.id)).map((e) => e.sequence)).toEqual([1, 2]);
    expect(await db.chats.getTurnByClientId(session.id, competing.clientTurnId)).toBeNull();
    expect((await db.chats.getArtifact(artifact.id))?.checksum).toBe("checksum-1");

    // Foreign key ON DELETE CASCADE cleans up all dependent chat tables
    expect(await db.chats.deleteSession(session.id)).toBe(true);
    expect(await db.chats.getArtifact(artifact.id)).toBeNull();
    expect(await db.chats.listEvents(session.id)).toEqual([]);
  } finally {
    db.close();
  }
});
