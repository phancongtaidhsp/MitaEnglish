"use client";

import { Check, Dumbbell, Lightbulb, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Section } from "@/components/common/page";
import { Button } from "@/components/ui/button";
import { AudioButton, Highlighted } from "@/components/vocab/primitives";
import type { GrammarLesson } from "@/lib/grammar/schema";
import { GrammarExercises } from "./exercises";

/** The lesson text, then its exercises on the same page. */
export function GrammarLessonView({ lesson, following }: { lesson: GrammarLesson; following: { key: string; titleVi: string } | null }) {
  // 0 = reading; each round of exercises gets its own number, so "Try again" starts fresh.
  const [round, setRound] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (round > 0) top.current?.scrollIntoView({ block: "start" });
  }, [round]);

  return (
    <div ref={top} className="scroll-mt-20 md:scroll-mt-6">
      {round > 0 ? (
        <GrammarExercises
          key={round}
          lesson={lesson}
          following={following}
          onReadLesson={() => setRound(0)}
          onRestart={() => setRound((r) => r + 1)}
        />
      ) : (
        <div className="space-y-4">
          <p className="text-[15px]">{lesson.summaryVi}</p>
          {lesson.sections.map((s) => (
            <Section key={s.headingVi} title={s.headingVi}>
              <p className="text-[14.5px] leading-relaxed whitespace-pre-line">{s.bodyVi}</p>
              {s.patterns.length > 0 && (
                <dl className="bg-muted/60 mt-4 space-y-2.5 rounded-xl px-3.5 py-3">
                  {s.patterns.map((p) => (
                    <div key={p.pattern}>
                      <dt className="text-[14px] font-semibold">{p.pattern}</dt>
                      <dd className="text-muted-foreground text-[13px]">{p.useVi}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <ul className="mt-4 space-y-3">
                {s.examples.map((e) => (
                  <li key={e.en} className="flex items-start gap-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px]">
                        <Highlighted text={e.en} highlights={e.highlights} />
                      </p>
                      <p className="text-muted-foreground text-[13.5px]">{e.vi}</p>
                    </div>
                    <AudioButton text={e.en} />
                  </li>
                ))}
              </ul>
            </Section>
          ))}
          <Section title="Lỗi hay gặp">
            <ul className="space-y-4">
              {lesson.mistakes.map((m) => (
                <li key={m.incorrect} className="text-[14.5px]">
                  <p className="flex gap-2">
                    <X className="text-destructive mt-1 size-4 shrink-0" aria-label="Sai" />
                    <span className="text-muted-foreground line-through">{m.incorrect}</span>
                  </p>
                  <p className="mt-0.5 flex gap-2">
                    <Check className="text-success mt-1 size-4 shrink-0" aria-label="Đúng" />
                    <span>{m.correct}</span>
                  </p>
                  <p className="text-muted-foreground mt-1 pl-6 text-[13.5px]">{m.explanationVi}</p>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Dùng trong IELTS">
            <p className="flex gap-2 text-[14.5px] leading-relaxed">
              <Lightbulb className="text-warning mt-1 size-4 shrink-0" aria-hidden />
              <span>{lesson.ieltsTipVi}</span>
            </p>
          </Section>
          <Button size="lg" className="h-12 w-full" onClick={() => setRound((r) => r + 1)}>
            <Dumbbell /> Start the exercises ({lesson.exercises.length})
          </Button>
        </div>
      )}
    </div>
  );
}
