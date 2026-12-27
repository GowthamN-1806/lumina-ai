/**
 * Live Production Phase 3.4 Verification:
 *   1. Two-student RLS isolation using REAL authenticated JWTs (NOT service-role!)
 *   2. Default-deny check on public.assessment_sessions
 *   3. Genuine OS HTTP process restart test (spawn -> create -> kill -> spawn -> cross-user 403 -> owner 200)
 *
 * SAFETY:
 *   - Uses two brand-new temporary accounts with random passwords.
 *   - Deletes ONLY those two temporary users & their test assessment rows in finally.
 *   - Never touches existing student data, never prints JWTs/keys/answer keys.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import dotenv from "dotenv";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });

const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim();
const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "").trim();
const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

if (!supabaseUrl || !anonKey || !serviceRoleKey) {
  console.log("SKIPPED: Missing SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY in .env.");
  process.exit(0);
}

const origin = new URL(supabaseUrl).origin;
const adminClient = createClient(origin, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function makeAnonClient(accessToken?: string): SupabaseClient {
  return createClient(origin, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : undefined,
  });
}

async function waitForHealth(port: number, timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not become healthy on port ${port} within ${timeoutMs}ms`);
}

function startBackend(port: number): ChildProcess {
  return spawn(process.execPath, ["dist/server.cjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      SUPABASE_URL: origin,
      SUPABASE_ANON_KEY: anonKey,
      SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function stopBackend(proc: ChildProcess | null): Promise<void> {
  if (!proc || proc.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {}
      resolve();
    }, 3000);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    proc.kill("SIGTERM");
  });
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS [LIVE]: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL [LIVE]: ${name}`);
    console.error(" ", err instanceof Error ? err.message : err);
  }
}

async function run() {
  const stamp = Date.now();
  const emailA = `lumina-iso-a-${stamp}@example.invalid`;
  const emailB = `lumina-iso-b-${stamp}@example.invalid`;
  const passA = `Aa1!-${crypto.randomBytes(16).toString("base64url")}`;
  const passB = `Bb2@-${crypto.randomBytes(16).toString("base64url")}`;

  let userAId: string | null = null;
  let userBId: string | null = null;
  let activeProc: ChildProcess | null = null;
  const createdAssessmentIds: string[] = [];

  try {
    // Setup two temporary confirmed student accounts
    const createdA = await adminClient.auth.admin.createUser({
      email: emailA,
      password: passA,
      email_confirm: true,
      user_metadata: { full_name: "Test Student A" },
    });
    assert.ok(!createdA.error && createdA.data.user, `Create Student A failed: ${createdA.error?.message}`);
    userAId = createdA.data.user.id;

    const createdB = await adminClient.auth.admin.createUser({
      email: emailB,
      password: passB,
      email_confirm: true,
      user_metadata: { full_name: "Test Student B" },
    });
    assert.ok(!createdB.error && createdB.data.user, `Create Student B failed: ${createdB.error?.message}`);
    userBId = createdB.data.user.id;

    // Sign in both students using normal public anon client
    const signInA = await makeAnonClient().auth.signInWithPassword({ email: emailA, password: passA });
    assert.ok(!signInA.error && signInA.data.session, "Student A sign-in failed");
    const tokenA = signInA.data.session.access_token;
    const clientA = makeAnonClient(tokenA);

    const signInB = await makeAnonClient().auth.signInWithPassword({ email: emailB, password: passB });
    assert.ok(!signInB.error && signInB.data.session, "Student B sign-in failed");
    const tokenB = signInB.data.session.access_token;
    const clientB = makeAnonClient(tokenB);

    const anonClient = makeAnonClient();

    // 1. profiles isolation (auto-created by on_auth_user_created trigger!)
    await test("RLS: profiles (trigger auto-creation + owner-only read/update)", async () => {
      const aOwn = await clientA.from("profiles").select("id, full_name").eq("id", userAId!).single();
      assert.ok(!aOwn.error && aOwn.data?.id === userAId, "Student A should read own profile");

      const bReadA = await clientB.from("profiles").select("id").eq("id", userAId!);
      assert.equal((bReadA.data || []).length, 0, "Student B must not read Student A profile");

      const bUpdA = await clientB.from("profiles").update({ full_name: "Hacked" }).eq("id", userAId!).select();
      assert.equal((bUpdA.data || []).length, 0, "Student B must not update Student A profile");

      const anonRead = await anonClient.from("profiles").select("id").eq("id", userAId!);
      assert.equal((anonRead.data || []).length, 0, "Unauthenticated client must not read profiles");
    });

    // Helper for standard user_id-owned tables
    async function verifyUserTable(
      table: string,
      insertRow: Record<string, unknown>,
      updatePatch: Record<string, unknown>
    ) {
      await test(`RLS: ${table} (Student A/B/anon isolation)`, async () => {
        const ins = await clientA.from(table).insert(insertRow).select("id").single();
        assert.ok(!ins.error && ins.data?.id, `Student A insert into ${table} failed: ${ins.error?.message}`);
        const rowId = ins.data.id;

        const aRead = await clientA.from(table).select("id").eq("id", rowId);
        assert.equal((aRead.data || []).length, 1, `Student A should read own ${table} row`);

        const bRead = await clientB.from(table).select("id").eq("id", rowId);
        assert.equal((bRead.data || []).length, 0, `Student B must not read Student A ${table} row`);

        const bUpd = await clientB.from(table).update(updatePatch).eq("id", rowId).select("id");
        assert.equal((bUpd.data || []).length, 0, `Student B must not update Student A ${table} row`);

        const bDel = await clientB.from(table).delete().eq("id", rowId).select("id");
        assert.equal((bDel.data || []).length, 0, `Student B must not delete Student A ${table} row`);

        const anonRead = await anonClient.from(table).select("id").eq("id", rowId);
        assert.equal((anonRead.data || []).length, 0, `Anon must not read ${table}`);
      });
    }

    await verifyUserTable(
      "quiz_attempts",
      {
        user_id: userAId,
        score: 4,
        total_questions: 5,
        answers: [],
        percentage: 80,
        topic: "Python Basics",
        difficulty: "Beginner",
        attempt_id: `iso-att-${stamp}`,
      },
      { topic: "Hacked" }
    );

    await verifyUserTable(
      "student_question_history",
      {
        user_id: userAId,
        assessment_id: `iso-hist-${stamp}`,
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        question_source: "curated",
        question_text: "Sample isolation question text",
        question_hash: `iso-hash-${stamp}`,
      },
      { topic: "Hacked" }
    );

    await verifyUserTable(
      "saved_roadmaps",
      { user_id: userAId, learning_goal: "Python Isolation Test" },
      { learning_goal: "Hacked" }
    );

    await verifyUserTable(
      "bookmarked_courses",
      { user_id: userAId, course_id: `iso-course-${stamp}`, course_title: "Isolation Course" },
      { course_title: "Hacked" }
    );

    await verifyUserTable(
      "course_progress",
      { user_id: userAId, course_id: `iso-prog-${stamp}`, progress_percentage: 25 },
      { progress_percentage: 99 }
    );

    await verifyUserTable(
      "generated_materials",
      { user_id: userAId, material_type: "notes", title: "Isolation Notes", topic: "Python" },
      { title: "Hacked" }
    );

    await verifyUserTable(
      "learning_activity",
      {
        user_id: userAId,
        activity_date: new Date().toISOString().slice(0, 10),
        activity_type: "quiz_completed",
        activity_count: 1,
        study_minutes: 5,
      },
      { study_minutes: 999 }
    );

    await test("RLS: student_streaks (Student A/B/anon isolation)", async () => {
      const ins = await clientA
        .from("student_streaks")
        .insert({ user_id: userAId, current_streak: 2, longest_streak: 2, total_active_days: 2 })
        .select("user_id")
        .single();
      assert.ok(!ins.error, `Student A streak insert failed: ${ins.error?.message}`);

      const bRead = await clientB.from("student_streaks").select("user_id").eq("user_id", userAId!);
      assert.equal((bRead.data || []).length, 0);

      const bUpd = await clientB
        .from("student_streaks")
        .update({ current_streak: 999 })
        .eq("user_id", userAId!)
        .select("user_id");
      assert.equal((bUpd.data || []).length, 0);

      const anonRead = await anonClient.from("student_streaks").select("user_id").eq("user_id", userAId!);
      assert.equal((anonRead.data || []).length, 0);
    });

    await test("RLS: tutor_sessions & tutor_messages (Student A/B/anon isolation)", async () => {
      const sIns = await clientA
        .from("tutor_sessions")
        .insert({ user_id: userAId, title: "Isolation Tutor Session" })
        .select("id")
        .single();
      assert.ok(!sIns.error && sIns.data?.id);
      const sessionId = sIns.data.id;

      const mIns = await clientA
        .from("tutor_messages")
        .insert({ session_id: sessionId, user_id: userAId, role: "user", content: "Hello" })
        .select("id")
        .single();
      assert.ok(!mIns.error && mIns.data?.id);

      const bReadSess = await clientB.from("tutor_sessions").select("id").eq("id", sessionId);
      assert.equal((bReadSess.data || []).length, 0);

      const bReadMsg = await clientB.from("tutor_messages").select("id").eq("session_id", sessionId);
      assert.equal((bReadMsg.data || []).length, 0);

      // Student B must NOT be able to inject a message into Student A's session
      const bInject = await clientB
        .from("tutor_messages")
        .insert({ session_id: sessionId, user_id: userBId, role: "user", content: "Injected" });
      assert.ok(bInject.error, "Student B must be blocked from inserting into Student A tutor_session");

      const anonReadMsg = await anonClient.from("tutor_messages").select("id").eq("session_id", sessionId);
      assert.equal((anonReadMsg.data || []).length, 0);
    });

    await test("RLS: assessment_sessions is default-deny for Student A, Student B, and anon", async () => {
      const aRes = await clientA.from("assessment_sessions").select("assessment_id, answer_key");
      const bRes = await clientB.from("assessment_sessions").select("assessment_id, answer_key");
      const anonRes = await anonClient.from("assessment_sessions").select("assessment_id, answer_key");
      assert.equal((aRes.data || []).length, 0, "Student A must not read assessment_sessions directly");
      assert.equal((bRes.data || []).length, 0, "Student B must not read assessment_sessions directly");
      assert.equal((anonRes.data || []).length, 0, "Anon must not read assessment_sessions directly");
    });

    // 2. Genuine OS HTTP process restart verification
    await test("HTTP Process Restart: create on Process #1 -> kill -> cross-user 403 -> submit on Process #2", async () => {
      const port = 3995;
      activeProc = startBackend(port);
      await waitForHealth(port);

      const createRes = await fetch(`http://127.0.0.1:${port}/api/assessments/create`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          assessmentType: "topic_assessment",
          subject: "Python Fundamentals",
          topic: "Python Basics",
          difficulty: "Beginner",
          questionCount: 2,
          preferredSource: "curated",
        }),
      });
      assert.equal(createRes.status, 200, `Create failed with ${createRes.status}`);
      const session = (await createRes.json()) as { assessmentId: string; questions: Array<Record<string, unknown>> };
      assert.ok(session.assessmentId);
      createdAssessmentIds.push(session.assessmentId);
      for (const q of session.questions) {
        assert.equal("correctAnswer" in q, false);
        assert.equal("explanation" in q, false);
      }

      // Kill OS Process #1 completely
      await stopBackend(activeProc);
      activeProc = null;

      // Start fresh OS Process #2 (zero shared RAM!)
      activeProc = startBackend(port);
      await waitForHealth(port);

      // Student B tries to submit Student A's assessment -> MUST get 403
      const crossSubmit = await fetch(`http://127.0.0.1:${port}/api/assessments/submit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({
          assessmentId: session.assessmentId,
          attemptId: `iso-cross-${stamp}`,
          answers: {},
          timeTakenSeconds: 10,
        }),
      });
      assert.equal(crossSubmit.status, 403, `Expected 403 for cross-user submit, got ${crossSubmit.status}`);

      // Student A submits on fresh Process #2 -> MUST get 200 OK
      const ownerSubmit = await fetch(`http://127.0.0.1:${port}/api/assessments/submit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          assessmentId: session.assessmentId,
          attemptId: `iso-owner-${stamp}`,
          answers: {},
          timeTakenSeconds: 12,
        }),
      });
      assert.equal(ownerSubmit.status, 200, `Expected 200 for owner submit on fresh process, got ${ownerSubmit.status}`);
      const scored = (await ownerSubmit.json()) as { totalQuestions: number; assessmentId: string };
      assert.equal(scored.totalQuestions, 2);
      assert.equal(scored.assessmentId, session.assessmentId);

      await stopBackend(activeProc);
      activeProc = null;
    });

    console.log(`\nPhase 3.4 Live Isolation & Restart Summary: ${passed} passed, ${failed} failed`);
  } finally {
    await stopBackend(activeProc);
    if (createdAssessmentIds.length > 0) {
      await adminClient.from("assessment_sessions").delete().in("assessment_id", createdAssessmentIds);
    }
    if (userAId) {
      await adminClient.auth.admin.deleteUser(userAId);
    }
    if (userBId) {
      await adminClient.auth.admin.deleteUser(userBId);
    }
  }

  if (failed > 0) process.exit(1);
}

run();
