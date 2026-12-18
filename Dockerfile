# VocabFlow — single-container image (Next.js).
# SQLite by default: data lives in /app/data, mounted as a persistent volume by docker-compose.yml.
# PostgreSQL (AWS, phase 3): build with `--build-arg DATABASE_PROVIDER=postgresql` and pass a
# postgres:// DATABASE_URL at run time (see docs/DEPLOY_AWS.md). The Prisma client is generated for
# one provider, so an image only works with the database it was built for.
FROM node:22-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1 \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@10.32.0 --activate \
 && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS deps
# better-sqlite3 is compiled from source when no prebuilt binary matches the Node/arch combination.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
ARG DATABASE_PROVIDER=sqlite
COPY . .
# prisma.config.ts picks the schema from DATABASE_URL; any URL of the right kind will do (the build
# never connects to the database).
RUN if [ "$DATABASE_PROVIDER" = "postgresql" ]; then export DATABASE_URL=postgresql://build@localhost:5432/build; fi \
 && pnpm exec prisma generate \
 && pnpm build

FROM base AS runtime
ENV NODE_ENV=production \
    DATABASE_URL=file:/app/data/vocabflow.db \
    PORT=3000
COPY --from=build /app /app
RUN mkdir -p /app/data && chown -R node:node /app/data && chmod +x /app/docker/entrypoint.sh
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/app/docker/entrypoint.sh"]
