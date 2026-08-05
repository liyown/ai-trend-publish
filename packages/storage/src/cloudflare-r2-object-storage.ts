import {
  assertObjectKey,
  normalizeObjectMetadata,
  type ObjectMetadata,
  type ObjectStorage,
  type PutObjectInput,
  type StoredObject,
} from "./object-storage.ts";

export interface CloudflareR2Object {
  key: string;
  size: number;
  etag?: string;
  uploaded?: Date;
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
}

export interface CloudflareR2ObjectBody extends CloudflareR2Object {
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface CloudflareR2Bucket {
  put(
    key: string,
    value: Uint8Array,
    options?: {
      httpMetadata?: { contentType?: string };
      customMetadata?: Record<string, string>;
    },
  ): Promise<CloudflareR2Object | null>;
  get(key: string): Promise<CloudflareR2ObjectBody | null>;
  head(key: string): Promise<CloudflareR2Object | null>;
  delete(key: string): Promise<void>;
}

export interface CloudflareR2ObjectStorageOptions {
  bucket: CloudflareR2Bucket;
  prefix?: string;
}

export class CloudflareR2ObjectStorage implements ObjectStorage {
  private readonly prefix: string;

  constructor(private readonly options: CloudflareR2ObjectStorageOptions) {
    this.prefix = normalizePrefix(options.prefix);
  }

  async put(input: PutObjectInput): Promise<ObjectMetadata> {
    const key = assertObjectKey(input.key);
    const metadata = normalizeObjectMetadata(input.metadata);
    const result = await this.options.bucket.put(this.remoteKey(key), input.body, {
      ...(input.contentType ? { httpMetadata: { contentType: input.contentType } } : {}),
      ...(metadata ? { customMetadata: metadata } : {}),
    });
    return result
      ? toMetadata(key, result)
      : {
          key,
          size: input.body.byteLength,
          ...(input.contentType ? { contentType: input.contentType } : {}),
          ...(metadata ? { metadata } : {}),
        };
  }

  async get(keyValue: string): Promise<StoredObject | null> {
    const key = assertObjectKey(keyValue);
    const result = await this.options.bucket.get(this.remoteKey(key));
    if (!result) return null;
    return {
      ...toMetadata(key, result),
      body: new Uint8Array(await result.arrayBuffer()),
    };
  }

  async head(keyValue: string): Promise<ObjectMetadata | null> {
    const key = assertObjectKey(keyValue);
    const result = await this.options.bucket.head(this.remoteKey(key));
    return result ? toMetadata(key, result) : null;
  }

  async delete(keyValue: string): Promise<boolean> {
    const key = assertObjectKey(keyValue);
    if (!(await this.options.bucket.head(this.remoteKey(key)))) return false;
    await this.options.bucket.delete(this.remoteKey(key));
    return true;
  }

  private remoteKey(key: string): string {
    return `${this.prefix}${key}`;
  }
}

function toMetadata(key: string, object: CloudflareR2Object): ObjectMetadata {
  return {
    key,
    size: object.size,
    ...(object.httpMetadata?.contentType ? { contentType: object.httpMetadata.contentType } : {}),
    ...(object.etag ? { etag: object.etag } : {}),
    ...(object.uploaded ? { lastModified: object.uploaded.toISOString() } : {}),
    ...(normalizeObjectMetadata(object.customMetadata)
      ? { metadata: normalizeObjectMetadata(object.customMetadata) }
      : {}),
  };
}

function normalizePrefix(value: string | undefined): string {
  const prefix = value?.trim() ?? "";
  if (!prefix) return "";
  const normalized = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
  return `${assertObjectKey(normalized)}/`;
}
