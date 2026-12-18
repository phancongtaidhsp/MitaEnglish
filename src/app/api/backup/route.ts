import { NextResponse } from "next/server";
import { z } from "zod";
import { readJson, route } from "@/server/http";
import { createBackup, listSafetyBackups, previewRestore, restoreBackup } from "@/server/backup/service";

/**
 * Download a JSON backup of the signed-in user's own data (no account data, no secrets).
 * `?list=1` lists that user's automatic safety backups.
 */
export const GET = route(async (req, _params, user) => {
  if (req.nextUrl.searchParams.get("list")) return { safetyBackups: await listSafetyBackups(user.id) };
  const backup = await createBackup(user.id);
  return new NextResponse(JSON.stringify(backup), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="vocabflow-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json"`,
    },
  });
});

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), data: z.unknown() }),
  z.object({ action: z.literal("restore"), data: z.unknown(), mode: z.enum(["replace", "merge"]), confirm: z.literal(true) }),
]);

/** Preview or restore a backup into the signed-in user's account only. */
export const POST = route(async (req, _params, user) => {
  const body = await readJson(req, schema);
  if (body.action === "preview") return previewRestore(user, body.data);
  return restoreBackup(user, body.data, body.mode);
});
