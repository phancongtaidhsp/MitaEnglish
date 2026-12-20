"use client";

import { ArrowRight, CalendarClock, Clock, Layers, PartyPopper, RotateCcw, Sparkles, Target, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { usePreferences } from "@/components/preferences";
import { ACHIEVEMENTS } from "@/lib/gamification";
import { formatDuration } from "@/lib/time";

export interface SessionSummary {
  newWords: { id: string; headword: string }[];
  reviews: number;
  reviewsRecalled: number;
  exercises: number;
  exercisesCorrect: number;
  accuracy: number | null;
  weakWords: { id: string; headword: string; reasons: string[] }[];
  learningMs: number;
  xpEarned: number;
  nextReviews: { day: string; count: number }[];
  achievements?: string[];
}

function Confetti() {
  const [pieces] = useState(() =>
    Array.from({ length: 28 }, (_, i) => ({
      id: i,
      x: Math.random() * 100,
      delay: Math.random() * 0.3,
      rot: Math.random() * 360,
      hue: [178, 30, 265, 45][i % 4],
    })),
  );
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 h-64 overflow-hidden" aria-hidden>
      {pieces.map((p) => (
        <motion.span
          key={p.id}
          className="absolute top-0 h-2.5 w-1.5 rounded-sm"
          style={{ left: `${p.x}%`, background: `oklch(0.72 0.14 ${p.hue})` }}
          initial={{ y: -20, opacity: 1, rotate: p.rot }}
          animate={{ y: 240, opacity: 0, rotate: p.rot + 180 }}
          transition={{ duration: 1.6, delay: p.delay, ease: "easeIn" }}
        />
      ))}
    </div>
  );
}

export function SessionSummaryView({
  summary,
  title,
  type,
  onRestart,
}: {
  summary: SessionSummary;
  title: string;
  type: string;
  /** Shown as "Restart session" when the session can be gone through again. */
  onRestart?: () => void;
}) {
  const prefs = usePreferences();
  const [rec, setRec] = useState<{ title: string; href: string; cta: string } | null>(null);
  useEffect(() => {
    fetch("/api/sessions")
      .then(() => fetch("/api/plan"))
      .then((r) => r.json())
      .then((p: { reviewCount: number; newCount: number }) => {
        setRec(
          p.reviewCount > 0
            ? { title: `${p.reviewCount} reviews are still due`, href: "/review", cta: "Review now" }
            : summary.weakWords.length
              ? { title: "Strengthen today's weak words", href: "/weak", cta: "Weak words" }
              : { title: "Try open-ended practice to build active vocabulary", href: "/practice", cta: "Practice" },
        );
      })
      .catch(() => undefined);
  }, [summary.weakWords.length]);

  const fmtDay = (k: string) =>
    new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const badges = (summary.achievements ?? []).map((k) => ACHIEVEMENTS.find((a) => a.key === k)?.name).filter(Boolean);

  return (
    <div className="relative mx-auto min-h-dvh max-w-2xl px-4 py-10 sm:py-16">
      {prefs.gamification && <Confetti />}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="text-center">
        <div className="bg-primary/12 mx-auto flex size-14 items-center justify-center rounded-2xl">
          <PartyPopper className="text-primary size-7" />
        </div>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight">
          {type === "DAILY" ? "Today's session complete" : `${title} complete`}
        </h1>
        <p className="text-muted-foreground mt-1">Consistency beats intensity. See you at your next review.</p>
      </motion.div>

      <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { icon: Sparkles, label: "New words", value: summary.newWords.length },
          { icon: Layers, label: "Reviews", value: summary.reviews },
          { icon: Target, label: "Accuracy", value: summary.accuracy !== null ? `${Math.round(summary.accuracy * 100)}%` : "—" },
          { icon: Clock, label: "Learning time", value: formatDuration(summary.learningMs) },
        ].map((s) => (
          <div key={s.label} className="bg-card rounded-2xl border p-4 text-center">
            <s.icon className="text-primary mx-auto size-4" />
            <div className="tabular mt-1.5 text-xl font-semibold">{s.value}</div>
            <div className="text-muted-foreground text-[12px]">{s.label}</div>
          </div>
        ))}
      </div>

      {prefs.gamification && (
        <p className="mt-4 text-center text-[14px]">
          <span className="text-primary font-semibold">+{summary.xpEarned} XP</span>
          {badges.length > 0 && <span className="text-muted-foreground"> · New badge: {badges.join(", ")}</span>}
        </p>
      )}

      {summary.newWords.length > 0 && (
        <section className="mt-8">
          <h2 className="text-muted-foreground mb-2 text-[13px] font-semibold tracking-wide uppercase">Newly learned</h2>
          <div className="flex flex-wrap gap-2">
            {summary.newWords.map((w) => (
              <Link
                key={w.id}
                href={`/library/${w.id}`}
                className="headword bg-card hover:border-primary/40 rounded-full border px-3 py-1 text-[15px]"
              >
                {w.headword}
              </Link>
            ))}
          </div>
        </section>
      )}

      {summary.weakWords.length > 0 && (
        <section className="mt-6">
          <h2 className="text-muted-foreground mb-2 flex items-center gap-1.5 text-[13px] font-semibold tracking-wide uppercase">
            <TriangleAlert className="text-status-weak size-3.5" /> Needs more practice
          </h2>
          <ul className="space-y-1.5">
            {summary.weakWords.map((w) => (
              <li key={w.id} className="text-[14px]">
                <Link href={`/library/${w.id}`} className="font-medium hover:underline">
                  {w.headword}
                </Link>{" "}
                <span className="text-muted-foreground">— {w.reasons.join("; ")}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {summary.nextReviews.length > 0 && (
        <section className="mt-6">
          <h2 className="text-muted-foreground mb-2 flex items-center gap-1.5 text-[13px] font-semibold tracking-wide uppercase">
            <CalendarClock className="size-3.5" /> Next scheduled reviews
          </h2>
          <div className="flex flex-wrap gap-2 text-[13.5px]">
            {summary.nextReviews.map((n) => (
              <span key={n.day} className="bg-card rounded-lg border px-2.5 py-1">
                {fmtDay(n.day)} · <span className="tabular font-semibold">{n.count}</span>
              </span>
            ))}
          </div>
        </section>
      )}

      <div className="mt-10 flex flex-col gap-2 sm:flex-row">
        {rec && (
          <Button asChild size="lg" className="flex-1">
            <Link href={rec.href}>
              {rec.cta} <ArrowRight />
            </Link>
          </Button>
        )}
        <Button asChild size="lg" variant="outline" className="flex-1">
          <Link href="/">Back to dashboard</Link>
        </Button>
        {onRestart && (
          <Button size="lg" variant="outline" className="flex-1" onClick={onRestart}>
            <RotateCcw /> Restart session
          </Button>
        )}
      </div>
      {rec && <p className="text-muted-foreground mt-2 text-center text-[13px]">Recommended next: {rec.title}</p>}
    </div>
  );
}
