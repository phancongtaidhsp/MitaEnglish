import { NextResponse } from "next/server";
import { prisma } from "@/server/db";
import { route } from "@/server/http";
import { visibleVocabularyWhere } from "@/server/vocabulary/access";
import { documentInclude, rowToDocument } from "@/server/vocabulary/mapper";
import { toCsv } from "@/lib/csv";

/**
 * Vocabulary export: JSON (complete, lossless documents) or CSV (flat summary).
 * Only entries the caller can see, with the caller's own personal fields (favourite, notes, …).
 */
export const GET = route(async (req, _params, user) => {
  const format = req.nextUrl.searchParams.get("format") === "csv" ? "csv" : "json";
  const ids = req.nextUrl.searchParams.get("ids")?.split(",").filter(Boolean);
  const rows = await prisma.vocabulary.findMany({
    where: { AND: [visibleVocabularyWhere(user), ids?.length ? { id: { in: ids } } : { contentStatus: { not: "ARCHIVED" } }] },
    include: { ...documentInclude, progress: { where: { userId: user.id } } },
    orderBy: { normalizedKey: "asc" },
  });
  const personal = (r: (typeof rows)[number]) => {
    const p = r.progress[0];
    return { favorite: p?.isFavorite ?? false, notes: p?.personalNotes ?? null, queued: !!p?.queuedAt, hidden: !!p?.hiddenAt };
  };
  const toDoc = (r: (typeof rows)[number]) => rowToDocument(r, { sourceContext: r.progress[0]?.sourceContext ?? null });
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "json") {
    const entries = rows.map((r) => {
      const doc = toDoc(r);
      return { ...doc, senses: doc.senses.map(({ id: _id, ...s }) => s), personal: personal(r) };
    });
    return new NextResponse(
      JSON.stringify({ format: "vocabflow-vocabulary", version: 1, exportedAt: new Date().toISOString(), entries }, null, 2),
      {
        headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="vocabflow-vocabulary-${stamp}.json"` },
      },
    );
  }
  const header = [
    "headword",
    "type",
    "cefr",
    "category",
    "topic",
    "ipa_uk",
    "ipa_us",
    "part_of_speech",
    "meaning_vi",
    "definition_en",
    "example",
    "example_vi",
    "tags",
    "status",
    "favorite",
    "personal_notes",
  ];
  const lines = rows.map((r) => {
    const d = toDoc(r);
    const mine = personal(r);
    const s = d.senses[0];
    const ex = s?.examples.find((e) => e.kind === "WORKPLACE") ?? s?.examples[0];
    return [
      d.headword,
      d.type,
      d.cefr,
      d.category,
      d.topic,
      d.pronunciation.uk,
      d.pronunciation.us,
      s?.partOfSpeech,
      s?.meaningVi,
      s?.definitionEn,
      ex?.en,
      ex?.vi,
      d.tags.join("|"),
      r.contentStatus,
      mine.favorite ? "yes" : "",
      mine.notes,
    ];
  });
  return new NextResponse(toCsv([header, ...lines]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="vocabflow-vocabulary-${stamp}.csv"`,
    },
  });
});
