import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValidKey, StorageError, type StoragePort } from "./types";

/** Local filesystem storage (development, Docker with a shared volume). */
export class LocalStorage implements StoragePort {
  readonly driver = "local";
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = path.resolve(rootDir);
  }

  /** Resolves a key to an absolute path and proves it stays inside the root (defence in depth). */
  resolve(key: string): string {
    assertValidKey(key);
    const full = path.resolve(this.root, ...key.split("/"));
    const rel = path.relative(this.root, full);
    if (rel.startsWith("..") || path.isAbsolute(rel))
      throw new StorageError("Invalid storage key", "invalid_key");
    return full;
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const target = this.resolve(key);
    try {
      await mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.${randomUUID()}.tmp`;
      await writeFile(tmp, bytes, { flag: "wx" });
      await rename(tmp, target); // atomic on the same volume
    } catch (e) {
      throw this.wrap(e, "write");
    }
  }

  async get(key: string): Promise<Uint8Array> {
    try {
      return new Uint8Array(await readFile(this.resolve(key)));
    } catch (e) {
      throw this.wrap(e, "read");
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await rm(this.resolve(key), { force: true });
    } catch (e) {
      throw this.wrap(e, "delete");
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await access(this.resolve(key));
      return true;
    } catch {
      return false;
    }
  }

  async healthCheck(): Promise<void> {
    const probe = `_health/${randomUUID()}`;
    await this.put(probe, new TextEncoder().encode("ok"));
    await this.delete(probe);
  }

  private wrap(e: unknown, op: string): StorageError {
    if (e instanceof StorageError) return e;
    const code = (e as { code?: string }).code;
    if (code === "ENOENT") return new StorageError("File not found in storage", "not_found", { cause: e });
    if (code === "EACCES" || code === "EPERM") {
      return new StorageError(`Storage permission denied (${op})`, "permission", { cause: e });
    }
    return new StorageError(`Storage ${op} failed`, "unavailable", { cause: e });
  }
}
