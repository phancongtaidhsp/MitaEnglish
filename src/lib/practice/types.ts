export const EXERCISE_TYPES = [
  "MCQ_MEANING",
  "MCQ_WORD",
  "MCQ_DEFINITION",
  "FILL_BLANK",
  "WORKPLACE_CLOZE",
  "CONVERSATION",
  "IELTS_CLOZE",
  "RECALL_WORD",
  "COLLOCATION",
  "DICTATION",
  "ERROR_CORRECTION",
  "MATCHING",
  "CONTEXT_SELECTION",
  "SYNONYM_CHOICE",
  "WORD_FAMILY",
  "READING",
  "TRANSLATE_VI_EN",
  "TRANSLATE_EN_VI",
  "SENTENCE_BUILD",
  "WORKPLACE_SIM",
  "IELTS_SPEAKING",
  "IELTS_WRITING",
  "SPEAK_REPEAT",
] as const;
export type ExerciseType = (typeof EXERCISE_TYPES)[number];

export type Skill = "RECOGNITION" | "PRODUCTION" | "MIXED";

export const EXERCISE_META: Record<ExerciseType, { label: string; group: string; skill: Skill; objective: boolean; description: string }> =
  {
    MCQ_MEANING: {
      label: "Choose the meaning",
      group: "Multiple choice",
      skill: "RECOGNITION",
      objective: true,
      description: "English word → Vietnamese meaning",
    },
    MCQ_WORD: {
      label: "Choose the word",
      group: "Multiple choice",
      skill: "PRODUCTION",
      objective: true,
      description: "Vietnamese meaning → English word",
    },
    MCQ_DEFINITION: {
      label: "Definition to word",
      group: "Multiple choice",
      skill: "PRODUCTION",
      objective: true,
      description: "English definition → word",
    },
    FILL_BLANK: {
      label: "Fill in the blank",
      group: "Recall",
      skill: "PRODUCTION",
      objective: true,
      description: "Complete a real sentence",
    },
    WORKPLACE_CLOZE: {
      label: "Workplace sentence completion",
      group: "Context",
      skill: "PRODUCTION",
      objective: true,
      description: "Complete a sentence from a standup, review, email or Slack message",
    },
    CONVERSATION: {
      label: "Daily conversation",
      group: "Context",
      skill: "PRODUCTION",
      objective: true,
      description: "Complete what you would say in an everyday conversation",
    },
    IELTS_CLOZE: {
      label: "IELTS sentence completion",
      group: "Context",
      skill: "PRODUCTION",
      objective: true,
      description: "Complete an IELTS Speaking answer or Writing Task 2 sentence",
    },
    RECALL_WORD: {
      label: "Vietnamese → English",
      group: "Recall",
      skill: "PRODUCTION",
      objective: true,
      description: "Type the English word from its meaning",
    },
    COLLOCATION: {
      label: "Collocation completion",
      group: "Recall",
      skill: "PRODUCTION",
      objective: true,
      description: "Complete a natural word partnership",
    },
    DICTATION: {
      label: "Listening & dictation",
      group: "Listening",
      skill: "RECOGNITION",
      objective: true,
      description: "Type what you hear",
    },
    ERROR_CORRECTION: {
      label: "Error correction",
      group: "Accuracy",
      skill: "PRODUCTION",
      objective: true,
      description: "Fix a typical learner mistake",
    },
    MATCHING: {
      label: "Matching",
      group: "Multiple choice",
      skill: "RECOGNITION",
      objective: true,
      description: "Match English with Vietnamese",
    },
    CONTEXT_SELECTION: {
      label: "Most natural sentence",
      group: "Context",
      skill: "RECOGNITION",
      objective: true,
      description: "Pick the sentence that sounds natural",
    },
    SYNONYM_CHOICE: {
      label: "Synonym differentiation",
      group: "Context",
      skill: "RECOGNITION",
      objective: true,
      description: "Choose the synonym that fits the description",
    },
    WORD_FAMILY: {
      label: "Word family",
      group: "Accuracy",
      skill: "PRODUCTION",
      objective: true,
      description: "Choose the correct word form",
    },
    READING: {
      label: "Reading",
      group: "Context",
      skill: "RECOGNITION",
      objective: true,
      description: "Short passage from real examples: find the word for a meaning, or spot the statement the passage does not make",
    },
    TRANSLATE_VI_EN: {
      label: "Translate into English",
      group: "Production",
      skill: "PRODUCTION",
      objective: false,
      description: "Vietnamese sentence → English",
    },
    TRANSLATE_EN_VI: {
      label: "Translate into Vietnamese",
      group: "Production",
      skill: "RECOGNITION",
      objective: false,
      description: "English sentence → natural Vietnamese",
    },
    SENTENCE_BUILD: {
      label: "Your own sentence",
      group: "Production",
      skill: "PRODUCTION",
      objective: false,
      description: "Write an original sentence",
    },
    WORKPLACE_SIM: {
      label: "Workplace simulation",
      group: "Production",
      skill: "PRODUCTION",
      objective: false,
      description: "Respond to a realistic work situation",
    },
    IELTS_SPEAKING: {
      label: "IELTS Speaking",
      group: "IELTS",
      skill: "PRODUCTION",
      objective: false,
      description: "Answer a speaking question",
    },
    IELTS_WRITING: {
      label: "IELTS Writing",
      group: "IELTS",
      skill: "PRODUCTION",
      objective: false,
      description: "Write for a Task 2 topic",
    },
    SPEAK_REPEAT: {
      label: "Read aloud",
      group: "Speaking",
      skill: "PRODUCTION",
      objective: false,
      description: "Say a sentence and compare the transcript",
    },
  };

/** What the browser receives: never contains the answer key for objective items. */
export interface ExercisePublic {
  type: ExerciseType;
  instruction: string;
  skill: Skill;
  vocabularyId: string | null;
  headword: string | null;
  data: Record<string, unknown>;
  /** Optional hint text (revealing it is tracked as hint usage). */
  hint: string | null;
}

export type ExercisePrivate =
  | { kind: "choice"; correctIndex: number; optionVocabularyIds?: (string | null)[] }
  | { kind: "text"; accepted: string[]; otherForms: string[] }
  | { kind: "blanks"; accepted: string[][]; otherForms: string[] }
  | { kind: "sentence"; accepted: string[] }
  | { kind: "matching"; pairs: number[] }
  | { kind: "subjective"; modelAnswers: string[]; modelTranslation?: string | null; targetWord: string; criteriaVi: string };

export interface GeneratedExercise {
  public: ExercisePublic;
  private: ExercisePrivate;
  /** Vietnamese explanation shown after answering. */
  explanationVi: string;
  senseIndex: number;
  /** For matching: every vocabulary entry involved. */
  vocabularyIds: string[];
}

export interface ExerciseFeedback {
  correct: boolean | null;
  score: number | null;
  expected: string;
  explanationVi: string;
  method: string;
  typo: boolean;
  wrongForm: boolean;
  /** For choices: index of the correct option. */
  correctIndex?: number;
  /** For matching: correct pair mapping. */
  pairs?: number[];
  modelAnswers?: string[];
  modelTranslation?: string | null;
  needsSelfAssessment?: boolean;
  details?: unknown;
}
