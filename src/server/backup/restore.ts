import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import type { Actor } from "@/server/auth/types";
import { ensureUserDefaults } from "@/server/auth/defaults";
import { SHARED_SCOPE, readableVocabularyWhere, visibleVocabularyWhere } from "@/server/vocabulary/access";
import { documentInclude, rowToDocument, type VocabularyWithDocument } from "@/server/vocabulary/mapper";
import { saveVocabularyTx } from "@/server/vocabulary/repository";
import { CONTENT_SOURCES, ROADMAP_CATEGORIES, VERIFICATION_STATUSES } from "@/lib/vocabulary/constants";
import { normalizedKey, type VocabularyDocument } from "@/lib/vocabulary/schema";
import { changedSections, fillMissing, type ProvenanceMap } from "@/lib/vocabulary/sections";
import { chunk, scopeOf, type BackupRow, type RestorePlan, type SharedVocabularyRef } from "./format";

/** Restoring a backup plan for one user, inside the caller's transaction (spec §7.8). */

type Row = BackupRow;
type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;
type Delegate = {
  findFirst: (args: unknown) => Promise<Row | null>;
  findUnique: (args: unknown) => Promise<Row | null>;
  create: (args: { data: Row }) => Promise<Row>;
};
const delegate = (db: Db, name: string) => (db as unknown as Record<string, Delegate>)[name]!;

export type SharedCandidate = { id: string; normalizedKey: string; senses: { id: string; order: number }[] };

/** Shared entries `actor` may read that match the references, by id or normalized headword. */
export async function readableSharedFor(db: Db, actor: Actor, refs: SharedVocabularyRef[]): Promise<SharedCandidate[]> {
  const out: SharedCandidate[] = [];
  for (const part of chunk(refs)) {
    out.push(
      ...(await db.vocabulary.findMany({
        where: {
          AND: [
            { ownerScope: SHARED_SCOPE },
            { OR: [{ id: { in: part.map((r) => r.id) } }, { normalizedKey: { in: part.map((r) => r.normalizedKey) } }] },
            readableVocabularyWhere(actor),
          ],
        },
        select: { id: true, normalizedKey: true, senses: { select: { id: true, order: true }, orderBy: { order: "asc" } } },
      })),
    );
  }
  return out;
}

export function matchShared(ref: SharedVocabularyRef, candidates: SharedCandidate[]): SharedCandidate | undefined {
  return candidates.find((c) => c.id === ref.id) ?? candidates.find((c) => c.normalizedKey === ref.normalizedKey);
}

type MapName =
  | "vocabulary"
  | "sense"
  | "collection"
  | "flashcard"
  | "learningSession"
  | "learningSessionItem"
  | "exercise"
  | "aIConversation"
  | "importJob";

export interface RestoreStats {
  [table: string]: { inserted: number; skipped: number };
}

export interface RestoreResult {
  mode: "replace" | "merge";
  schemaVersion: 1 | 2;
  /** Path of the safety backup written first (the user's own folder). */
  safetyBackup: string;
  /** Rows inserted / skipped per table, plus shared-library references re-linked or missing. */
  stats: RestoreStats & { sharedVocabulary?: { linked: number; missing: number } };
}

interface RestoreContext {
  tx: Tx;
  actor: Actor;
  plan: RestorePlan;
  maps: Record<MapName, Map<string, string>>;
  stats: RestoreStats;
  shared: { linked: number; missing: number };
  /** Backup ids of sessions that were still open and are restored as ABANDONED. */
  abandonedSessions: Set<string>;
}

const FINISHED_SESSION = ["COMPLETED", "ABANDONED"];

const count = (ctx: RestoreContext, table: string, outcome: "inserted" | "skipped") => {
  ctx.stats[table] ??= { inserted: 0, skipped: 0 };
  ctx.stats[table][outcome]++;
};

/** Nullable Json columns: SQL NULL must be written as Prisma.DbNull. */
const NULLABLE_JSON: Record<string, string[]> = {
  exerciseAttempt: ["feedback"],
  learningSession: ["summary"],
  learningSessionItem: ["result"],
  aIMessage: ["structured"],
  importJobItem: ["payload"],
};

const byOrder = (a: Row, b: Row) => Number(a.order ?? 0) - Number(b.order ?? 0);

function groupBy(rows: Row[] | undefined, field: string): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  for (const r of rows ?? []) {
    const key = String(r[field]);
    out.set(key, [...(out.get(key) ?? []), r]);
  }
  return out;
}

/** Map backup senses to database senses by position (saving renumbers senses 0..n). */
function linkEntry(ctx: RestoreContext, backupId: string, dbId: string, backupSenses: { id: string }[], dbSenses: { id: string }[]) {
  ctx.maps.vocabulary.set(backupId, dbId);
  backupSenses.forEach((s, i) => {
    const target = dbSenses[i];
    if (target) ctx.maps.sense.set(s.id, target.id);
  });
}

async function linkSharedReferences(ctx: RestoreContext, candidates: SharedCandidate[]) {
  for (const ref of ctx.plan.sharedVocabulary) {
    const match = matchShared(ref, candidates);
    if (!match) {
      ctx.shared.missing++;
      continue;
    }
    ctx.shared.linked++;
    ctx.maps.vocabulary.set(ref.id, match.id);
    const sorted = [...ref.senses].sort((a, b) => a.order - b.order);
    sorted.forEach((s, i) => {
      const target = match.senses.find((m) => m.id === s.id) ?? match.senses.find((m) => m.order === s.order) ?? match.senses[i];
      if (target) ctx.maps.sense.set(s.id, target.id);
    });
  }
}

/** Rebuild a vocabulary document from the backup's rows (no personal fields, no sense ids). */
function buildDocument(row: Row, t: Record<string, Map<string, Row[]>>, topicName: string | null, tagNames: Map<string, string>) {
  const id = String(row.id);
  const senses = [...(t.senses.get(id) ?? [])].sort(byOrder).map((s): Row => {
    const sid = String(s.id);
    return {
      ...s,
      examples: [...(t.examples.get(sid) ?? [])].sort(byOrder),
      synonyms: [...(t.synonyms.get(sid) ?? [])].sort(byOrder),
      antonyms: [...(t.antonyms.get(sid) ?? [])].sort(byOrder),
      collocations: [...(t.collocations.get(sid) ?? [])].sort(byOrder),
    };
  });
  const category = ROADMAP_CATEGORIES.includes(row.categoryKey as (typeof ROADMAP_CATEGORIES)[number]) ? row.categoryKey : null;
  const shaped = {
    ...row,
    categoryKey: category,
    topic: topicName ? { name: topicName } : null,
    pronunciations: t.pronunciations.get(id) ?? [],
    senses,
    wordFamily: [...(t.wordFamily.get(id) ?? [])].sort(byOrder),
    usageNotes: [...(t.usageNotes.get(id) ?? [])].sort(byOrder),
    tags: (t.tags.get(id) ?? []).flatMap((vt) => {
      const name = tagNames.get(String(vt.tagId));
      return name ? [{ tag: { name } }] : [];
    }),
  };
  const doc = rowToDocument(shaped as unknown as VocabularyWithDocument, null);
  return {
    doc: { ...doc, senses: doc.senses.map(({ id: _id, ...s }) => s) } as VocabularyDocument,
    senses: senses.map((s) => ({ id: String(s.id) })),
  };
}

const isDateLike = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v));

/**
 * Vocabulary of the file (v2: the user's private entries; v1: the whole old library) into the
 * target scope. Existing entries are merged fill-only; a word the user already sees in the shared
 * library is linked instead of copied (spec §7.4).
 */
async function restoreLibrary(ctx: RestoreContext) {
  const { tx, actor, plan } = ctx;
  const t = plan.tables;
  const scope = scopeOf(plan, actor);
  const grouped = {
    senses: groupBy(t.vocabularySense, "vocabularyId"),
    examples: groupBy(t.exampleSentence, "senseId"),
    synonyms: groupBy(t.synonym, "senseId"),
    antonyms: groupBy(t.antonym, "senseId"),
    collocations: groupBy(t.collocation, "senseId"),
    pronunciations: groupBy(t.pronunciation, "vocabularyId"),
    wordFamily: groupBy(t.wordFamily, "vocabularyId"),
    usageNotes: groupBy(t.usageNote, "vocabularyId"),
    tags: groupBy(t.vocabularyTag, "vocabularyId"),
  };
  const topics = new Map((t.topic ?? []).map((r) => [String(r.id), String(r.name)]));
  const tagNames = new Map((t.tag ?? []).map((r) => [String(r.id), String(r.name).toLowerCase()]));

  for (const row of t.vocabulary ?? []) {
    const backupId = String(row.id);
    let topicName = row.topicId ? (topics.get(String(row.topicId)) ?? null) : null;
    // Topics are admin-managed: a user's entry only keeps a topic that already exists.
    if (topicName && actor.role !== "ADMIN" && !(await tx.topic.findUnique({ where: { name: topicName }, select: { id: true } }))) {
      topicName = null;
    }
    let built: ReturnType<typeof buildDocument>;
    try {
      built = buildDocument(row, grouped, topicName, tagNames);
    } catch {
      count(ctx, "vocabulary", "skipped");
      continue;
    }
    const key = normalizedKey(built.doc.headword);

    if (scope !== SHARED_SCOPE) {
      const visibleShared = await tx.vocabulary.findFirst({
        where: { AND: [{ ownerScope: SHARED_SCOPE, normalizedKey: key }, visibleVocabularyWhere(actor)] },
        select: { id: true, senses: { select: { id: true }, orderBy: { order: "asc" } } },
      });
      if (visibleShared) {
        linkEntry(ctx, backupId, visibleShared.id, built.senses, visibleShared.senses);
        count(ctx, "vocabulary", "skipped");
        continue;
      }
    }

    const existing = await tx.vocabulary.findUnique({
      where: { ownerScope_normalizedKey: { ownerScope: scope, normalizedKey: key } },
      include: documentInclude,
    });
    if (existing) {
      // Fill-only: existing content is never replaced. The learner's own source context stays as it is.
      const progress = await tx.vocabularyProgress.findUnique({
        where: { userId_vocabularyId: { userId: actor.id, vocabularyId: existing.id } },
        select: { sourceContext: true },
      });
      const current = rowToDocument(existing, { sourceContext: progress?.sourceContext ?? null });
      const merged = fillMissing(current, built.doc, { provenance: (existing.fieldProvenance ?? {}) as ProvenanceMap });
      if (changedSections(current, merged.doc).length > 0 || merged.doc.tags.join("|") !== current.tags.join("|")) {
        await saveVocabularyTx(tx, actor, merged.doc, { id: existing.id, source: "IMPORT" });
      }
      const senses = await tx.vocabularySense.findMany({
        where: { vocabularyId: existing.id },
        orderBy: { order: "asc" },
        select: { id: true },
      });
      linkEntry(ctx, backupId, existing.id, built.senses, senses);
      count(ctx, "vocabulary", "skipped");
      continue;
    }

    const source = CONTENT_SOURCES.find((s) => s === row.contentSource) ?? "IMPORT";
    const verification = VERIFICATION_STATUSES.find((s) => s === row.verification);
    const provenance = row.fieldProvenance && typeof row.fieldProvenance === "object" ? (row.fieldProvenance as ProvenanceMap) : undefined;
    const saved = await saveVocabularyTx(tx, actor, built.doc, {
      source,
      scope: plan.target,
      keepAsDraft: row.keepAsDraft === true,
      provenance,
      ...(verification ? { verification } : {}),
      aiModel: typeof row.aiModel === "string" ? row.aiModel : null,
      promptVersion: typeof row.promptVersion === "string" ? row.promptVersion : null,
    });
    const restoreDates: Prisma.VocabularyUpdateInput = {};
    if (isDateLike(row.createdAt)) restoreDates.createdAt = String(row.createdAt);
    if (isDateLike(row.archivedAt)) {
      restoreDates.archivedAt = String(row.archivedAt);
      restoreDates.contentStatus = "ARCHIVED";
    }
    if (Object.keys(restoreDates).length) await tx.vocabulary.update({ where: { id: saved.id }, data: restoreDates });
    const senses = await tx.vocabularySense.findMany({
      where: { vocabularyId: saved.id },
      orderBy: { order: "asc" },
      select: { id: true },
    });
    linkEntry(ctx, backupId, saved.id, built.senses, senses);
    count(ctx, "vocabulary", "inserted");
  }
}

/** How a column that points at another restored row is translated. */
type RefRule = [MapName, "cascade" | "setNull"];

interface LearnerTable {
  name: string;
  /** Prisma's scalar field list: anything else in a backup row (e.g. nested writes) is ignored. */
  fields: Record<string, string>;
  /** The table has a `userId` column, always set to the restoring user. */
  owned: boolean;
  /** Rows with an `id` primary key get a fresh id when theirs is taken by someone else's row. */
  hasId: boolean;
  refs?: Record<string, RefRule>;
  idMap?: MapName;
  /** Where clauses that find the restoring user's existing copy of this row (merge keeps it). */
  existing: (row: Row, userId: string) => Row[];
  /** Reference data the row needs (roadmap category, achievement). */
  requires?: (row: Row, tx: Tx) => Promise<boolean>;
  transform?: (row: Row, ctx: RestoreContext, original: Row) => Row;
}

const idOwned = (r: Row, userId: string) => (typeof r.id === "string" ? [{ id: r.id, userId }] : []);

const LEARNER_TABLES: LearnerTable[] = [
  { name: "userProfile", fields: Prisma.UserProfileScalarFieldEnum, owned: true, hasId: false, existing: (_r, userId) => [{ userId }] },
  {
    name: "setting",
    fields: Prisma.SettingScalarFieldEnum,
    owned: true,
    hasId: false,
    existing: (r, userId) => [{ userId, key: r.key }],
  },
  {
    name: "userCategoryPref",
    fields: Prisma.UserCategoryPrefScalarFieldEnum,
    owned: true,
    hasId: false,
    existing: (r, userId) => [{ userId, categoryKey: r.categoryKey }],
    requires: async (r, tx) => !!(await tx.roadmapCategory.findUnique({ where: { key: String(r.categoryKey) }, select: { key: true } })),
  },
  {
    name: "collection",
    fields: Prisma.CollectionScalarFieldEnum,
    owned: true,
    hasId: true,
    idMap: "collection",
    existing: (r, userId) => [...idOwned(r, userId), { userId, name: r.name }],
  },
  {
    name: "collectionItem",
    fields: Prisma.CollectionItemScalarFieldEnum,
    owned: false,
    hasId: false,
    refs: { collectionId: ["collection", "cascade"], vocabularyId: ["vocabulary", "cascade"] },
    existing: (r) => [{ collectionId: r.collectionId, vocabularyId: r.vocabularyId }],
  },
  {
    name: "vocabularyProgress",
    fields: Prisma.VocabularyProgressScalarFieldEnum,
    owned: true,
    hasId: false,
    refs: { vocabularyId: ["vocabulary", "cascade"] },
    existing: (r, userId) => [{ userId, vocabularyId: r.vocabularyId }],
  },
  {
    name: "flashcard",
    fields: Prisma.FlashcardScalarFieldEnum,
    owned: true,
    hasId: true,
    idMap: "flashcard",
    refs: { vocabularyId: ["vocabulary", "cascade"], senseId: ["sense", "cascade"] },
    existing: (r, userId) => [...idOwned(r, userId), { userId, senseId: r.senseId, kind: r.kind }],
  },
  {
    name: "learningSession",
    fields: Prisma.LearningSessionScalarFieldEnum,
    owned: true,
    hasId: true,
    idMap: "learningSession",
    existing: idOwned,
    // Ids inside an open session's JSON (config, item payloads) are not remapped, so it cannot be
    // resumed safely: it is restored as abandoned, like a session the learner left.
    transform: (r, ctx, original) => {
      if (FINISHED_SESSION.includes(String(r.status))) return r;
      if (typeof original.id === "string") ctx.abandonedSessions.add(original.id);
      return { ...r, status: "ABANDONED", completedAt: r.completedAt ?? new Date().toISOString() };
    },
  },
  {
    name: "learningSessionItem",
    fields: Prisma.LearningSessionItemScalarFieldEnum,
    owned: false,
    hasId: true,
    idMap: "learningSessionItem",
    refs: { sessionId: ["learningSession", "cascade"], vocabularyId: ["vocabulary", "setNull"], cardId: ["flashcard", "setNull"] },
    existing: (r) => [{ sessionId: r.sessionId, order: r.order }],
    transform: (r, ctx, original) =>
      r.status === "PENDING" && ctx.abandonedSessions.has(String(original.sessionId)) ? { ...r, status: "SKIPPED" } : r,
  },
  {
    name: "exercise",
    fields: Prisma.ExerciseScalarFieldEnum,
    owned: true,
    hasId: true,
    idMap: "exercise",
    refs: { vocabularyId: ["vocabulary", "cascade"] },
    existing: idOwned,
  },
  {
    name: "reviewLog",
    fields: Prisma.ReviewLogScalarFieldEnum,
    owned: true,
    hasId: true,
    refs: { cardId: ["flashcard", "cascade"], vocabularyId: ["vocabulary", "cascade"], sessionId: ["learningSession", "setNull"] },
    existing: (r, userId) => [...idOwned(r, userId), { userId, clientRequestId: r.clientRequestId }],
  },
  {
    name: "exerciseAttempt",
    fields: Prisma.ExerciseAttemptScalarFieldEnum,
    owned: true,
    hasId: true,
    refs: {
      vocabularyId: ["vocabulary", "cascade"],
      confusedWithId: ["vocabulary", "setNull"],
      exerciseId: ["exercise", "setNull"],
      senseId: ["sense", "setNull"],
      sessionId: ["learningSession", "setNull"],
      sessionItemId: ["learningSessionItem", "setNull"],
    },
    existing: (r, userId) => [...idOwned(r, userId), { userId, clientRequestId: r.clientRequestId }],
  },
  {
    name: "dailyProgress",
    fields: Prisma.DailyProgressScalarFieldEnum,
    owned: true,
    hasId: false,
    existing: (r, userId) => [{ userId, dayKey: r.dayKey }],
  },
  {
    name: "grammarProgress",
    fields: Prisma.GrammarProgressScalarFieldEnum,
    owned: true,
    hasId: false,
    existing: (r, userId) => [{ userId, lessonKey: r.lessonKey }],
  },
  {
    name: "xpEvent",
    fields: Prisma.XpEventScalarFieldEnum,
    owned: true,
    hasId: true,
    existing: (r, userId) => [...idOwned(r, userId), { userId, key: r.key }],
  },
  {
    name: "userAchievement",
    fields: Prisma.UserAchievementScalarFieldEnum,
    owned: true,
    hasId: false,
    existing: (r, userId) => [{ userId, achievementKey: r.achievementKey }],
    requires: async (r, tx) => !!(await tx.achievement.findUnique({ where: { key: String(r.achievementKey) }, select: { key: true } })),
  },
  {
    name: "aIConversation",
    fields: Prisma.AIConversationScalarFieldEnum,
    owned: true,
    hasId: true,
    idMap: "aIConversation",
    existing: idOwned,
    transform: (r, ctx) => ({
      ...r,
      contextVocabularyIds: Array.isArray(r.contextVocabularyIds)
        ? r.contextVocabularyIds.flatMap((id) => {
            const mapped = ctx.maps.vocabulary.get(String(id));
            return mapped ? [mapped] : [];
          })
        : [],
    }),
  },
  {
    name: "aIMessage",
    fields: Prisma.AIMessageScalarFieldEnum,
    owned: false,
    hasId: true,
    refs: { conversationId: ["aIConversation", "cascade"] },
    existing: (r) => (typeof r.id === "string" ? [{ id: r.id, conversationId: r.conversationId }] : []),
  },
  // aIUsageLog is exported but never restored: the cost records feed the system-wide AI budget, so a
  // backup file must not be able to remove or add spend (phase 3 fix of a phase 2a open item).
  { name: "importJob", fields: Prisma.ImportJobScalarFieldEnum, owned: true, hasId: true, idMap: "importJob", existing: idOwned },
  {
    name: "importJobItem",
    fields: Prisma.ImportJobItemScalarFieldEnum,
    owned: false,
    hasId: true,
    refs: {
      jobId: ["importJob", "cascade"],
      existingVocabularyId: ["vocabulary", "setNull"],
      savedVocabularyId: ["vocabulary", "setNull"],
    },
    existing: (r) => [{ jobId: r.jobId, order: r.order }],
  },
];

async function restoreLearnerTable(ctx: RestoreContext, spec: LearnerTable) {
  const d = delegate(ctx.tx, spec.name);
  rows: for (const original of ctx.plan.tables[spec.name] ?? []) {
    let row: Row = Object.fromEntries(Object.entries(original).filter(([k]) => Object.hasOwn(spec.fields, k) && k !== "userId"));
    for (const [field, [map, rule]] of Object.entries(spec.refs ?? {})) {
      const ref = row[field];
      if (ref === null || ref === undefined) continue;
      const mapped = ctx.maps[map].get(String(ref));
      if (mapped) row[field] = mapped;
      else if (rule === "setNull") row[field] = null;
      else {
        count(ctx, spec.name, "skipped");
        continue rows;
      }
    }
    if (spec.transform) row = spec.transform(row, ctx, original);
    if (spec.requires && !(await spec.requires(row, ctx.tx))) {
      count(ctx, spec.name, "skipped");
      continue;
    }
    if (spec.owned) row.userId = ctx.actor.id;
    for (const where of spec.existing(row, ctx.actor.id)) {
      const found = await d.findFirst({ where, select: spec.hasId ? { id: true } : undefined });
      if (found) {
        if (spec.idMap && typeof original.id === "string") ctx.maps[spec.idMap].set(original.id, String(found.id));
        count(ctx, spec.name, "skipped");
        continue rows;
      }
    }
    for (const field of NULLABLE_JSON[spec.name] ?? []) if (row[field] === null || row[field] === undefined) row[field] = Prisma.DbNull;
    // Ids are global: a row id already used by another user's (or another) row gets a fresh one.
    if (spec.hasId && typeof row.id === "string" && (await d.findUnique({ where: { id: row.id }, select: { id: true } }))) delete row.id;
    const created = await d.create({ data: row });
    if (spec.idMap && typeof original.id === "string") ctx.maps[spec.idMap].set(original.id, String(created.id));
    count(ctx, spec.name, "inserted");
  }
}

/** Delete only the actor's own rows and private entries (never shared content, never other users). */
async function deleteOwnData(tx: Tx, userId: string) {
  const owned = { where: { userId } };
  await tx.importJob.deleteMany(owned);
  await tx.aIConversation.deleteMany(owned);
  await tx.userAchievement.deleteMany(owned);
  await tx.xpEvent.deleteMany(owned);
  await tx.dailyProgress.deleteMany(owned);
  await tx.grammarProgress.deleteMany(owned);
  await tx.exerciseAttempt.deleteMany(owned);
  await tx.reviewLog.deleteMany(owned);
  await tx.learningSession.deleteMany(owned);
  await tx.exercise.deleteMany(owned);
  await tx.flashcard.deleteMany(owned);
  await tx.vocabularyProgress.deleteMany(owned);
  await tx.collection.deleteMany(owned);
  await tx.userCategoryPref.deleteMany(owned);
  await tx.setting.deleteMany(owned);
  await tx.userProfile.deleteMany(owned);
  await tx.vocabulary.deleteMany({ where: { ownerId: userId } });
  await tx.tag.deleteMany({ where: { ownerScope: userId } });
}

/**
 * Apply `plan` for `actor` inside `tx`.
 * - replace: delete the actor's own rows and private entries, then insert the backup.
 * - merge: keep existing rows and add the missing ones; existing entries are filled, never replaced.
 * Every inserted row belongs to `actor`, whatever the file says. References to shared entries the
 * actor cannot read (or that no longer exist) are skipped and counted in `stats.sharedVocabulary`.
 */
export async function applyRestore(tx: Tx, actor: Actor, plan: RestorePlan, mode: "replace" | "merge"): Promise<RestoreResult["stats"]> {
  const ctx: RestoreContext = {
    tx,
    actor,
    plan,
    maps: {
      vocabulary: new Map(),
      sense: new Map(),
      collection: new Map(),
      flashcard: new Map(),
      learningSession: new Map(),
      learningSessionItem: new Map(),
      exercise: new Map(),
      aIConversation: new Map(),
      importJob: new Map(),
    },
    stats: {},
    shared: { linked: 0, missing: 0 },
    abandonedSessions: new Set(),
  };
  // What the actor may read is decided before their cards are deleted (archived words they learned stay readable).
  const candidates = await readableSharedFor(tx, actor, plan.sharedVocabulary);
  if (mode === "replace") await deleteOwnData(tx, actor.id);
  await linkSharedReferences(ctx, candidates);
  await restoreLibrary(ctx);
  for (const spec of LEARNER_TABLES) await restoreLearnerTable(ctx, spec);
  await ensureUserDefaults(actor.id, tx);
  const stats = { ...ctx.stats } as RestoreResult["stats"];
  stats.sharedVocabulary = ctx.shared;
  return stats;
}
