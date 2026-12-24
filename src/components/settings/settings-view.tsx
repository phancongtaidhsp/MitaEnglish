"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  Award,
  Bell,
  Bot,
  Brain,
  CalendarPlus,
  Download,
  Keyboard,
  Loader2,
  Lock,
  Palette,
  RotateCcw,
  Save,
  Target,
  Upload,
  User,
  Volume2,
} from "lucide-react";
import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useForm, type Resolver } from "react-hook-form";
import { toast } from "sonner";
import { cn } from "cn";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useSpeech, useVoices } from "@/hooks/use-speech";
import { api, errorMessage } from "@/lib/client/api";
import { formatDate } from "@/lib/format";
import { AI_NOT_ALLOWED_MESSAGE } from "@/lib/ai-access";
import { profileSchema, type AppSettings, type LearnerProfile } from "@/lib/settings-schema";

/** The signed-in user's AI status. Provider, model and budgets are system settings on /admin. */
interface AiInfo {
  enabled: boolean;
  reason: string | null;
  /** The account has been granted AI access (admins always have it). */
  allowed: boolean;
  provider: string;
  model: string;
}

const SECTIONS = [
  { id: "profile", label: "Learner profile", icon: User },
  { id: "goals", label: "Goals & sessions", icon: Target },
  { id: "memory", label: "Spaced repetition", icon: Brain },
  { id: "speech", label: "Pronunciation & speech", icon: Volume2 },
  { id: "interface", label: "Interface", icon: Palette },
  { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard },
  { id: "gamification", label: "Gamification", icon: Award },
  { id: "reminders", label: "Reminders", icon: Bell },
  { id: "ai", label: "AI features", icon: Bot },
  { id: "data", label: "Backup & data", icon: Lock },
  { id: "reset", label: "Start from the beginning", icon: RotateCcw },
];

function Card({
  id,
  title,
  description,
  children,
  footer,
}: {
  id: string;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <section id={id} className="bg-card scroll-mt-20 rounded-2xl border">
      <div className="border-b px-5 py-4">
        <h2 className="font-semibold">{title}</h2>
        {description && <p className="text-muted-foreground mt-0.5 text-[13px]">{description}</p>}
      </div>
      <div className="space-y-4 px-5 py-4">{children}</div>
      {footer && <div className="flex justify-end border-t px-5 py-3">{footer}</div>}
    </section>
  );
}

function Row({ label, hint, children, htmlFor }: { label: string; hint?: string; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <Label htmlFor={htmlFor} className="text-[14px]">
          {label}
        </Label>
        {hint && <p className="text-muted-foreground mt-0.5 text-[12.5px]">{hint}</p>}
      </div>
      <div className="shrink-0 sm:w-64">{children}</div>
    </div>
  );
}

function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  id,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  min: number;
  max: number;
  step?: number;
  id?: string;
}) {
  return (
    <Input
      id={id}
      type="number"
      min={min}
      max={max}
      step={step}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
      className="tabular"
    />
  );
}

function ProfileForm({ profile }: { profile: LearnerProfile }) {
  const router = useRouter();
  const form = useForm<LearnerProfile>({
    defaultValues: profile,
    resolver: zodResolver(profileSchema) as unknown as Resolver<LearnerProfile>,
  });
  const { register, handleSubmit, formState, setValue, getValues } = form;
  const list = (k: "technicalInterests" | "personalInterests" | "preferredTopics") => (
    <Textarea
      defaultValue={getValues(k).join(", ")}
      rows={2}
      onBlur={(e) =>
        setValue(
          k,
          e.target.value
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          { shouldDirty: true },
        )
      }
    />
  );
  return (
    <form
      onSubmit={handleSubmit(async (data) => {
        try {
          await api("/api/profile", { method: "PUT", body: data });
          toast.success("Profile saved", { description: "Recommendations, examples and AI feedback use your updated profile." });
          router.refresh();
        } catch (e) {
          toast.error(errorMessage(e));
        }
      })}
    >
      <Card
        id="profile"
        title="Learner profile"
        description="Used to personalise new-word recommendations, AI examples, IELTS questions and feedback."
        footer={
          <Button type="submit" disabled={formState.isSubmitting}>
            {formState.isSubmitting ? <Loader2 className="animate-spin" /> : <Save />} Save profile
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ["displayName", "Name shown in greetings"],
              ["nativeLanguage", "Native language"],
              ["targetLanguage", "Target language"],
              ["currentLevel", "Current English level"],
              ["targetLevel", "Target level"],
              ["ieltsSpeakingGoal", "IELTS Speaking goal"],
              ["ieltsWritingGoal", "IELTS Writing goal"],
              ["profession", "Profession"],
              ["specialization", "Specialisation"],
              ["location", "Location"],
              ["workEnvironment", "Working environment"],
            ] as const
          ).map(([k, label]) => (
            <div key={k} className="space-y-1.5">
              <Label className="text-[12.5px]">{label}</Label>
              <Input {...register(k)} aria-invalid={!!formState.errors[k]} />
            </div>
          ))}
          <div className="space-y-1.5">
            <Label className="text-[12.5px]">Years of experience</Label>
            <Input type="number" {...register("experienceYears", { valueAsNumber: true })} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label className="text-[12.5px]">Technical interests (comma-separated)</Label>
          {list("technicalInterests")}
        </div>
        <div className="space-y-1.5">
          <Label className="text-[12.5px]">Personal interests</Label>
          {list("personalInterests")}
        </div>
        <div className="space-y-1.5">
          <Label className="text-[12.5px]">Preferred topics</Label>
          {list("preferredTopics")}
        </div>
      </Card>
    </form>
  );
}

function downloadReminderIcs(time: string, timezone: string) {
  const [h, m] = time.split(":");
  const now = new Date();
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//VocabFlow//Reminder//EN",
    "BEGIN:VEVENT",
    `UID:vocabflow-daily-${Date.now()}@localhost`,
    `DTSTAMP:${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
    `DTSTART;TZID=${timezone}:${date}T${h}${m}00`,
    "DURATION:PT30M",
    "RRULE:FREQ=DAILY",
    "SUMMARY:VocabFlow — daily English practice",
    "DESCRIPTION:Open http://localhost:3000/learn",
    "BEGIN:VALARM",
    "TRIGGER:PT0M",
    "ACTION:DISPLAY",
    "DESCRIPTION:Time for your English practice",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "vocabflow-daily-reminder.ics";
  a.click();
  URL.revokeObjectURL(url);
}

function BackupSection({ safetyBackups }: { safetyBackups: { file: string; size: number }[] }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<unknown>(null);
  const [preview, setPreview] = useState<{
    exportedAt: string;
    schemaVersion: number;
    /** Where the file's words go: the shared library (old single-user file, admin) or the user's own words. */
    target: "shared" | "private";
    counts: Record<string, number>;
    currentVocabulary: number;
    duplicateVocabulary: number;
    sharedReferences: number;
    missingSharedReferences: number;
  } | null>(null);
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async (file: File) => {
    try {
      const json = JSON.parse(await file.text());
      setData(json);
      setPreview(await api("/api/backup", { method: "POST", body: { action: "preview", data: json } }));
    } catch (e) {
      setPreview(null);
      toast.error(e instanceof SyntaxError ? "That file is not valid JSON" : errorMessage(e));
    }
  };

  const restore = async () => {
    setBusy(true);
    try {
      const r = await api<{ safetyBackup: string }>("/api/backup", {
        method: "POST",
        body: { action: "restore", data, mode, confirm: true },
      });
      const file = r.safetyBackup.split(/[\\/]/).pop();
      toast.success("Backup restored", { description: `A safety backup of your previous data was saved first (${file}).` });
      setPreview(null);
      setData(null);
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      id="data"
      title="Backup & data"
      description="Your JSON backup holds your own words, cards, FSRS state, history, sessions, settings, achievements, notes and collections. Shared library words are referenced, not copied. It never contains your email, password, sign-in sessions or API keys."
    >
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <a href="/api/backup">
            <Download /> Download my backup
          </a>
        </Button>
        <Button asChild variant="outline">
          <a href="/api/export?format=json">
            <Download /> Vocabulary (JSON)
          </a>
        </Button>
        <Button asChild variant="outline">
          <a href="/api/export?format=csv">
            <Download /> Vocabulary (CSV)
          </a>
        </Button>
      </div>
      <div className="rounded-xl border p-4">
        <div className="text-[14px] font-medium">Restore from a backup</div>
        <p className="text-muted-foreground mt-0.5 text-[12.5px]">
          The file is validated and previewed first. Only your own data is restored; other people&apos;s data and the shared library are
          never replaced. Before restoring, a safety backup of your current data is saved automatically.
        </p>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && load(e.target.files[0])}
        />
        <Button className="mt-3" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
          <Upload /> Choose backup file
        </Button>
        {preview && (
          <div className="mt-4 space-y-3 text-[13px]">
            <p>
              Backup from <b>{new Date(preview.exportedAt).toLocaleString()}</b>: {preview.counts.vocabulary} vocabulary,{" "}
              {preview.counts.flashcard} cards, {preview.counts.reviewLog} reviews, {preview.counts.exerciseAttempt} practice attempts,{" "}
              {preview.counts.learningSession} sessions.
            </p>
            <p className="text-muted-foreground">
              {preview.target === "shared"
                ? `This is an older single-user backup: its words go to the shared library, which has ${preview.currentVocabulary} entries; ${preview.duplicateVocabulary} of the backup's words already exist and are only filled in.`
                : `You have ${preview.currentVocabulary} words of your own; ${preview.duplicateVocabulary} of the backup's words already exist (yours or in the shared library) and are kept as they are.`}
            </p>
            {preview.missingSharedReferences > 0 && (
              <p className="text-muted-foreground">
                {preview.missingSharedReferences} of {preview.sharedReferences} shared library words in this backup are no longer available;
                your progress on them will be skipped.
              </p>
            )}
            <RadioGroup value={mode} onValueChange={(v) => setMode(v as "merge" | "replace")} className="gap-2">
              <label className="flex items-start gap-2">
                <RadioGroupItem value="merge" className="mt-0.5" />
                <span>
                  <b>Merge</b> — keep your current data and add what is missing. Existing words are kept as they are.
                </span>
              </label>
              <label className="flex items-start gap-2">
                <RadioGroupItem value="replace" className="mt-0.5" />
                <span>
                  <b>Replace</b> — delete your own learning data and private words, then restore the backup.
                </span>
              </label>
            </RadioGroup>
            <Button variant={mode === "replace" ? "destructive" : "default"} onClick={() => setConfirm(true)} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : null} {mode === "replace" ? "Replace my data…" : "Merge backup…"}
            </Button>
          </div>
        )}
      </div>
      {safetyBackups.length > 0 && (
        <div className="text-muted-foreground text-[12.5px]">
          Automatic safety backups of your data: {safetyBackups.map((b) => b.file).join(", ")}
        </div>
      )}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{mode === "replace" ? "Replace your learning data?" : "Merge this backup?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {mode === "replace"
                ? "Your private words, cards, history and settings will be replaced by the backup. Shared library words and other people's data are not touched. A safety backup of your current data is written first."
                : "Missing items from the backup will be added to your account. A safety backup of your current data is written first."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className={cn(mode === "replace" && "bg-destructive hover:bg-destructive/90 text-white")} onClick={restore}>
              {mode === "replace" ? "Replace data" : "Merge"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** "Start from the beginning": erase the learner's own learning progress after a typed confirmation. */
function ResetProgressSection() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);

  const reset = async () => {
    setBusy(true);
    try {
      const r = await api<{ words: number }>("/api/progress/reset", { method: "POST", body: { confirm: "RESET" } });
      toast.success("Your learning progress was reset", {
        description: `${r.words} learned word${r.words === 1 ? "" : "s"} cleared. Your journey starts again from the first word.`,
      });
      setOpen(false);
      setTyped("");
      router.push("/learn");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      id="reset"
      title="Start from the beginning"
      description="Erase your learning progress and learn every word again from zero. Download a backup first if you may want it back."
    >
      <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-[13px]">
        <li>
          Removed: learned words, review cards and their schedule, review and practice history, sessions, grammar progress, daily
          statistics, streak, XP and achievements.
        </li>
        <li>Kept: your account, settings and profile, your own words, collections, favourites, personal notes and hidden words.</li>
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <a href="/api/backup">
            <Download /> Download my backup
          </a>
        </Button>
        <Button variant="destructive" onClick={() => setOpen(true)}>
          <RotateCcw /> Reset my learning progress…
        </Button>
      </div>
      <AlertDialog
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          if (!v) setTyped("");
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset all your learning progress?</AlertDialogTitle>
            <AlertDialogDescription>
              Every learned word, review schedule, history, streak and XP will be erased, and today&apos;s learning starts again from the
              first word. This cannot be undone from the app. Type <b>RESET</b> to confirm.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="RESET"
            aria-label="Type RESET to confirm"
            autoFocus
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={busy || typed !== "RESET"} onClick={reset}>
              {busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} Reset progress
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export function SettingsView({
  settings: initial,
  profile,
  ai,
  achievements,
  safetyBackups,
}: {
  settings: AppSettings;
  profile: LearnerProfile;
  ai: AiInfo;
  achievements: { key: string; name: string; description: string; unlockedAt: string | null }[];
  safetyBackups: { file: string; size: number }[];
}) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const { voices, supported, hasAccent } = useVoices();
  const { speak } = useSpeech();
  const [s, setS] = useState<AppSettings>(initial);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setS((cur) => ({ ...cur, [k]: v }));
  const setRule = (k: keyof AppSettings["classification"], v: number) =>
    setS((cur) => ({ ...cur, classification: { ...cur.classification, [k]: v } }));

  const save = async (label = "Settings saved") => {
    setSaving(true);
    try {
      const next = await api<AppSettings>("/api/settings", { method: "PUT", body: s });
      setS(next);
      toast.success(label);
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const saveButton = (
    <Button onClick={() => save()} disabled={saving}>
      {saving ? <Loader2 className="animate-spin" /> : <Save />} Save
    </Button>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[200px_1fr]">
      <nav aria-label="Settings sections" className="hidden lg:block">
        <ul className="sticky top-6 space-y-0.5">
          {SECTIONS.map((sec) => (
            <li key={sec.id}>
              <a
                href={`#${sec.id}`}
                className="text-muted-foreground hover:bg-muted hover:text-foreground flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13.5px]"
              >
                <sec.icon className="size-4" /> {sec.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-5">
        <ProfileForm profile={profile} />

        <Card id="goals" title="Goals & sessions" footer={saveButton}>
          <Row label="New words per day" hint="Today's session teaches this many new words (minus those already learned today)">
            <NumberInput value={s.dailyNewTarget} min={0} max={50} onChange={(v) => set("dailyNewTarget", v ?? 0)} />
          </Row>
          <Row label="Daily review limit">
            <NumberInput value={s.dailyReviewLimit} min={10} max={1000} onChange={(v) => set("dailyReviewLimit", v ?? 200)} />
          </Row>
          <Row label="New-word group size" hint="Words introduced together before recall practice">
            <NumberInput value={s.newWordGroupSize} min={2} max={10} onChange={(v) => set("newWordGroupSize", v ?? 5)} />
          </Row>
          <Row label="Weekly goal (active days)">
            <NumberInput value={s.weeklyGoalDays} min={1} max={7} onChange={(v) => set("weeklyGoalDays", v ?? 5)} />
          </Row>
          <Row label="Typo tolerance" hint="How forgiving typed answers are">
            <Select value={s.typoTolerance} onValueChange={(v) => set("typoTolerance", v as AppSettings["typoTolerance"])}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="OFF">Off — exact spelling</SelectItem>
                <SelectItem value="STRICT">Strict — 1 typo in long words</SelectItem>
                <SelectItem value="LENIENT">Lenient — small typos accepted</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <Row label="Show hints">
            <Switch checked={s.showHints} onCheckedChange={(v) => set("showHints", v)} />
          </Row>
        </Card>

        <Card
          id="memory"
          title="Spaced repetition (FSRS)"
          description="Scheduling uses the FSRS algorithm via ts-fsrs. Changes apply to future reviews."
          footer={saveButton}
        >
          <Row
            label={`Desired retention: ${Math.round(s.desiredRetention * 100)}%`}
            hint="Higher = more reviews, better recall. 90% is a good default."
          >
            <Slider
              min={70}
              max={97}
              step={1}
              value={[Math.round(s.desiredRetention * 100)]}
              onValueChange={([v]) => set("desiredRetention", (v ?? 90) / 100)}
              aria-label="Desired retention"
            />
          </Row>
          <Row label="Maximum interval (days)">
            <NumberInput value={s.maximumIntervalDays} min={30} max={36500} onChange={(v) => set("maximumIntervalDays", v ?? 36500)} />
          </Row>
          <Row label="Interval fuzz" hint="Small randomness so reviews don't clump on the same day">
            <Switch checked={s.enableFuzz} onCheckedChange={(v) => set("enableFuzz", v)} />
          </Row>
          <details className="rounded-xl border px-4 py-3">
            <summary className="cursor-pointer text-[14px] font-medium">Learning-status rules (advanced)</summary>
            <p className="text-muted-foreground mt-2 text-[12.5px]">
              Familiar = recognition stable; Active = confident production on several days; Mastered = sustained recall and production over
              time. Exposure alone never promotes a word. See docs/LEARNING_ENGINE.md.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {(
                [
                  ["familiarRecognitionStabilityDays", "Familiar: recognition stability ≥ (days)"],
                  ["activeProductionSuccessDays", "Active: production successes on ≥ N days"],
                  ["activeProductionStabilityDays", "Active: production stability ≥ (days)"],
                  ["masteredRecognitionStabilityDays", "Mastered: recognition stability ≥ (days)"],
                  ["masteredProductionStabilityDays", "Mastered: production stability ≥ (days)"],
                  ["masteredProductionSuccessDays", "Mastered: production successes on ≥ N days"],
                  ["masteredSpanDays", "Mastered: successes spanning ≥ (days)"],
                  ["weakScoreThreshold", "Weak word score threshold (0–100)"],
                  ["leechThreshold", "Leech after ≥ N lapses"],
                ] as const
              ).map(([k, label]) => (
                <div key={k} className="space-y-1">
                  <Label className="text-[12px]">{label}</Label>
                  <NumberInput value={s.classification[k]} min={1} max={3650} onChange={(v) => setRule(k, v ?? 1)} />
                </div>
              ))}
            </div>
          </details>
        </Card>

        <Card
          id="speech"
          title="Pronunciation & speech"
          description="Uses your browser's built-in voices. Playback helps listening; it does not validate IPA."
          footer={saveButton}
        >
          <Row label="Preferred accent">
            <RadioGroup value={s.preferredAccent} onValueChange={(v) => set("preferredAccent", v as "UK" | "US")} className="flex gap-4">
              {(["US", "UK"] as const).map((a) => (
                <label key={a} className="flex items-center gap-2 text-[14px]">
                  <RadioGroupItem value={a} /> {a === "US" ? "American" : "British"}
                  {supported && voices.length > 0 && !hasAccent(a) && <span className="text-muted-foreground text-[11px]">(no voice)</span>}
                </label>
              ))}
            </RadioGroup>
          </Row>
          <Row label={`Playback speed: ${s.speechRate.toFixed(2)}×`}>
            <Slider
              min={50}
              max={150}
              step={5}
              value={[Math.round(s.speechRate * 100)]}
              onValueChange={([v]) => set("speechRate", (v ?? 95) / 100)}
              aria-label="Speech rate"
            />
          </Row>
          <Row label="Auto-play pronunciation on flashcards">
            <Switch checked={s.autoPlayPronunciation} onCheckedChange={(v) => set("autoPlayPronunciation", v)} />
          </Row>
          <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-[13px]">
            {supported
              ? `${voices.filter((v) => v.lang.toLowerCase().startsWith("en")).length} English voices available.`
              : "Speech synthesis is not supported in this browser."}
            <Button
              size="sm"
              variant="outline"
              disabled={!supported}
              onClick={() => speak("We should mitigate the risks before deployment.", { accent: s.preferredAccent, rate: s.speechRate })}
            >
              <Volume2 /> Test voice
            </Button>
          </div>
        </Card>

        <Card id="interface" title="Interface" footer={saveButton}>
          <Row label="Theme">
            <Select value={theme ?? "system"} onValueChange={setTheme}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="system">System</SelectItem>
                <SelectItem value="light">Light</SelectItem>
                <SelectItem value="dark">Dark</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <Row label="Interface language" hint="The interface is in English (your preference); explanations follow the setting below.">
            <Input value="English" readOnly aria-readonly />
          </Row>
          <Row label="Explanation language" hint="Used by the AI tutor and feedback">
            <Select value={s.explanationLanguage} onValueChange={(v) => set("explanationLanguage", v as "vi" | "en")}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="vi">Tiếng Việt</SelectItem>
                <SelectItem value="en">English</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <Row label="Show Vietnamese translations by default" hint="You can still toggle each example">
            <Switch checked={s.showTranslationsByDefault} onCheckedChange={(v) => set("showTranslationsByDefault", v)} />
          </Row>
          <Row label="Learning timezone" hint="Defines when a learning day starts (IANA name)">
            <Input value={s.timezone} onChange={(e) => set("timezone", e.target.value)} />
          </Row>
        </Card>

        <Card id="shortcuts" title="Keyboard shortcuts" footer={saveButton}>
          <Row label="Enable keyboard shortcuts" hint="Single-key shortcuts are ignored while typing">
            <Switch checked={s.keyboardShortcuts} onCheckedChange={(v) => set("keyboardShortcuts", v)} />
          </Row>
          <ul className="grid gap-1.5 text-[13.5px] sm:grid-cols-2">
            {[
              ["Space", "Reveal answer"],
              ["1 / 2 / 3 / 4", "Again / Hard / Good / Easy"],
              ["P", "Play pronunciation"],
              ["Ctrl/⌘ + Z", "Undo last review"],
              ["Enter", "Check / continue"],
              ["Esc", "Leave session"],
            ].map(([k, d]) => (
              <li key={k} className="bg-muted/50 flex justify-between rounded-lg px-3 py-1.5">
                <span className="font-medium">{k}</span>
                <span className="text-muted-foreground">{d}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card id="gamification" title="Gamification" footer={saveButton}>
          <Row label="XP, levels and celebrations" hint="Streaks are always tracked; nothing is taken away when you miss a day">
            <Switch checked={s.gamification} onCheckedChange={(v) => set("gamification", v)} />
          </Row>
          <ul className="grid gap-2 sm:grid-cols-3">
            {achievements.map((a) => (
              <li key={a.key} className={cn("rounded-xl border px-3 py-2.5", !a.unlockedAt && "opacity-55")}>
                <div className="flex items-center gap-1.5 text-[13.5px] font-medium">
                  <Award className={cn("size-4", a.unlockedAt ? "text-primary" : "text-muted-foreground")} /> {a.name}
                </div>
                <div className="text-muted-foreground mt-0.5 text-[12px]">{a.description}</div>
                {a.unlockedAt && <div className="text-primary mt-1 text-[11.5px]">Unlocked {formatDate(a.unlockedAt, s.timezone)}</div>}
              </li>
            ))}
          </ul>
        </Card>

        <Card
          id="reminders"
          title="Learning reminders"
          description="Reminders appear while VocabFlow is open. Add a calendar event for reminders when it isn't."
          footer={saveButton}
        >
          <Row label="Remind me when I haven't studied">
            <Switch checked={s.reminderEnabled} onCheckedChange={(v) => set("reminderEnabled", v)} />
          </Row>
          <Row label="Reminder time">
            <Input type="time" value={s.reminderTime} onChange={(e) => set("reminderTime", e.target.value)} />
          </Row>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                if (!("Notification" in window)) return toast.error("Notifications are not supported in this browser");
                const p = await Notification.requestPermission();
                toast(p === "granted" ? "Browser notifications enabled" : "Notification permission not granted");
              }}
            >
              <Bell /> Allow browser notifications
            </Button>
            <Button size="sm" variant="outline" onClick={() => downloadReminderIcs(s.reminderTime, s.timezone)}>
              <CalendarPlus /> Add daily calendar reminder (.ics)
            </Button>
          </div>
        </Card>

        <Card
          id="ai"
          title="AI features"
          description="Optional AI help (word generation, explanations, tutor). Core learning works fully without AI."
          footer={ai.allowed ? saveButton : undefined}
        >
          <div className={cn("rounded-xl px-3.5 py-3 text-[13px]", ai.enabled ? "bg-success/10" : "bg-warning/10")}>
            <b>{ai.enabled ? "AI is available" : "AI is unavailable"}</b>
            {ai.enabled ? ` — ${ai.provider === "mock" ? "mock provider (tests)" : ai.model}` : ai.reason ? ` — ${ai.reason}` : ""}
          </div>
          <Row
            label="Use AI features"
            htmlFor="ai-enabled"
            hint={ai.allowed ? "Turn AI help on or off for your account." : AI_NOT_ALLOWED_MESSAGE}
          >
            <Switch
              id="ai-enabled"
              checked={ai.allowed && s.aiEnabled}
              disabled={!ai.allowed}
              onCheckedChange={(v) => set("aiEnabled", v)}
            />
          </Row>
        </Card>

        <BackupSection safetyBackups={safetyBackups} />
        <ResetProgressSection />
      </div>
    </div>
  );
}
