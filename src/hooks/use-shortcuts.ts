"use client";

import { useEffect, useRef } from "react";
import { usePreferences } from "@/components/preferences";

type Handler = (event: KeyboardEvent) => void;

/** True when focus is in a text field, so single-key shortcuts must not fire. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return el.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.getAttribute("role") === "textbox";
}

/**
 * Register keyboard shortcuts. Keys: "space", "1".."4", "p", "mod+z", "enter", "escape", "arrowleft"...
 * Single-key shortcuts are ignored while typing; "mod+" shortcuts and "escape" always work.
 */
export function useShortcuts(map: Record<string, Handler | undefined>, enabled = true) {
  const prefs = usePreferences();
  const ref = useRef(map);
  useEffect(() => {
    ref.current = map;
  });
  useEffect(() => {
    if (!enabled || !prefs.keyboardShortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key === " " ? "space" : e.key.toLowerCase();
      const combo = mod ? `mod+${key}` : key;
      const handler = ref.current[combo];
      if (!handler) return;
      if (!mod && key !== "escape" && isTypingTarget(e.target)) return;
      if (e.altKey) return;
      if (e.repeat && key !== "arrowleft" && key !== "arrowright") return;
      e.preventDefault();
      handler(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, prefs.keyboardShortcuts]);
}
