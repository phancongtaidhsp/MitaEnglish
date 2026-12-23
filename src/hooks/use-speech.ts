"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePreferences } from "@/components/preferences";
import { playUtterance } from "@/lib/client/speech";

/**
 * Browser speech synthesis (Web Speech API).
 * Voice availability depends on the browser and OS. Playback is a listening aid;
 * it does not validate the IPA transcription.
 */

export type Accent = "UK" | "US";
const LANG: Record<Accent, string> = { UK: "en-GB", US: "en-US" };

let voicesCache: SpeechSynthesisVoice[] = [];
const listeners = new Set<() => void>();

function loadVoices() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  voicesCache = window.speechSynthesis.getVoices();
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    loadVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
  }
  return () => {
    listeners.delete(cb);
  };
}

export function speechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
}

export function pickVoice(voices: SpeechSynthesisVoice[], accent: Accent): SpeechSynthesisVoice | null {
  const lang = LANG[accent].toLowerCase();
  const exact = voices.filter((v) => v.lang.replace("_", "-").toLowerCase() === lang);
  const preferred =
    exact.find((v) => /natural|enhanced|premium|neural|google/i.test(v.name)) ?? exact.find((v) => v.localService) ?? exact[0];
  return preferred ?? null;
}

const noopSubscribe = () => () => {};
const EMPTY: SpeechSynthesisVoice[] = [];

/** Hydration-safe: the server snapshot says "unsupported / no voices". */
export function useSpeechSupported(): boolean {
  return useSyncExternalStore(noopSubscribe, speechSupported, () => false);
}

export function useVoices() {
  const voices = useSyncExternalStore(
    subscribe,
    () => voicesCache,
    () => EMPTY,
  );
  const supported = useSpeechSupported();
  return {
    supported,
    voices,
    hasAccent: (accent: Accent) => pickVoice(voices, accent) !== null,
  };
}

export function useSpeech() {
  const prefs = usePreferences();
  const { voices, supported } = useVoices();
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  const stopRef = useRef<(() => void) | null>(null);

  // Stop only what this component started: other buttons unmount while a word is being read.
  useEffect(() => () => stopRef.current?.(), []);

  const speak = useCallback(
    (text: string, opts: { accent?: Accent; rate?: number; id?: string; onFail?: () => void } = {}) => {
      if (!speechSupported() || !text.trim()) return { ok: false as const, reason: "unsupported" as const };
      const accent = opts.accent ?? prefs.preferredAccent;
      const synth = window.speechSynthesis;
      const utterance = new SpeechSynthesisUtterance(text);
      const voice = pickVoice(voices.length ? voices : synth.getVoices(), accent);
      utterance.lang = LANG[accent];
      if (voice) utterance.voice = voice;
      utterance.rate = opts.rate ?? prefs.speechRate;
      const id = opts.id ?? text;
      const clear = () => setSpeakingId((cur) => (cur === id ? null : cur));
      stopRef.current = playUtterance(synth, utterance, {
        onStart: () => setSpeakingId(id),
        onEnd: clear,
        onFail: () => {
          clear();
          opts.onFail?.();
        },
      });
      return { ok: true as const, accentAvailable: voice !== null };
    },
    [prefs.preferredAccent, prefs.speechRate, voices],
  );

  const stop = useCallback(() => stopRef.current?.(), []);

  return { supported, speak, stop, speakingId, voices };
}
