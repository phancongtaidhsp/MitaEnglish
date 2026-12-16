import { NextResponse } from "next/server";
import { z } from "zod";
import { readJson, route } from "@/server/http";
import { createBackup, listSafetyBackups, previewRestore, restoreBackup } from "@/server/backup/service";

/** Download a complete JSON backup (no secrets). `?list=1` lists automatic safety backups. */
export const GET = route(async (req) => {
  if (req.nextUrl.searchParams.get("list")) return { safetyBackups: listSafetyBackups() };
  const backup = await createBackup();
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

export const POST = route(async (req) => {
  const body = await readJson(req, schema);
  if (body.action === "preview") return previewRestore(body.data);
  return restoreBackup(body.data, body.mode);
});
