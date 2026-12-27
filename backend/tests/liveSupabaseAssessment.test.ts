/**
 * Live Supabase PostgreSQL integration test for public.assessment_sessions.
 *
 * Requires SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY
 * to be configured locally in .env (server-side only).
 *
 * SAFETY:
 * - Never prints credentials or answer keys.
 * - Never modifies or deletes existing student data.
 * - Cleans up only the temporary test session IDs it creates.
 */
import assert from "node:assert/strict";
import dotenv from "dotenv";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { CURATED_QUESTIONS } from "../data/curatedQuestions.js";
import {
  getAssessmentSessionStore,
  setAssessmentSessionStore,
} from "../services/assessmentSessionStore.js";
import {
  createServerAssessment,
  scoreServerAssessment,
} from "../services/assessmentEngine.js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });

const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim();
const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

if (!supabaseUrl || !serviceRoleKey) {
  console.log(
    "SKIPPED: Live Supabase integration tests require SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in local .env."
  );
  process.exit(0);
}

const adminClient = createClient(new URL(supabaseUrl).origin, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const createdAssessmentIds: string[] = [];
let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS [LIVE DB]: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL [LIVE DB]: ${name}`);
    console.error(" ", err instanceof Error ? err.message : err);
  }
}

async function run() {
  try {
    setAssessmentSessionStore(null);
    const store = getAssessmentSessionStore();
    assert.equal(store.mode, "supabase", "Expected SupabaseAssessmentSessionStore");

    let activeId = "";
    let attemptId = `live-test-att-${Date.now()}`;
    let answers: Record<string, string> = {};

    await test("1. Create assessment persists row in public.assessment_sessions without leaking answer_key", async () => {
      const session = await createServerAssessment(
        {
          assessmentType: "topic_assessment",
          subject: "Python Fundamentals",
          topic: "Python Basics",
          difficulty: "Beginner",
          questionCount: 2,
          preferredSource: "curated",
        },
        null
      );
      activeId = session.assessmentId;
      createdAssessmentIds.push(activeId);

      for (const q of session.questions) {
        assert.equal("correctAnswer" in q, false);
        assert.equal("explanation" in q, false);
        const full = CURATED_QUESTIONS.find((c) => c.id === q.id)!;
        answers[q.id] = full.correctAnswer;
      }

      const persisted = await store.get(activeId);
      assert.ok(persisted, "Expected row in public.assessment_sessions");
      assert.equal(persisted.submitted, false);
    });

    await test("2. Restart recovery: fresh store instance retrieves & scores the persisted session", async () => {
      setAssessmentSessionStore(null);
      const freshStore = getAssessmentSessionStore();
      assert.equal(freshStore.mode, "supabase");

      const outcome = await scoreServerAssessment({
        assessmentId: activeId,
        attemptId,
        answers,
        timeTakenSeconds: 25,
      });
      assert.ok(outcome.result, outcome.error);
      assert.equal(outcome.result.percentage, 100);

      const persisted = await freshStore.get(activeId);
      assert.ok(persisted);
      assert.equal(persisted.submitted, true);
      assert.equal(persisted.attemptId, attemptId);
      assert.ok(persisted.submissionResult, "Expected submission_result persisted in Postgres");
    });

    await test("3. Idempotent retry with same attemptId returns persisted result", async () => {
      const retry = await scoreServerAssessment({
        assessmentId: activeId,
        attemptId,
        answers,
        timeTakenSeconds: 25,
      });
      assert.ok(retry.result);
      assert.equal(retry.result.attemptId, attemptId);
      assert.equal(retry.result.percentage, 100);
    });

    await test("4. Conflicting retry with different attemptId returns 409 Conflict", async () => {
      const conflict = await scoreServerAssessment({
        assessmentId: activeId,
        attemptId: `live-conflict-${Date.now()}`,
        answers,
        timeTakenSeconds: 25,
      });
      assert.equal(conflict.statusCode, 409);
    });

    await test("5. Expired session returns 410 Gone", async () => {
      const expSession = await createServerAssessment(
        {
          assessmentType: "topic_assessment",
          subject: "Python Fundamentals",
          topic: "Python Basics",
          difficulty: "Beginner",
          questionCount: 1,
          preferredSource: "curated",
        },
        null
      );
      createdAssessmentIds.push(expSession.assessmentId);

      await adminClient
        .from("assessment_sessions")
        .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
        .eq("assessment_id", expSession.assessmentId);

      const outcome = await scoreServerAssessment({
        assessmentId: expSession.assessmentId,
        attemptId: `live-exp-${Date.now()}`,
        answers: {},
        timeTakenSeconds: 5,
      });
      assert.equal(outcome.statusCode, 410);
    });

    console.log(`\nLive Supabase Summary: ${passed} passed, ${failed} failed`);
  } finally {
    if (createdAssessmentIds.length > 0) {
      await adminClient
        .from("assessment_sessions")
        .delete()
        .in("assessment_id", createdAssessmentIds);
    }
  }

  if (failed > 0) process.exit(1);
}

run();
