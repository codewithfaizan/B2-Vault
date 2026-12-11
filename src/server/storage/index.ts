import { getEnv } from "@/server/config/env";
import { LocalStorage } from "./local";
import { SupabaseStorage } from "./supabase";
import type { StoragePort } from "./types";

export type { StoragePort } from "./types";
export { StorageError } from "./types";

let instance: StoragePort | undefined;
let override: StoragePort | undefined;

export function getStorage(): StoragePort {
  if (override) return override;
  if (!instance) {
    const env = getEnv();
    instance =
      env.STORAGE_DRIVER === "supabase"
        ? new SupabaseStorage(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, env.SUPABASE_STORAGE_BUCKET)
        : new LocalStorage(env.STORAGE_LOCAL_DIR);
  }
  return instance;
}

/** Test hook (e.g. failure injection). Pass undefined to restore. */
export function setStorageForTesting(storage: StoragePort | undefined): void {
  override = storage;
  instance = undefined;
}
