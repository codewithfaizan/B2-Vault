import { describe, expect, it } from "vitest";
import { assertSafeToDestroyDatabase, UnsafeOperationError } from "@/server/config/safety";

describe("assertSafeToDestroyDatabase (local reset can never touch preview data)", () => {
  it.each([
    ["local", "postgresql://p:p@localhost:54329/paw_local"],
    ["test", "postgresql://p:p@127.0.0.1:61000/paw_test"],
    ["local", "postgresql://p:p@[::1]:5432/x"],
  ] as const)("allows %s on %s", (APP_ENV, DATABASE_URL) => {
    expect(() => assertSafeToDestroyDatabase({ APP_ENV, DATABASE_URL })).not.toThrow();
  });

  it.each([
    ["preview", "postgresql://p:p@localhost:5432/x"],
    ["production", "postgresql://p:p@localhost:5432/x"],
    ["local", "postgresql://p:p@db.abcd.supabase.example:5432/postgres"],
    ["test", "postgresql://p:p@10.0.0.5:5432/x"],
  ] as const)("refuses %s on %s", (APP_ENV, DATABASE_URL) => {
    expect(() => assertSafeToDestroyDatabase({ APP_ENV, DATABASE_URL })).toThrow(UnsafeOperationError);
  });
});
