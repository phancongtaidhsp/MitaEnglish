import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { convert, dependencyOrder, toUtcTimestamp } from "../../scripts/copy-to-postgres";
import { postgresSchema, SOURCE, TARGET } from "../../scripts/postgres-schema";
import { databaseProvider, migrationEngineUrl, PRISMA_PATHS } from "@/server/db-provider";

describe("PostgreSQL schema", () => {
  it("is prisma/schema.prisma with the PostgreSQL provider (run `pnpm db:schema:pg` after a schema change)", () => {
    expect(fs.readFileSync(TARGET, "utf8")).toBe(postgresSchema(fs.readFileSync(SOURCE, "utf8")));
  });

  it("has every model in the PostgreSQL migrations", () => {
    const models = [...fs.readFileSync(SOURCE, "utf8").matchAll(/^model (\w+) \{/gm)].map((m) => m[1]!);
    const sql = fs
      .readdirSync(PRISMA_PATHS.postgresql.migrations, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => fs.readFileSync(`${PRISMA_PATHS.postgresql.migrations}/${d.name}/migration.sql`, "utf8"))
      .join("\n");
    for (const model of models) expect(sql, model).toContain(`CREATE TABLE "${model}"`);
  });
});

describe("database provider", () => {
  it("is PostgreSQL only for postgres:// URLs", () => {
    expect(databaseProvider("file:./data/vocabflow.db")).toBe("sqlite");
    expect(databaseProvider("postgresql://u:p@db.example.com:5432/vocabflow?sslmode=verify-full")).toBe("postgresql");
    expect(databaseProvider("postgres://u@localhost/x")).toBe("postgresql");
    expect(databaseProvider("mysql://u@localhost/x")).toBe("sqlite");
  });
});

describe("migration engine URL", () => {
  it("turns libpq-style certificate checking into Prisma's, and leaves other URLs alone", () => {
    const out = new URL(
      migrationEngineUrl("postgresql://u:p%40ss@db.example.com:5432/vf?sslmode=verify-full&sslrootcert=/app/docker/rds-ca.pem"),
    );
    expect(out.searchParams.get("sslmode")).toBe("require");
    expect(out.searchParams.get("sslcert")).toBe("/app/docker/rds-ca.pem");
    expect(out.searchParams.get("sslaccept")).toBe("strict");
    expect(out.searchParams.has("sslrootcert")).toBe(false);
    expect(out.password).toBe("p%40ss");
    expect(migrationEngineUrl("postgresql://u@h/vf?sslmode=require")).toBe("postgresql://u@h/vf?sslmode=require");
    // verify-full with the system CAs (no file) still verifies.
    const systemCa = new URL(migrationEngineUrl("postgresql://u@h/vf?sslmode=verify-full"));
    expect(systemCa.searchParams.get("sslaccept")).toBe("strict");
    expect(systemCa.searchParams.has("sslcert")).toBe(false);
    expect(migrationEngineUrl("file:./data/vocabflow.db")).toBe("file:./data/vocabflow.db");
  });
});

describe("copy to PostgreSQL", () => {
  it("reads SQLite dates in both stored formats as UTC", () => {
    expect(toUtcTimestamp("2026-12-16T03:32:42.925+00:00")).toBe("2026-12-16T03:32:42.925");
    expect(toUtcTimestamp("2026-12-18 09:51:19")).toBe("2026-12-18T09:51:19.000");
    expect(toUtcTimestamp(Date.UTC(2026, 0, 2, 3, 4, 5))).toBe("2026-01-02T03:04:05.000");
    expect(toUtcTimestamp(null)).toBeNull();
    expect(() => toUtcTimestamp("not a date")).toThrow();
  });

  it("converts booleans and validates JSON", () => {
    const col = (type: string) => ({ name: "x", type, nullable: true });
    expect(convert(1, col("boolean"))).toBe(true);
    expect(convert(0, col("boolean"))).toBe(false);
    expect(convert('{"b":1,"a":[2]}', col("jsonb"))).toBe('{"b":1,"a":[2]}');
    expect(() => convert("{broken", col("jsonb"))).toThrow();
    expect(convert(null, col("jsonb"))).toBeNull();
    expect(convert("READY", col("USER-DEFINED"))).toBe("READY");
  });

  it("orders tables after the tables they reference and refuses cycles", () => {
    expect(
      dependencyOrder(
        ["Card", "User", "Vocab"],
        [
          ["Card", "User"],
          ["Card", "Vocab"],
          ["Vocab", "User"],
        ],
      ),
    ).toEqual(["User", "Vocab", "Card"]);
    expect(() =>
      dependencyOrder(
        ["A", "B"],
        [
          ["A", "B"],
          ["B", "A"],
        ],
      ),
    ).toThrow(/cycle/);
  });
});

describe("upgrade backups", () => {
  it("are named after their database and pruned to the 10 newest of that database only", async () => {
    const { backupsToPrune, databaseName } = await import("../../scripts/backup-db");
    expect(databaseName("/x/data/vocabflow.db")).toBe("vocabflow");
    expect(databaseName("/x/data/qa.db")).toBe("qa");
    const real = Array.from({ length: 12 }, (_, i) => `pre-migrate-vocabflow-202612${String(i + 10).padStart(2, "0")}-120000.db`);
    const qa = ["pre-migrate-qa-20261218-120000.db"];
    const legacy = ["pre-migrate-20261218-080750.db"];
    const pruned = backupsToPrune([...real, ...qa, ...legacy, "notes.txt"], "vocabflow");
    expect(pruned).toEqual([real[1], real[0]]);
    expect(backupsToPrune([...real, ...qa], "qa")).toEqual([]);
  });
});
