import type { ContentPackage } from "#article";
import type { ChatClient, ImageClient } from "#connectors";
import type { TaskContext } from "#runtime";
import type {
  ChannelAccount,
  PreparedPublication,
  PreparedPublicationInput,
  PublishReceipt,
  PublicationDestination,
} from "./domain.ts";

export interface PreparePublicationContext {
  task: TaskContext;
  model?: ChatClient;
  image?: ImageClient;
  now(): Date;
}

export interface PublishPublicationContext {
  task: TaskContext;
  idempotencyKey: string;
  now(): Date;
}

export interface ChannelAdapter {
  id: string;
  version: string;
  channel: string;
  publicationType: string;
  /** Optional channel-specific semantic inputs (e.g., active layout template checksum) affecting `prepare`. */
  prepareFingerprint?(
    destination: PublicationDestination,
    account: ChannelAccount,
  ): Promise<Record<string, unknown>> | Record<string, unknown>;
  /**
   * 可选：昂贵的内容准备（改写、生图、排版）之前的只读检查。
   * 用于提前发现账号凭证或接口权限问题，避免生成数分钟后才在上传/写入阶段失败。
   */
  preflight?(
    destination: PublicationDestination,
    account: ChannelAccount,
    context: { signal: AbortSignal },
  ): Promise<void>;
  prepare(
    contentPackage: ContentPackage,
    destination: PublicationDestination,
    account: ChannelAccount,
    context: PreparePublicationContext,
  ): Promise<PreparedPublicationInput>;
  publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: PublishPublicationContext,
  ): Promise<PublishReceipt>;
}

export class ChannelAdapterRegistry {
  private readonly adapters = new Map<string, ChannelAdapter>();

  constructor(adapters: ChannelAdapter[] = []) {
    for (const adapter of adapters) this.register(adapter);
  }

  register(adapter: ChannelAdapter): void {
    const key = `${adapter.channel}:${adapter.publicationType}`;
    if (this.adapters.has(key)) {
      throw new Error(`渠道发布类型 ${key} 已经注册发布适配器`);
    }
    this.adapters.set(key, adapter);
  }

  get(channel: string, publicationType: string): ChannelAdapter {
    const adapter = this.adapters.get(`${channel}:${publicationType}`);
    if (!adapter) throw new Error(`渠道 ${channel} 不支持发布类型 ${publicationType}`);
    return adapter;
  }
}
