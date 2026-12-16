# Implementation plan

| Phase                         | Scope                                                                                                                                                                          | Status                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| 1 Foundation                  | Scaffold (Next 16, Tailwind 4, shadcn), Prisma 7 schema + migrations + triggers, design tokens, fonts, app shell, navigation, theme                                            | Done                                       |
| 2 Vocabulary engine           | Canonical schema, completeness rules, repository/mapper/queries, library (list/grid/filters/bulk), detail, editor, import/export, 106 seed entries, validator + quality report | Done                                       |
| 3 Memory & review             | ts-fsrs integration, recognition/production cards, interval previews, review queue with sibling burying, undo, leeches, forecast, review page & runner                         | Done                                       |
| 4 Daily learning & practice   | Session engine (8 steps), persistence/recovery, 20 exercise types, deterministic grading, Practice Center, mistake review, weak detection                                      | Done                                       |
| 5 AI integration              | Provider abstraction, OpenAI-compatible client, mock provider, cache, dedupe, budgets, usage log, generation, enrichment preview/apply, smart import, tutor, evaluators        | Done (verified with mocked responses only) |
| 6 Advanced learning           | Speech synthesis/recognition, listening & read-aloud exercises, IELTS & workplace tasks, reading (deterministic + AI), roadmap, placement check                                | Done                                       |
| 7 Analytics & personalisation | Dashboard, statistics, gamification, achievements, settings, reminders (.ics + in-app), backup/restore                                                                         | Done                                       |
| 8 Final QA                    | Unit/integration/E2E/visual tests, accessibility fixes, overflow fixes, Docker, documentation, independent code review, AI-assisted linguistic review, verification report     | See `docs/VERIFICATION_REPORT.md`          |

Next steps beyond the current scope are listed under "Known limitations" in the verification report.
