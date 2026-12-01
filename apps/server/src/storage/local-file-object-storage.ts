import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  assertObjectKey,
  normalizeObjectMetadata,
  type ObjectMetadata,
  type ObjectStorage,
  type PutObjectInput,
  type StoredObject,
} from "./object-storage.ts";

interface LocalObjectMetadataFile {
  contentType?: string;
  metadata?: Record<string, string>;
}

export class LocalFileObjectStorage implements ObjectStorage {
  private readonly root: string;
  private readonly metadataRoot: string;

  constructor(root: string) {
    if (!root.trim()) throw new Error("本地对象存储目录不能为空");
    this.root = path.resolve(root);
    this.metadataRoot = path.join(this.root, ".trendpublish-metadata");
  }

  async put(input: PutObjectInput): Promise<ObjectMetadata> {
    const key = assertObjectKey(input.key);
    const objectPath = this.objectPath(key);
    const metadataPath = this.metadataPath(key);
    await Promise.all([
      mkdir(path.dirname(objectPath), { recursive: true }),
      mkdir(path.dirname(metadataPath), { recursive: true }),
    ]);
    const suffix = `.tmp-${randomUUID()}`;
    const objectTemp = `${objectPath}${suffix}`;
    const metadataTemp = `${metadataPath}${suffix}`;
    const localMetadata: LocalObjectMetadataFile = {
      ...(input.contentType ? { contentType: input.contentType } : {}),
      ...(normalizeObjectMetadata(input.metadata)
        ? { metadata: normalizeObjectMetadata(input.metadata) }
        : {}),
    };
    await Promise.all([
      writeFile(objectTemp, input.body),
      writeFile(metadataTemp, JSON.stringify(localMetadata), "utf8"),
    ]);
    await Promise.all([rename(objectTemp, objectPath), rename(metadataTemp, metadataPath)]);
    return (await this.head(key))!;
  }

  async get(keyValue: string): Promise<StoredObject | null> {
    const key = assertObjectKey(keyValue);
    try {
      const [body, details] = await Promise.all([
        readFile(this.objectPath(key)),
        this.readDetails(key),
      ]);
      return { ...details, body: new Uint8Array(body) };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async head(keyValue: string): Promise<ObjectMetadata | null> {
    const key = assertObjectKey(keyValue);
    try {
      return await this.readDetails(key);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async delete(keyValue: string): Promise<boolean> {
    const key = assertObjectKey(keyValue);
    if (!(await this.head(key))) return false;
    await unlink(this.objectPath(key));
    await unlink(this.metadataPath(key)).catch((error: unknown) => {
      if (!isNotFound(error)) throw error;
    });
    return true;
  }

  private async readDetails(key: string): Promise<ObjectMetadata> {
    const [fileStat, localMetadata] = await Promise.all([
      stat(this.objectPath(key)),
      this.readLocalMetadata(key),
    ]);
    return {
      key,
      size: fileStat.size,
      lastModified: fileStat.mtime.toISOString(),
      ...(localMetadata.contentType ? { contentType: localMetadata.contentType } : {}),
      ...(localMetadata.metadata ? { metadata: localMetadata.metadata } : {}),
    };
  }

  private async readLocalMetadata(key: string): Promise<LocalObjectMetadataFile> {
    try {
      const value = JSON.parse(await readFile(this.metadataPath(key), "utf8")) as unknown;
      if (!value || typeof value !== "object") return {};
      const candidate = value as LocalObjectMetadataFile;
      return {
        ...(typeof candidate.contentType === "string"
          ? { contentType: candidate.contentType }
          : {}),
        ...(candidate.metadata && typeof candidate.metadata === "object"
          ? { metadata: normalizeObjectMetadata(candidate.metadata) }
          : {}),
      };
    } catch (error) {
      if (isNotFound(error)) return {};
      throw error;
    }
  }

  private objectPath(key: string): string {
    return safeChildPath(this.root, key);
  }

  private metadataPath(key: string): string {
    return safeChildPath(this.metadataRoot, `${key}.json`);
  }
}

function safeChildPath(root: string, key: string): string {
  const resolved = path.resolve(root, assertObjectKey(key));
  if (!resolved.startsWith(`${root}${path.sep}`)) throw new Error("对象 key 超出存储目录");
  return resolved;
}

function isNotFound(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}
