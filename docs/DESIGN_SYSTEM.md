# Design system

Original visual identity: calm, editorial, warm. Linear-like navigation density, Notion-like information
grouping, Duolingo-like momentum in sessions, Anki-like review efficiency. Tokens live in
`src/app/globals.css`; components are shadcn/ui (Radix, "nova" preset) restyled through tokens.

## Typography

| Role      | Font                                 | Notes                                                                            |
| --------- | ------------------------------------ | -------------------------------------------------------------------------------- |
| UI & body | Inter (latin, latin-ext, vietnamese) | Vietnamese diacritics render cleanly.                                            |
| Headwords | Fraunces (`.headword`)               | Large, editorial dictionary feel; optical sizing.                                |
| IPA       | Noto Sans (`.font-ipa`)              | Covers IPA extensions, stress marks, length marks; system IPA fonts as fallback. |

Numbers in tables/counters use `.tabular`. Body text 14–15.5 px, headings 15–28 px, headword 42–60 px.

## Colour

- Primary: teal (`oklch(0.52 0.1 180)` light, `oklch(0.74 0.11 178)` dark) — buttons, focus rings, progress.
- Neutrals: warm off-white background, warm near-black dark mode (not pure black).
- Semantic learning colours: new (blue), learning (amber), familiar (cyan), active (green), mastered (violet),
  weak (rose); content: ready (green), incomplete (amber), draft (grey).
- Highlight (`.mark-target`): soft teal background for the target word inside examples.
- Charts: categorical slots `--chart-1..4` (teal, orange, violet, yellow) validated with the data-viz palette
  checker in both modes; sequential teal ramp `--heat-0..4` for the heatmap. Multi-series charts have legends,
  tooltips and a table view.

## Layout & components

- App shell: collapsible sidebar (state persisted), mobile header + bottom navigation (Home, Learn, Review,
  Library, More sheet), skip link, focus rings.
- Focus layout for sessions/reviews: progress by step, timer, pause, exit confirmation, sticky action bar,
  keyboard hints.
- Cards (`rounded-2xl border bg-card`) with generous padding; no nested cards inside cards except examples.
- Progressive disclosure on vocabulary: core meaning first, examples grouped, extras in an accordion.
- States: skeletons (`loading.tsx`), empty states with a next action, error boundary, toasts (sonner),
  confirmation dialogs for destructive actions.

## Motion & accessibility

- Motion (Framer Motion v12 "motion"): short fades/slides for cards, confetti on session completion only.
  `MotionConfig reducedMotion="user"` + CSS `prefers-reduced-motion` override.
- Contrast: text tokens meet WCAG AA on their surfaces; status colours are always paired with text labels.
- Every input has an accessible name; icons have labels; keyboard shortcuts are disabled while typing.
- Verified at 1440×900, 1280×800, 768×1024 and 390×844, light and dark (`e2e/visual.spec.ts`, screenshots in
  `docs/screenshots/`), with an automatic horizontal-overflow check.
