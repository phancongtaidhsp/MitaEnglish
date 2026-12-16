/**
 * Runs once when a Next.js server instance starts. While the legacy owner account is unclaimed,
 * prints a fresh one-time setup code (spec §7.6) to the server console. It goes through
 * `console.log` on purpose, not the structured logger, so it is never written to log files
 * that collect JSON events. Only its hash is stored.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Imported here so the edge bundle never pulls in Node or Prisma code.
  const { ensureSetupCode } = await import("@/server/auth/setup-code");
  let code: string | null;
  try {
    code = await ensureSetupCode();
  } catch (error) {
    console.error(`VocabFlow: could not create the admin setup code (${error instanceof Error ? error.name : "error"}).`);
    return;
  }
  if (!code) return;
  const line = "=".repeat(60);
  console.log(
    [
      "",
      line,
      `  VocabFlow setup code (admin claim): ${code}`,
      "  Enter it on /register to claim the existing data as admin.",
      "  It is single-use and changes on every server start.",
      line,
      "",
    ].join("\n"),
  );
}
