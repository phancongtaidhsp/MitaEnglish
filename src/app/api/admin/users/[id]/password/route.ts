import { adminResetPassword } from "@/server/auth/admin";
import { adminRoute } from "@/server/http";

/** `POST /api/admin/users/:id/password` → `{ temporaryPassword }`, shown to the admin once. */
export const POST = adminRoute<{ id: string }>(async (_req, { id }, admin) => adminResetPassword(admin.id, id));
