import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { closeWriteLockConnection, withWriteLock } from "@/server/db";

// PostgreSQL only (`pnpm test:integration:pg`): the write lock must hold across app instances.
const pgUrl = process.env.INTEGRATION_DATABASE_URL;
const describePg = pgUrl ? describe : describe.skip;

describePg("write lock on PostgreSQL", () => {
  it("holds a database advisory lock that another instance (connection) cannot take meanwhile", async () => {
    const other = new Client({ connectionString: pgUrl });
    await other.connect();
    try {
      const tryLock = async () => (await other.query<{ ok: boolean }>("SELECT pg_try_advisory_lock(727001) AS ok")).rows[0]!.ok;
      let heldElsewhere: boolean | null = null;
      await withWriteLock(async () => {
        heldElsewhere = !(await tryLock());
      });
      expect(heldElsewhere).toBe(true);
      // Released afterwards: the other connection can take it now.
      expect(await tryLock()).toBe(true);
      await other.query("SELECT pg_advisory_unlock(727001)");
    } finally {
      await other.end();
    }
  });

  it("waits for another instance that holds the lock", async () => {
    const other = new Client({ connectionString: pgUrl });
    await other.connect();
    try {
      await other.query("SELECT pg_advisory_lock(727001)");
      const order: string[] = [];
      const write = withWriteLock(async () => {
        order.push("app");
      });
      await new Promise((r) => setTimeout(r, 300));
      order.push("other-released");
      await other.query("SELECT pg_advisory_unlock(727001)");
      await write;
      expect(order).toEqual(["other-released", "app"]);
    } finally {
      await other.end();
    }
  });

  it("gives up with 503 BUSY instead of hanging when another instance holds the lock too long", async () => {
    await closeWriteLockConnection();
    process.env.WRITE_LOCK_WAIT_MS = "500";
    const other = new Client({ connectionString: pgUrl });
    await other.connect();
    try {
      await other.query("SELECT pg_advisory_lock(727001)");
      await expect(withWriteLock(async () => "never")).rejects.toMatchObject({ code: "BUSY", status: 503 });
      await other.query("SELECT pg_advisory_unlock(727001)");
      // The next write opens a fresh connection and works.
      await expect(withWriteLock(async () => "ok")).resolves.toBe("ok");
    } finally {
      delete process.env.WRITE_LOCK_WAIT_MS;
      await closeWriteLockConnection();
      await other.end();
    }
  });
});
