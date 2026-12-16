import { NextResponse } from "next/server";
import { prisma } from "@/server/db";
import { route } from "@/server/http";
import { documentInclude, rowToDocument } from "@/server/vocabulary/mapper";
import { toCsv } from "@/lib/csv";

/** Vocabulary export: JSON (complete, lossless documents) or CSV (flat summary). */
export const GET = route(async (req) => {
  const format = req.nextUrl.searchParams.get("format") === "csv" ? "csv" : "json";
  const ids = req.nextUrl.searchParams.get("ids")?.split(",").filter(Boolean);
  const rows = await prisma.vocabulary.findMany({
    where: ids?.length ? { id: { in: ids } } : { contentStatus: { not: "ARCHIVED" } },
    include: documentInclude,
    orderBy: { normalizedKey: "asc" },
  });
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "json") {
    const entries = rows.map((r) => {
      const doc = rowToDocument(r);
      return { ...doc, senses: doc.senses.map(({ id: _id, ...s }) => s) };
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
  ];
  const lines = rows.map((r) => {
    const d = rowToDocument(r);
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
    ];
  });
  return new NextResponse(toCsv([header, ...lines]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="vocabflow-vocabulary-${stamp}.csv"`,
    },
  });
});
