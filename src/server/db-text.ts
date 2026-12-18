import { databaseProvider } from "./db-provider";

/**
 * A `contains` filter that ignores letter case on both databases: SQLite's LIKE already does (for
 * ASCII), PostgreSQL needs `mode: "insensitive"` (ILIKE), which the SQLite client does not accept.
 * Typed as the plain filter so the code compiles against either generated client.
 */
export function containsText(q: string): { contains: string } {
  return databaseProvider() === "postgresql" ? ({ contains: q, mode: "insensitive" } as { contains: string }) : { contains: q };
}

/**
 * A JSON filter "top-level `key` equals `value`". SQLite takes a JSON path string (`$.key`),
 * PostgreSQL an array of keys (`["key"]`). Typed `never` so it fits the JSON filter type of either
 * generated client.
 */
export function jsonKeyEquals(key: string, value: string): never {
  const path = databaseProvider() === "postgresql" ? [key] : `$.${key}`;
  return { path, equals: value } as never;
}
