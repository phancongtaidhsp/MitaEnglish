/**
 * Runs once when a Next.js server instance starts.
 *
 * 1. Seeds the system-wide AI settings, so an upgraded install copies the legacy owner's old
 *    per-user AI keys (model, budgets, base URL) before anyone changes their own settings.
 * 2. While the legacy owner account is unclaimed, prints a fresh one-time setup code (spec §7.6)
 *    to the server console. It goes through `console.log` on purpose, not the structured logger,
 *    so it is never written to log files that collect JSON events. Only its hash is stored.
 *
 * 3. Reports how email is sent (phase 2b) when it is written to the local outbox or turned off by
 *    incomplete SMTP settings.
 *
 * Failures are reported by error name only (never the message, which could carry secrets) and
 * never stop the server from starting.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Imported here, after the runtime check, so the edge bundle never pulls in Node or Prisma code.
  const { getSystemSettings } = await import("@/server/settings/system");
  const { ensureSetupCode } = await import("@/server/auth/setup-code");
  const { readEmailConfig } = await import("@/server/email/config");
  await seedSystemSettings(getSystemSettings);
  await printSetupCode(ensureSetupCode);
  reportEmailSetup(readEmailConfig);
}

/** Say once at start-up how email is sent, and why it is off when settings are wrong (never their values). */
function reportEmailSetup(readEmailConfig: () => { transport: string; outboxDir: string; problem: string | null }) {
  try {
    const cfg = readEmailConfig();
    if (cfg.problem) console.warn(`VocabFlow: email is off: ${cfg.problem}.`);
    else if (cfg.transport === "outbox") console.log(`VocabFlow: emails are written to ${cfg.outboxDir} (no email is sent).`);
  } catch (error) {
    console.error(`VocabFlow: could not read the email settings (${errorName(error)}).`);
  }
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : "error");

async function seedSystemSettings(getSystemSettings: () => Promise<unknown>) {
  try {
    await getSystemSettings();
  } catch (error) {
    console.error(`VocabFlow: could not initialise the system AI settings (${errorName(error)}).`);
  }
}

async function printSetupCode(ensureSetupCode: () => Promise<string | null>) {
  let code: string | null;
  try {
    code = await ensureSetupCode();
  } catch (error) {
    console.error(`VocabFlow: could not create the admin setup code (${errorName(error)}).`);
    return;
  }
  if (!code) return;
  const line = "=".repeat(60);
  console.log(
    [
      "",
      line,
      `  VocabFlow setup code (admin claim): ${code}`,
      "  Enter it on /register?setup=1 to claim the existing data as admin.",
      "  It is single-use and changes on every server start.",
      line,
      "",
    ].join("\n"),
  );
}
