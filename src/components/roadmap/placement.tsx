"use client";

import { Check, Loader2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { AudioButton } from "@/components/vocab/primitives";
import { api, errorMessage } from "@/lib/client/api";

interface Item {
  vocabularyId: string;
  headword: string;
  cefr: string | null;
  ipa: string | null;
  options: string[];
  correctIndex: number;
}
interface Result {
  vocabularyId: string;
  known: boolean;
  verified: boolean;
}

export function PlacementCheck() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<"ask" | "verify">("ask");
  const [chosen, setChosen] = useState<number | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [summary, setSummary] = useState<{
    markedKnown: number;
    levels: { level: string; known: number; total: number }[];
    estimatedLevel: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ items: Item[] }>("/api/roadmap/placement")
      .then((r) => setItems(r.items))
      .catch((e) => toast.error(errorMessage(e)));
  }, []);

  const record = async (r: Result) => {
    const next = [...results, r];
    setResults(next);
    setChosen(null);
    setPhase("ask");
    if (index + 1 >= (items?.length ?? 0)) {
      setBusy(true);
      try {
        setSummary(await api("/api/roadmap/placement", { method: "POST", body: { results: next } }));
      } catch (e) {
        toast.error(errorMessage(e));
      } finally {
        setBusy(false);
      }
    } else setIndex((i) => i + 1);
  };

  if (!items) return <Loader2 className="text-muted-foreground mx-auto mt-10 size-6 animate-spin" />;
  if (items.length === 0) return <p className="text-muted-foreground">No new complete vocabulary to check right now.</p>;
  if (summary)
    return (
      <div className="bg-card rounded-2xl border p-6">
        <h2 className="text-lg font-semibold">Results</h2>
        <p className="text-muted-foreground mt-1 text-[14px]">
          {summary.markedKnown} word{summary.markedKnown === 1 ? "" : "s"} verified and scheduled as known (their production cards will
          still be checked).
          {summary.estimatedLevel
            ? ` Your vocabulary looks comfortable up to around ${summary.estimatedLevel} (rough estimate from ${results.length} words).`
            : " Not enough evidence to estimate a level — that's fine, sessions adapt as you learn."}
        </p>
        <ul className="mt-4 grid grid-cols-3 gap-2 text-center text-[13px] sm:grid-cols-6">
          {summary.levels.map((l) => (
            <li key={l.level} className="bg-muted/60 rounded-lg py-2">
              <div className="font-semibold">{l.level}</div>
              <div className="tabular text-muted-foreground">
                {l.known}/{l.total}
              </div>
            </li>
          ))}
        </ul>
        <Button asChild className="mt-6">
          <Link href="/learn">Go to Today&apos;s Learning</Link>
        </Button>
      </div>
    );

  const item = items[index]!;
  return (
    <div className="bg-card rounded-3xl border p-6 sm:p-8">
      <div className="text-muted-foreground flex items-center justify-between text-[12.5px]">
        <span>
          Word {index + 1} of {items.length}
        </span>
        <span>{item.cefr ?? ""}</span>
      </div>
      <div className="mt-6 text-center">
        <div className="flex items-center justify-center gap-2">
          <span className="headword text-5xl font-medium">{item.headword}</span>
          <AudioButton text={item.headword} />
        </div>
        {item.ipa && <div className="font-ipa text-muted-foreground mt-1">{item.ipa}</div>}
      </div>
      {phase === "ask" ? (
        <div className="mt-8 grid grid-cols-2 gap-2">
          <Button
            size="lg"
            variant="outline"
            onClick={() => record({ vocabularyId: item.vocabularyId, known: false, verified: false })}
            disabled={busy}
          >
            <X /> Don&apos;t know / unsure
          </Button>
          <Button size="lg" onClick={() => setPhase("verify")} disabled={busy}>
            <Check /> I know it
          </Button>
        </div>
      ) : (
        <div className="mt-6 space-y-2">
          <p className="text-muted-foreground text-center text-[14px]">Quick check: what does it mean?</p>
          {item.options.map((o, i) => (
            <button
              key={i}
              disabled={chosen !== null}
              onClick={() => {
                setChosen(i);
                setTimeout(() => void record({ vocabularyId: item.vocabularyId, known: true, verified: i === item.correctIndex }), 700);
              }}
              className={cn(
                "w-full rounded-xl border px-4 py-3 text-left text-[14.5px]",
                chosen !== null && i === item.correctIndex && "border-success/50 bg-success/10",
                chosen === i && i !== item.correctIndex && "border-status-weak/50 bg-status-weak/10",
              )}
              lang="vi"
            >
              {o}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
