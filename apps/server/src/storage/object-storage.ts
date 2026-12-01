const OBJECT_URI_PROTOCOL = "object:";
const OBJECT_KEY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/;

export interface ObjectMetadata {
  key: string;
  size: number;
  contentType?: string;
  etag?: string;
  lastModified?: string;
  metadata?: Record<string, string>;
}

export interface StoredObject extends ObjectMetadata {
  body: Uint8Array;
}

export interface PutObjectInput {
  key: string;
  body: Uint8Array;
  contentType?: string;
  metadata?: Record<string, string>;
}

export interface ObjectStorage {
  put(input: PutObjectInput): Promise<ObjectMetadata>;
  get(key: string): Promise<StoredObject | null>;
  head(key: string): Promise<ObjectMetadata | null>;
  delete(key: string): Promise<boolean>;
}

export type ObjectStorageReader = Pick<ObjectStorage, "get" | "head">;

export class MemoryObjectStorage implements ObjectStorage {
  private readonly entries = new Map<string, StoredObject>();

  put(input: PutObjectInput): Promise<ObjectMetadata> {
    const key = assertObjectKey(input.key);
    const stored: StoredObject = {
      key,
      body: new Uint8Array(input.body),
      size: input.body.byteLength,
      lastModified: new Date().toISOString(),
      ...(input.contentType ? { contentType: input.contentType } : {}),
      ...(normalizeObjectMetadata(input.metadata)
        ? { metadata: normalizeObjectMetadata(input.metadata) }
        : {}),
    };
    this.entries.set(key, stored);
    return Promise.resolve(withoutBody(stored));
  }

  get(keyValue: string): Promise<StoredObject | null> {
    const stored = this.entries.get(assertObjectKey(keyValue));
    return Promise.resolve(
      stored ? { ...structuredClone(stored), body: new Uint8Array(stored.body) } : null,
    );
  }

  head(keyValue: string): Promise<ObjectMetadata | null> {
    const stored = this.entries.get(assertObjectKey(keyValue));
    return Promise.resolve(stored ? withoutBody(stored) : null);
  }

  delete(keyValue: string): Promise<boolean> {
    return Promise.resolve(this.entries.delete(assertObjectKey(keyValue)));
  }
}

export function assertObjectKey(value: string): string {
  const key = value.trim();
  if (!key || key.length > 1024) throw new Error("对象 key 长度无效");
  if (!OBJECT_KEY_PATTERN.test(key) || key.includes("\\")) {
    throw new Error(`对象 key 包含不安全字符：${value}`);
  }
  const segments = key.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error(`对象 key 路径无效：${value}`);
  }
  return key;
}

export function objectStorageUri(key: string): string {
  return `${OBJECT_URI_PROTOCOL}//${assertObjectKey(key)}`;
}

export function parseObjectStorageUri(value: string): string | null {
  const prefix = `${OBJECT_URI_PROTOCOL}//`;
  if (!value.startsWith(prefix)) return null;
  try {
    return assertObjectKey(value.slice(prefix.length));
  } catch {
    return null;
  }
}

export function normalizeObjectMetadata(
  metadata: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!metadata) return undefined;
  const entries = Object.entries(metadata)
    .filter(([key, value]) => key.trim() && typeof value === "string")
    .map(([key, value]) => [key.trim(), value] as const);
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function withoutBody(value: StoredObject): ObjectMetadata {
  const { body: _, ...metadata } = structuredClone(value);
  return metadata;
}
