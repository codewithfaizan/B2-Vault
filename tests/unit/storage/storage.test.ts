import { mkdtempSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { LocalStorage } from "@/server/storage/local";
import { SupabaseStorage } from "@/server/storage/supabase";
import { StorageError } from "@/server/storage/types";

describe("LocalStorage", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "paw-storage-"));
  const storage = new LocalStorage(root);

  it("round-trips bytes atomically (no temp files left behind)", async () => {
    await storage.put("user1/doc1", new Uint8Array([1, 2, 3]));
    expect(await storage.get("user1/doc1")).toEqual(new Uint8Array([1, 2, 3]));
    expect(await storage.exists("user1/doc1")).toBe(true);
    expect(readdirSync(path.join(root, "user1"))).toEqual(["doc1"]);
    await storage.delete("user1/doc1");
    expect(await storage.exists("user1/doc1")).toBe(false);
    await storage.delete("user1/doc1"); // idempotent
  });

  it.each([
    "../escape",
    "a/../../b",
    "/abs/path",
    "a\\b",
    "a/./b",
    "",
    "a//b",
    "file.pdf",
    "x/".repeat(10) + "y",
  ])("rejects unsafe key %j (path traversal)", async (key) => {
    await expect(storage.put(key, new Uint8Array([1]))).rejects.toBeInstanceOf(StorageError);
  });

  it("maps a missing file to not_found", async () => {
    await expect(storage.get("user1/missing")).rejects.toMatchObject({ kind: "not_found" });
  });

  it("passes its health check", async () => {
    await expect(storage.healthCheck()).resolves.toBeUndefined();
  });
});

describe("SupabaseStorage", () => {
  it("sends the service-role key server-side and maps HTTP errors", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("missing")) return new Response('{"error":"not_found"}', { status: 404 });
      if (u.includes("denied")) return new Response("", { status: 403 });
      if (init?.method === "GET") return new Response(new Uint8Array([9, 9]), { status: 200 });
      return new Response("{}", { status: 200 });
    });
    const s = new SupabaseStorage(
      "https://x.supabase.co",
      "srk",
      "documents",
      fetchMock as unknown as typeof fetch,
    );
    await s.put("u/d", new Uint8Array([1]), "application/pdf");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://x.supabase.co/storage/v1/object/documents/u/d");
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer srk");
    expect(await s.get("u/d")).toEqual(new Uint8Array([9, 9]));
    await expect(s.get("u/missing")).rejects.toMatchObject({ kind: "not_found" });
    await expect(s.get("u/denied")).rejects.toMatchObject({ kind: "permission" });
    await expect(s.delete("u/missing")).resolves.toBeUndefined();
    await expect(s.put("../x", new Uint8Array([1]), "text/plain")).rejects.toMatchObject({
      kind: "invalid_key",
    });
  });

  it("maps network failures to unavailable", async () => {
    const s = new SupabaseStorage("https://x.supabase.co", "srk", "documents", (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch);
    await expect(s.get("u/d")).rejects.toMatchObject({ kind: "unavailable" });
  });
});
