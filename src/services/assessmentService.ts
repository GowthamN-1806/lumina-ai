import axios from "axios";
import { supabase } from "../lib/supabase";
import { getAuthHeaders, resolveApiUrl } from "./api";
import { recordQuizAttempt } from "./learningActivityService";
import {
  attachAttemptIdToHistory,
  fetchUserQuestionHistory,
  getCurrentUserId,
  recordPresentedQuestions,
} from "./questionHistoryService";
import type {
  AssessmentHistoryItem,
  AssessmentSession,
  AssessmentSubmissionResult,
  AssessmentSummary,
  CreateAssessmentConfig,
} from "../types/assessment";

const submittedAttemptIds = new Set<string>();
const cachedAttemptResults = new Map<string, AssessmentSubmissionResult>();

const IS_DEV = import.meta.env.DEV;

function devLog(msg: string, meta?: unknown): void {
  if (!IS_DEV) return;
  if (meta !== undefined) {
    console.log(`[AssessmentService] ${msg}`, meta);
  } else {
    console.log(`[AssessmentService] ${msg}`);
  }
}

export function generateAttemptId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `att-${crypto.randomUUID()}`;
  }
  return `att-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function createAssessment(
  config: CreateAssessmentConfig
): Promise<AssessmentSession> {
  const userId = config.userId ?? (await getCurrentUserId()) ?? undefined;
  let excludeHashes = config.excludeQuestionHashes ?? [];
  let excludeTexts = config.excludeQuestionTexts ?? [];

  if (userId && excludeHashes.length === 0 && excludeTexts.length === 0) {
    const history = await fetchUserQuestionHistory(userId, config.subject);
    if (history.error) {
      throw new Error(
        `Could not load your previous question history from Supabase, so the assessment was paused to prevent duplicate questions. (${history.error})`
      );
    }
    excludeHashes = history.hashes;
    excludeTexts = history.texts;
  }

  const requestPayload: CreateAssessmentConfig = {
    ...config,
    userId,
    excludeQuestionHashes: excludeHashes,
    excludeQuestionTexts: excludeTexts,
  };

  devLog("Creating assessment:", {
    type: config.assessmentType,
    subject: config.subject,
    topic: config.topic,
    difficulty: config.difficulty,
    count: config.questionCount,
    source: config.preferredSource,
    excludedHistoryCount: excludeHashes.length,
  });

  const response = await axios.post<AssessmentSession>(
    resolveApiUrl("/api/assessments/create"),
    requestPayload,
    {
      headers: await getAuthHeaders(),
      timeout: 30000,
    }
  );

  devLog("Questions loaded:", {
    assessmentId: response.data.assessmentId,
    count: response.data.questions.length,
    source: response.data.questionSource,
  });

  // Fail-closed: authenticated students MUST have presented questions persisted
  // before the assessment is issued, preventing silent repeats across sessions.
  if (userId) {
    const persistResult = await recordPresentedQuestions(userId, response.data);
    if (!persistResult.ok) {
      throw new Error(
        `Assessment questions were generated, but saving them to Supabase question history failed, so the assessment was not issued to prevent duplicates. (${persistResult.error})`
      );
    }
  }

  return response.data;
}

export async function submitAssessment(params: {
  attemptId: string;
  session: AssessmentSession;
  answers: Record<string, string>;
  timeTakenSeconds: number;
}): Promise<AssessmentSubmissionResult> {
  const { attemptId, session, answers, timeTakenSeconds } = params;

  // Idempotency: prevent duplicate submissions
  if (submittedAttemptIds.has(attemptId) && cachedAttemptResults.has(attemptId)) {
    devLog("Returning cached submission result (duplicate prevented):", attemptId);
    return cachedAttemptResults.get(attemptId)!;
  }

  devLog("Submitting answers for authoritative scoring:", {
    assessmentId: session.assessmentId,
    attemptId,
    answered: Object.keys(answers).length,
  });

  const response = await axios.post<AssessmentSubmissionResult>(
    resolveApiUrl("/api/assessments/submit"),
    {
      assessmentId: session.assessmentId,
      attemptId,
      answers,
      timeTakenSeconds,
    },
    {
      headers: await getAuthHeaders(),
      timeout: 30000,
    }
  );

  const scored = response.data;
  devLog("Score calculated:", {
    score: scored.score,
    maxMarks: scored.maxMarks,
    percentage: scored.percentage,
  });

  // Persist to Supabase using the verified authenticated session inside recordQuizAttempt()
  const persistOutcome = await recordQuizAttempt({
    topic: scored.topic || scored.subject,
    courseId: scored.assessmentId,
    skillLevel: scored.difficulty,
    score: scored.correctAnswers,
    totalQuestions: scored.totalQuestions,
    durationMinutes: Math.max(1, Math.round(scored.timeTakenSeconds / 60)),
    attemptId: scored.attemptId,
    assessmentId: scored.assessmentId,
    assessmentType: scored.assessmentType,
    subject: scored.subject,
    questionSource: scored.questionSource,
    correctAnswers: scored.correctAnswers,
    incorrectAnswers: scored.incorrectAnswers,
    timeTakenSeconds: scored.timeTakenSeconds,
    answers: scored.review.map((item) => ({
      questionId: item.questionId,
      questionText: item.questionText,
      selectedAnswer: item.selectedAnswer,
      correctAnswer: item.correctAnswer,
      isCorrect: item.isCorrect,
    })),
  });

  const finalResult: AssessmentSubmissionResult = {
    ...scored,
    persisted: Boolean(persistOutcome.primarySaved && !persistOutcome.skipped),
    persistenceError: persistOutcome.primaryError ?? null,
    persistenceWarnings: persistOutcome.secondaryErrors,
  };

  if (finalResult.persisted || persistOutcome.skipped) {
    submittedAttemptIds.add(attemptId);
    cachedAttemptResults.set(attemptId, finalResult);
    const uid = await getCurrentUserId();
    if (uid) {
      void attachAttemptIdToHistory(uid, session.assessmentId, attemptId);
    }
  }

  return finalResult;
}

export async function getAssessmentHistory(): Promise<{
  items: AssessmentHistoryItem[];
  error: string | null;
}> {
  try {
    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr || !sessionData.session?.user?.id) {
      return { items: [], error: null };
    }

    const userId = sessionData.session.user.id;
    const { data, error } = await supabase
      .from("quiz_attempts")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      console.error("[AssessmentService] Failed to fetch assessment history:", error.message);
      return { items: [], error: error.message };
    }

    const items: AssessmentHistoryItem[] = (data || []).map((raw, idx) => {
      const row = raw as Record<string, unknown>;
      const score = typeof row.score === "number" ? row.score : Number(row.score);
      const total = typeof row.total_questions === "number" ? row.total_questions : Number(row.total_questions);
      const pct =
        typeof row.percentage === "number"
          ? row.percentage
          : Number.isFinite(score) && Number.isFinite(total) && total > 0
            ? Math.round((score / total) * 100)
            : null;
      return {
        id: String(row.id ?? idx),
        topic: typeof row.topic === "string" && row.topic.trim() ? row.topic : "Assessment",
        difficulty: typeof row.difficulty === "string" ? row.difficulty : null,
        score: Number.isFinite(score) ? score : null,
        totalQuestions: Number.isFinite(total) ? total : null,
        percentage: pct,
        createdAt: typeof row.created_at === "string" ? row.created_at : null,
      };
    });

    devLog("Retrieved assessment history count:", items.length);
    return { items, error: null };
  } catch (err: any) {
    const msg = err?.message || "Failed to retrieve assessment history.";
    return { items: [], error: msg };
  }
}

export function summarizeAssessments(items: AssessmentHistoryItem[]): AssessmentSummary {
  const scored = items.filter((i): i is AssessmentHistoryItem & { percentage: number } => i.percentage !== null);
  const topics = new Set(items.map((i) => i.topic.toLowerCase()));
  return {
    totalAttempts: items.length,
    averagePercentage:
      scored.length > 0
        ? Math.round(scored.reduce((sum, i) => sum + i.percentage, 0) / scored.length)
        : null,
    bestPercentage: scored.length > 0 ? Math.max(...scored.map((i) => i.percentage)) : null,
    topicsAssessed: topics.size,
  };
}
