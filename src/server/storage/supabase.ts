import { assertValidKey, StorageError, type StoragePort } from "./types";

/**
 * Supabase Storage via its REST API (private bucket, service-role key — server only).
 * Keeping this to `fetch` avoids a client SDK dependency and makes the adapter trivially swappable.
 */
export class SupabaseStorage implements StoragePort {
  readonly driver = "supabase";

  constructor(
    private readonly url: string,
    private readonly serviceRoleKey: string,
    private readonly bucket: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private objectUrl(key: string): string {
    assertValidKey(key);
    return `${this.url.replace(/\/$/, "")}/storage/v1/object/${encodeURIComponent(this.bucket)}/${key}`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bearer ${this.serviceRoleKey}`, apikey: this.serviceRoleKey, ...extra };
  }

  private async request(url: string, init: RequestInit, op: string): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      throw new StorageError(`Storage ${op} failed (network)`, "unavailable", { cause: e });
    }
    if (res.ok) return res;
    if (res.status === 404 || res.status === 400) {
      const body = await res.text().catch(() => "");
      if (res.status === 404 || /not.?found/i.test(body))
        throw new StorageError("File not found in storage", "not_found");
    }
    if (res.status === 401 || res.status === 403)
      throw new StorageError(`Storage permission denied (${op})`, "permission");
    throw new StorageError(`Storage ${op} failed (HTTP ${res.status})`, "unavailable");
  }

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    await this.request(
      this.objectUrl(key),
      {
        method: "POST",
        headers: this.headers({ "Content-Type": contentType, "x-upsert": "true" }),
        body: Buffer.from(bytes),
      },
      "write",
    );
  }

  async get(key: string): Promise<Uint8Array> {
    const res = await this.request(this.objectUrl(key), { method: "GET", headers: this.headers() }, "read");
    return new Uint8Array(await res.arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    try {
      await this.request(this.objectUrl(key), { method: "DELETE", headers: this.headers() }, "delete");
    } catch (e) {
      if (e instanceof StorageError && e.kind === "not_found") return;
      throw e;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.request(
        `${this.url.replace(/\/$/, "")}/storage/v1/object/info/${encodeURIComponent(this.bucket)}/${key}`,
        { method: "GET", headers: this.headers() },
        "stat",
      );
      return true;
    } catch (e) {
      if (e instanceof StorageError && e.kind === "not_found") return false;
      throw e;
    }
  }

  async healthCheck(): Promise<void> {
    await this.request(
      `${this.url.replace(/\/$/, "")}/storage/v1/bucket/${encodeURIComponent(this.bucket)}`,
      { method: "GET", headers: this.headers() },
      "health",
    );
  }
}
