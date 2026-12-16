import { readJson, route } from "@/server/http";
import { createImportJob, createImportSchema, listImportJobs } from "@/server/import/service";

export const GET = route(async (_req, _params, user) => ({ jobs: await listImportJobs(user.id) }));
export const POST = route(async (req, _params, user) => createImportJob(user, await readJson(req, createImportSchema)));
