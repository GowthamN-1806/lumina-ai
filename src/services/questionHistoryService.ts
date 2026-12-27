import { supabase } from "../lib/supabase";
import type { AssessmentSession } from "../types/assessment";

export interface StoredQuestionExclusion {
  hashes: string[];
  texts: string[];
  error: string | null;
}

function normalizeQuestionTextClient(text: string): string {
  return text
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, (block) => ` ${block.replace(/```/g, " ")} `)
    .replace(/[`'".,?!;:()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const bytes = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv-${(h >>> 0).toString(16).padStart(8, "0")}`;
}

export async function getCurrentUserId(): Promise<string | null> {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) return null;
    return data.session?.user?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Fetches previously presented question hashes and recent texts for the
 * authenticated student from Supabase student_question_history (RLS-scoped).
 * Never silently swallows database errors.
 */
export async function fetchUserQuestionHistory(
  userId: string,
  subject?: string
): Promise<StoredQuestionExclusion> {
  try {
    let query = supabase
      .from("student_question_history")
      .select("question_hash, question_text")
      .eq("user_id", userId)
      .order("used_at", { ascending: false })
      .limit(300);

    if (subject && subject.trim()) {
      query = query.eq("subject", subject.trim());
    }

    const { data, error } = await query;
    if (error) {
      return {
        hashes: [],
        texts: [],
        error: `student_question_history read failed: ${error.message}${error.code ? ` (${error.code})` : ""}`,
      };
    }

    if (!Array.isArray(data)) {
      return { hashes: [], texts: [], error: null };
    }

    const hashes: string[] = [];
    const texts: string[] = [];
    for (const row of data) {
      if (typeof row.question_hash === "string" && row.question_hash) {
        hashes.push(row.question_hash);
      }
      if (typeof row.question_text === "string" && row.question_text && texts.length < 120) {
        texts.push(row.question_text);
      }
    }

    return { hashes, texts, error: null };
  } catch (err: any) {
    return {
      hashes: [],
      texts: [],
      error: err?.message || "Unexpected error while loading question history.",
    };
  }
}

/**
 * Persists presented assessment questions for duplicate prevention.
 * NEVER stores correct_answer or explanation.
 */
export async function recordPresentedQuestions(
  userId: string,
  session: AssessmentSession
): Promise<{ ok: boolean; error: string | null }> {
  try {
    const usedAt = new Date().toISOString();
    const rows = await Promise.all(
      session.questions.map(async (q) => ({
        user_id: userId,
        assessment_id: session.assessmentId,
        attempt_id: null,
        subject: session.subject,
        topic: q.topic || session.topic,
        difficulty: q.difficulty,
        question_source: session.questionSource,
        question_id: q.id,
        question_text: q.questionText,
        question_hash: await sha256Hex(normalizeQuestionTextClient(q.questionText)),
        used_at: usedAt,
      }))
    );

    const { error } = await supabase
      .from("student_question_history")
      .upsert(rows, {
        onConflict: "user_id,assessment_id,question_hash",
        ignoreDuplicates: true,
      });

    if (error) {
      return {
        ok: false,
        error: `student_question_history write failed: ${error.message}${error.code ? ` (${error.code})` : ""}`,
      };
    }

    return { ok: true, error: null };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Failed to record question history." };
  }
}

/**
 * Links an attempt_id to the previously recorded question history rows once submitted.
 */
export async function attachAttemptIdToHistory(
  userId: string,
  assessmentId: string,
  attemptId: string
): Promise<void> {
  try {
    await supabase
      .from("student_question_history")
      .update({ attempt_id: attemptId })
      .eq("user_id", userId)
      .eq("assessment_id", assessmentId);
  } catch {
    // Non-blocking secondary link
  }
}
