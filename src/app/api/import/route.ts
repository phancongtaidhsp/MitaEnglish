import { readJson, route } from "@/server/http";
import { createImportJob, createImportSchema, listImportJobs } from "@/server/import/service";

export const GET = route(async () => ({ jobs: await listImportJobs() }));
export const POST = route(async (req) => createImportJob(await readJson(req, createImportSchema)));
