import { AIError, type AIProvider, type ChatRequest, type StructuredRequest } from "./provider";

/**
 * Deterministic provider for automated tests and offline demos (AI_PROVIDER=mock).
 * It never calls the network. Responses are plausible fixtures, clearly marked
 * as mock output, so verification never pretends live AI was exercised.
 */

/** First <untrusted_text> block after a label (prompts wrap learner data; see prompts.ts `untrusted`). */
function wrappedAfter(text: string, label: string): string | null {
  const m = text.match(new RegExp(`${label}[\\s\\S]{0,60}?<untrusted_text>([\\s\\S]*?)</untrusted_text>`));
  return m?.[1] ?? null;
}

function extractTerm(text: string): string {
  return (wrappedAfter(text, "TERM") ?? "sample term").trim();
}

function mockVocabulary(term: string) {
  const ex = (kind: string, context: string, en: string, vi: string) => ({ kind, context, en, vi, highlights: [term] });
  return {
    headword: term,
    lemma: term,
    type: term.includes(" ") ? "PHRASE" : "WORD",
    cefr: "B2",
    category: "WORKPLACE",
    topic: "Mock topic",
    subtopic: null,
    priority: 3,
    pronunciation: { uk: "/ˈmɒk/", us: "/ˈmɑːk/" },
    senses: [
      {
        partOfSpeech: term.includes(" ") ? "PHRASE" : "NOUN",
        grammar: {
          transitivity: null,
          countability: term.includes(" ") ? null : "COUNTABLE",
          verbForms: null,
          plural: null,
          comparative: null,
          superlative: null,
          prepositions: [],
          notesVi: null,
        },
        meaningVi: `[mock] nghĩa của ${term}`,
        definitionEn: "A mock definition generated for automated testing.",
        senseNoteVi: null,
        synonyms: ["alpha", "beta", "gamma"].map((w) => ({
          word: `${w}-syn`,
          meaningVi: "[mock]",
          partOfSpeech: null,
          note: "Mock usage note.",
          example: `This is a mock example with ${w}-syn.`,
        })),
        synonymException: null,
        collocations: ["one", "two", "three"].map((w) => ({
          phrase: `${term} ${w}`,
          meaningVi: "[mock]",
          example: `We tested ${term} ${w} in the mock.`,
          exampleVi: "[mock] câu ví dụ.",
          highlights: [term],
        })),
        collocationException: null,
        examples: [
          ex(
            "WORKPLACE",
            "Code review",
            `The reviewer mentioned ${term} in the pull request.`,
            "[mock] Người review nhắc đến từ này trong pull request.",
          ),
          ex(
            "WORKPLACE",
            "Daily standup",
            `During standup I talked about ${term} briefly.`,
            "[mock] Trong buổi standup tôi nói ngắn gọn về điều này.",
          ),
          ex(
            "IELTS_SPEAKING",
            "Work",
            `Honestly, ${term} comes up a lot in my job.`,
            "[mock] Thật lòng thì điều này xuất hiện nhiều trong công việc của tôi.",
          ),
          ex(
            "IELTS_WRITING",
            "Technology",
            `It could be argued that ${term} shapes modern workplaces.`,
            "[mock] Có thể lập luận rằng điều này định hình nơi làm việc hiện đại.",
          ),
        ],
        antonyms: [],
      },
    ],
    wordFamily: [],
    grammarPatterns: [],
    commonMistakes: [
      { incorrect: `A mock mistake with ${term}.`, correct: `A mock correction with ${term}.`, explanationVi: "[mock] giải thích." },
    ],
    confusedWith: [],
    formality: "NEUTRAL",
    registerNote: null,
    ukUsNote: null,
    mnemonic: "[mock] mẹo ghi nhớ.",
    usageNotes: [],
    relatedWords: [],
    uncertainties: ["Mock output: not real linguistic content."],
  };
}

const fixtures: Record<string, (req: StructuredRequest<unknown>) => unknown> = {
  "vocabulary.generate": (req) => mockVocabulary(extractTerm(req.user)),
  "vocabulary.enrich": (req) => mockVocabulary(extractTerm(req.user)),
  "evaluate.sentence": (req) => {
    const sentence = wrappedAfter(req.user, "Learner sentence:") ?? "";
    const ok = !/\babout the risks\b/i.test(sentence);
    return {
      isCorrect: ok,
      score: ok ? 90 : 55,
      grammarScore: ok ? 90 : 50,
      vocabularyScore: 90,
      naturalnessScore: ok ? 85 : 60,
      originalSentence: sentence,
      correctedSentence: ok ? sentence : sentence.replace(/about the risks/i, "the risks"),
      explanationVietnamese: ok ? "[mock] Câu đúng và tự nhiên." : "[mock] Không dùng giới từ 'about' sau động từ này.",
      mistakes: ok
        ? []
        : [{ original: "about the risks", correction: "the risks", explanationVietnamese: "[mock] Ngoại động từ không cần giới từ." }],
      betterAlternatives: [],
      targetWordUsedCorrectly: ok,
    };
  },
  "evaluate.translation": () => ({
    isCorrect: true,
    score: 85,
    meaningPreserved: true,
    naturalnessScore: 80,
    correctedTranslation: "[mock] corrected translation",
    explanationVietnamese: "[mock] Bản dịch giữ đúng ý.",
    mistakes: [],
    betterAlternatives: [],
    targetWordUsedCorrectly: true,
  }),
  "import.extract": (req) => {
    const text = req.user.split("<untrusted_text>")[1]?.split("</untrusted_text>")[0] ?? "";
    const words = [...new Set(text.toLowerCase().match(/[a-z]{7,}/g) ?? [])].slice(0, 5);
    return {
      items: words.map((w) => ({
        term: w,
        type: "WORD",
        cefrEstimate: "B2",
        sourceSentence: text.slice(0, 120),
        reason: "[mock] long word",
        relevance: 3,
      })),
    };
  },
  "generate.reading": () => ({
    title: "[mock] A short reading",
    passage: "This is a mock passage used for automated tests.",
    passageVi: "[mock] Đoạn văn giả lập.",
    questions: [
      { question: "What is this passage?", options: ["A mock", "A poem", "A recipe", "A map"], correctIndex: 0, explanationVi: "[mock]" },
    ],
    usedWords: [],
  }),
  "generate.quiz": () => ({
    questions: [
      {
        targetWord: "mock",
        question: "[mock] Which option is correct?",
        options: ["right", "wrong", "maybe", "never"],
        correctIndex: 0,
        explanationVi: "[mock]",
      },
    ],
  }),
  "recommend.vocabulary": () => ({
    summaryVi: "[mock] Bạn nên tập trung vào production.",
    focusAreas: [{ title: "Production", explanationVi: "[mock]" }],
    suggestedWords: [{ term: "streamline", reason: "[mock]", cefrEstimate: "C1" }],
  }),
};

export class MockProvider implements AIProvider {
  readonly name = "mock";
  async generateStructured<T>(_model: string, req: StructuredRequest<T>) {
    const make = fixtures[req.task];
    if (!make) throw new Error(`No mock fixture for task ${req.task}`);
    const usage = { inputTokens: Math.ceil(req.user.length / 4), outputTokens: 200 };
    // Same contract as the real provider: off-schema output is AI_INVALID_OUTPUT (with usage), never a raw ZodError.
    const parsed = req.schema.safeParse(make(req as StructuredRequest<unknown>));
    if (!parsed.success) throw new AIError("AI_INVALID_OUTPUT", "The AI response did not match the expected structure.", false, usage);
    return { data: parsed.data, usage };
  }
  async chat(_model: string, req: ChatRequest) {
    const last = req.messages.at(-1)?.content ?? "";
    return {
      text: `[mock tutor] Bạn hỏi: "${last.slice(0, 80)}". Đây là câu trả lời giả lập dùng cho kiểm thử tự động.`,
      usage: { inputTokens: Math.ceil(last.length / 4) + 100, outputTokens: 60 },
    };
  }
}
