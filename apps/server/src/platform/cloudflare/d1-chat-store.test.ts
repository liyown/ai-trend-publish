import { equal, match } from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  ChatEventType,
  ChatSessionStatus,
  ChatTurnStatus,
  type ChatSession,
} from "@trendpublish/contracts";
import type { CloudflareD1Database, CloudflareD1PreparedStatement } from "./cloudflare-bindings.ts";
import { D1ChatStore } from "./d1-chat-store.ts";

test("D1 appends sequence allocation and the persistent event in one batch", async () => {
  const database = new FakeD1Database();
  const store = new D1ChatStore(database);

  const event = await store.appendEvent({
    sessionId: "chat-1",
    type: ChatEventType.UserMessage,
    content: "消息",
    occurredAt: "2026-08-05T00:00:00.000Z",
  });

  equal(event.protocolVersion, 2);
  equal(event.sequence, 1);
  equal(database.batches.length, 1);
  equal(database.batches[0]?.length, 2);
  match(database.batches[0]![0]!.query, /chat_event_sequences/);
  match(database.batches[0]![1]!.query, /INSERT INTO chat_events/);
});

test("D1 starts a Turn, advances the Session revision and writes its lifecycle in one batch", async () => {
  const now = "2026-08-05T00:00:00.000Z";
  const current: ChatSession = {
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
  };
  const database = new FakeD1Database(current);
  const store = new D1ChatStore(database);
  const turn = {
    protocolVersion: 2 as const,
    id: "turn-1",
    sessionId: current.id,
    clientTurnId: "client-turn-1",
    status: ChatTurnStatus.Running,
    heartbeatAt: now,
    startedAt: now,
    createdAt: now,
    updatedAt: now,
  };

  const started = await store.startTurn({ ...current, activeTurnId: turn.id, revision: 2 }, turn, {
    sessionId: current.id,
    turnId: turn.id,
    type: ChatEventType.TurnStarted,
    turn: { status: ChatTurnStatus.Running },
    occurredAt: now,
  });

  equal(started.event.sequence, 1);
  equal(started.turn.firstSequence, 1);
  equal(database.batches.length, 1);
  equal(database.batches[0]?.length, 4);
  match(database.batches[0]![2]!.query, /WHERE id = \? AND revision = \?/);
  match(database.batches[0]![3]!.query, /INSERT INTO chat_events/);
});

class FakeD1Statement implements CloudflareD1PreparedStatement {
  values: unknown[] = [];

  constructor(
    readonly query: string,
    private readonly database: FakeD1Database,
  ) {}

  bind(...values: unknown[]): CloudflareD1PreparedStatement {
    this.values = values;
    return this;
  }

  run<T = unknown>(): Promise<{ success: boolean; meta: unknown; results?: T[] }> {
    return Promise.resolve({ success: true, meta: { changes: 1 }, results: [] });
  }

  all<T = unknown>(): Promise<{ success: boolean; results: T[]; meta: unknown }> {
    return Promise.resolve({ success: true, results: [], meta: {} });
  }

  first<T = unknown>(): Promise<T | null> {
    if (this.query.includes("SELECT session_json")) {
      return Promise.resolve(
        this.database.session
          ? ({ session_json: JSON.stringify(this.database.session) } as T)
          : null,
      );
    }
    if (this.query.includes("SELECT last_sequence")) return Promise.resolve(null);
    return Promise.resolve(null);
  }
}

class FakeD1Database implements CloudflareD1Database {
  readonly batches: FakeD1Statement[][] = [];

  constructor(readonly session?: ChatSession) {}

  prepare(query: string): CloudflareD1PreparedStatement {
    return new FakeD1Statement(query, this);
  }

  batch(statements: CloudflareD1PreparedStatement[]): Promise<unknown[]> {
    this.batches.push(statements as FakeD1Statement[]);
    return Promise.resolve(statements.map(() => ({ success: true, meta: { changes: 1 } })));
  }

  exec(): Promise<{ count: number; duration: number }> {
    return Promise.resolve({ count: 0, duration: 0 });
  }
}
