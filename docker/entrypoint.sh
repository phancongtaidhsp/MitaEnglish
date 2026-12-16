#!/bin/sh
# Apply migrations and the idempotent seed, then start the server.
set -e
cd /app
# Copy the database to data/backups first, but only when migrations are pending (not on every start).
if ! pnpm exec prisma migrate status >/dev/null 2>&1; then
  pnpm exec tsx scripts/backup-db.ts
fi
echo "[vocabflow] applying database migrations…"
pnpm exec prisma migrate deploy
echo "[vocabflow] seeding (idempotent; your edits are never overwritten)…"
pnpm exec tsx --conditions=react-server prisma/seed.ts
echo "[vocabflow] starting on port ${PORT:-3000}"
exec pnpm exec next start --hostname 0.0.0.0 --port "${PORT:-3000}"
