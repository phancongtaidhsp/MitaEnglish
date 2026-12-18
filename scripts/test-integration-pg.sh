#!/bin/sh
# Run the integration suite on PostgreSQL (phase 3). Needs INTEGRATION_DATABASE_URL pointing at a
# THROWAWAY database: its public schema is dropped. Generates the PostgreSQL client for the run and
# always switches back to the SQLite client afterwards.
set -u
if [ -z "${INTEGRATION_DATABASE_URL:-}" ]; then
  echo "Set INTEGRATION_DATABASE_URL=postgresql://user@host:port/throwaway_db" >&2
  exit 2
fi
restore() { pnpm exec prisma generate >/dev/null; }
trap restore EXIT
DATABASE_URL="$INTEGRATION_DATABASE_URL" pnpm exec prisma generate >/dev/null || exit 1
pnpm exec vitest run --project integration "$@"
