import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import {
  assertObjectKey,
  normalizeObjectMetadata,
  type ObjectMetadata,
  type ObjectStorage,
  type PutObjectInput,
  type StoredObject,
} from "./object-storage.ts";

interface S3CommandClient {
  send(command: unknown): Promise<any>;
}

export interface S3ObjectStorageOptions {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
  prefix?: string;
  client?: S3CommandClient;
}

export class S3ObjectStorage implements ObjectStorage {
  private readonly bucket: string;
  private readonly prefix: string;
  private readonly client: S3CommandClient;

  constructor(options: S3ObjectStorageOptions) {
    this.bucket = required(options.bucket, "S3 bucket");
    const region = required(options.region, "S3 region");
    if (Boolean(options.accessKeyId) !== Boolean(options.secretAccessKey)) {
      throw new Error("S3 access key 和 secret key 必须同时配置");
    }
    this.prefix = normalizePrefix(options.prefix);
    const config: S3ClientConfig = {
      region,
      ...(options.endpoint ? { endpoint: options.endpoint } : {}),
      ...(options.forcePathStyle !== undefined ? { forcePathStyle: options.forcePathStyle } : {}),
      ...(options.accessKeyId && options.secretAccessKey
        ? {
            credentials: {
              accessKeyId: options.accessKeyId,
              secretAccessKey: options.secretAccessKey,
            },
          }
        : {}),
    };
    this.client = options.client ?? new S3Client(config);
  }

  async put(input: PutObjectInput): Promise<ObjectMetadata> {
    const key = assertObjectKey(input.key);
    const output = await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.remoteKey(key),
        Body: input.body,
        ...(input.contentType ? { ContentType: input.contentType } : {}),
        ...(normalizeObjectMetadata(input.metadata)
          ? { Metadata: normalizeObjectMetadata(input.metadata) }
          : {}),
      }),
    );
    return {
      key,
      size: input.body.byteLength,
      ...(input.contentType ? { contentType: input.contentType } : {}),
      ...(output.ETag ? { etag: output.ETag } : {}),
      ...(normalizeObjectMetadata(input.metadata)
        ? { metadata: normalizeObjectMetadata(input.metadata) }
        : {}),
    };
  }

  async get(keyValue: string): Promise<StoredObject | null> {
    const key = assertObjectKey(keyValue);
    try {
      const output = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: this.remoteKey(key) }),
      );
      const body = await bodyToBytes(output.Body);
      return {
        key,
        body,
        size: output.ContentLength ?? body.byteLength,
        ...(output.ContentType ? { contentType: output.ContentType } : {}),
        ...(output.ETag ? { etag: output.ETag } : {}),
        ...(output.LastModified
          ? { lastModified: new Date(output.LastModified).toISOString() }
          : {}),
        ...(normalizeObjectMetadata(output.Metadata)
          ? { metadata: normalizeObjectMetadata(output.Metadata) }
          : {}),
      };
    } catch (error) {
      if (isS3NotFound(error)) return null;
      throw error;
    }
  }

  async head(keyValue: string): Promise<ObjectMetadata | null> {
    const key = assertObjectKey(keyValue);
    try {
      const output = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: this.remoteKey(key) }),
      );
      return {
        key,
        size: output.ContentLength ?? 0,
        ...(output.ContentType ? { contentType: output.ContentType } : {}),
        ...(output.ETag ? { etag: output.ETag } : {}),
        ...(output.LastModified
          ? { lastModified: new Date(output.LastModified).toISOString() }
          : {}),
        ...(normalizeObjectMetadata(output.Metadata)
          ? { metadata: normalizeObjectMetadata(output.Metadata) }
          : {}),
      };
    } catch (error) {
      if (isS3NotFound(error)) return null;
      throw error;
    }
  }

  async delete(keyValue: string): Promise<boolean> {
    const key = assertObjectKey(keyValue);
    if (!(await this.head(key))) return false;
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: this.remoteKey(key) }),
    );
    return true;
  }

  private remoteKey(key: string): string {
    return `${this.prefix}${key}`;
  }
}

function required(value: string, label: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${label} 不能为空`);
  return normalized;
}

function normalizePrefix(value: string | undefined): string {
  const prefix = value?.trim() ?? "";
  if (!prefix) return "";
  const normalized = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
  return `${assertObjectKey(normalized)}/`;
}

async function bodyToBytes(body: any): Promise<Uint8Array> {
  if (!body) throw new Error("S3 返回了空对象内容");
  if (typeof body.transformToByteArray === "function") {
    return new Uint8Array(await body.transformToByteArray());
  }
  if (typeof body.arrayBuffer === "function") {
    return new Uint8Array(await body.arrayBuffer());
  }
  if (body instanceof Uint8Array) return new Uint8Array(body);
  if (Symbol.asyncIterator in Object(body)) {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      chunks.push(bytes);
      size += bytes.byteLength;
    }
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return result;
  }
  throw new Error("无法读取 S3 对象内容");
}

function isS3NotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    candidate.name === "NoSuchKey" ||
    candidate.name === "NotFound" ||
    candidate.$metadata?.httpStatusCode === 404
  );
}
