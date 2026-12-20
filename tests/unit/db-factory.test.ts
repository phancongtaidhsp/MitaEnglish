import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { SQLITE_MAX_BIND_VALUES } from "@/server/db-factory";

describe("SQLite bind limit", () => {
  it("matches what the bundled SQLite accepts", () => {
    const db = new Database(":memory:");
    const sql = (n: number) => `SELECT 1 WHERE 1 IN (${Array(n).fill("?").join(",")})`;
    expect(() => db.prepare(sql(SQLITE_MAX_BIND_VALUES)).get(...Array(SQLITE_MAX_BIND_VALUES).fill(1))).not.toThrow();
    expect(() => db.prepare(sql(SQLITE_MAX_BIND_VALUES + 1))).toThrow(/too many SQL variables/);
    db.close();
  });
});
