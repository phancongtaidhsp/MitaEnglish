# Writing a grammar lesson

One JSON file per lesson: `content/grammar/lessons/<key>.json`. The format is `src/lib/grammar/schema.ts`, the
syllabus (allowed keys) is `GRAMMAR_SYLLABUS` in the same file, and `articles.json` is the reference lesson. Check
with `pnpm grammar:validate content/grammar/lessons/<key>.json`; without a file it checks everything.

Learner: a Vietnamese software engineer, B1–B2, aiming for IELTS 6.5–7.5.

- **Explanations are in Vietnamese**: short, plain, in natural spoken-register Vietnamese, not translated English.
  Teach the rule and when to use it, and compare with Vietnamese where that causes the mistake. In `bodyVi`, `\n`
  starts a new paragraph. No Markdown or HTML.
- **Examples are natural English** a careful native speaker would write: work, study, city life, IELTS topics. The
  Vietnamese translates the meaning, not word by word. Every highlight occurs exactly in its sentence and marks the
  grammar point only. Do not make every example about software.
- **Mistakes** are ones Vietnamese learners really make. `incorrect` must be clearly wrong, not just less common.
- **Exercises: exactly 10**, 5–7 `choice` and 3–5 `gap`, from easy to hard, covering every section of the lesson.
  - Exactly one option may be defensible. If another option is acceptable in some reading or in informal or
    American/British English, add context (a time phrase, a second sentence) until it is not, or change the option.
  - Spread the correct positions. Use `taskVi` for "choose the correct sentence", "find the wrong sentence".
  - `gap`: the `cue` tells the learner what to build the answer from, so that a person who knows the rule can only
    write one of `accepted`. List **every** correct answer: contracted and full forms ("hasn't finished", "has not
    finished"), `that`/`which`, spelling variants. If you cannot list them all, make it a choice question.
    Punctuation, capital letters and curly quotes are ignored when marking; typos are marked wrong.
  - Never reuse an example sentence as an exercise. `explanationVi` says why the answer is right and, when useful,
    why the tempting one is wrong.
- Facts in sentences must be true or clearly invented. No real people's private details, no brand promotion.
