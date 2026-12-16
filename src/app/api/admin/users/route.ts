import { z } from "zod";
import { ADMIN_PAGE_SIZE, listUsers } from "@/server/auth/admin";
import { adminRoute, searchParams } from "@/server/http";

const querySchema = z.object({
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
});

/** `GET /api/admin/users?q=&page=` → `{ users, total, page, pageSize }`. */
export const GET = adminRoute(async (req) => {
  const query = querySchema.parse(searchParams(req));
  const { users, total } = await listUsers(query);
  return { users, total, page: query.page ?? 1, pageSize: ADMIN_PAGE_SIZE };
});
