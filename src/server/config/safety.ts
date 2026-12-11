import { databaseHost, isLoopbackHost, type Env } from "./env";

export class UnsafeOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeOperationError";
  }
}

/**
 * Guard for destructive database operations (reset, truncate, seed-with-wipe).
 * Allowed only for local/test environments whose database is on a loopback host.
 * This makes it structurally impossible for a local script to wipe preview data,
 * even if preview credentials were accidentally placed in a local env file.
 */
export function assertSafeToDestroyDatabase(env: Pick<Env, "APP_ENV" | "DATABASE_URL">): void {
  if (env.APP_ENV !== "local" && env.APP_ENV !== "test") {
    throw new UnsafeOperationError(
      `Refusing destructive database operation: APP_ENV=${env.APP_ENV} (only local/test allowed)`,
    );
  }
  const host = databaseHost(env.DATABASE_URL);
  if (!host || !isLoopbackHost(host)) {
    throw new UnsafeOperationError(
      `Refusing destructive database operation: database host "${host ?? "unknown"}" is not loopback`,
    );
  }
}
