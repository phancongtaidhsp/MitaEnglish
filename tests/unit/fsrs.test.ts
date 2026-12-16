import { describe, expect, it } from "vitest";
import {
  createScheduler,
  fromFsrsCard,
  isConfidentRecall,
  isRecalled,
  newSchedule,
  previewIntervals,
  Rating,
  retrievability,
  reviewCard,
  State,
} from "@/server/srs/fsrs";

const scheduler = createScheduler({ desiredRetention: 0.9, maximumIntervalDays: 36500, enableFuzz: false });
const t0 = new Date("2026-03-01T02:00:00.000Z");

describe("FSRS scheduling (ts-fsrs)", () => {
  it("moves a new card into learning on Good and into review on Easy", () => {
    const good = fromFsrsCard(reviewCard(scheduler, newSchedule(t0), Rating.Good, t0).card);
    expect(good.state).toBe(State.Learning);
    expect(good.reps).toBe(1);
    const easy = fromFsrsCard(reviewCard(scheduler, newSchedule(t0), Rating.Easy, t0).card);
    expect(easy.state).toBe(State.Review);
    expect(easy.due.getTime() - t0.getTime()).toBeGreaterThan(86_400_000);
  });

  it("orders intervals Again < Hard < Good < Easy for a review card", () => {
    let card = fromFsrsCard(reviewCard(scheduler, newSchedule(t0), Rating.Easy, t0).card);
    const later = new Date(card.due.getTime() + 60_000);
    const preview = previewIntervals(scheduler, card, later);
    expect(preview.map((p) => p.label)).toEqual(["Again", "Hard", "Good", "Easy"]);
    for (let i = 1; i < preview.length; i++) expect(preview[i]!.intervalMs).toBeGreaterThanOrEqual(preview[i - 1]!.intervalMs);
    card = fromFsrsCard(reviewCard(scheduler, card, Rating.Again, later).card);
    expect(card.state).toBe(State.Relearning);
    expect(card.lapses).toBe(1);
  });

  it("increases stability after successful reviews", () => {
    let card = fromFsrsCard(reviewCard(scheduler, newSchedule(t0), Rating.Easy, t0).card);
    const s1 = card.stability;
    const t1 = card.due;
    card = fromFsrsCard(reviewCard(scheduler, card, Rating.Good, t1).card);
    expect(card.stability).toBeGreaterThan(s1);
  });

  it("respects desired retention (higher retention → shorter intervals)", () => {
    const strict = createScheduler({ desiredRetention: 0.95, maximumIntervalDays: 36500, enableFuzz: false });
    const loose = createScheduler({ desiredRetention: 0.8, maximumIntervalDays: 36500, enableFuzz: false });
    const a = fromFsrsCard(reviewCard(strict, newSchedule(t0), Rating.Easy, t0).card);
    const b = fromFsrsCard(reviewCard(loose, newSchedule(t0), Rating.Easy, t0).card);
    expect(a.due.getTime()).toBeLessThan(b.due.getTime());
  });

  it("estimates retrievability only for reviewed cards", () => {
    expect(retrievability(scheduler, newSchedule(t0), t0)).toBeNull();
    const card = fromFsrsCard(reviewCard(scheduler, newSchedule(t0), Rating.Easy, t0).card);
    const r = retrievability(scheduler, card, card.due)!;
    expect(r).toBeGreaterThan(0.85);
    expect(r).toBeLessThanOrEqual(1);
  });

  it("classifies ratings", () => {
    expect(isRecalled(Rating.Again)).toBe(false);
    expect(isRecalled(Rating.Hard)).toBe(true);
    expect(isConfidentRecall(Rating.Hard)).toBe(false);
    expect(isConfidentRecall(Rating.Good)).toBe(true);
  });
});

describe("FSRS fuzz: previewed interval equals applied interval", () => {
  const fuzzy = createScheduler({ desiredRetention: 0.9, maximumIntervalDays: 36500, enableFuzz: true });

  it("applies the interval shown on the button even when the answer is submitted minutes later", () => {
    // Build a mature review card.
    let card = fromFsrsCard(reviewCard(fuzzy, newSchedule(t0), Rating.Easy, t0).card);
    for (let i = 0; i < 3; i++) card = fromFsrsCard(reviewCard(fuzzy, card, Rating.Good, card.due).card);
    expect(card.state).toBe(State.Review);

    const shownAt = new Date(card.due.getTime() + 3_600_000);
    const submittedAt = new Date(shownAt.getTime() + 4 * 60_000);
    const preview = previewIntervals(fuzzy, card, shownAt);
    for (const rating of [Rating.Hard, Rating.Good, Rating.Easy] as const) {
      const shownDays = Math.round(preview.find((p) => p.rating === rating)!.intervalMs / 86_400_000);
      const applied = fromFsrsCard(reviewCard(fuzzy, card, rating, submittedAt).card);
      expect(applied.scheduledDays).toBe(shownDays);
    }
  });
});

describe("due date calculations", () => {
  it("schedules learning steps in minutes and review intervals in whole days", () => {
    const learning = fromFsrsCard(reviewCard(scheduler, newSchedule(t0), Rating.Good, t0).card);
    expect(learning.due.getTime() - t0.getTime()).toBe(10 * 60_000);
    const again = fromFsrsCard(reviewCard(scheduler, newSchedule(t0), Rating.Again, t0).card);
    expect(again.due.getTime() - t0.getTime()).toBe(60_000);
    const review = fromFsrsCard(reviewCard(scheduler, newSchedule(t0), Rating.Easy, t0).card);
    expect((review.due.getTime() - t0.getTime()) % 86_400_000).toBe(0);
    expect(review.scheduledDays).toBe(Math.round((review.due.getTime() - t0.getTime()) / 86_400_000));
  });

  it("an overdue card's retrievability is below the desired retention", () => {
    const review = fromFsrsCard(reviewCard(scheduler, newSchedule(t0), Rating.Easy, t0).card);
    const muchLater = new Date(review.due.getTime() + 30 * 86_400_000);
    const atDue = retrievability(scheduler, review, review.due)!;
    expect(atDue).toBeGreaterThan(0.85);
    expect(retrievability(scheduler, review, muchLater)!).toBeLessThan(atDue);
  });
});

describe("independent recognition and production schedules", () => {
  it("reviewing one card never changes the sibling card's schedule", () => {
    const recognition = newSchedule(t0);
    const production = newSchedule(t0);
    const snapshot = JSON.stringify(production);
    const reviewed = fromFsrsCard(reviewCard(scheduler, recognition, Rating.Easy, t0).card);
    expect(reviewed.state).toBe(State.Review);
    expect(JSON.stringify(production)).toBe(snapshot);
    expect(production.state).toBe(State.New);
  });
});
