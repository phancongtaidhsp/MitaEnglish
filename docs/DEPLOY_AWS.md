# Deploying VocabFlow on AWS (phase 3)

This is the runbook for putting VocabFlow on the Internet with AWS. The app side is ready (PostgreSQL,
SMTP email, HTTPS-aware cookies and headers, proxy-aware rate limits, a multi-instance-safe write
lock). **Nothing here has been created in an AWS account yet**: every resource below costs money while
it exists, so create them yourself or have them created only after you approve the list and the
estimate (AWS Pricing Calculator: <https://calculator.aws>).

## 1. Shape of the deployment

```
Browser ──HTTPS──▶ Application Load Balancer (ACM certificate, HTTP→HTTPS redirect)
                        │  X-Forwarded-For: <client>  (TRUST_PROXY_HOPS=1)
                        ▼
                 ECS on Fargate: VocabFlow container(s), port 3000, health check /api/health
                        │                         │
                        ▼                         ▼
             RDS for PostgreSQL           Amazon SES (SMTP, port 587)
        (private, encrypted, backups)      confirmation + reset emails
```

| Piece                      | Choice and why                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Region                     | Close to the learners, e.g. `ap-southeast-1` (Singapore) for Vietnam. SES, RDS, ECS and ACM must be in the same region (the ALB certificate must be in the ALB's region).                                                                                                                                                                                                            |
| Database                   | RDS for PostgreSQL 16 or newer, smallest burstable instance to start, 20 GB gp3, storage encryption on, automated backups (7 days), **not publicly accessible**. Tested locally against PostgreSQL 14 only. Connect as the RDS master user (or another user that owns the database): from PostgreSQL 15 on, other users cannot create tables in `public`, which the migrations need. |
| App                        | ECS on Fargate, 1 task (0.5 vCPU / 1 GB is enough to start). More tasks are safe once the admin is claimed: writes are serialised with a PostgreSQL advisory lock (a write waits at most 2 minutes, then answers 503) and migrations take Prisma's own lock.                                                                                                                         |
| HTTPS                      | Application Load Balancer with an ACM certificate for your domain; listener 80 redirects to 443. The app sends HSTS and marks the session cookie `Secure` when `APP_URL` starts with `https://`.                                                                                                                                                                                     |
| Email                      | Amazon SES with a verified domain (DKIM). New SES accounts are in the sandbox (only verified recipients) until you request production access. Create SMTP credentials in the SES console; they are IAM credentials only for sending.                                                                                                                                                 |
| Secrets                    | AWS Secrets Manager or SSM Parameter Store (SecureString) for `DATABASE_URL`, `SMTP_PASSWORD`, `GOOGLE_CLIENT_SECRET`, `OPENAI_API_KEY`; referenced from the ECS task definition (`secrets`), never baked into the image.                                                                                                                                                            |
| Image registry             | Amazon ECR.                                                                                                                                                                                                                                                                                                                                                                          |
| Logs                       | The container writes JSON lines to stdout → CloudWatch Logs (`awslogs` driver). Logs never contain emails, passwords, tokens or learner content. **The admin setup code is printed there** until the admin account is claimed: limit who can read the log group.                                                                                                                     |
| Networking (cheapest sane) | ALB in public subnets; Fargate tasks in public subnets with a public IP **but** a security group that only accepts port 3000 from the ALB's security group; RDS in private subnets accepting 5432 only from the tasks' security group. Private subnets for tasks need a NAT gateway (extra cost) or VPC endpoints.                                                                   |

Cost drivers, all billed while running: the RDS instance and its storage/backups, the load balancer,
Fargate vCPU/memory hours, public IPv4 addresses, CloudWatch log storage, SES per email (small), Route 53
hosted zone and the domain registration. Stop or delete them to stop the cost.

## 2. Settings (container environment)

| Variable                                             | Value on AWS                                                                                                                                                                                   |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL` (secret)                              | `postgresql://USER:PASSWORD@<rds-endpoint>:5432/vocabflow?sslmode=verify-full&sslrootcert=/app/docker/rds-ca.pem` (see §4 for the CA file)                                                     |
| `DATABASE_POOL_SIZE`                                 | `10` per task (default). Each task uses pool + 1 connections (the write lock), plus two short-lived ones at start (migrations, seed): keep tasks × (pool + 3) below the RDS `max_connections`. |
| `APP_URL`                                            | `https://vocab.your-domain` — required for email links, the same-origin check, OAuth redirects and the `Secure` cookie.                                                                        |
| `TRUST_PROXY_HOPS`                                   | `1` (the ALB). Without it the per-address sign-in limits can be dodged.                                                                                                                        |
| `SMTP_HOST` / `SMTP_PORT`                            | `email-smtp.<region>.amazonaws.com` / `587` (STARTTLS is required by the app).                                                                                                                 |
| `SMTP_USER` / `SMTP_PASSWORD` (secret)               | The SES SMTP credentials.                                                                                                                                                                      |
| `EMAIL_FROM`                                         | `VocabFlow <no-reply@your-domain>` — an address on the SES-verified domain.                                                                                                                    |
| `ADMIN_EMAIL`                                        | Your email: only it can use the one-time admin setup code.                                                                                                                                     |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (secret) | Optional. Add `https://vocab.your-domain/api/auth/google/callback` as an authorised redirect URI in Google Cloud.                                                                              |
| `OPENAI_API_KEY` (secret), `OPENAI_MODEL`, budgets   | Optional; AI stays off without a key. Admin-only and granted users only.                                                                                                                       |
| `NODE_ENV`, `PORT`                                   | Set by the image (`production`, `3000`).                                                                                                                                                       |

## 3. First deployment, step by step

1. **Fill in the privacy page** operator name and contact (`src/app/privacy/page.tsx`) and commit.
2. **Domain and certificate:** a hosted zone in Route 53 (or DNS elsewhere); request an ACM certificate for
   `vocab.your-domain` with DNS validation.
3. **SES:** verify the domain (DKIM records), request production access, create SMTP credentials.
4. **RDS:** create the PostgreSQL instance and a database `vocabflow`; note the endpoint; store the full
   `DATABASE_URL` as a secret.
5. **Move your data now, if you want your current progress** (§5): `prisma migrate deploy` against the new
   database, then `pnpm db:copy-to-pg`. It must happen **before the app's first start**, because the first
   start seeds the shared library and the copy only accepts an empty database. Skip this for a fresh start.
6. **Image:** put the RDS CA bundle at `docker/rds-ca.pem` (§4), then
   `docker build --build-arg DATABASE_PROVIDER=postgresql -t vocabflow:aws .`, tag and push to ECR.
7. **ECS:** cluster, task definition (image, port 3000, the settings of §2, secrets, `awslogs`), service
   with 1 task behind the ALB target group (health check `GET /api/health`, success `200`).
8. **ALB:** HTTPS listener with the ACM certificate → target group; HTTP listener → redirect to HTTPS.
   DNS: alias `vocab.your-domain` → ALB.
9. **First start** runs `prisma migrate deploy` and the idempotent seed (shared library) by itself.
10. **Claim admin** while the service runs **one task** (every start prints a new code and only the latest
    works): read the setup code from the CloudWatch log, open `/register` and sign up with `ADMIN_EMAIL` and
    the code. If you copied your data, sign in with your existing account instead (it is already claimed). Then test: sign-up of a second account, confirmation email, password reset,
    Google sign-in (if configured), a review session.

## 4. Database TLS

RDS certificates are signed by Amazon's RDS certificate authorities. Download the region or global bundle
from the AWS documentation page "Using SSL/TLS to encrypt a connection to a DB instance"
(the global bundle is `https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem`), save it as
`docker/rds-ca.pem` before building, and use `sslmode=verify-full&sslrootcert=/app/docker/rds-ca.pem` in
`DATABASE_URL`. This verifies the server's identity, not only encrypts the connection.

## 5. Moving the existing SQLite data to RDS

The copy reads the SQLite file and writes everything in one transaction (nothing is written if anything
fails). It refuses a database that already has rows, so run it **before the first start of the app on
RDS** (which seeds), or on a freshly migrated, unseeded database:

```bash
# 1. schema only, no seed (from a machine that can reach the database, e.g. through an SSM port forward)
DATABASE_URL='postgresql://…' pnpm exec prisma migrate deploy
# 2. copy (URLs from the environment, never the command line)
SOURCE_DATABASE_URL=file:./data/vocabflow.db TARGET_DATABASE_URL='postgresql://…' pnpm db:copy-to-pg
# 3. start the app (it seeds anything new, never overwriting your edits)
```

Sign-in sessions, sign-in attempt records and emailed links are not copied: everyone signs in again.
The copy was tested from the QA database into a local PostgreSQL: every table's row count matched and
the app ran on the copy (all pages, search, admin).

RDS is not reachable from the Internet. To run the copy from your machine, use a short-lived tunnel
(e.g. an SSM port forward through a small instance in the VPC) or run the copy as a one-off ECS task
with the SQLite file uploaded to it.

## 6. Schema changes from now on

Each database has its own migration history: SQLite in `prisma/migrations`, PostgreSQL in
`prisma/postgres/migrations` (baseline `20261218170000_init`, `20261218170100_integrity_checks`, `20261218170200_legacy_owner`).

1. Edit `prisma/schema.prisma` (the only schema you edit).
2. SQLite migration: `pnpm db:migrate:dev --create-only --name <change>` (against a scratch SQLite file).
3. `pnpm db:schema:pg` (regenerates `prisma/postgres/schema.prisma`; a unit test fails if you forget).
4. PostgreSQL migration against a scratch PostgreSQL:
   `DATABASE_URL=postgresql://…/scratch pnpm exec prisma migrate dev --create-only --name <change>`.
5. Run both suites: `pnpm test:integration` and
   `INTEGRATION_DATABASE_URL=postgresql://…/throwaway pnpm test:integration:pg` (it wipes that database).
6. `pnpm db:generate` afterwards leaves the SQLite client in place for local work.

## 7. Operating

- **Backups:** RDS automated backups (point-in-time restore). Before a risky release, take a manual
  snapshot. `scripts/backup-db.ts` only copies SQLite files.
- **Learner safety backups** (before restores and bulk deletes) are stored in the database
  (`SafetyBackup`), so they survive redeploys and go with the account.
- **Scaling:** more Fargate tasks are safe; writes are serialised across them, which is fine for this
  app's write volume. Watch RDS connections (tasks × (`DATABASE_POOL_SIZE` + 1), more during starts).
- **Email:** queued in memory per task and sent in the background; an email being sent while a task
  stops is lost (the user can ask again).
- **Health:** `/api/health` does not touch the database (liveness only).
