import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type {
  AssessmentQuestionFull,
  AssessmentSession,
  AssessmentSubmissionResult,
} from "../../src/types/assessment.js";

export interface StoredAssessmentRecord {
  session: AssessmentSession;
  answerKey: Map<string, AssessmentQuestionFull>;
  userId: string | null;
  expiresAt: number; // epoch ms
  submitted: boolean;
  attemptId: string | null;
  submissionResult: AssessmentSubmissionResult | null;
}

export type ClaimSubmissionOutcome =
  | { status: "claimed"; record: StoredAssessmentRecord }
  | { status: "already_submitted_same_attempt"; result: AssessmentSubmissionResult }
  | { status: "already_submitted_conflict" }
  | { status: "not_found" }
  | { status: "expired" }
  | { status: "unauthorized"; statusCode: 401 | 403 };

export interface AssessmentSessionStore {
  readonly mode: "supabase" | "memory" | "custom";
  save(record: StoredAssessmentRecord): Promise<void>;
  get(assessmentId: string): Promise<StoredAssessmentRecord | null>;
  claimSubmission(
    assessmentId: string,
    attemptId: string,
    authenticatedUserId: string | null
  ): Promise<ClaimSubmissionOutcome>;
  finalizeSubmission(
    assessmentId: string,
    attemptId: string,
    result: AssessmentSubmissionResult
  ): Promise<void>;
  deleteExpired(): Promise<void>;
  clear?(): void;
}

function serializeAnswerKey(map: Map<string, AssessmentQuestionFull>): Record<string, AssessmentQuestionFull> {
  const obj: Record<string, AssessmentQuestionFull> = {};
  for (const [k, v] of map.entries()) {
    obj[k] = v;
  }
  return obj;
}

function deserializeAnswerKey(raw: unknown): Map<string, AssessmentQuestionFull> {
  const map = new Map<string, AssessmentQuestionFull>();
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, AssessmentQuestionFull>)) {
      if (v && typeof v === "object") {
        map.set(k, v);
      }
    }
  }
  return map;
}

function checkOwnership(recordUserId: string | null, authenticatedUserId: string | null): 401 | 403 | null {
  if (!recordUserId) return null; // Guest session
  if (!authenticatedUserId) return 401;
  if (authenticatedUserId !== recordUserId) return 403;
  return null;
}

/**
 * In-memory store for local development (when SUPABASE_SERVICE_ROLE_KEY is unset)
 * and isolated unit tests. NOT safe for multi-instance production deployments.
 */
export class InMemoryAssessmentSessionStore implements AssessmentSessionStore {
  readonly mode: "memory" | "custom";
  private readonly records = new Map<string, StoredAssessmentRecord>();

  constructor(mode: "memory" | "custom" = "memory") {
    this.mode = mode;
  }

  async save(record: StoredAssessmentRecord): Promise<void> {
    this.records.set(record.session.assessmentId, {
      ...record,
      answerKey: new Map(record.answerKey),
    });
  }

  async get(assessmentId: string): Promise<StoredAssessmentRecord | null> {
    const found = this.records.get(assessmentId);
    return found ? { ...found, answerKey: new Map(found.answerKey) } : null;
  }

  async claimSubmission(
    assessmentId: string,
    attemptId: string,
    authenticatedUserId: string | null
  ): Promise<ClaimSubmissionOutcome> {
    const record = this.records.get(assessmentId);
    if (!record) return { status: "not_found" };

    const authError = checkOwnership(record.userId, authenticatedUserId);
    if (authError) return { status: "unauthorized", statusCode: authError };

    if (record.expiresAt < Date.now()) {
      return { status: "expired" };
    }

    if (record.submitted) {
      if (record.attemptId === attemptId) {
        if (record.submissionResult) {
          return { status: "already_submitted_same_attempt", result: record.submissionResult };
        }
        // Recovery: same attemptId crashed/failed after claim before finalizeSubmission()
        return { status: "claimed", record: { ...record, answerKey: new Map(record.answerKey) } };
      }
      return { status: "already_submitted_conflict" };
    }

    // Single-threaded atomic claim
    record.submitted = true;
    record.attemptId = attemptId;
    return { status: "claimed", record: { ...record, answerKey: new Map(record.answerKey) } };
  }

  async finalizeSubmission(
    assessmentId: string,
    attemptId: string,
    result: AssessmentSubmissionResult
  ): Promise<void> {
    const record = this.records.get(assessmentId);
    if (record && record.attemptId === attemptId) {
      record.submissionResult = result;
    }
  }

  async deleteExpired(): Promise<void> {
    const now = Date.now();
    for (const [id, rec] of this.records.entries()) {
      if (rec.expiresAt < now) {
        this.records.delete(id);
      }
    }
  }

  clear(): void {
    this.records.clear();
  }
}

/**
 * Persistent server-only Supabase store for public.assessment_sessions.
 * Uses SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (never exposed to browsers).
 * Uses atomic conditional UPDATE on `submitted = false` so concurrent requests
 * across multiple Render instances cannot double-score the same session.
 */
export class SupabaseAssessmentSessionStore implements AssessmentSessionStore {
  readonly mode = "supabase" as const;
  private readonly client: SupabaseClient;

  constructor(supabaseUrl: string, serviceRoleKey: string) {
    this.client = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }

  private rowToRecord(row: any): StoredAssessmentRecord {
    return {
      session: row.session_payload as AssessmentSession,
      answerKey: deserializeAnswerKey(row.answer_key),
      userId: row.user_id ?? null,
      expiresAt: new Date(row.expires_at).getTime(),
      submitted: Boolean(row.submitted),
      attemptId: row.attempt_id ?? null,
      submissionResult: (row.submission_result as AssessmentSubmissionResult) ?? null,
    };
  }

  async save(record: StoredAssessmentRecord): Promise<void> {
    const { error } = await this.client.from("assessment_sessions").insert({
      assessment_id: record.session.assessmentId,
      user_id: record.userId,
      subject: record.session.subject,
      topic: record.session.topic,
      difficulty: record.session.difficulty,
      question_source: record.session.questionSource,
      session_payload: record.session,
      answer_key: serializeAnswerKey(record.answerKey),
      submitted: false,
      attempt_id: null,
      submission_result: null,
      expires_at: new Date(record.expiresAt).toISOString(),
    });

    if (error) {
      throw new Error(`Failed to persist assessment session: ${error.message}`);
    }
  }

  async get(assessmentId: string): Promise<StoredAssessmentRecord | null> {
    const { data, error } = await this.client
      .from("assessment_sessions")
      .select("*")
      .eq("assessment_id", assessmentId)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to retrieve assessment session: ${error.message}`);
    }

    return data ? this.rowToRecord(data) : null;
  }

  async claimSubmission(
    assessmentId: string,
    attemptId: string,
    authenticatedUserId: string | null
  ): Promise<ClaimSubmissionOutcome> {
    const existing = await this.get(assessmentId);
    if (!existing) return { status: "not_found" };

    const authError = checkOwnership(existing.userId, authenticatedUserId);
    if (authError) return { status: "unauthorized", statusCode: authError };

    if (existing.expiresAt < Date.now()) {
      return { status: "expired" };
    }

    if (existing.submitted) {
      if (existing.attemptId === attemptId) {
        if (existing.submissionResult) {
          return { status: "already_submitted_same_attempt", result: existing.submissionResult };
        }
        // Recovery: same attemptId was claimed but crashed/failed before finalizeSubmission()
        return { status: "claimed", record: existing };
      }
      return { status: "already_submitted_conflict" };
    }

    // Atomic conditional UPDATE: only ONE instance/request can flip submitted false -> true
    const { data: claimedRow, error: claimError } = await this.client
      .from("assessment_sessions")
      .update({
        submitted: true,
        attempt_id: attemptId,
      })
      .eq("assessment_id", assessmentId)
      .eq("submitted", false)
      .gt("expires_at", new Date().toISOString())
      .select("*")
      .maybeSingle();

    if (claimError) {
      throw new Error(`Failed to claim assessment submission: ${claimError.message}`);
    }

    if (claimedRow) {
      return { status: "claimed", record: this.rowToRecord(claimedRow) };
    }

    // Another instance/request won the race — re-read final state
    const latest = await this.get(assessmentId);
    if (!latest) return { status: "not_found" };
    if (latest.expiresAt < Date.now()) return { status: "expired" };
    if (latest.submitted && latest.attemptId === attemptId) {
      if (latest.submissionResult) {
        return { status: "already_submitted_same_attempt", result: latest.submissionResult };
      }
      return { status: "claimed", record: latest };
    }
    return { status: "already_submitted_conflict" };
  }

  async finalizeSubmission(
    assessmentId: string,
    attemptId: string,
    result: AssessmentSubmissionResult
  ): Promise<void> {
    const { error } = await this.client
      .from("assessment_sessions")
      .update({ submission_result: result })
      .eq("assessment_id", assessmentId)
      .eq("attempt_id", attemptId);

    if (error) {
      throw new Error(`Failed to finalize assessment submission: ${error.message}`);
    }
  }

  async deleteExpired(): Promise<void> {
    await this.client
      .from("assessment_sessions")
      .delete()
      .lt("expires_at", new Date().toISOString());
  }
}

let activeStore: AssessmentSessionStore | null = null;

export function getAssessmentSessionStore(): AssessmentSessionStore {
  if (activeStore) return activeStore;

  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

  if (url && serviceRoleKey) {
    activeStore = new SupabaseAssessmentSessionStore(new URL(url).origin, serviceRoleKey);
    console.log("[AssessmentSessionStore] Using persistent Supabase backend store.");
  } else {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "Fatal configuration error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when NODE_ENV=production. Refusing to fall back to in-memory assessment session storage."
      );
    }
    activeStore = new InMemoryAssessmentSessionStore("memory");
  }

  return activeStore;
}

export function setAssessmentSessionStore(store: AssessmentSessionStore | null): void {
  activeStore = store;
}
