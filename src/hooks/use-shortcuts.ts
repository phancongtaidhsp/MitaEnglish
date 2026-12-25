"use client";

import { createContext, useContext, useEffect, useRef } from "react";
import { usePreferences } from "@/components/preferences";

/** Return `false` to signal "not handled": the browser default (e.g. native undo) then runs. */
type Handler = (event: KeyboardEvent) => unknown;

/** Set to false around content that stays mounted while hidden, so its shortcuts do not fire. */
export const ShortcutsActive = createContext(true);

/** True when focus is in a text field, so single-key shortcuts must not fire. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return el.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.getAttribute("role") === "textbox";
}

/**
 * Register keyboard shortcuts. Keys: "space", "1".."4", "p", "mod+z", "enter", "escape", "arrowleft"...
 * Shortcuts are ignored while typing (so native editing, including Cmd/Ctrl+Z, keeps working); only
 * "escape" always fires.
 */
export function useShortcuts(map: Record<string, Handler | undefined>, enabled = true) {
  const prefs = usePreferences();
  const active = useContext(ShortcutsActive);
  const ref = useRef(map);
  useEffect(() => {
    ref.current = map;
  });
  useEffect(() => {
    if (!enabled || !active || !prefs.keyboardShortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key === " " ? "space" : e.key.toLowerCase();
      const combo = mod ? `mod+${key}` : key;
      const handler = ref.current[combo];
      if (!handler) return;
      if (key !== "escape" && isTypingTarget(e.target)) return;
      // Escape belongs to an open dialog/popover: Radix marks the event handled (defaultPrevented) when it
      // dismisses a layer, so page-level Escape shortcuts must not also fire.
      if (
        key === "escape" &&
        (e.defaultPrevented || document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'))
      )
        return;
      if (e.altKey) return;
      if (e.repeat && key !== "arrowleft" && key !== "arrowright") return;
      if (handler(e) === false) return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, active, prefs.keyboardShortcuts]);
}
