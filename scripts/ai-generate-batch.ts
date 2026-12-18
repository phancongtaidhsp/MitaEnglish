/**
 * Optional: generate additional vocabulary with AI in small, configurable batches.
 *
 *   pnpm tsx --conditions=react-server scripts/ai-generate-batch.ts --file terms.txt --limit 10 [--category WORKPLACE]
 *   pnpm tsx --conditions=react-server scripts/ai-generate-batch.ts "streamline" "take ownership"
 *
 * Generated documents are written as DRAFT seed candidates to content/seed/generated/ for human review —
 * they are NOT seeded automatically. Move reviewed files into content/seed/entries/<folder>/ and run
 * `pnpm db:validate`. Requires OPENAI_API_KEY and OPENAI_MODEL; every request is cached, budgeted and logged
 * (as the operator account, `legacy-owner`, an administrator).
 * Never run this without intending to spend API credits.
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { getAiConfig } from "../src/server/ai/config";
import { generateVocabulary } from "../src/server/ai/services";
import { actorById } from "../src/server/vocabulary/access";
import { LEGACY_OWNER_ID } from "../src/server/auth/constants";
import { closeWriteLockConnection } from "../src/server/write-lock";
import { ROADMAP_CATEGORIES } from "../src/lib/vocabulary/constants";

async function main() {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const limit = Math.max(1, Math.min(50, Number(flag("--limit") ?? 10)));
  const category = flag("--category");
  if (category && !(ROADMAP_CATEGORIES as readonly string[]).includes(category)) throw new Error(`Unknown category ${category}`);
  const file = flag("--file");
  const positional = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
  const terms = [...(file ? fs.readFileSync(file, "utf8").split(/\r?\n/) : []), ...positional]
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, limit);
  if (!terms.length) throw new Error("No terms given (use --file or positional terms)");

  // Usage and cache rows belong to a user: the script runs as the operator account (an admin).
  const actor = await actorById(LEGACY_OWNER_ID);
  const ai = await getAiConfig(actor);
  if (!ai.enabled) throw new Error(`AI unavailable: ${ai.reason}`);

  const outDir = path.join(process.cwd(), "content", "seed", "generated");
  fs.mkdirSync(outDir, { recursive: true });
  for (const term of terms) {
    try {
      const r = await generateVocabulary(actor, term);
      const doc = { ...r.doc, category: category ?? r.doc.category };
      const target = path.join(outDir, `${term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`);
      fs.writeFileSync(target, JSON.stringify(doc, null, 2) + "\n");
      console.log(
        `${r.report.ready ? "READY " : "DRAFT "} ${term} → ${path.relative(process.cwd(), target)}${r.cached ? " (cached)" : ""}`,
      );
      if (r.uncertainties.length) console.log(`        uncertainties: ${r.uncertainties.join("; ")}`);
    } catch (error) {
      console.error(`FAILED ${term}: ${(error as Error).message}`);
      if (/budget/i.test((error as Error).message)) break;
    }
  }
}

main()
  // On PostgreSQL the write lock holds a connection open; close it so the script can exit.
  .then(() => closeWriteLockConnection())
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
