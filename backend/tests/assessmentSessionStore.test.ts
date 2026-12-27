import assert from "node:assert/strict";
import { CURATED_QUESTIONS } from "../data/curatedQuestions.js";
import {
  getAssessmentSessionStore,
  InMemoryAssessmentSessionStore,
  setAssessmentSessionStore,
  type AssessmentSessionStore,
} from "../services/assessmentSessionStore.js";
import {
  createServerAssessment,
  scoreServerAssessment,
} from "../services/assessmentEngine.js";

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  setAssessmentSessionStore(new InMemoryAssessmentSessionStore("custom"));
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(" ", err instanceof Error ? err.message : err);
  } finally {
    setAssessmentSessionStore(null);
  }
}

async function run() {
  await test("1. Create & retrieve persistent session without exposing answer keys", async () => {
    const sharedStore = new InMemoryAssessmentSessionStore("custom");
    setAssessmentSessionStore(sharedStore);

    const session = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 2,
        preferredSource: "curated",
        userId: "student-p1",
      },
      null
    );

    for (const q of session.questions) {
      assert.equal("correctAnswer" in q, false);
      assert.equal("explanation" in q, false);
    }

    const stored = await sharedStore.get(session.assessmentId);
    assert.ok(stored);
    assert.equal(stored.userId, "student-p1");
    assert.equal(stored.answerKey.size, 2);
  });

  await test("2. Assessment created on instance A can be submitted on instance B after restart", async () => {
    const sharedDb = new InMemoryAssessmentSessionStore("custom");
    setAssessmentSessionStore(sharedDb);

    const session = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 2,
        preferredSource: "curated",
        userId: "student-multi",
      },
      null
    );

    // Simulate switching to a fresh backend instance (same persistent DB store)
    setAssessmentSessionStore(sharedDb);

    const answers: Record<string, string> = {};
    for (const q of session.questions) {
      const full = CURATED_QUESTIONS.find((c) => c.id === q.id)!;
      answers[q.id] = full.correctAnswer;
    }

    const outcome = await scoreServerAssessment({
      assessmentId: session.assessmentId,
      attemptId: "att-inst-b-1",
      answers,
      timeTakenSeconds: 30,
      authenticatedUserId: "student-multi",
    });

    assert.ok(outcome.result);
    assert.equal(outcome.result.percentage, 100);
  });

  await test("3. Duplicate submission with same attemptId returns idempotent result; different attemptId returns 409", async () => {
    const session = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 2,
        preferredSource: "curated",
        userId: "student-dup",
      },
      null
    );

    const first = await scoreServerAssessment({
      assessmentId: session.assessmentId,
      attemptId: "att-same-1",
      answers: {},
      timeTakenSeconds: 20,
      authenticatedUserId: "student-dup",
    });
    assert.ok(first.result);

    const retry = await scoreServerAssessment({
      assessmentId: session.assessmentId,
      attemptId: "att-same-1",
      answers: {},
      timeTakenSeconds: 20,
      authenticatedUserId: "student-dup",
    });
    assert.ok(retry.result);
    assert.equal(retry.result.attemptId, "att-same-1");

    const conflict = await scoreServerAssessment({
      assessmentId: session.assessmentId,
      attemptId: "att-different-2",
      answers: {},
      timeTakenSeconds: 20,
      authenticatedUserId: "student-dup",
    });
    assert.equal(conflict.statusCode, 409);
  });

  await test("4. Concurrent submissions allow only one authoritative claim", async () => {
    const session = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 2,
        preferredSource: "curated",
        userId: "student-race",
      },
      null
    );

    const [r1, r2] = await Promise.all([
      scoreServerAssessment({
        assessmentId: session.assessmentId,
        attemptId: "att-race-a",
        answers: {},
        timeTakenSeconds: 10,
        authenticatedUserId: "student-race",
      }),
      scoreServerAssessment({
        assessmentId: session.assessmentId,
        attemptId: "att-race-b",
        answers: {},
        timeTakenSeconds: 10,
        authenticatedUserId: "student-race",
      }),
    ]);

    const okCount = [r1, r2].filter((r) => Boolean(r.result)).length;
    const conflictCount = [r1, r2].filter((r) => r.statusCode === 409).length;
    assert.equal(okCount, 1);
    assert.equal(conflictCount, 1);
  });

  await test("5. Expired session returns 410 Gone", async () => {
    const store = new InMemoryAssessmentSessionStore("custom");
    setAssessmentSessionStore(store);

    const session = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 2,
        preferredSource: "curated",
        userId: "student-exp",
      },
      null
    );

    const rec = await store.get(session.assessmentId);
    assert.ok(rec);
    await store.save({ ...rec, expiresAt: Date.now() - 5000 });

    const outcome = await scoreServerAssessment({
      assessmentId: session.assessmentId,
      attemptId: "att-exp-1",
      answers: {},
      timeTakenSeconds: 10,
      authenticatedUserId: "student-exp",
    });
    assert.equal(outcome.statusCode, 410);
  });

  await test("6. Persistence failure on save() fails closed and does not return untracked session", async () => {
    const failingStore: AssessmentSessionStore = {
      mode: "custom",
      save: async () => {
        throw new Error("Simulated Supabase write failure");
      },
      get: async () => null,
      claimSubmission: async () => ({ status: "not_found" }),
      finalizeSubmission: async () => {},
      deleteExpired: async () => {},
    };
    setAssessmentSessionStore(failingStore);

    await assert.rejects(
      () =>
        createServerAssessment(
          {
            assessmentType: "topic_assessment",
            subject: "Python Fundamentals",
            topic: "Python Basics",
            difficulty: "Beginner",
            questionCount: 2,
            preferredSource: "curated",
            userId: "student-fail",
          },
          null
        ),
      /Simulated Supabase write failure/
    );
  });

  await test("7. Production startup fails safely when SUPABASE_SERVICE_ROLE_KEY is missing", () => {
    const prevEnv = process.env.NODE_ENV;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      setAssessmentSessionStore(null);
      process.env.NODE_ENV = "production";
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      assert.throws(
        () => getAssessmentSessionStore(),
        /SUPABASE_SERVICE_ROLE_KEY are required when NODE_ENV=production/
      );
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  await test("8. Local development without SUPABASE_SERVICE_ROLE_KEY uses in-memory store", () => {
    const prevEnv = process.env.NODE_ENV;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      setAssessmentSessionStore(null);
      process.env.NODE_ENV = "development";
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      const store = getAssessmentSessionStore();
      assert.equal(store.mode, "memory");
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  await test("9. Interrupted submission (crash between claim and finalize) recovers cleanly on retry with same attemptId", async () => {
    const base = new InMemoryAssessmentSessionStore("custom");
    let failFinalizeOnce = true;
    const flakyStore: AssessmentSessionStore = {
      mode: "custom",
      save: (r) => base.save(r),
      get: (id) => base.get(id),
      claimSubmission: (a, att, u) => base.claimSubmission(a, att, u),
      finalizeSubmission: async (a, att, res) => {
        if (failFinalizeOnce) {
          failFinalizeOnce = false;
          throw new Error("Simulated crash before finalize");
        }
        return base.finalizeSubmission(a, att, res);
      },
      deleteExpired: () => base.deleteExpired(),
    };
    setAssessmentSessionStore(flakyStore);

    const session = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 2,
        preferredSource: "curated",
        userId: "student-recover",
      },
      null
    );

    const answers: Record<string, string> = {};
    for (const q of session.questions) {
      answers[q.id] = CURATED_QUESTIONS.find((c) => c.id === q.id)!.correctAnswer;
    }

    // First attempt crashes after claim, before finalize
    await assert.rejects(
      () =>
        scoreServerAssessment({
          assessmentId: session.assessmentId,
          attemptId: "att-recover-1",
          answers,
          timeTakenSeconds: 20,
          authenticatedUserId: "student-recover",
        }),
      /Simulated crash before finalize/
    );

    // Different attemptId MUST still be blocked with 409
    const otherAttempt = await scoreServerAssessment({
      assessmentId: session.assessmentId,
      attemptId: "att-other-2",
      answers,
      timeTakenSeconds: 20,
      authenticatedUserId: "student-recover",
    });
    assert.equal(otherAttempt.statusCode, 409);

    // Retrying with the SAME attemptId recovers cleanly and persists the score
    const recovered = await scoreServerAssessment({
      assessmentId: session.assessmentId,
      attemptId: "att-recover-1",
      answers,
      timeTakenSeconds: 20,
      authenticatedUserId: "student-recover",
    });
    assert.ok(recovered.result);
    assert.equal(recovered.result.percentage, 100);
  });

  console.log(`\nSession Store Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

run();
