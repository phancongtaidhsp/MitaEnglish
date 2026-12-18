import { z } from "zod";
import { adminDeleteUser } from "@/server/auth/account-deletion";
import { updateUser } from "@/server/auth/admin";
import { adminRoute, readJson } from "@/server/http";

const patchSchema = z
  .object({
    role: z.enum(["USER", "ADMIN"]).optional(),
    aiAccess: z.boolean().optional(),
    disabled: z.boolean().optional(),
  })
  .strict();

/** `PATCH /api/admin/users/:id` `{ role?, aiAccess?, disabled? }` → the updated row (409 for the last admin). */
export const PATCH = adminRoute<{ id: string }>(async (req, { id }, admin) => updateUser(admin.id, id, await readJson(req, patchSchema)));

/** `DELETE /api/admin/users/:id`: delete that user and all their data (409 `DELETE_SELF` for yourself). */
export const DELETE = adminRoute<{ id: string }>(async (_req, { id }, admin) => {
  await adminDeleteUser(admin.id, id);
  return { ok: true };
});
