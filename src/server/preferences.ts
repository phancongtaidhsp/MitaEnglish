import type { Actor } from "@/server/auth/types";
import { getAiConfig } from "@/server/ai/config";
import { getSettings } from "@/server/settings/service";
import type { ClientPreferences } from "@/components/preferences";

/** Non-secret settings the browser needs (never includes credentials). */
export async function getClientPreferences(actor: Actor): Promise<ClientPreferences> {
  const [s, ai] = await Promise.all([getSettings(actor.id), getAiConfig(actor)]);
  return {
    preferredAccent: s.preferredAccent,
    speechRate: s.speechRate,
    autoPlayPronunciation: s.autoPlayPronunciation,
    keyboardShortcuts: s.keyboardShortcuts,
    showTranslationsByDefault: s.showTranslationsByDefault,
    explanationLanguage: s.explanationLanguage,
    gamification: s.gamification,
    showHints: s.showHints,
    aiEnabled: ai.enabled,
    aiReason: ai.reason,
    reminderEnabled: s.reminderEnabled,
    reminderTime: s.reminderTime,
    timezone: s.timezone,
  };
}
