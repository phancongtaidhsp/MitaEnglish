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
