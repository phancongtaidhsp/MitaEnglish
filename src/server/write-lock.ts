import { AsyncLocalStorage } from "node:async_hooks";
import { Client } from "pg";
import { DEFAULT_DATABASE_URL, databaseProvider } from "./db-provider";
import { AppError } from "./errors";
import { logger } from "./logger";

/**
 * Write serialization.
 *
 * The SQLite driver adapter uses a single connection. An interactive transaction holds that
 * connection open across `await`s, so an unrelated write issued by a concurrent request could
 * otherwise land inside it. Every mutating domain service runs inside `withWriteLock`, which also
 * makes concurrent submissions (double clicks, retries) deterministic: the second one sees the first
 * one's committed result and is treated as a duplicate.
 *
 * Within one process the lock is a promise queue. On PostgreSQL (phase 3, decision #41) the holder
 * also takes a database advisory lock on a dedicated connection, so several app instances behind a
 * load balancer still write one at a time and the check-then-write services (throttling, review
 * idempotency, setup-code claims) stay correct. The advisory lock is released if that connection
 * drops, so a crashed instance cannot block the others. Waiting is bounded (`LOCK_WAIT_MS`, then 503
 * `BUSY`). Exclusivity is best-effort if the lock connection breaks while held: the loss is logged.
 *
 * The lock is re-entrant: nested calls inside a locked section run directly.
 */

const insideLock = new AsyncLocalStorage<true>();
const globalForLock = globalThis as unknown as {
  __vocabflowWriteQueue?: Promise<void>;
  __vocabflowLockClient?: Promise<LockConnection> | null;
};

/** Arbitrary, fixed key of the application-wide advisory lock. */
const ADVISORY_KEY = 727_001;
/**
 * How long a write waits for another instance's lock before failing with 503 `BUSY` instead of hanging
 * (the longest legitimate hold is a large restore). The client-side timeout also covers a half-open
 * connection after a database failover, which would otherwise hang until TCP gives up (~15 minutes).
 */
const LOCK_WAIT_MS = 120_000;

/** `WRITE_LOCK_WAIT_MS` overrides the wait (tests); read when a lock connection is opened. */
function lockWaitMs(): number {
  const n = Number.parseInt(process.env.WRITE_LOCK_WAIT_MS ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : LOCK_WAIT_MS;
}

const busy = () => new AppError("BUSY", "The server is busy. Please try again in a moment.", 503);

interface LockConnection {
  client: Client;
  /** True while this process holds the advisory lock through `client`. */
  holding: boolean;
}

function dropConnection(entry: Promise<LockConnection>, conn?: LockConnection) {
  // Only forget the connection this belongs to: a late event of an old client must not orphan a newer one.
  if (globalForLock.__vocabflowLockClient === entry) globalForLock.__vocabflowLockClient = null;
  conn?.client.end().catch(() => {});
}

function lockConnection(url: string): Promise<LockConnection> {
  if (!globalForLock.__vocabflowLockClient) {
    const client = new Client({
      connectionString: url,
      application_name: "vocabflow-write-lock",
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      query_timeout: lockWaitMs() + 15_000,
    });
    const conn: LockConnection = { client, holding: false };
    const entry: Promise<LockConnection> = client
      .connect()
      .then(() => client.query(`SET lock_timeout = ${lockWaitMs()}`))
      .then(() => conn)
      .catch((error: unknown) => {
        dropConnection(entry, conn);
        throw error;
      });
    client.on("error", (error: Error) => {
      // While held, PostgreSQL has released the lock with the connection: another instance may now
      // write concurrently with this one until it finishes. Unique constraints still hold.
      if (conn.holding) logger.warn("write_lock.connection_lost_while_held", { errorName: error.name });
      dropConnection(entry, conn);
    });
    client.on("end", () => dropConnection(entry));
    globalForLock.__vocabflowLockClient = entry;
  }
  return globalForLock.__vocabflowLockClient;
}

async function withDatabaseLock<T>(url: string, fn: () => Promise<T>): Promise<T> {
  const entry = lockConnection(url);
  const conn = await entry;
  try {
    await conn.client.query("SELECT pg_advisory_lock($1)", [ADVISORY_KEY]);
  } catch (error) {
    // Lock wait timed out, or the connection broke: start over with a fresh connection next time.
    logger.warn("write_lock.acquire_failed", { errorName: error instanceof Error ? error.name : "error" });
    dropConnection(entry, conn);
    throw busy();
  }
  conn.holding = true;
  try {
    return await fn();
  } finally {
    conn.holding = false;
    try {
      await conn.client.query("SELECT pg_advisory_unlock($1)", [ADVISORY_KEY]);
    } catch (error) {
      // The connection is gone, and the lock with it; replace the connection on the next call.
      logger.warn("write_lock.release_failed", { errorName: error instanceof Error ? error.name : "error" });
      dropConnection(entry, conn);
    }
  }
}

/**
 * Close the PostgreSQL lock connection, if any. Scripts that write (seed, admin:promote) must call it
 * at the end, or the open connection keeps Node running. Safe to call any time.
 */
export async function closeWriteLockConnection(): Promise<void> {
  const pending = globalForLock.__vocabflowLockClient;
  globalForLock.__vocabflowLockClient = null;
  if (pending) await pending.then((c) => c.client.end()).catch(() => {});
}

export async function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  if (insideLock.getStore()) return fn();

  const previous = globalForLock.__vocabflowWriteQueue ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => (release = resolve));
  globalForLock.__vocabflowWriteQueue = previous.then(() => current);

  await previous;
  try {
    const url = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
    const run = () => insideLock.run(true, fn);
    return await (databaseProvider(url) === "postgresql" ? withDatabaseLock(url, run) : run());
  } finally {
    release();
  }
}
