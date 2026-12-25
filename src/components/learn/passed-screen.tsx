"use client";

import { VocabularyLearningView } from "@/components/vocab/vocabulary-view";
import type { ExerciseFeedback, ExercisePublic } from "@/lib/practice/types";
import type { VocabularyView } from "@/server/vocabulary/queries";
import { ExerciseCard, type AiEvaluation } from "./exercise";
import { Flashcard, type FlashcardData } from "./flashcard";

/** Response of GET /api/sessions/[id]/items/[itemId]: one screen of a session as the learner left it. */
export interface PassedScreenData {
  id: string;
  step: string;
  kind: string;
  vocabulary?: VocabularyView;
  flashcard?: FlashcardData;
  rating?: number | null;
  exercise?: ExercisePublic;
  answer?: string | null;
  feedback?: ExerciseFeedback | null;
  aiFeedback?: AiEvaluation | null;
}

/** Read-only view of a screen already passed: nothing here can answer, rate or move the session. */
export function PassedScreenView({ screen }: { screen: PassedScreenData }) {
  if (screen.flashcard) return <Flashcard card={screen.flashcard} past={{ rating: screen.rating ?? null }} />;
  if (screen.exercise)
    return (
      <ExerciseCard
        exercise={screen.exercise}
        past={{ answer: screen.answer ?? null, feedback: screen.feedback ?? null, aiFeedback: screen.aiFeedback ?? null }}
      />
    );
  if (screen.vocabulary)
    return (
      <div className="bg-card mx-auto max-w-2xl rounded-3xl border p-6 shadow-[0_1px_3px_rgb(0_0_0/0.04),0_8px_24px_-12px_rgb(0_0_0/0.08)] sm:p-8">
        <VocabularyLearningView view={screen.vocabulary} mode="learn" />
      </div>
    );
  return null;
}
