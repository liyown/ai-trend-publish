import {
  PublicationBatchStatus,
  PublicationTargetStatus,
  type WritingStyle,
} from "@trendpublish/contracts";
import { complianceDiagnostics, verifyContentPackageChecksum } from "#article";
import type { ChatClient, ImageClient } from "#connectors";
import { describeUnknown, fingerprint, TaskNeedsAttentionError, type TaskContext } from "#runtime";
import type { ChannelAdapter } from "./adapter.ts";
import { adaptContentForWritingStyle } from "./content-adapter.ts";
import type { ChannelRegistry, PublicationTypeProfile } from "./profile.ts";
import { resolveWritingStyle, semanticWritingStyleSnapshot } from "./writing-styles.ts";
import type {
  ChannelAccount,
  PreparedPublication,
  PreparedPublicationInput,
  PublicationBatchResult,
  PublicationDestination,
  PublicationRequest,
  PublishReceipt,
  DestinationPublicationResult,
} from "./domain.ts";

export interface PreparedPublicationLookupQuery {
  packageId: string;
  destinationId: string;
  preparationKey: string;
}

export interface PublishExecutionOptions {
  /** 复用相同语义指纹的已冻结准备稿，避免重试时重复执行改写或生成封面。 */
  lookupPrepared?: (
    query: PreparedPublicationLookupQuery,
  ) => Promise<PreparedPublication | undefined>;
}

export interface PublicationRunnerOptions {
  now?: () => Date;
  resolveModel?: (
    contentPackage: PublicationRequest["contentPackage"],
  ) => Promise<ChatClient | undefined>;
  resolveImage?: (
    contentPackage: PublicationRequest["contentPackage"],
    destination: PublicationDestination,
    account: ChannelAccount,
  ) => Promise<ImageClient | undefined>;
  /** 解析自定义写作风格（内置预设自动解析）。 */
  resolveWritingStyle?: (id: string) => Promise<WritingStyle | null>;
  /** 回执台账：同一内容包+目的地已成功发布时复用回执，避免跨请求重复发布。 */
  lookupReceipt?: (packageId: string, destinationId: string) => Promise<PublishReceipt | undefined>;
  /** 可选默认准备稿查找器；可由单次 publish 调用覆盖。 */
  lookupPrepared?: (
    query: PreparedPublicationLookupQuery,
  ) => Promise<PreparedPublication | undefined>;
  /** 多目的地最大并发数（默认 3）。 */
  maxConcurrency?: number;
}

const DEFAULT_MAX_CONCURRENCY = 3;

export class PublicationRunner {
  private readonly now: () => Date;
  private readonly maxConcurrency: number;
  private readonly destinationLocks = new Map<
    string,
    { tail: Promise<void>; pending: number; lastSucceededReceipt?: PublishReceipt }
  >();

  constructor(
    private readonly channels: ChannelRegistry,
    private readonly options: PublicationRunnerOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.maxConcurrency = Math.max(
      1,
      Math.floor(options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY),
    );
  }

  async publish(
    request: PublicationRequest,
    task: TaskContext,
    executionOptions?: PublishExecutionOptions,
  ): Promise<PublicationBatchResult> {
    if (!(await verifyContentPackageChecksum(request.contentPackage))) {
      throw new Error(`内容包 ${request.contentPackage.id} 完整性校验失败`);
    }
    const requestInput = normalizedRequest(request);
    let model: ChatClient | undefined;
    let modelResolutionError: string | undefined;
    if (this.options.resolveModel) {
      try {
        model = await this.options.resolveModel(request.contentPackage);
      } catch (error) {
        // A broken model connection must only fail destinations that actually need it; generic
        // channels still publish independently.
        modelResolutionError = errorMessage(error);
      }
    }
    const requestId = await fingerprint(requestInput);
    await task.run(
      { id: "publication-request", version: "1", input: requestInput },
      async () => requestId,
    );

    const accounts = new Map(request.accounts.map((account) => [account.id, account]));
    const results = await mapWithConcurrency(
      request.destinations,
      this.maxConcurrency,
      async (destination) => {
        const account = accounts.get(destination.accountId);
        if (!account) {
          return failedDestination(
            destination,
            destination.accountId,
            "发布目的地引用的账号不存在",
          );
        }
        if (destination.channel !== account.channel) {
          return failedDestination(destination, account.id, "发布目的地与账号渠道不一致");
        }
        let adapter: ChannelAdapter;
        let profile: PublicationTypeProfile;
        try {
          profile = this.channels.getProfile(destination.channel, destination.publicationType);
          adapter = this.channels.getAdapter(destination.channel, destination.publicationType);
        } catch (error) {
          return failedDestination(destination, account.id, errorMessage(error));
        }
        return await this.withDestinationLock(
          `${request.contentPackage.id}:${destination.id}`,
          ({ previousReceipt, onSucceededReceipt }) =>
            this.publishDestination(
              request,
              destination,
              account,
              adapter,
              profile,
              model,
              modelResolutionError,
              task.scope(`destination:${destination.id}`),
              executionOptions,
              previousReceipt,
              onSucceededReceipt,
            ),
        );
      },
    );

    return {
      requestId,
      packageId: request.contentPackage.id,
      status: aggregateStatus(results),
      destinations: results,
    };
  }

  private async publishDestination(
    request: PublicationRequest,
    destination: PublicationDestination,
    account: ChannelAccount,
    adapter: ChannelAdapter,
    profile: PublicationTypeProfile,
    model: ChatClient | undefined,
    modelResolutionError: string | undefined,
    task: TaskContext,
    executionOptions: PublishExecutionOptions | undefined,
    previousReceipt: PublishReceipt | undefined,
    onSucceededReceipt: (receipt: PublishReceipt) => void,
  ): Promise<DestinationPublicationResult> {
    // 台账中已有成功回执（含人工核销补录）时直接复用，杜绝跨请求重复发布同一目的地。
    // 必须在解析可选图片连接之前完成，避免已成功目的地因图片连接被禁用而误报失败。
    const existingReceipt = await this.lookupExistingReceipt(
      request.contentPackage.id,
      destination.id,
      previousReceipt,
    );
    if (existingReceipt && existingReceipt.status === PublicationTargetStatus.Succeeded) {
      return {
        destinationId: destination.id,
        accountId: account.id,
        status: PublicationTargetStatus.Succeeded,
        receipt: existingReceipt,
      };
    }
    let image: ImageClient | undefined;
    try {
      const imageTools =
        profile.definition.publisherTools?.filter((tool) => tool.capability === "image") ?? [];
      if (imageTools.length > 0) {
        image = this.options.resolveImage
          ? await this.options.resolveImage(request.contentPackage, destination, account)
          : undefined;
        if (!image && imageTools.some((tool) => tool.required)) {
          throw new Error("发布账号未配置可用的图片生成连接");
        }
      }
    } catch (error) {
      return failedDestination(destination, account.id, errorMessage(error));
    }
    let prepared: PreparedPublication;
    try {
      const resolvedStyle = await resolveWritingStyle({
        destination,
        account,
        options: { getStyle: this.options.resolveWritingStyle },
      });
      const adapterFingerprint = await adapter.prepareFingerprint?.(destination, account);
      const preparationInput = {
        packageChecksum: request.contentPackage.checksum,
        ...(resolvedStyle
          ? { writingStyle: semanticWritingStyleSnapshot(resolvedStyle.style) }
          : {}),
        ...(adapterFingerprint !== undefined ? { adapterFingerprint } : {}),
        destination,
        account: semanticAccountSnapshot(account),
        adapter: { id: adapter.id, version: adapter.version },
      };
      const preparationKey = await fingerprint(preparationInput);

      const lookupPrepared = executionOptions?.lookupPrepared ?? this.options.lookupPrepared;
      const reusable = lookupPrepared
        ? await lookupPrepared({
            packageId: request.contentPackage.id,
            destinationId: destination.id,
            preparationKey,
          })
        : undefined;

      if (
        reusable &&
        reusable.preparationKey === preparationKey &&
        reusable.packageChecksum === request.contentPackage.checksum &&
        reusable.destinationId === destination.id &&
        reusable.accountId === account.id &&
        reusable.adapterId === adapter.id &&
        reusable.adapterVersion === adapter.version
      ) {
        prepared = reusable;
      } else {
        let effectivePackage = request.contentPackage;
        let adaptation: PreparedPublicationInput["adaptation"];
        if (resolvedStyle) {
          if (!model) {
            throw new Error("启用写作风格改写需要可用的对话模型连接");
          }
          const styleSnapshot = semanticWritingStyleSnapshot(resolvedStyle.style);
          const adapted = await task.run(
            {
              id: "adapt",
              version: "1",
              input: {
                packageChecksum: request.contentPackage.checksum,
                writingStyle: styleSnapshot,
              },
            },
            (signal, adaptTask) =>
              adaptContentForWritingStyle({
                contentPackage: request.contentPackage,
                writingStyle: resolvedStyle.style,
                model,
                signal,
                traceId: adaptTask.jobId,
                taskId: adaptTask.taskId,
              }),
          );
          adaptation = adapted.adaptation;
          effectivePackage = {
            ...request.contentPackage,
            source: adapted.source,
            document: adapted.document,
          };
        }
        const input = await task.run(
          {
            id: "prepare",
            version: adapter.version,
            input: preparationInput,
          },
          async () =>
            adapter.prepare(effectivePackage, destination, account, {
              task: task.scope("prepare-internal"),
              model,
              image,
              now: this.now,
            }),
        );
        assertPreparedCompliance(request.contentPackage.identity, input);
        prepared = await freezePreparedPublication({
          input: adaptation ? { ...input, adaptation } : input,
          preparationKey,
          contentPackage: request.contentPackage,
          destination,
          account,
          adapter,
          createdAt: this.now().toISOString(),
        });
      }
    } catch (error) {
      const unknown = error instanceof TaskNeedsAttentionError;
      const message =
        !model && modelResolutionError
          ? `${errorMessage(error)}（模型连接不可用：${modelResolutionError}）`
          : errorMessage(error);
      return {
        destinationId: destination.id,
        accountId: account.id,
        status: unknown ? PublicationTargetStatus.Unknown : PublicationTargetStatus.Failed,
        error: message,
      };
    }

    // 幂等键只覆盖语义内容；账号的装饰性 revision/名称变化不应使崩溃恢复撞指纹冲突。
    const idempotencyKey = await fingerprint({
      preparedChecksum: prepared.checksum,
      packageChecksum: request.contentPackage.checksum,
      destinationId: destination.id,
      accountId: account.id,
      adapterId: adapter.id,
      adapterVersion: adapter.version,
    });

    try {
      const receipt = await adapter.publish(prepared, account, {
        task: task.scope("publish"),
        idempotencyKey,
        now: this.now,
      });
      const savedReceipt = await task.run(
        {
          id: "receipt",
          version: "1",
          input: { preparedChecksum: prepared.checksum, receipt },
        },
        async () => receipt,
      );
      if (savedReceipt.status === PublicationTargetStatus.Succeeded) {
        onSucceededReceipt(savedReceipt);
      }
      return destinationResult(destination, account, prepared, savedReceipt);
    } catch (error) {
      const unknown = error instanceof TaskNeedsAttentionError;
      return {
        destinationId: destination.id,
        accountId: account.id,
        status: unknown ? PublicationTargetStatus.Unknown : PublicationTargetStatus.Failed,
        prepared,
        error: errorMessage(error),
      };
    }
  }

  private async lookupExistingReceipt(
    packageId: string,
    destinationId: string,
    previousReceipt: PublishReceipt | undefined,
  ): Promise<PublishReceipt | undefined> {
    const ledger = await this.options.lookupReceipt?.(packageId, destinationId);
    if (ledger?.status === PublicationTargetStatus.Succeeded) return ledger;
    if (previousReceipt?.status === PublicationTargetStatus.Succeeded) return previousReceipt;
    return ledger;
  }

  private async withDestinationLock<T>(
    key: string,
    action: (state: {
      previousReceipt?: PublishReceipt;
      onSucceededReceipt: (receipt: PublishReceipt) => void;
    }) => Promise<T>,
  ): Promise<T> {
    let state = this.destinationLocks.get(key);
    let previous: Promise<void>;
    if (state) {
      previous = state.tail;
      state.pending += 1;
    } else {
      state = { tail: Promise.resolve(), pending: 1 };
      this.destinationLocks.set(key, state);
      previous = Promise.resolve();
    }
    const currentState = state;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.catch(() => undefined).then(() => gate);
    currentState.tail = tail;
    await previous.catch(() => undefined);
    const previousReceipt = currentState.lastSucceededReceipt;
    try {
      return await action({
        ...(previousReceipt ? { previousReceipt } : {}),
        onSucceededReceipt: (receipt) => {
          currentState.lastSucceededReceipt = receipt;
        },
      });
    } finally {
      currentState.pending -= 1;
      release();
      if (currentState.pending === 0) {
        this.destinationLocks.delete(key);
      }
    }
  }
}

async function freezePreparedPublication({
  input,
  preparationKey,
  contentPackage,
  destination,
  account,
  adapter,
  createdAt,
}: {
  input: PreparedPublicationInput;
  preparationKey: string;
  contentPackage: PublicationRequest["contentPackage"];
  destination: PublicationDestination;
  account: ChannelAccount;
  adapter: ChannelAdapter;
  createdAt: string;
}): Promise<PreparedPublication> {
  const semanticPayload = {
    ...structuredClone(input),
    packageId: contentPackage.id,
    packageChecksum: contentPackage.checksum,
    destinationId: destination.id,
    accountId: account.id,
    adapterId: adapter.id,
    adapterVersion: adapter.version,
  };
  // checksum 只覆盖语义内容；accountRevision 仅作审计字段保留，不参与指纹，
  // 以免账号改名/轮换凭证等装饰性修订使既有检查点失效。
  const checksum = await fingerprint(semanticPayload);
  return {
    id: `prepared_${checksum.slice(0, 24)}`,
    checksum,
    preparationKey,
    ...semanticPayload,
    accountRevision: account.revision,
    createdAt,
  };
}

function normalizedRequest(request: PublicationRequest): unknown {
  return {
    packageId: request.contentPackage.id,
    packageChecksum: request.contentPackage.checksum,
    destinations: [...request.destinations]
      .map((destination) => structuredClone(destination))
      .sort((left, right) => left.id.localeCompare(right.id)),
    accounts: [...request.accounts]
      .map(semanticAccountSnapshot)
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
}

/** 只含影响发布产物的语义字段；排除装饰性的 name 与 revision，避免其变化破坏检查点复用。 */
function semanticAccountSnapshot(account: ChannelAccount) {
  return {
    id: account.id,
    channel: account.channel,
    connectionId: account.connectionId,
    config: structuredClone(account.config),
    publisher: structuredClone(account.publisher),
  };
}

function destinationResult(
  destination: PublicationDestination,
  account: ChannelAccount,
  prepared: PreparedPublication,
  receipt: PublishReceipt,
): DestinationPublicationResult {
  const nonError =
    receipt.status === PublicationTargetStatus.Succeeded ||
    receipt.status === PublicationTargetStatus.PendingExecutor ||
    receipt.status === PublicationTargetStatus.Executing;
  return {
    destinationId: destination.id,
    accountId: account.id,
    status: receipt.status,
    prepared,
    receipt,
    error: nonError ? undefined : receipt.message,
  };
}

function failedDestination(
  destination: PublicationDestination,
  accountId: string,
  error: string,
): DestinationPublicationResult {
  return {
    destinationId: destination.id,
    accountId,
    status: PublicationTargetStatus.Failed,
    error,
  };
}

function aggregateStatus(results: DestinationPublicationResult[]): PublicationBatchStatus {
  if (results.some((result) => result.status === PublicationTargetStatus.Unknown)) {
    return PublicationBatchStatus.NeedsAttention;
  }
  const successes = results.filter(
    (result) => result.status === PublicationTargetStatus.Succeeded,
  ).length;
  if (successes === results.length && results.length > 0) {
    return PublicationBatchStatus.Succeeded;
  }
  const hasPending = results.some(
    (result) =>
      result.status === PublicationTargetStatus.PendingExecutor ||
      result.status === PublicationTargetStatus.Executing,
  );
  if (hasPending) {
    return results.some((result) => result.status === PublicationTargetStatus.Failed)
      ? PublicationBatchStatus.Partial
      : PublicationBatchStatus.Pending;
  }
  if (successes > 0) return PublicationBatchStatus.Partial;
  return PublicationBatchStatus.Failed;
}

function errorMessage(error: unknown): string {
  return describeUnknown(error);
}

/** Channel preparation can rewrite title/digest/body; re-check forbidden identity topics before freezing. */
function assertPreparedCompliance(
  identity: PublicationRequest["contentPackage"]["identity"],
  prepared: PreparedPublicationInput,
): void {
  const bodyText =
    prepared.body.format === "html"
      ? prepared.body.content
          .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
          .replace(/<[^>]+>/g, " ")
      : prepared.body.content;
  const blockers = complianceDiagnostics({
    sourceHash: "prepared",
    title: prepared.title,
    digest: prepared.digest,
    bodyMarkdown: bodyText,
    identity,
  }).filter((diagnostic) => diagnostic.severity === "blocker");
  if (blockers.length) {
    throw new Error(blockers.map((diagnostic) => diagnostic.message).join("；"));
  }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!items.length) return [];
  const results = Array.from<R>({ length: items.length });
  let nextIndex = 0;
  const runnerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: runnerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await worker(items[index]!, index);
      }
    }),
  );
  return results;
}
