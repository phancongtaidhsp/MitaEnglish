"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { toast } from "sonner";
import { usePreferences } from "@/components/preferences";
import { dayKey } from "@/lib/time";

/** Minutes since midnight of `date` in the learner's timezone (not the browser's). */
function minutesInTimezone(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type: "hour" | "minute") => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return (get("hour") % 24) * 60 + get("minute");
}

/**
 * Learning reminders while the app is open: after the configured time, if the
 * learner has not studied today, show one gentle toast (and a browser
 * notification if permission was granted in Settings). No background service.
 * The reminder time and "today" are evaluated in the configured learning
 * timezone, so travelling or a differently configured browser clock does not
 * shift the reminder.
 */
export function ReminderWatcher() {
  const prefs = usePreferences();
  const router = useRouter();
  useEffect(() => {
    if (!prefs.reminderEnabled) return;
    const check = async () => {
      const now = new Date();
      const [h, m] = prefs.reminderTime.split(":").map(Number) as [number, number];
      if (minutesInTimezone(now, prefs.timezone) < h * 60 + m) return;
      const today = dayKey(now, prefs.timezone);
      if (localStorage.getItem("vocabflow.reminder.shown") === today) return;
      const res = await fetch("/api/plan").catch(() => null);
      if (!res?.ok) return;
      const plan = (await res.json()) as { learnedToday: number; reviewCount: number; newCount: number };
      if (plan.learnedToday > 0 && plan.reviewCount === 0) return;
      localStorage.setItem("vocabflow.reminder.shown", today);
      const text = `${plan.reviewCount} reviews and ${plan.newCount} new words are waiting.`;
      toast("Time for today's English practice", {
        description: text,
        action: { label: "Start", onClick: () => router.push("/learn") },
      });
      if ("Notification" in window && Notification.permission === "granted") new Notification("VocabFlow", { body: text });
    };
    void check();
    const t = setInterval(check, 5 * 60_000);
    return () => clearInterval(t);
  }, [prefs.reminderEnabled, prefs.reminderTime, prefs.timezone, router]);
  return null;
}
