import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaClient } from "@/generated/prisma/client";
import { getEnv } from "@/server/config/env";

export type Db = PrismaClient;
/** Client usable inside `db.$transaction(async (tx) => …)`. */
export type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
/** Either the root client or a transaction client — services accept both for composition. */
export type DbOrTx = PrismaClient | Tx;

const globalForPrisma = globalThis as unknown as { __pawPrisma?: PrismaClient };

/**
 * The driver adapter sends timestamps without an offset, which PostgreSQL interprets in the
 * session timezone. Every direct connection is pinned to UTC via the `options` startup parameter
 * so DB-side `now()` comparisons (job leases, backoff) agree with application timestamps on any
 * server (e.g. a native install set to the local zone). Transaction poolers (PgBouncer/Supavisor,
 * marked with `pgbouncer=true`) may reject startup options; managed poolers run UTC already.
 */
export function poolConfigFor(databaseUrl: string, poolMax: number): pg.PoolConfig {
  const url = new URL(databaseUrl);
  const pooled = url.searchParams.get("pgbouncer") === "true";
  url.searchParams.delete("pgbouncer");
  return {
    connectionString: url.toString(),
    max: poolMax,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    ...(pooled ? {} : { options: "-c TimeZone=UTC" }),
  };
}

export function createPrismaClient(databaseUrl: string, poolMax = 10): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg(new pg.Pool(poolConfigFor(databaseUrl, poolMax))) });
}

/** Lazily-created singleton (survives Next.js dev hot reloads via globalThis). */
export function getDb(): PrismaClient {
  if (!globalForPrisma.__pawPrisma) {
    const env = getEnv();
    globalForPrisma.__pawPrisma = createPrismaClient(env.DATABASE_URL, env.DATABASE_POOL_MAX);
  }
  return globalForPrisma.__pawPrisma;
}

/** Test/shutdown hook. */
export async function disconnectDb(): Promise<void> {
  const client = globalForPrisma.__pawPrisma;
  globalForPrisma.__pawPrisma = undefined;
  if (client) await client.$disconnect();
}
