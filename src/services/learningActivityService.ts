import { supabase } from "../lib/supabase";

const RECENT_EVENT_CACHE = new Map<string, number>();
const IN_FLIGHT_KEYS = new Set<string>();
const DEDUPE_WINDOW_MS = 15_000;
const IS_DEV = import.meta.env.DEV;

export const ANALYTICS_UPDATED_EVENT = "lumina:analytics-updated";

export interface RecordResult {
  ok: boolean;
  skipped?: boolean;
  error?: string | null;
}

export interface QuizRecordResult extends RecordResult {
  primarySaved: boolean;
  primaryError: string | null;
  activitySaved: boolean;
  streakUpdated: boolean;
  secondaryErrors: string[];
}

export interface QuizAnswerSnapshot {
  questionId: string;
  questionText?: string;
  selectedAnswer: string | null;
  correctAnswer?: string;
  isCorrect: boolean;
}

export interface QuizAttemptPayload {
  topic: string;
  courseId?: string;
  skillLevel: string;
  score: number;
  totalQuestions: number;
  durationMinutes?: number;
  attemptId?: string;
  assessmentId?: string;
  assessmentType?: string;
  subject?: string;
  questionSource?: string;
  correctAnswers?: number;
  incorrectAnswers?: number;
  timeTakenSeconds?: number;
  answers?: QuizAnswerSnapshot[];
}

export interface GeneratedMaterialPayload {
  topic: string;
  courseId?: string;
  materialType: "notes" | "interview_prep" | "revision" | "quiz";
  title: string;
}

export interface CourseActivityPayload {
  courseId: string;
  courseName: string;
  platform?: string;
  activityType: "course_viewed" | "external_course_opened" | "learning_session_started";
}

export interface LearningSessionPayload {
  courseId: string;
  courseName: string;
  platform?: string;
  durationMinutes: number;
}

function logDev(message: string, details?: unknown): void {
  if (!IS_DEV) return;
  if (details !== undefined) {
    console.log(`[Analytics] ${message}`, details);
  } else {
    console.log(`[Analytics] ${message}`);
  }
}

function emitAnalyticsUpdated(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ANALYTICS_UPDATED_EVENT));
}

function isDuplicate(key: string): boolean {
  const last = RECENT_EVENT_CACHE.get(key);
  const now = Date.now();
  if (last && now - last < DEDUPE_WINDOW_MS) {
    return true;
  }
  RECENT_EVENT_CACHE.set(key, now);
  return false;
}

function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

async function getAuthenticatedUserId(): Promise<string | null> {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      logDev("Unable to read auth session:", error.message);
      return null;
    }
    return data.session?.user?.id ?? null;
  } catch (err) {
    logDev("Auth session check threw:", err);
    return null;
  }
}

/**
 * Updates student_streaks safely for a meaningful learning day.
 * Never counts passive logins or course views as streaks.
 */
async function updateStudentStreak(userId: string): Promise<{ ok: boolean; error: string | null }> {
  try {
    const todayKey = getLocalDateKey();
    const { data: existing, error: fetchErr } = await supabase
      .from("student_streaks")
      .select("current_streak, longest_streak, total_active_days, last_activity_date")
      .eq("user_id", userId)
      .maybeSingle();

    if (fetchErr) {
      logDev("student_streaks read failed:", fetchErr.message);
      return { ok: false, error: `student_streaks: ${fetchErr.message}` };
    }

    if (!existing) {
      const nowIso = new Date().toISOString();
      const { error: insErr } = await supabase.from("student_streaks").insert({
        user_id: userId,
        current_streak: 1,
        longest_streak: 1,
        total_active_days: 1,
        last_activity_date: todayKey,
        updated_at: nowIso,
      });
      if (insErr) {
        logDev("student_streaks insert failed:", insErr.message);
        return { ok: false, error: `student_streaks: ${insErr.message}` };
      }
      logDev("student_streaks initialized for today:", todayKey);
      return { ok: true, error: null };
    }

    const lastDateStr =
      typeof existing.last_activity_date === "string"
        ? existing.last_activity_date.slice(0, 10)
        : null;
    if (lastDateStr === todayKey) {
      logDev("student_streaks already counted for today:", todayKey);
      return { ok: true, error: null };
    }

    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayKey = getLocalDateKey(yesterday);

    const prevCurrent = Number(existing.current_streak) || 0;
    const prevLongest = Number(existing.longest_streak) || 0;
    const prevDays = Number(existing.total_active_days) || 0;

    const nextCurrent = lastDateStr === yesterdayKey ? prevCurrent + 1 : 1;
    const nextLongest = Math.max(prevLongest, nextCurrent);

    const nowIso = new Date().toISOString();
    const { error: updErr } = await supabase
      .from("student_streaks")
      .update({
        current_streak: nextCurrent,
        longest_streak: nextLongest,
        total_active_days: prevDays + 1,
        last_activity_date: todayKey,
        updated_at: nowIso,
      })
      .eq("user_id", userId);

    if (updErr) {
      logDev("student_streaks update failed:", updErr.message);
      return { ok: false, error: `student_streaks: ${updErr.message}` };
    }
    logDev("student_streaks updated:", { nextCurrent, nextLongest, todayKey });
    return { ok: true, error: null };
  } catch (err: any) {
    const msg = err?.message || "Unexpected student_streaks error.";
    logDev("Unexpected student_streaks error:", msg);
    return { ok: false, error: `student_streaks: ${msg}` };
  }
}

/**
 * Records a completed quiz/assessment attempt matching the live Supabase schema:
 * - quiz_attempts (primary): user_id, score, total_questions, answers (jsonb NOT NULL),
 *   percentage, topic, difficulty, attempt_id, assessment_id, assessment_type,
 *   subject, question_source, correct_answers, incorrect_answers, time_taken_seconds
 * - learning_activity (secondary): user_id, activity_date (date NOT NULL),
 *   activity_type, activity_count (int NOT NULL), study_minutes (int NOT NULL),
 *   duration_minutes, skill, topic
 * - student_streaks (secondary): user_id, current_streak, longest_streak,
 *   total_active_days, last_activity_date
 */
export async function recordQuizAttempt(payload: QuizAttemptPayload): Promise<QuizRecordResult> {
  logDev("recordQuizAttempt started:", {
    topic: payload.topic,
    assessmentId: payload.assessmentId ?? payload.courseId,
    attemptId: payload.attemptId,
    score: payload.score,
    totalQuestions: payload.totalQuestions,
  });

  if (payload.totalQuestions <= 0) {
    return {
      ok: false,
      skipped: true,
      primarySaved: false,
      primaryError: "Quiz has no questions.",
      activitySaved: false,
      streakUpdated: false,
      secondaryErrors: [],
      error: "Quiz has no questions.",
    };
  }

  const userId = await getAuthenticatedUserId();
  if (!userId) {
    logDev("recordQuizAttempt skipped: guest / unauthenticated user.");
    return {
      ok: false,
      skipped: true,
      primarySaved: false,
      primaryError: null,
      activitySaved: false,
      streakUpdated: false,
      secondaryErrors: [],
      error: null,
    };
  }

  logDev("Authenticated user confirmed for quiz recording.");

  const dedupeKey = payload.attemptId
    ? `quiz:${userId}:${payload.attemptId}`
    : `quiz:${userId}:${payload.courseId ?? payload.topic}:${payload.score}:${payload.totalQuestions}`;

  if (IN_FLIGHT_KEYS.has(dedupeKey) || isDuplicate(dedupeKey)) {
    logDev("recordQuizAttempt skipped: duplicate or in-flight submission.");
    return {
      ok: true,
      skipped: true,
      primarySaved: true,
      primaryError: null,
      activitySaved: false,
      streakUpdated: false,
      secondaryErrors: [],
      error: null,
    };
  }

  IN_FLIGHT_KEYS.add(dedupeKey);

  const safeTopic = payload.topic.trim() || "General Assessment";
  const correctAnswers = payload.correctAnswers ?? payload.score;
  const incorrectAnswers =
    payload.incorrectAnswers ?? Math.max(0, payload.totalQuestions - correctAnswers);
  const percentage = Math.round((correctAnswers / payload.totalQuestions) * 100);
  const safeStudyMinutes = Math.max(
    1,
    Math.round(
      payload.durationMinutes ??
        (payload.timeTakenSeconds !== undefined ? payload.timeTakenSeconds / 60 : 1)
    )
  );
  const todayKey = getLocalDateKey();

  let primarySaved = false;
  let primaryError: string | null = null;
  let activitySaved = false;
  let streakUpdated = false;
  const secondaryErrors: string[] = [];

  try {
    const nowIso = new Date().toISOString();

    // Application-level duplicate check for attempt_id (does not assume DB UNIQUE constraint)
    if (payload.attemptId) {
      const { data: existingAttempt } = await supabase
        .from("quiz_attempts")
        .select("id")
        .eq("user_id", userId)
        .eq("attempt_id", payload.attemptId)
        .limit(1)
        .maybeSingle();
      if (existingAttempt?.id) {
        logDev("quiz_attempts duplicate attempt_id already exists; skipping insert.");
        emitAnalyticsUpdated();
        return {
          ok: true,
          skipped: true,
          primarySaved: true,
          primaryError: null,
          activitySaved: true,
          streakUpdated: true,
          secondaryErrors: [],
          error: null,
        };
      }
    }

    // 1. Primary record: quiz_attempts (satisfies all NOT NULL constraints)
    const quizRow: Record<string, unknown> = {
      user_id: userId,
      course_id: payload.courseId ?? null,
      score: payload.score,
      total_questions: payload.totalQuestions,
      answers: Array.isArray(payload.answers) ? payload.answers : [],
      completed_at: nowIso,
      created_at: nowIso,
      percentage,
      topic: safeTopic,
      difficulty: payload.skillLevel,
      attempt_id: payload.attemptId ?? null,
      assessment_id: payload.assessmentId ?? payload.courseId ?? null,
      assessment_type: payload.assessmentType ?? "course_quiz",
      subject: payload.subject ?? safeTopic,
      question_source: payload.questionSource ?? "gemini",
      correct_answers: correctAnswers,
      incorrect_answers: incorrectAnswers,
      time_taken_seconds: payload.timeTakenSeconds ?? safeStudyMinutes * 60,
    };

    const { error: quizError } = await supabase.from("quiz_attempts").insert(quizRow);
    if (quizError) {
      // Unique constraint violation means this attemptId was already saved in Postgres
      if (quizError.code === "23505") {
        primarySaved = true;
        logDev("quiz_attempts duplicate prevented by database UNIQUE constraint.");
        emitAnalyticsUpdated();
      } else {
        primaryError = `quiz_attempts: ${quizError.message}${quizError.code ? ` (${quizError.code})` : ""}`;
        console.error("[Analytics] Primary quiz attempt insert failed:", primaryError);
        RECENT_EVENT_CACHE.delete(dedupeKey);
      }
    } else {
      primarySaved = true;
      logDev("quiz_attempts record inserted successfully:", { percentage, topic: safeTopic });
      emitAnalyticsUpdated();
    }

    // 2. Secondary record: learning_activity (includes all NOT NULL columns)
    const activityRow: Record<string, unknown> = {
      user_id: userId,
      activity_date: todayKey,
      activity_type: "quiz_completed",
      activity_count: 1,
      study_minutes: safeStudyMinutes,
      created_at: nowIso,
      updated_at: nowIso,
      duration_minutes: safeStudyMinutes,
      topic: safeTopic,
      skill: payload.subject ?? safeTopic,
    };

    const { error: actError } = await supabase.from("learning_activity").insert(activityRow);
    if (actError) {
      const msg = `learning_activity: ${actError.message}${actError.code ? ` (${actError.code})` : ""}`;
      console.error("[Analytics] Secondary learning_activity insert failed:", msg);
      secondaryErrors.push(msg);
    } else {
      activitySaved = true;
      logDev("learning_activity quiz_completed inserted successfully.");
    }

    // 3. Secondary record: student_streaks
    const streakOutcome = await updateStudentStreak(userId);
    streakUpdated = streakOutcome.ok;
    if (!streakOutcome.ok && streakOutcome.error) {
      secondaryErrors.push(streakOutcome.error);
    }

    if (primarySaved && (activitySaved || streakUpdated)) {
      emitAnalyticsUpdated();
    }

    return {
      ok: primarySaved,
      primarySaved,
      primaryError,
      activitySaved,
      streakUpdated,
      secondaryErrors,
      error: primaryError ?? (secondaryErrors.length > 0 ? secondaryErrors.join(" | ") : null),
    };
  } catch (err: any) {
    const msg = err?.message || "Unexpected error while saving quiz attempt.";
    console.error("[Analytics] recordQuizAttempt exception:", msg);
    if (!primarySaved) {
      RECENT_EVENT_CACHE.delete(dedupeKey);
    }
    return {
      ok: primarySaved,
      primarySaved,
      primaryError: primarySaved ? null : msg,
      activitySaved,
      streakUpdated,
      secondaryErrors: primarySaved ? [...secondaryErrors, msg] : secondaryErrors,
      error: msg,
    };
  } finally {
    IN_FLIGHT_KEYS.delete(dedupeKey);
  }
}

/**
 * Records generation of study material (notes / interview prep / revision).
 * Does NOT mark a skill as mastered or increment course completion.
 */
export async function recordGeneratedMaterial(
  payload: GeneratedMaterialPayload
): Promise<RecordResult> {
  const userId = await getAuthenticatedUserId();
  if (!userId) return { ok: false, skipped: true, error: null };

  const dedupeKey = `mat:${userId}:${payload.materialType}:${payload.courseId ?? payload.topic}`;
  if (isDuplicate(dedupeKey)) return { ok: true, skipped: true, error: null };

  try {
    const { error: matError } = await supabase.from("generated_materials").insert({
      user_id: userId,
      material_type: payload.materialType,
      title: payload.title.trim(),
      topic: payload.topic.trim(),
    });

    if (matError) {
      console.error("[Analytics] generated_materials insert failed:", matError.message);
      return { ok: false, error: matError.message };
    }

    logDev("generated_materials inserted:", { type: payload.materialType, title: payload.title });
    emitAnalyticsUpdated();
    return { ok: true, error: null };
  } catch (err: any) {
    console.error("[Analytics] recordGeneratedMaterial exception:", err?.message || err);
    return { ok: false, error: err?.message || "Unexpected error." };
  }
}

/**
 * Records course view / external course visit for activity history ONLY.
 * Explicitly does NOT increment streak or mark course completion.
 */
export async function recordCourseActivity(payload: CourseActivityPayload): Promise<RecordResult> {
  const userId = await getAuthenticatedUserId();
  if (!userId) return { ok: false, skipped: true, error: null };

  const dedupeKey = `course:${userId}:${payload.activityType}:${payload.courseId}`;
  if (isDuplicate(dedupeKey)) return { ok: true, skipped: true, error: null };

  try {
    const nowIso = new Date().toISOString();
    const { error } = await supabase.from("learning_activity").insert({
      user_id: userId,
      activity_date: getLocalDateKey(),
      activity_type: payload.activityType,
      activity_count: 1,
      study_minutes: 0,
      created_at: nowIso,
      updated_at: nowIso,
      duration_minutes: 0,
      topic: payload.courseName.trim(),
      skill: payload.courseName.trim(),
    });

    if (error) {
      logDev(`${payload.activityType} insert failed:`, error.message);
      return { ok: false, error: error.message };
    }

    logDev(`${payload.activityType} recorded:`, payload.courseName);
    emitAnalyticsUpdated();
    return { ok: true, error: null };
  } catch (err: any) {
    logDev("recordCourseActivity exception:", err?.message || err);
    return { ok: false, error: err?.message || "Unexpected error." };
  }
}

/**
 * Records a completed timed learning session.
 * Caps unrealistic durations (> 480 min) and skips < 1 min sessions from streaks.
 */
export async function recordLearningSession(payload: LearningSessionPayload): Promise<RecordResult> {
  const userId = await getAuthenticatedUserId();
  if (!userId) return { ok: false, skipped: true, error: null };

  const safeMinutes = Math.min(480, Math.max(0, Math.round(payload.durationMinutes)));
  if (safeMinutes <= 0) {
    return { ok: false, skipped: true, error: "Session too short to record (< 1 minute)." };
  }

  try {
    const nowIso = new Date().toISOString();
    const { error } = await supabase.from("learning_activity").insert({
      user_id: userId,
      activity_date: getLocalDateKey(),
      activity_type: "learning_session_completed",
      activity_count: 1,
      study_minutes: safeMinutes,
      created_at: nowIso,
      updated_at: nowIso,
      duration_minutes: safeMinutes,
      topic: payload.courseName.trim(),
      skill: payload.courseName.trim(),
    });

    if (error) {
      console.error("[Analytics] learning_session_completed insert failed:", error.message);
      return { ok: false, error: error.message };
    }

    await updateStudentStreak(userId);
    logDev("learning_session_completed recorded:", { course: payload.courseName, safeMinutes });
    emitAnalyticsUpdated();
    return { ok: true, error: null };
  } catch (err: any) {
    console.error("[Analytics] recordLearningSession exception:", err?.message || err);
    return { ok: false, error: err?.message || "Unexpected error." };
  }
}
