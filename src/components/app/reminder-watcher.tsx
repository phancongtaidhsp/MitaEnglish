"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { usePreferences } from "@/components/preferences";

/**
 * Learning reminders while the app is open: after the configured time, if the
 * learner has not studied today, show one gentle toast (and a browser
 * notification if permission was granted in Settings). No background service.
 */
export function ReminderWatcher() {
  const prefs = usePreferences();
  useEffect(() => {
    if (!prefs.reminderEnabled) return;
    const check = async () => {
      const now = new Date();
      const [h, m] = prefs.reminderTime.split(":").map(Number) as [number, number];
      if (now.getHours() * 60 + now.getMinutes() < h * 60 + m) return;
      const today = now.toDateString();
      if (localStorage.getItem("vocabflow.reminder.shown") === today) return;
      const res = await fetch("/api/plan").catch(() => null);
      if (!res?.ok) return;
      const plan = (await res.json()) as { learnedToday: number; reviewCount: number; newCount: number };
      if (plan.learnedToday > 0 && plan.reviewCount === 0) return;
      localStorage.setItem("vocabflow.reminder.shown", today);
      const text = `${plan.reviewCount} reviews and ${plan.newCount} new words are waiting.`;
      toast("Time for today's English practice", {
        description: text,
        action: { label: "Start", onClick: () => (window.location.href = "/learn") },
      });
      if ("Notification" in window && Notification.permission === "granted") new Notification("VocabFlow", { body: text });
    };
    void check();
    const t = setInterval(check, 5 * 60_000);
    return () => clearInterval(t);
  }, [prefs.reminderEnabled, prefs.reminderTime]);
  return null;
}
