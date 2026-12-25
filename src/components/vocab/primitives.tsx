"use client";

import { Languages, Loader2, Volume2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSpeech, useVoices, type Accent } from "@/hooks/use-speech";
import { segmentText } from "@/lib/vocabulary/highlight";
import { COUNTABILITY_LABELS, POS_LABELS, TRANSITIVITY_LABELS, type PartOfSpeech } from "@/lib/vocabulary/constants";
import type { Grammar } from "@/lib/vocabulary/schema";
import { LEARNING_STATUS_LABELS, type LearningStatusKey } from "@/lib/vocabulary/filters";

const warned = new Set<string>();

export function AudioButton({
  text,
  accent,
  label,
  size = "icon-sm",
  className,
  variant = "ghost",
}: {
  text: string;
  accent?: Accent;
  label?: string;
  size?: "icon-xs" | "icon-sm" | "icon" | "sm";
  className?: string;
  variant?: "ghost" | "outline" | "secondary";
}) {
  const { speak, speakingId, supported } = useSpeech();
  const id = `${accent ?? "default"}:${text}`;
  const playing = speakingId === id;
  const name = label ?? `Play pronunciation${accent ? ` (${accent === "UK" ? "British" : "American"})` : ""}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant={variant}
          size={size}
          className={cn("text-muted-foreground hover:text-primary", playing && "text-primary", className)}
          aria-label={name}
          onClick={(e) => {
            e.stopPropagation();
            if (!supported) {
              toast.error("This browser cannot play pronunciation", {
                description: "Open VocabFlow in Chrome or Safari (not inside another app such as Zalo or Facebook).",
              });
              return;
            }
            const r = speak(text, {
              accent,
              id,
              onFail: () =>
                toast.error("The pronunciation did not play", {
                  description: "Check that an English voice is installed in your phone's text-to-speech settings, then try again.",
                }),
            });
            if (r.ok && accent && !r.accentAvailable && !warned.has(accent)) {
              warned.add(accent);
              toast.info(`${accent === "UK" ? "British" : "American"} English voice is not available in this browser`, {
                description: "Playing with the default voice instead. You can install more voices in your OS settings.",
              });
            }
          }}
        >
          {playing ? <Loader2 className="animate-spin" /> : <Volume2 />}
          {size === "sm" && <span>{label ?? "Listen"}</span>}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{supported ? name : "Speech playback is not supported in this browser"}</TooltipContent>
    </Tooltip>
  );
}

export function PronunciationRow({ text, uk, us, className }: { text: string; uk: string | null; us: string | null; className?: string }) {
  const { hasAccent, supported, voices } = useVoices();
  const ready = supported && voices.length > 0;
  return (
    <div className={cn("flex flex-wrap items-center gap-x-5 gap-y-2", className)}>
      {(["UK", "US"] as const).map((accent) => {
        const ipa = accent === "UK" ? uk : us;
        if (!ipa) return null;
        const available = !ready || hasAccent(accent);
        return (
          <div key={accent} className="flex max-w-full items-center gap-1.5">
            <span className="bg-muted text-muted-foreground rounded-md px-1.5 py-0.5 text-[11px] font-semibold tracking-wide">
              {accent}
            </span>
            <span className="font-ipa text-foreground/90 min-w-0 text-[17px] wrap-anywhere">{ipa}</span>
            <AudioButton text={text} accent={accent} />
            {!available && <span className="text-muted-foreground text-[11px]">(voice unavailable)</span>}
          </div>
        );
      })}
    </div>
  );
}

/** A word this long does not fit a phone screen at the normal headword size. */
export function hasLongWord(text: string): boolean {
  return text.split(/[\s-]+/).some((w) => w.length >= 11);
}

export function Highlighted({ text, highlights, className }: { text: string; highlights: readonly string[]; className?: string }) {
  return (
    <span className={className}>
      {segmentText(text, highlights).map((s, i) =>
        s.highlighted ? (
          <mark key={i} className="mark-target">
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </span>
  );
}

/** English sentence with audio and an independently toggleable Vietnamese translation. */
export function ExampleLine({
  en,
  vi,
  highlights,
  context,
  defaultShowVi,
  className,
}: {
  en: string;
  vi: string;
  highlights: readonly string[];
  context?: string | null;
  defaultShowVi: boolean;
  className?: string;
}) {
  const [showVi, setShowVi] = useState(defaultShowVi);
  return (
    <div className={cn("group bg-background/60 rounded-xl border px-3.5 py-3", className)}>
      {context && <div className="text-muted-foreground mb-1 text-[11.5px] font-medium tracking-wide uppercase">{context}</div>}
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-[15px] leading-relaxed">
          <Highlighted text={en} highlights={highlights} />
        </p>
        <div className="-mt-0.5 -mr-1 flex shrink-0 items-center">
          <AudioButton text={en} label="Play sentence" />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-pressed={showVi}
                aria-label={showVi ? "Hide Vietnamese translation" : "Show Vietnamese translation"}
                className={cn("text-muted-foreground", showVi && "text-primary")}
                onClick={() => setShowVi((v) => !v)}
              >
                <Languages />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{showVi ? "Hide" : "Show"} Vietnamese</TooltipContent>
          </Tooltip>
        </div>
      </div>
      {showVi && vi && <p className="text-muted-foreground mt-1.5 text-[14px] leading-relaxed">{vi}</p>}
    </div>
  );
}

export function CefrBadge({ cefr, estimated = true, className }: { cefr: string | null; estimated?: boolean; className?: string }) {
  if (!cefr)
    return (
      <Badge variant="outline" className={className}>
        CEFR ?
      </Badge>
    );
  const tone = cefr.startsWith("A")
    ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
    : cefr.startsWith("B")
      ? "bg-primary/10 text-primary"
      : "bg-violet-500/10 text-violet-700 dark:text-violet-300";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("inline-flex h-5 items-center rounded-md px-1.5 text-[11.5px] font-semibold", tone, className)}>
          {cefr}
          {estimated && <span className="ml-0.5 font-normal opacity-70">*</span>}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {estimated ? "Estimated CEFR level (no authoritative classification)" : "CEFR level from a reference list"}
      </TooltipContent>
    </Tooltip>
  );
}

export function posLabel(pos: string) {
  return POS_LABELS[pos as PartOfSpeech] ?? { en: pos, vi: pos };
}

export function PosLabel({ pos, grammar, className }: { pos: string; grammar?: Grammar; className?: string }) {
  const label = posLabel(pos);
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-x-1.5 text-[14px]", className)}>
      <span className="font-semibold">{label.en}</span>
      <span className="text-muted-foreground">— {label.vi}</span>
      {grammar?.transitivity && <span className="text-muted-foreground">· {TRANSITIVITY_LABELS[grammar.transitivity]}</span>}
      {grammar?.countability && <span className="text-muted-foreground">· {COUNTABILITY_LABELS[grammar.countability]}</span>}
    </span>
  );
}

const STATUS_STYLES: Record<string, string> = {
  NEW: "bg-status-new/12 text-status-new",
  LEARNING: "bg-status-learning/14 text-status-learning",
  FAMILIAR: "bg-status-familiar/12 text-status-familiar",
  ACTIVE: "bg-status-active/12 text-status-active",
  MASTERED: "bg-status-mastered/12 text-status-mastered",
};

export function LearningStatusBadge({ status, weak }: { status: string; weak?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cn("inline-flex h-5 items-center rounded-md px-1.5 text-[11.5px] font-medium", STATUS_STYLES[status] ?? "bg-muted")}>
        {LEARNING_STATUS_LABELS[status as LearningStatusKey] ?? status}
      </span>
      {weak && (
        <span className="bg-status-weak/12 text-status-weak inline-flex h-5 items-center rounded-md px-1.5 text-[11.5px] font-medium">
          Weak
        </span>
      )}
    </span>
  );
}

const CONTENT_STYLES: Record<string, string> = {
  READY: "bg-success/12 text-success",
  INCOMPLETE: "bg-warning/14 text-warning",
  DRAFT: "bg-muted text-muted-foreground",
  ARCHIVED: "bg-muted text-muted-foreground line-through",
};

export function ContentStatusBadge({ status, score }: { status: string; score?: number }) {
  return (
    <span
      className={cn("inline-flex h-5 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium", CONTENT_STYLES[status] ?? "bg-muted")}
    >
      {status === "READY" ? "Ready" : status === "INCOMPLETE" ? "Incomplete" : status === "DRAFT" ? "Draft" : "Archived"}
      {score !== undefined && status !== "READY" && <span className="tabular opacity-80">{score}%</span>}
    </span>
  );
}

export function CompletenessBar({ score }: { score: number }) {
  return (
    <div className="flex items-center gap-2" aria-label={`Content completeness ${score}%`}>
      <div className="bg-muted h-1.5 w-16 overflow-hidden rounded-full">
        <div
          className={cn("h-full rounded-full", score === 100 ? "bg-success" : score >= 70 ? "bg-warning" : "bg-status-weak")}
          style={{ width: `${score}%` }}
        />
      </div>
      <span className="tabular text-muted-foreground text-[12px]">{score}%</span>
    </div>
  );
}
