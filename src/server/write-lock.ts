import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Process-wide write serialization.
 *
 * The SQLite driver adapter uses a single connection. An interactive transaction
 * holds that connection open across `await`s, so an unrelated write issued by a
 * concurrent request could otherwise land inside it. Every mutating domain
 * service runs inside `withWriteLock`, which also makes concurrent submissions
 * (double clicks, retries) deterministic: the second one sees the first one's
 * committed result and is treated as a duplicate.
 *
 * The lock is re-entrant: nested calls inside a locked section run directly.
 */

const insideLock = new AsyncLocalStorage<true>();
const globalForLock = globalThis as unknown as { __vocabflowWriteQueue?: Promise<void> };

export async function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  if (insideLock.getStore()) return fn();

  const previous = globalForLock.__vocabflowWriteQueue ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => (release = resolve));
  globalForLock.__vocabflowWriteQueue = previous.then(() => current);

  await previous;
  try {
    return await insideLock.run(true, fn);
  } finally {
    release();
  }
}
