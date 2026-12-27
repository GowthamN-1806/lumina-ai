import crypto from "crypto";
import { GoogleGenAI, Type } from "@google/genai";
import { CURATED_QUESTIONS } from "../data/curatedQuestions.js";
import {
  DIFFICULTY_RUBRICS,
  hashQuestionText,
  hasUniqueOptions,
  isDuplicateQuestion,
  normalizeQuestionText,
  validateDifficultyAlignment,
} from "./questionQuality.js";
import { getAssessmentSessionStore } from "./assessmentSessionStore.js";
import type {
  AssessmentDifficulty,
  AssessmentQuestionFull,
  AssessmentQuestionPublic,
  AssessmentSession,
  AssessmentSubmissionResult,
  CreateAssessmentConfig,
  QuestionReviewItem,
  QuestionSource,
  QuestionType,
} from "../../src/types/assessment.js";

interface StoredAssessment {
  session: AssessmentSession;
  answerKey: Map<string, AssessmentQuestionFull>;
  userId: string | null;
  expiresAt: number;
}

interface QuestionHistoryEntry {
  questionHash: string;
  questionText: string;
  subject: string;
  topic: string;
  difficulty: AssessmentDifficulty;
  assessmentId: string;
  usedAt: number;
}

export type AssessmentErrorCode =
  | "INSUFFICIENT_CURATED_QUESTIONS"
  | "GEMINI_UNAVAILABLE"
  | "GEMINI_GENERATION_FAILED"
  | "NO_MATCHING_QUESTIONS";

export class AssessmentEngineError extends Error {
  code: AssessmentErrorCode;
  statusCode: number;
  details: Record<string, unknown>;

  constructor(
    code: AssessmentErrorCode,
    message: string,
    statusCode: number,
    details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "AssessmentEngineError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

const SESSION_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours
const assessmentStore = new Map<string, StoredAssessment>();
const scoredAttemptCache = new Map<string, AssessmentSubmissionResult>();
// Process-local history supplements Supabase student_question_history to prevent
// back-to-back or concurrent duplicates even before the client writes back.
const userQuestionHistory = new Map<string, QuestionHistoryEntry[]>();
const userLocks = new Map<string, Promise<unknown>>();

async function withUserLock<T>(userId: string | undefined, fn: () => Promise<T>): Promise<T> {
  if (!userId) return fn();
  const prev = userLocks.get(userId) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate);
  userLocks.set(userId, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (userLocks.get(userId) === chained) {
      userLocks.delete(userId);
    }
  }
}

function cleanupExpiredAssessments(): void {
  const now = Date.now();
  for (const [id, entry] of assessmentStore.entries()) {
    if (entry.expiresAt < now) {
      assessmentStore.delete(id);
    }
  }
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function toPublicQuestion(q: AssessmentQuestionFull): AssessmentQuestionPublic {
  return {
    id: q.id,
    subject: q.subject,
    topic: q.topic,
    difficulty: q.difficulty,
    questionType: q.questionType,
    questionText: q.questionText,
    options: q.options,
    marks: q.marks,
  };
}

function isMixedTopic(topic: string | undefined, subject?: string): boolean {
  const t = (topic || "").trim().toLowerCase();
  if (!t || t === "mixed daily review" || t === "all topics" || t === "general") return true;
  if (subject) {
    const s = subject.trim().toLowerCase();
    // Treat topic === subject (e.g. Python / Python Fundamentals) as subject-wide
    if (t === s || s.includes(t) || t.includes(s)) return true;
  }
  return false;
}

function buildSeenHistory(config: CreateAssessmentConfig): {
  hashes: Set<string>;
  texts: string[];
} {
  const hashes = new Set<string>();
  const texts: string[] = [];
  const seenNorm = new Set<string>();

  const pushText = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const norm = normalizeQuestionText(trimmed);
    if (!norm || seenNorm.has(norm)) return;
    seenNorm.add(norm);
    texts.push(trimmed);
    hashes.add(hashQuestionText(trimmed));
  };

  if (Array.isArray(config.excludeQuestionHashes)) {
    for (const h of config.excludeQuestionHashes) {
      if (typeof h === "string" && h.trim()) {
        hashes.add(h.trim().toLowerCase());
      }
    }
  }

  if (Array.isArray(config.excludeQuestionTexts)) {
    for (const t of config.excludeQuestionTexts) {
      if (typeof t === "string") pushText(t);
    }
  }

  if (config.userId) {
    const memEntries = userQuestionHistory.get(config.userId) || [];
    for (const entry of memEntries) {
      hashes.add(entry.questionHash);
      pushText(entry.questionText);
    }
  }

  return { hashes, texts };
}

function recordInMemoryHistory(
  userId: string | null,
  assessmentId: string,
  subject: string,
  topic: string,
  difficulty: AssessmentDifficulty,
  questions: AssessmentQuestionFull[]
): void {
  if (!userId) return;
  const list = userQuestionHistory.get(userId) || [];
  const now = Date.now();
  for (const q of questions) {
    const hash = hashQuestionText(q.questionText);
    if (!list.some((item) => item.questionHash === hash && item.assessmentId === assessmentId)) {
      list.push({
        questionHash: hash,
        questionText: q.questionText,
        subject,
        topic,
        difficulty,
        assessmentId,
        usedAt: now,
      });
    }
  }
  // Keep recent 500 entries per user in memory
  userQuestionHistory.set(userId, list.slice(-500));
}

/**
 * Exposed for automated tests to isolate user state between runs.
 */
export function resetAssessmentEngineState(): void {
  assessmentStore.clear();
  scoredAttemptCache.clear();
  userQuestionHistory.clear();
  const store = getAssessmentSessionStore();
  if (store.clear) {
    store.clear();
  }
}

export interface CuratedSelectionResult {
  questions: AssessmentQuestionFull[];
  totalMatchingInBank: number;
  previouslyUsedCount: number;
  availableUnusedCount: number;
}

/**
 * Strictly filters the static curated bank by subject, topic (when not mixed),
 * and EXACT difficulty. Never pulls questions from another difficulty or subject.
 */
export function selectCuratedQuestions(
  config: CreateAssessmentConfig,
  count: number,
  seenHashes: Set<string>,
  seenTexts: string[]
): CuratedSelectionResult {
  const active = CURATED_QUESTIONS.filter((q) => q.isActive);
  const subjectLower = config.subject.trim().toLowerCase();
  const useStrictTopic = !isMixedTopic(config.topic, config.subject);
  const topicLower = (config.topic || "").trim().toLowerCase();

  // Step 1: Strictly match subject + exact difficulty
  let matching = active.filter(
    (q) =>
      q.subject.toLowerCase().includes(subjectLower) &&
      q.difficulty === config.difficulty
  );

  // Step 2: When a specific topic is requested, strictly filter by topic too
  if (useStrictTopic) {
    matching = matching.filter(
      (q) =>
        q.topic.toLowerCase().includes(topicLower) ||
        topicLower.includes(q.topic.toLowerCase())
    );
  }

  // Validate difficulty alignment on curated items as well
  matching = matching.filter(
    (q) => validateDifficultyAlignment(q.questionText, config.difficulty).valid
  );

  const totalMatchingInBank = matching.length;
  const unused: AssessmentQuestionFull[] = [];
  let previouslyUsedCount = 0;

  // Deduplicate both against prior student history AND within this selection
  const localHashes = new Set<string>(seenHashes);
  const localTexts = [...seenTexts];

  for (const q of shuffle(matching)) {
    const check = isDuplicateQuestion(q.questionText, localHashes, localTexts);
    if (check.duplicate) {
      previouslyUsedCount += 1;
      continue;
    }
    unused.push(q);
    localHashes.add(hashQuestionText(q.questionText));
    localTexts.push(q.questionText);
  }

  return {
    questions: unused.slice(0, count),
    totalMatchingInBank,
    previouslyUsedCount,
    availableUnusedCount: unused.length,
  };
}

const GEMINI_ASSESSMENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          questionText: { type: Type.STRING },
          questionType: { type: Type.STRING, description: "Either 'mcq' or 'true_false'" },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          correctAnswer: { type: Type.STRING, description: "Exact string match from options" },
          explanation: { type: Type.STRING },
          marks: { type: Type.NUMBER },
        },
        required: ["questionText", "questionType", "options", "correctAnswer", "explanation"],
      },
    },
  },
  required: ["questions"],
};

export function validateGeminiQuestion(
  raw: any,
  index: number,
  config: CreateAssessmentConfig,
  assessmentId: string
): AssessmentQuestionFull | null {
  if (!raw || typeof raw.questionText !== "string" || !raw.questionText.trim()) return null;
  if (typeof raw.correctAnswer !== "string" || !raw.correctAnswer.trim()) return null;

  const questionText = raw.questionText.trim();

  // Difficulty alignment check
  const diffCheck = validateDifficultyAlignment(questionText, config.difficulty);
  if (!diffCheck.valid) return null;

  const qType: QuestionType = raw.questionType === "true_false" ? "true_false" : "mcq";
  let options: string[] = Array.isArray(raw.options)
    ? raw.options
        .filter((o: unknown): o is string => typeof o === "string" && o.trim().length > 0)
        .map((o) => o.trim())
    : [];

  if (qType === "true_false") {
    options = ["True", "False"];
  } else {
    if (options.length < 3) return null;
    if (!hasUniqueOptions(options)) return null;
  }

  const normalizedCorrect = raw.correctAnswer.trim();
  const matchedOption = options.find((o) => o.toLowerCase() === normalizedCorrect.toLowerCase());
  if (!matchedOption) return null;

  const marks =
    typeof raw.marks === "number" && raw.marks > 0 && raw.marks <= 5
      ? Math.round(raw.marks)
      : config.difficulty === "Advanced"
        ? 2
        : 1;

  return {
    id: `${assessmentId}-q${index + 1}`,
    subject: config.subject.trim(),
    topic: (config.topic || config.subject).trim(),
    difficulty: config.difficulty,
    questionType: qType,
    questionText,
    options,
    correctAnswer: matchedOption,
    explanation:
      typeof raw.explanation === "string" && raw.explanation.trim()
        ? raw.explanation.trim()
        : `The correct answer is ${matchedOption}.`,
    marks,
    source: "gemini",
    isActive: true,
  };
}

const PER_MODEL_TIMEOUT_MS = 10_000;
const OVERALL_GEMINI_DEADLINE_MS = 20_000;
const MAX_GENERATION_ROUNDS = 3;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function generateWithGemini(
  aiInstance: GoogleGenAI,
  config: CreateAssessmentConfig,
  count: number,
  assessmentId: string,
  excludeHashes: Set<string>,
  excludeTexts: string[],
  avoidCuratedBank: boolean
): Promise<{ accepted: AssessmentQuestionFull[]; rejectedDuplicates: number }> {
  const topicLabel = (config.topic || config.subject).trim();
  const difficultyRubric = DIFFICULTY_RUBRICS[config.difficulty];

  const localHashes = new Set<string>(excludeHashes);
  const localTexts = [...excludeTexts];

  if (avoidCuratedBank) {
    for (const cq of CURATED_QUESTIONS) {
      localHashes.add(hashQuestionText(cq.questionText));
      localTexts.push(cq.questionText);
    }
  }

  const accepted: AssessmentQuestionFull[] = [];
  let rejectedDuplicates = 0;
  let globalIndex = 0;

  const modelsToTry = ["gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-3.5-flash"];
  const deadlineAt = Date.now() + OVERALL_GEMINI_DEADLINE_MS;
  let lastError: unknown = null;

  for (let round = 0; round < MAX_GENERATION_ROUNDS && accepted.length < count; round++) {
    const remainingNeeded = count - accepted.length;
    const requestCount = Math.min(remainingNeeded + (round === 0 ? 2 : 1), 30);
    const avoidList = localTexts.slice(-25).map((t, i) => `${i + 1}. ${t.slice(0, 140)}`).join("\n");

    const prompt = `Generate exactly ${requestCount} ORIGINAL, distinct assessment questions.
Subject: ${config.subject.trim()}
Topic: ${topicLabel}
Difficulty: ${config.difficulty}
Difficulty Rubric: ${difficultyRubric}
Assessment Type: ${config.assessmentType}
Question Types: Mostly 'mcq' (4 unique options) and optionally 1 'true_false' (options ["True", "False"]).
Strict Rules:
- Every question MUST match the ${config.difficulty} difficulty rubric and stay strictly on-topic for ${config.subject.trim()} / ${topicLabel}.
- Every MCQ MUST have 4 distinct, unambiguous options.
- correctAnswer MUST match one string in options verbatim.
- Include a concise, technically accurate explanation.
- Do NOT repeat, rephrase, or paraphrase ANY of the previously used questions below:
${avoidList || "(None yet)"}
- Return valid JSON matching the schema.`;

    let roundSucceeded = false;

    for (const modelName of modelsToTry) {
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 500) {
        lastError = new Error(`Gemini overall deadline (${OVERALL_GEMINI_DEADLINE_MS}ms) reached`);
        break;
      }

      const attemptTimeoutMs = Math.min(PER_MODEL_TIMEOUT_MS, remainingMs);
      try {
        const response = await withTimeout(
          aiInstance.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              responseSchema: GEMINI_ASSESSMENT_SCHEMA,
              temperature: Math.min(0.85, 0.55 + round * 0.15),
            },
          }),
          attemptTimeoutMs,
          `Model ${modelName}`
        );

        if (!response.text) continue;
        let parsed: any;
        try {
          parsed = JSON.parse(response.text);
        } catch (jsonErr) {
          lastError = jsonErr;
          console.warn(`[AssessmentEngine] Model ${modelName} returned invalid JSON; trying next.`);
          continue;
        }

        if (!Array.isArray(parsed?.questions)) continue;

        for (const rawQ of parsed.questions) {
          if (accepted.length >= count) break;
          const validated = validateGeminiQuestion(rawQ, globalIndex, config, assessmentId);
          if (!validated) continue;

          const dupCheck = isDuplicateQuestion(validated.questionText, localHashes, localTexts);
          if (dupCheck.duplicate) {
            rejectedDuplicates += 1;
            continue;
          }

          globalIndex += 1;
          accepted.push(validated);
          localHashes.add(hashQuestionText(validated.questionText));
          localTexts.push(validated.questionText);
        }

        roundSucceeded = true;
        break;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[AssessmentEngine] Model ${modelName} failed:`, msg);
        if (msg.includes("PERMISSION_DENIED") || msg.includes("API_KEY_INVALID") || msg.includes("403")) {
          throw err;
        }
      }
    }

    if (!roundSucceeded && accepted.length === 0) {
      throw lastError || new Error("Gemini failed to produce valid assessment questions.");
    }
    if (Date.now() >= deadlineAt) break;
  }

  return { accepted, rejectedDuplicates };
}

export async function createServerAssessment(
  config: CreateAssessmentConfig,
  aiInstance: GoogleGenAI | null
): Promise<AssessmentSession> {
  return withUserLock(config.userId, () => createServerAssessmentLocked(config, aiInstance));
}

async function createServerAssessmentLocked(
  config: CreateAssessmentConfig,
  aiInstance: GoogleGenAI | null
): Promise<AssessmentSession> {
  cleanupExpiredAssessments();

  const assessmentId = `asmt-${crypto.randomUUID()}`;
  const count = Math.min(Math.max(Number(config.questionCount) || 5, 1), 30);
  const difficulty: AssessmentDifficulty =
    config.difficulty === "Intermediate" || config.difficulty === "Advanced"
      ? config.difficulty
      : "Beginner";
  const safeConfig: CreateAssessmentConfig = {
    ...config,
    subject: (config.subject || "Python Fundamentals").trim(),
    topic: (config.topic || config.subject || "General").trim(),
    difficulty,
    questionCount: count,
  };

  const preferred: QuestionSource = config.preferredSource || "curated";
  const { hashes: seenHashes, texts: seenTexts } = buildSeenHistory(safeConfig);

  let questions: AssessmentQuestionFull[] = [];
  let actualSource: QuestionSource = preferred;

  if (preferred === "curated") {
    // STRICT CURATED MODE: never call Gemini, never fall back to other difficulties/subjects
    const selection = selectCuratedQuestions(safeConfig, count, seenHashes, seenTexts);
    if (selection.availableUnusedCount < count) {
      const topicInfo = isMixedTopic(safeConfig.topic) ? "" : ` / ${safeConfig.topic}`;
      const exhaustedHint =
        selection.previouslyUsedCount > 0
          ? ` You have already seen ${selection.previouslyUsedCount} of the ${selection.totalMatchingInBank} available curated question(s).`
          : "";
      throw new AssessmentEngineError(
        "INSUFFICIENT_CURATED_QUESTIONS",
        `Only ${selection.availableUnusedCount} unused curated ${difficulty} question(s) are available for ${safeConfig.subject}${topicInfo} (requested ${count}).${exhaustedHint} Please reduce the number of questions or switch the source to Gemini AI.`,
        422,
        {
          availableCount: selection.availableUnusedCount,
          requestedCount: count,
          totalInBank: selection.totalMatchingInBank,
          previouslyUsedCount: selection.previouslyUsedCount,
          subject: safeConfig.subject,
          topic: safeConfig.topic,
          difficulty,
        }
      );
    }
    questions = selection.questions;
    actualSource = "curated";
  } else if (preferred === "gemini") {
    // STRICT GEMINI MODE: never silently fall back to curated questions
    if (!aiInstance) {
      throw new AssessmentEngineError(
        "GEMINI_UNAVAILABLE",
        "Gemini AI is not configured for this server. Please configure GEMINI_API_KEY or switch the question source to Curated.",
        503,
        { requestedCount: count }
      );
    }

    try {
      const { accepted, rejectedDuplicates } = await generateWithGemini(
        aiInstance,
        safeConfig,
        count,
        assessmentId,
        seenHashes,
        seenTexts,
        true // avoid curated bank questions when user explicitly chose Gemini
      );
      if (accepted.length < count) {
        throw new AssessmentEngineError(
          "GEMINI_GENERATION_FAILED",
          `Gemini AI produced only ${accepted.length} unique validated ${difficulty} question(s) (requested ${count}; ${rejectedDuplicates} duplicate(s) rejected). Please retry or reduce the question count.`,
          422,
          {
            generatedCount: accepted.length,
            requestedCount: count,
            rejectedDuplicates,
          }
        );
      }
      questions = accepted;
      actualSource = "gemini";
    } catch (err) {
      if (err instanceof AssessmentEngineError) throw err;
      throw new AssessmentEngineError(
        "GEMINI_GENERATION_FAILED",
        `Gemini AI failed to generate unique ${difficulty} questions: ${err instanceof Error ? err.message : String(err)}`,
        503,
        { requestedCount: count }
      );
    }
  } else {
    // EXPLICIT MIXED MODE: combines Gemini + strictly filtered Curated (no cross-difficulty fallback)
    const targetAiCount = aiInstance ? Math.ceil(count * 0.7) : 0;
    const localHashes = new Set<string>(seenHashes);
    const localTexts = [...seenTexts];

    if (aiInstance && targetAiCount > 0) {
      try {
        const { accepted } = await generateWithGemini(
          aiInstance,
          safeConfig,
          targetAiCount,
          assessmentId,
          localHashes,
          localTexts,
          false
        );
        for (const q of accepted) {
          questions.push(q);
          localHashes.add(hashQuestionText(q.questionText));
          localTexts.push(q.questionText);
        }
      } catch (err) {
        console.warn(
          "[AssessmentEngine] Mixed mode Gemini portion failed; checking strictly filtered curated bank:",
          err instanceof Error ? err.message : err
        );
      }
    }

    const neededCurated = count - questions.length;
    if (neededCurated > 0) {
      const curated = selectCuratedQuestions(safeConfig, neededCurated, localHashes, localTexts);
      questions.push(...curated.questions);
    }

    if (questions.length < count) {
      throw new AssessmentEngineError(
        "INSUFFICIENT_CURATED_QUESTIONS",
        `Only ${questions.length} unique ${difficulty} question(s) could be assembled for ${safeConfig.subject} (requested ${count}). Please reduce the question count or try Gemini AI.`,
        422,
        { availableCount: questions.length, requestedCount: count, difficulty }
      );
    }

    const hasAi = questions.some((q) => q.source === "gemini");
    const hasCurated = questions.some((q) => q.source === "curated");
    actualSource = hasAi && hasCurated ? "mixed" : hasAi ? "gemini" : "curated";
  }

  if (questions.length === 0) {
    throw new AssessmentEngineError(
      "NO_MATCHING_QUESTIONS",
      "No eligible questions available for the selected subject, topic, and difficulty.",
      422
    );
  }

  // Track presented questions immediately to guard against concurrent duplicate requests
  recordInMemoryHistory(
    safeConfig.userId || null,
    assessmentId,
    safeConfig.subject,
    safeConfig.topic || safeConfig.subject,
    difficulty,
    questions
  );

  const totalMarks = questions.reduce((sum, q) => sum + q.marks, 0);
  const answerKey = new Map<string, AssessmentQuestionFull>(questions.map((q) => [q.id, q]));

  const session: AssessmentSession = {
    assessmentId,
    assessmentType: safeConfig.assessmentType,
    subject: safeConfig.subject,
    topic: safeConfig.topic || safeConfig.subject,
    difficulty,
    questionSource: actualSource,
    durationMinutes:
      safeConfig.assessmentType === "mock_test"
        ? Math.min(Math.max(Number(safeConfig.durationMinutes) || 15, 1), 180)
        : safeConfig.durationMinutes ?? null,
    totalMarks,
    questions: questions.map(toPublicQuestion),
    createdAt: new Date().toISOString(),
    serverManaged: true,
  };

  // Persist session & server-only answer key BEFORE returning session to client (fail-closed)
  const store = getAssessmentSessionStore();
  await store.save({
    session,
    answerKey,
    userId: safeConfig.userId || null,
    expiresAt: Date.now() + SESSION_TTL_MS,
    submitted: false,
    attemptId: null,
    submissionResult: null,
  });

  // Track presented questions immediately to guard against concurrent duplicate requests
  recordInMemoryHistory(
    safeConfig.userId || null,
    assessmentId,
    safeConfig.subject,
    safeConfig.topic || safeConfig.subject,
    difficulty,
    questions
  );

  return session;
}

export async function scoreServerAssessment(input: {
  assessmentId: string;
  attemptId: string;
  answers: Record<string, string>;
  timeTakenSeconds: number;
  authenticatedUserId?: string;
}): Promise<{ result?: AssessmentSubmissionResult; error?: string; statusCode?: number }> {
  cleanupExpiredAssessments();

  if (!input.assessmentId || !input.attemptId) {
    return { error: "assessmentId and attemptId are required.", statusCode: 400 };
  }

  const store = getAssessmentSessionStore();
  const claim = await store.claimSubmission(
    input.assessmentId,
    input.attemptId,
    input.authenticatedUserId ?? null
  );

  if (claim.status === "not_found") {
    return {
      error: "Assessment session not found or expired. Please start a new assessment.",
      statusCode: 404,
    };
  }
  if (claim.status === "expired") {
    return {
      error: "Assessment session has expired. Please start a new assessment.",
      statusCode: 410,
    };
  }
  if (claim.status === "unauthorized") {
    return {
      error: "You are not authorized to submit this assessment.",
      statusCode: claim.statusCode,
    };
  }
  if (claim.status === "already_submitted_same_attempt") {
    return { result: claim.result };
  }
  if (claim.status === "already_submitted_conflict") {
    return {
      error: "This assessment has already been submitted.",
      statusCode: 409,
    };
  }

  const { session, answerKey } = claim.record;
  const submitted = input.answers && typeof input.answers === "object" ? input.answers : {};

  let correctAnswers = 0;
  let incorrectAnswers = 0;
  let unansweredCount = 0;
  let score = 0;

  const review: QuestionReviewItem[] = session.questions.map((pubQ) => {
    const full = answerKey.get(pubQ.id)!;
    const rawSelected = submitted[pubQ.id];
    const selectedAnswer =
      typeof rawSelected === "string" && rawSelected.trim() ? rawSelected.trim() : null;

    if (!selectedAnswer) {
      unansweredCount += 1;
      return {
        questionId: full.id,
        questionText: full.questionText,
        questionType: full.questionType,
        options: full.options,
        selectedAnswer: null,
        correctAnswer: full.correctAnswer,
        isCorrect: false,
        marks: full.marks,
        earnedMarks: 0,
        explanation: full.explanation,
      };
    }

    const isCorrect = selectedAnswer.toLowerCase() === full.correctAnswer.trim().toLowerCase();
    if (isCorrect) {
      correctAnswers += 1;
      score += full.marks;
    } else {
      incorrectAnswers += 1;
    }

    return {
      questionId: full.id,
      questionText: full.questionText,
      questionType: full.questionType,
      options: full.options,
      selectedAnswer,
      correctAnswer: full.correctAnswer,
      isCorrect,
      marks: full.marks,
      earnedMarks: isCorrect ? full.marks : 0,
      explanation: full.explanation,
    };
  });

  const maxMarks = session.totalMarks || session.questions.length;
  const percentage = maxMarks > 0 ? Math.round((score / maxMarks) * 100) : 0;

  const result: AssessmentSubmissionResult = {
    attemptId: input.attemptId,
    assessmentId: session.assessmentId,
    assessmentType: session.assessmentType,
    subject: session.subject,
    topic: session.topic,
    difficulty: session.difficulty,
    questionSource: session.questionSource,
    totalQuestions: session.questions.length,
    correctAnswers,
    incorrectAnswers,
    unansweredCount,
    score,
    maxMarks,
    percentage,
    timeTakenSeconds: Math.max(0, Math.round(Number(input.timeTakenSeconds) || 0)),
    review,
    persisted: false,
    persistenceError: null,
    submittedAt: new Date().toISOString(),
  };

  await store.finalizeSubmission(session.assessmentId, input.attemptId, result);
  scoredAttemptCache.set(input.attemptId, result);
  return { result };
}
