import { describe, expect, it } from "vitest";
import { weeklyGoalProgress, weekStartOf } from "@/lib/gamification";

describe("weekly goal progress", () => {
  it("uses Monday-based learning weeks", () => {
    expect(weekStartOf("2026-12-16")).toBe("2026-12-14"); // Wednesday → Monday
    expect(weekStartOf("2026-12-14")).toBe("2026-12-14"); // Monday
    expect(weekStartOf("2026-12-20")).toBe("2026-12-14"); // Sunday belongs to the same week
    expect(weekStartOf("2027-01-01")).toBe("2026-12-28"); // across a year boundary
  });

  it("counts only active days inside the current week up to today", () => {
    const g = weeklyGoalProgress(["2026-12-11", "2026-12-14", "2026-12-15", "2026-12-18"], "2026-12-16", 5);
    expect(g.weekStart).toBe("2026-12-14");
    expect(g.weekEnd).toBe("2026-12-20");
    expect(g.activeDays).toBe(2); // last week's Friday and a future key are ignored
    expect(g.remaining).toBe(3);
    expect(g.daysLeft).toBe(5); // today (not yet studied) + Thu..Sun
    expect(g.reachable).toBe(true);
    expect(g.met).toBe(false);
    expect(g.days.map((d) => d.active)).toEqual([true, true, false, false, false, false, false]);
    expect(g.days.find((d) => d.isToday)?.day).toBe("2026-12-16");
    expect(g.days.filter((d) => d.isFuture)).toHaveLength(4);
  });

  it("marks the goal met and today as used when studied", () => {
    const g = weeklyGoalProgress(["2026-12-14", "2026-12-15", "2026-12-16"], "2026-12-16", 3);
    expect(g.met).toBe(true);
    expect(g.remaining).toBe(0);
    expect(g.daysLeft).toBe(4);
  });

  it("detects when the goal can no longer be reached", () => {
    const g = weeklyGoalProgress([], "2026-12-19", 5); // Saturday, nothing studied
    expect(g.daysLeft).toBe(2);
    expect(g.reachable).toBe(false);
  });

  it("clamps the goal to 1–7 days", () => {
    expect(weeklyGoalProgress([], "2026-12-16", 0).goalDays).toBe(1);
    expect(weeklyGoalProgress([], "2026-12-16", 12).goalDays).toBe(7);
  });
});
