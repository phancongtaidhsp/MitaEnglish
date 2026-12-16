import { z } from "zod";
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
