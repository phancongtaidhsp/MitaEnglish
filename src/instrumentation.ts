/**
 * Runs once when a Next.js server instance starts.
 *
 * 1. Seeds the system-wide AI settings, so an upgraded install copies the legacy owner's old
 *    per-user AI keys (model, budgets, base URL) before anyone changes their own settings.
 * 2. Reports how email is sent (phase 2b) when it is written to the local outbox or turned off by
 *    incomplete SMTP settings.
 *
 * Failures are reported by error name only (never the message, which could carry secrets) and
 * never stop the server from starting.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Imported here, after the runtime check, so the edge bundle never pulls in Node or Prisma code.
  const { getSystemSettings } = await import("@/server/settings/system");
  const { readEmailConfig } = await import("@/server/email/config");
  await seedSystemSettings(getSystemSettings);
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
