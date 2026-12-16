"use client";

import { createContext, useContext } from "react";

export interface ClientPreferences {
  preferredAccent: "UK" | "US";
  speechRate: number;
  autoPlayPronunciation: boolean;
  keyboardShortcuts: boolean;
  showTranslationsByDefault: boolean;
  explanationLanguage: "vi" | "en";
  gamification: boolean;
  showHints: boolean;
  aiEnabled: boolean;
  aiReason: string | null;
  reminderEnabled: boolean;
  reminderTime: string;
  timezone: string;
}

const PreferencesContext = createContext<ClientPreferences>({
  preferredAccent: "US",
  speechRate: 0.95,
  autoPlayPronunciation: false,
  keyboardShortcuts: true,
  showTranslationsByDefault: false,
  explanationLanguage: "vi",
  gamification: true,
  showHints: true,
  aiEnabled: false,
  aiReason: null,
  reminderEnabled: false,
  reminderTime: "20:00",
  timezone: "Asia/Ho_Chi_Minh",
});

export function PreferencesProvider({ value, children }: { value: ClientPreferences; children: React.ReactNode }) {
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export const usePreferences = () => useContext(PreferencesContext);
