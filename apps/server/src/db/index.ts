import type { ConnectionStore, CredentialStore } from "#connectors";
import type { ChatStore } from "#chatbot";
import type { JobStore, RunStore, TaskStore } from "#runtime";
import type { WorkspaceRepository } from "#workspace";
import { openSqliteDatabase, type DrizzleDatabase } from "./client.ts";
import { DrizzleChatStore } from "./chat-repository.ts";
import { DrizzleConnectionStore, DrizzleCredentialStore } from "./connector-repository.ts";
import {
  DrizzleConsumedSourceStore,
  type ConsumedSourceStore,
} from "./consumed-source-repository.ts";
import { DrizzleExecutorStore, type ExecutorStore } from "./executor-repository.ts";
import { DrizzleJobStore, DrizzleRunStore, DrizzleTaskStore } from "./runtime-repository.ts";
import { DrizzleSourceSignalStore, type SourceSignalStore } from "./source-signal-repository.ts";
import { DrizzleWorkspaceRepository } from "./workspace-repository.ts";

export * as schema from "./schema.ts";
export {
  canonicalizeSourceUrl,
  hashCanonicalUrl,
  type ConsumedSourceRecord,
  type ConsumedSourceScopeKind,
  type ConsumedSourceStore,
} from "./consumed-source-repository.ts";
export type {
  EnqueueDeliveryInput,
  ExecutorStore,
  StoredPublishDelivery,
} from "./executor-repository.ts";
export type {
  SourceSignalStore,
  StoredSourceSignal,
  UpsertSourceSignalInput,
} from "./source-signal-repository.ts";

export interface SqliteStateDatabase {
  readonly db: DrizzleDatabase;
  readonly workspace: WorkspaceRepository;
  readonly connections: ConnectionStore;
  readonly credentials: CredentialStore;
  readonly jobs: JobStore;
  readonly tasks: TaskStore;
  readonly runs: RunStore;
  readonly chats: ChatStore;
  readonly executors: ExecutorStore;
  readonly consumedSources: ConsumedSourceStore;
  readonly sourceSignals: SourceSignalStore;
  ensureSchema(): Promise<void>;
  close(): void;
}

export function createSqliteDatabase(databasePath: string): SqliteStateDatabase {
  const handle = openSqliteDatabase(databasePath);
  return {
    db: handle.db,
    workspace: new DrizzleWorkspaceRepository(handle),
    connections: new DrizzleConnectionStore(handle.db),
    credentials: new DrizzleCredentialStore(handle.db),
    jobs: new DrizzleJobStore(handle),
    tasks: new DrizzleTaskStore(handle),
    runs: new DrizzleRunStore(handle),
    chats: new DrizzleChatStore(handle),
    executors: new DrizzleExecutorStore(handle.db),
    consumedSources: new DrizzleConsumedSourceStore(handle.db),
    sourceSignals: new DrizzleSourceSignalStore(handle.db),
    ensureSchema: () => handle.ensureSchema(),
    close: () => handle.close(),
  };
}
