import assert from "node:assert/strict";
import type { Request, Response } from "express";
import {
  clearJwtCache,
  createCorsMiddleware,
  createOptionalAuth,
  createRateLimiter,
  createRequireAuth,
  securityHeadersMiddleware,
} from "../middleware/security.js";
import {
  createServerAssessment,
  resetAssessmentEngineState,
  scoreServerAssessment,
} from "../services/assessmentEngine.js";

let passed = 0;
let failed = 0;

function createMockRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let body: unknown = null;
  let ended = false;
  const res = {
    setHeader(name: string, val: string) {
      headers.set(name.toLowerCase(), String(val));
      return res;
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      ended = true;
      return res;
    },
    end() {
      ended = true;
      return res;
    },
    _headers: headers,
    get _status() {
      return statusCode;
    },
    get _body() {
      return body;
    },
    get _ended() {
      return ended;
    },
  };
  return res;
}

function createMockReq(overrides: Partial<Request> = {}): Request {
  return {
    method: "GET",
    headers: {},
    socket: { remoteAddress: "127.0.0.1" },
    ...overrides,
  } as unknown as Request;
}

async function test(name: string, fn: () => void | Promise<void>) {
  clearJwtCache();
  resetAssessmentEngineState();
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(" ", err instanceof Error ? err.message : err);
  }
}

async function run() {
  await test("1. Security headers middleware sets Helmet-equivalent headers", () => {
    const mw = securityHeadersMiddleware();
    const req = createMockReq();
    const res = createMockRes();
    let nextCalled = false;
    mw(req, res as unknown as Response, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(res.getHeader("x-content-type-options"), "nosniff");
    assert.equal(res.getHeader("x-frame-options"), "DENY");
    assert.equal(res.getHeader("referrer-policy"), "strict-origin-when-cross-origin");
    assert.equal(res.getHeader("x-dns-prefetch-control"), "off");
  });

  await test("2. CORS allows explicit allowlisted origin without wildcard", () => {
    const cors = createCorsMiddleware(new Set(["http://localhost:3000", "https://my-lumina.vercel.app"]));
    const req = createMockReq({
      method: "OPTIONS",
      headers: { origin: "https://my-lumina.vercel.app" },
    });
    const res = createMockRes();
    cors(req, res as unknown as Response, () => {});
    assert.equal(res._status, 204);
    assert.equal(res.getHeader("access-control-allow-origin"), "https://my-lumina.vercel.app");
    assert.notEqual(res.getHeader("access-control-allow-origin"), "*");
  });

  await test("3. CORS rejects disallowed origin with 403 and omits allow-origin header", () => {
    const cors = createCorsMiddleware(new Set(["https://my-lumina.vercel.app"]));
    const req = createMockReq({
      method: "POST",
      headers: { origin: "https://evil.example.com" },
    });
    const res = createMockRes();
    let nextCalled = false;
    cors(req, res as unknown as Response, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res._status, 403);
    assert.equal(res.getHeader("access-control-allow-origin"), undefined);
  });

  await test("4. requireAuth rejects unauthenticated request with 401", async () => {
    const requireAuth = createRequireAuth(async () => null);
    const req = createMockReq();
    const res = createMockRes();
    let nextCalled = false;
    await requireAuth(req, res as unknown as Response, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res._status, 401);
  });

  await test("5. requireAuth rejects invalid JWT with 401", async () => {
    const requireAuth = createRequireAuth(async (t) => (t === "valid-token" ? { id: "u1", email: "a@b.com" } : null));
    const req = createMockReq({ headers: { authorization: "Bearer tampered-token" } });
    const res = createMockRes();
    let nextCalled = false;
    await requireAuth(req, res as unknown as Response, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res._status, 401);
  });

  await test("6. requireAuth accepts valid JWT and attaches verified authUser", async () => {
    const requireAuth = createRequireAuth(async (t) => (t === "valid-token" ? { id: "verified-user-1", email: "u@lumina.test" } : null));
    const req = createMockReq({ headers: { authorization: "Bearer valid-token" } });
    const res = createMockRes();
    let nextCalled = false;
    await requireAuth(req, res as unknown as Response, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(req.authUser?.id, "verified-user-1");
  });

  await test("7. optionalAuth permits guests, rejects invalid tokens, accepts valid tokens", async () => {
    const optionalAuth = createOptionalAuth(async (t) => (t === "good" ? { id: "u-good", email: null } : null));

    const guestReq = createMockReq();
    const guestRes = createMockRes();
    let guestNext = false;
    await optionalAuth(guestReq, guestRes as unknown as Response, () => {
      guestNext = true;
    });
    assert.equal(guestNext, true);
    assert.equal(guestReq.authUser, undefined);

    const badReq = createMockReq({ headers: { authorization: "Bearer bad" } });
    const badRes = createMockRes();
    await optionalAuth(badReq, badRes as unknown as Response, () => {});
    assert.equal(badRes._status, 401);

    const okReq = createMockReq({ headers: { authorization: "Bearer good" } });
    const okRes = createMockRes();
    await optionalAuth(okReq, okRes as unknown as Response, () => {});
    assert.equal(okReq.authUser?.id, "u-good");
  });

  await test("8. Assessment submit blocks cross-user (403) and unauthenticated (401) attempts", async () => {
    const session = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 2,
        preferredSource: "curated",
        userId: "student-a",
      },
      null
    );

    const unauth = await scoreServerAssessment({
      assessmentId: session.assessmentId,
      attemptId: "att-unauth",
      answers: {},
      timeTakenSeconds: 10,
      authenticatedUserId: undefined,
    });
    assert.equal(unauth.statusCode, 401);

    const cross = await scoreServerAssessment({
      assessmentId: session.assessmentId,
      attemptId: "att-cross",
      answers: {},
      timeTakenSeconds: 10,
      authenticatedUserId: "student-b",
    });
    assert.equal(cross.statusCode, 403);

    const owner = await scoreServerAssessment({
      assessmentId: session.assessmentId,
      attemptId: "att-owner",
      answers: {},
      timeTakenSeconds: 10,
      authenticatedUserId: "student-a",
    });
    assert.ok(owner.result);
  });

  await test("9. Rate limiter enforces per-user limit and returns 429 with Retry-After", () => {
    const limiter = createRateLimiter({
      windowMs: 60_000,
      maxRequests: 2,
      keyPrefix: "test-ai",
      preferUserKey: true,
    });

    const req = createMockReq({ authUser: { id: "user-rl", email: null } });
    for (let i = 0; i < 2; i++) {
      const res = createMockRes();
      let next = false;
      limiter.middleware(req, res as unknown as Response, () => {
        next = true;
      });
      assert.equal(next, true);
    }

    const blockedRes = createMockRes();
    let blockedNext = false;
    limiter.middleware(req, blockedRes as unknown as Response, () => {
      blockedNext = true;
    });
    assert.equal(blockedNext, false);
    assert.equal(blockedRes._status, 429);
    assert.ok(blockedRes.getHeader("retry-after"));
  });

  await test("10. optionalAuth rejects malformed non-Bearer Authorization header with 401", async () => {
    const optionalAuth = createOptionalAuth(async () => ({ id: "u1", email: null }));
    const req = createMockReq({ headers: { authorization: "Basic dXNlcjpwYXNz" } });
    const res = createMockRes();
    let nextCalled = false;
    await optionalAuth(req, res as unknown as Response, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res._status, 401);
  });

  await test("11. Guest assessment session can be submitted without JWT, while owner session blocks spoofing", async () => {
    const guestSession = await createServerAssessment(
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
    const guestScored = await scoreServerAssessment({
      assessmentId: guestSession.assessmentId,
      attemptId: "att-guest-ok",
      answers: {},
      timeTakenSeconds: 15,
    });
    assert.ok(guestScored.result);

    const studentSession = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 2,
        preferredSource: "curated",
        userId: "student-real",
      },
      null
    );
    const spoofed = await scoreServerAssessment({
      assessmentId: studentSession.assessmentId,
      attemptId: "att-spoof",
      answers: {},
      timeTakenSeconds: 15,
      authenticatedUserId: "student-attacker",
    });
    assert.equal(spoofed.statusCode, 403);
  });

  console.log(`\nSecurity Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

run();
