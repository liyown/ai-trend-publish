import { equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync as Database } from "node:sqlite";
import { test } from "vite-plus/test";
import {
  ChatArtifactStatus,
  ChatEventType,
  ChatSessionStatus,
  ChatTurnStatus,
  RunKind,
  RunTriggerKind,
} from "@trendpublish/contracts";
import { createWorkspaceEntity } from "@trendpublish/core/workspace";
import { createJob, RunManager, RuntimeEventHub } from "@trendpublish/runtime";
import {
  asChatStore,
  asJobStore,
  asRunStore,
  asTaskStore,
  SQLiteStateStore,
} from "./sqlite-state-store.ts";

test("SQLite state survives restart and persists unknown unsafe outcomes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "trendpublish-state-"));
  const databasePath = join(directory, "state.sqlite3");
  try {
    const first = new SQLiteStateStore(databasePath);
    await first.ensureSchema();
    const identity = createWorkspaceEntity({
      id: "identity-1",
      name: "Test",
      enabled: true,
      positioning: "Positioning",
      audience: "Audience",
      tone: "Tone",
      forbiddenTopics: [],
    });
    await first.save("identity", identity);
    const tasks = asTaskStore(first);
    const initial = await tasks.claim({
      jobId: "job-1",
      taskId: "external-publish",
      fingerprint: "same-input",
      version: "1",
      effect: "unsafe",
      leaseMs: 1,
      now: "2026-07-14T00:00:00.000Z",
    });
    equal(initial.kind, "claimed");
    first.close();

    const reopened = new SQLiteStateStore(databasePath);
    await reopened.ensureSchema();
    ok(await reopened.get("identity", identity.id));
    const resumedTasks = asTaskStore(reopened);
    const resumed = await resumedTasks.claim({
      jobId: "job-1",
      taskId: "external-publish",
      fingerprint: "same-input",
      version: "1",
      effect: "unsafe",
      leaseMs: 1,
      now: "2026-07-14T00:00:01.000Z",
    });
    equal(resumed.kind, "unknown");
    equal((await resumedTasks.get("job-1", "external-publish"))?.status, "unknown");
    reopened.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("SQLite job claims use a compare-and-set transition", async () => {
  const directory = await mkdtemp(join(tmpdir(), "trendpublish-job-claim-"));
  const databasePath = join(directory, "state.sqlite3");
  try {
    const state = new SQLiteStateStore(databasePath);
    await state.ensureSchema();
    const jobs = asJobStore(state);
    const job = await jobs.create(createJob("article.generate", { planId: "plan-1" }));
    const input = {
      id: job.id,
      type: job.type,
      now: "2026-07-18T12:00:00.000Z",
    };

    const claims = await Promise.all([jobs.claim(input), jobs.claim(input)]);

    equal(claims.filter((claim) => claim.kind === "claimed").length, 1);
    equal(claims.filter((claim) => claim.kind === "active").length, 1);
    equal((await jobs.get(job.id))?.status, "running");
    state.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("SQLite run activities update in place and survive restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "trendpublish-run-state-"));
  const databasePath = join(directory, "state.sqlite3");
  try {
    const first = new SQLiteStateStore(databasePath);
    await first.ensureSchema();
    const jobs = asJobStore(first);
    const runs = new RunManager(asRunStore(first), jobs, new RuntimeEventHub());
    const run = await runs.createRun({
      kind: RunKind.Content,
      trigger: { kind: RunTriggerKind.Debug },
    });
    const session = await runs.createMainSession(run.id);
    const job = await jobs.create(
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
    await asRunStore(first).setSchemaVersion?.(
      "react-run-records",
      "1",
      "2026-08-04T12:00:02.000Z",
    );
    first.close();

    const reopened = new SQLiteStateStore(databasePath);
    await reopened.ensureSchema();
    const activities = await asRunStore(reopened).listActivities(run.id);
    equal(activities.length, 1);
    equal(activities[0]?.sequence, 2);
    equal(activities[0]?.status, "succeeded");
    equal(JSON.stringify(activities[0]?.output), JSON.stringify({ count: 3 }));
    equal(await asRunStore(reopened).getSchemaVersion?.("react-run-records"), "1");
    reopened.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("SQLite ChatBot sessions, events and artifacts survive restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "trendpublish-chat-state-"));
  const databasePath = join(directory, "state.sqlite3");
  try {
    const first = new SQLiteStateStore(databasePath);
    await first.ensureSchema();
    const chats = asChatStore(first);
    const now = "2026-08-05T00:00:00.000Z";
    await chats.createSession({
      protocolVersion: 2,
      id: "chat-1",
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
    await chats.appendEvent({
      sessionId: "chat-1",
      type: "message.user",
      content: "持久消息",
      occurredAt: now,
    });
    const preview = {
      id: "preview-1",
      contentPackageId: "package-1",
      receipt: "receipt-1",
      expiresAt: "2026-08-05T00:30:00.000Z",
      result: { content: { html: "<p>preview</p>" } },
      createdAt: now,
    };
    const artifact = await chats.createArtifact({
      id: "artifact-1",
      sessionId: "chat-1",
      ordinal: 1,
      kind: "template",
      schemaVersion: "template.v1",
      checksum: "checksum-1",
      payload: { prompt: "排版提示词" },
      status: ChatArtifactStatus.Proposed,
      createdAt: now,
      updatedAt: now,
    });
    await chats.updateArtifact({
      ...artifact,
      status: ChatArtifactStatus.Previewed,
      preview,
      previews: [preview],
      updatedAt: "2026-08-05T00:01:00.000Z",
    });
    first.close();

    const reopened = new SQLiteStateStore(databasePath);
    await reopened.ensureSchema();
    const restored = asChatStore(reopened);
    equal((await restored.getSession("chat-1"))?.title, "测试");
    equal((await restored.listEvents("chat-1"))[0]?.content, "持久消息");
    const restoredArtifact = await restored.getArtifact("artifact-1");
    equal(restoredArtifact?.status, ChatArtifactStatus.Previewed);
    equal(restoredArtifact?.preview?.id, "preview-1");
    equal(restoredArtifact?.previews?.length, 1);
    reopened.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("SQLite ChatBot lifecycle writes are atomic and do not consume a sequence on conflict", async () => {
  const directory = await mkdtemp(join(tmpdir(), "trendpublish-chat-lifecycle-"));
  const databasePath = join(directory, "state.sqlite3");
  try {
    const state = new SQLiteStateStore(databasePath);
    await state.ensureSchema();
    const chats = asChatStore(state);
    const now = "2026-08-05T00:00:00.000Z";
    const session = await chats.createSession({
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
    const started = await chats.startTurn(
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
    let conflict = false;
    try {
      await chats.startTurn(
        { ...started.session, activeTurnId: competing.id, revision: 3 },
        competing,
        {
          sessionId: session.id,
          turnId: competing.id,
          type: ChatEventType.TurnStarted,
          turn: { status: ChatTurnStatus.Running },
          occurredAt: now,
        },
      );
    } catch {
      conflict = true;
    }
    equal(conflict, true);
    await chats.settleTurn(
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

    equal((await chats.listEvents(session.id)).length, 2);
    equal((await chats.listEvents(session.id))[1]?.sequence, 2);
    equal(await chats.getTurnByClientId(session.id, competing.clientTurnId), null);
    state.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("SQLite migrates legacy ChatBot records to protocol v2 idempotently", async () => {
  const directory = await mkdtemp(join(tmpdir(), "trendpublish-chat-migration-"));
  const databasePath = join(directory, "state.sqlite3");
  try {
    const legacy = new Database(databasePath);
    for (const file of ["0002_react_runs.sql", "0003_chatbot.sql"]) {
      legacy.exec(
        readFileSync(resolve(import.meta.dirname, "../../../../../migrations", file), "utf8"),
      );
    }
    const now = "2026-08-04T00:00:00.000Z";
    legacy
      .prepare(
        `INSERT INTO chat_sessions
         (id, profile_id, status, subject_kind, revision, session_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "legacy-chat",
        "test/chat",
        "generating",
        "test",
        1,
        JSON.stringify({
          id: "legacy-chat",
          profileId: "test/chat",
          profileVersion: "1",
          title: "旧会话",
          status: "generating",
          subject: { kind: "test" },
          context: {},
          activeTurnId: "legacy-turn",
          revision: 1,
          createdAt: now,
          updatedAt: now,
        }),
        now,
        now,
      );
    legacy
      .prepare(
        `INSERT INTO chat_turns
         (id, session_id, client_turn_id, status, turn_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "legacy-turn",
        "legacy-chat",
        "legacy-client-turn",
        "interrupted",
        JSON.stringify({
          id: "legacy-turn",
          sessionId: "legacy-chat",
          clientTurnId: "legacy-client-turn",
          status: "interrupted",
          error: "旧连接中断",
          createdAt: now,
          updatedAt: now,
        }),
        now,
        now,
      );
    const legacyEvents = [
      {
        id: "legacy-message",
        sequence: 1,
        type: "assistant_message",
        value: { content: "必须保留的正文" },
      },
      {
        id: "legacy-tool",
        sequence: 2,
        type: "tool_started",
        value: {
          tool: {
            callId: "call-1",
            name: "ask_user",
            label: "提问",
            input: { secret: "不得保留" },
          },
        },
      },
      {
        id: "legacy-interruption",
        sequence: 3,
        type: "turn_interrupted",
        value: { turnId: "legacy-turn", content: "历史回复已中断" },
      },
    ];
    for (const event of legacyEvents) {
      legacy
        .prepare(
          `INSERT INTO chat_events
           (id, session_id, sequence, type, event_json, occurred_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          event.id,
          "legacy-chat",
          event.sequence,
          event.type,
          JSON.stringify({
            id: event.id,
            sessionId: "legacy-chat",
            sequence: event.sequence,
            type: event.type,
            ...event.value,
            occurredAt: now,
          }),
          now,
        );
    }
    legacy
      .prepare(
        `INSERT INTO chat_artifacts
         (id, session_id, ordinal, checksum, status, artifact_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "legacy-artifact",
        "legacy-chat",
        1,
        "legacy-checksum",
        "confirmed",
        JSON.stringify({ id: "legacy-artifact", sessionId: "legacy-chat", status: "confirmed" }),
        now,
        now,
      );
    legacy.close();

    const migrated = new SQLiteStateStore(databasePath);
    await migrated.ensureSchema();
    await migrated.ensureSchema();
    const chats = asChatStore(migrated);
    const session = await chats.getSession("legacy-chat");
    const turn = await chats.getTurn("legacy-turn");
    const events = await chats.listEvents("legacy-chat");

    equal(session?.protocolVersion, 2);
    equal(session?.status, ChatSessionStatus.Completed);
    equal(turn?.protocolVersion, 2);
    equal(turn?.error?.code, "runtime_restarted");
    equal(turn?.heartbeatAt, now);
    equal(events.length, 3);
    equal(events[0]?.type, ChatEventType.AssistantMessage);
    equal(events[0]?.content, "必须保留的正文");
    equal(events[1]?.type, ChatEventType.ToolStarted);
    ok(
      events[1]?.type === ChatEventType.ToolStarted &&
        !JSON.stringify(events[1]).includes("secret"),
    );
    equal(
      events[1]?.type === ChatEventType.ToolStarted ? events[1].tool.category : undefined,
      "interaction",
    );
    equal(events[2]?.type, ChatEventType.TurnInterrupted);
    equal(
      events[2]?.type === ChatEventType.TurnInterrupted ? events[2].turn.error?.code : undefined,
      "runtime_restarted",
    );
    equal(await migrated.getSchemaVersion("chatbot-protocol"), "2");
    migrated.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
