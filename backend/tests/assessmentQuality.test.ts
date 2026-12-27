import assert from "node:assert/strict";
import { CURATED_QUESTIONS } from "../data/curatedQuestions.js";
import {
  AssessmentEngineError,
  createServerAssessment,
  resetAssessmentEngineState,
  scoreServerAssessment,
} from "../services/assessmentEngine.js";
import {
  computeQuestionSimilarity,
  hashQuestionText,
  hasUniqueOptions,
  isDuplicateQuestion,
  validateDifficultyAlignment,
} from "../services/questionQuality.js";

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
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

function makeMockGemini(batches: Array<Array<Record<string, unknown>>>) {
  let callCount = 0;
  return {
    get calls() {
      return callCount;
    },
    models: {
      generateContent: async () => {
        const batch = batches[Math.min(callCount, batches.length - 1)] || [];
        callCount += 1;
        return { text: JSON.stringify({ questions: batch }) };
      },
    },
  } as any;
}

async function run() {
  // 0. Sanity: no duplicate questions inside CURATED_QUESTIONS itself
  await test("Curated question bank has no internal duplicate hashes", () => {
    const hashes = new Set<string>();
    for (const q of CURATED_QUESTIONS) {
      const h = hashQuestionText(q.questionText);
      assert.equal(hashes.has(h), false, `Duplicate curated question found: ${q.id}`);
      hashes.add(h);
      assert.equal(hasUniqueOptions(q.options), true, `Duplicate options in ${q.id}`);
      assert.equal(
        validateDifficultyAlignment(q.questionText, q.difficulty).valid,
        true,
        `Curated question ${q.id} failed difficulty alignment for ${q.difficulty}`
      );
    }
  });

  // 1. Beginner assessment never receives Intermediate or Advanced questions
  await test("1. Beginner assessment never receives Intermediate or Advanced questions", async () => {
    const session = await createServerAssessment(
      {
        assessmentType: "skill_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 5,
        preferredSource: "curated",
        userId: "user-a",
      },
      null
    );
    assert.equal(session.questions.length, 5);
    assert.ok(session.questions.every((q) => q.difficulty === "Beginner"));
  });

  // 2. Intermediate assessment does not receive Beginner-only questions
  await test("2. Intermediate assessment never receives Beginner or Advanced questions", async () => {
    const session = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Data Structures & Functions",
        difficulty: "Intermediate",
        questionCount: 5,
        preferredSource: "curated",
        userId: "user-a",
      },
      null
    );
    assert.equal(session.questions.length, 5);
    assert.ok(session.questions.every((q) => q.difficulty === "Intermediate"));
  });

  // 3. Advanced assessment does not receive Beginner-only questions
  await test("3. Advanced assessment never receives Beginner or Intermediate questions", async () => {
    const session = await createServerAssessment(
      {
        assessmentType: "mock_test",
        subject: "Python Fundamentals",
        topic: "Concurrency & Internals",
        difficulty: "Advanced",
        questionCount: 5,
        preferredSource: "curated",
        userId: "user-a",
      },
      null
    );
    assert.equal(session.questions.length, 5);
    assert.ok(session.questions.every((q) => q.difficulty === "Advanced"));
  });

  // 4. Topic filtering works strictly
  await test("4. Topic filtering rejects mismatched topic instead of pulling unrelated questions", async () => {
    await assert.rejects(
      () =>
        createServerAssessment(
          {
            assessmentType: "topic_assessment",
            subject: "Python Fundamentals",
            topic: "Concurrency & Internals",
            difficulty: "Beginner",
            questionCount: 3,
            preferredSource: "curated",
            userId: "user-a",
          },
          null
        ),
      (err: unknown) =>
        err instanceof AssessmentEngineError && err.code === "INSUFFICIENT_CURATED_QUESTIONS"
    );
  });

  // 5. Curated mode NEVER calls Gemini
  await test("5. Curated mode never invokes Gemini API", async () => {
    const mockAi = makeMockGemini([]);
    const session = await createServerAssessment(
      {
        assessmentType: "daily_quiz",
        subject: "Python Fundamentals",
        topic: "Mixed Daily Review",
        difficulty: "Beginner",
        questionCount: 3,
        preferredSource: "curated",
        userId: "user-a",
      },
      mockAi
    );
    assert.equal(mockAi.calls, 0);
    assert.equal(session.questionSource, "curated");
  });

  // 6. Gemini mode generates original questions and never falls back to curated
  await test("6. Gemini mode uses generated questions and never falls back to curated on failure", async () => {
    const mockAi = makeMockGemini([
      [
        {
          questionText: "How does Python's `with` statement guarantee resource cleanup even if an exception is raised inside the block?",
          questionType: "mcq",
          options: [
            "It invokes `__exit__` on the context manager when exiting the block",
            "It suppresses all exceptions silently",
            "It retries the block three times",
            "It moves the resource to a separate process",
          ],
          correctAnswer: "It invokes `__exit__` on the context manager when exiting the block",
          explanation: "Context managers guarantee `__exit__` runs when leaving the `with` suite.",
        },
        {
          questionText: "Why does returning a generator from a Python function reduce peak memory usage when processing a 10 GB log file?",
          questionType: "mcq",
          options: [
            "Generators compress text automatically with gzip",
            "Generators yield one item lazily on demand instead of materializing the entire sequence in memory",
            "Generators execute inside GPU memory",
            "Generators skip blank lines automatically",
          ],
          correctAnswer: "Generators yield one item lazily on demand instead of materializing the entire sequence in memory",
          explanation: "Lazy evaluation keeps only the current frame state in memory.",
        },
      ],
    ]);

    const session = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Generators & Context Managers",
        difficulty: "Intermediate",
        questionCount: 2,
        preferredSource: "gemini",
        userId: "user-g",
      },
      mockAi
    );
    assert.equal(session.questionSource, "gemini");
    assert.equal(session.questions.length, 2);
    assert.ok(mockAi.calls >= 1);

    // Confirm Gemini unavailable throws instead of silently returning curated
    await assert.rejects(
      () =>
        createServerAssessment(
          {
            assessmentType: "topic_assessment",
            subject: "Python Fundamentals",
            topic: "Python Basics",
            difficulty: "Beginner",
            questionCount: 2,
            preferredSource: "gemini",
            userId: "user-g2",
          },
          null
        ),
      (err: unknown) => err instanceof AssessmentEngineError && err.code === "GEMINI_UNAVAILABLE"
    );
  });

  // 7. Exact duplicates are rejected
  await test("7. Exact duplicate questions are rejected", () => {
    const q = "Which SQL clause filters rows before grouping with GROUP BY?";
    const hashes = new Set([hashQuestionText(q)]);
    const res = isDuplicateQuestion(
      "which sql clause filters rows before grouping with `group by`",
      hashes,
      [q]
    );
    assert.equal(res.duplicate, true);
    assert.equal(res.reason, "exact");
  });

  // 8. Paraphrased duplicates are detected and rejected
  await test("8. Paraphrased duplicate questions are detected and rejected", () => {
    const q1 = "Which keyword is used to define a function in Python?";
    const q2 = "What keyword defines a function in Python?";
    const sim = computeQuestionSimilarity(q1, q2);
    assert.ok(sim >= 0.72, `Expected similarity >= 0.72, got ${sim.toFixed(3)}`);
    const res = isDuplicateQuestion(q2, new Set([hashQuestionText(q1)]), [q1]);
    assert.equal(res.duplicate, true);
    assert.equal(res.reason, "paraphrase");
  });

  // 9. Previous-attempt questions are excluded for same user
  await test("9. Previous-attempt curated questions are excluded for same user", async () => {
    const s1 = await createServerAssessment(
      {
        assessmentType: "daily_quiz",
        subject: "Python Fundamentals",
        topic: "Mixed Daily Review",
        difficulty: "Beginner",
        questionCount: 3,
        preferredSource: "curated",
        userId: "user-repeat",
      },
      null
    );
    const s2 = await createServerAssessment(
      {
        assessmentType: "daily_quiz",
        subject: "Python Fundamentals",
        topic: "Mixed Daily Review",
        difficulty: "Beginner",
        questionCount: 2,
        preferredSource: "curated",
        userId: "user-repeat",
      },
      null
    );
    const ids1 = new Set(s1.questions.map((q) => q.id));
    assert.ok(s2.questions.every((q) => !ids1.has(q.id)));
  });

  // 10. Current assessment questions are unique (Gemini replacement round)
  await test("10. Gemini duplicate responses are rejected and replaced within same assessment", async () => {
    const qUnique1 = {
      questionText: "What is the time complexity difference between checking membership in a Python set versus a Python list?",
      questionType: "mcq",
      options: ["O(1) average for set vs O(n) for list", "O(n) for both", "O(log n) for both", "O(n) for set vs O(1) for list"],
      correctAnswer: "O(1) average for set vs O(n) for list",
      explanation: "Sets use hash tables while lists perform linear scans.",
    };
    const qDupOf1 = {
      questionText: "What is the time complexity difference between checking membership in a Python set versus a list?",
      questionType: "mcq",
      options: ["O(1) average for set vs O(n) for list", "O(n) for both", "O(log n) for both", "O(n) for set vs O(1) for list"],
      correctAnswer: "O(1) average for set vs O(n) for list",
      explanation: "Duplicate paraphrase.",
    };
    const qUnique2 = {
      questionText: "Why does Python's `itertools.islice` work cleanly on infinite iterators without running out of memory?",
      questionType: "mcq",
      options: [
        "It consumes items lazily up to the stop index without storing the whole sequence",
        "It converts the iterator to a tuple first",
        "It terminates Python after 1000 items",
        "It spawns a background thread pool",
      ],
      correctAnswer: "It consumes items lazily up to the stop index without storing the whole sequence",
      explanation: "`islice` advances the iterator on demand.",
    };
    const mockAi = makeMockGemini([[qUnique1, qDupOf1], [qUnique2]]);

    const session = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Performance & Iterators",
        difficulty: "Intermediate",
        questionCount: 2,
        preferredSource: "gemini",
        userId: "user-dup-test",
      },
      mockAi
    );
    assert.equal(session.questions.length, 2);
    assert.equal(mockAi.calls, 2, "Should trigger a replacement round after rejecting paraphrase duplicate");
    assert.notEqual(
      hashQuestionText(session.questions[0].questionText),
      hashQuestionText(session.questions[1].questionText)
    );
  });

  // 12. Different users have independent question histories
  await test("12. Different users have independent curated question histories", async () => {
    await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 25,
        preferredSource: "curated",
        userId: "user-one",
      },
      null
    );
    await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 15,
        preferredSource: "curated",
        userId: "user-one",
      },
      null
    );
    // user-one exhausted Python Basics (40/40), user-two still gets a full 30-question quiz
    const s2 = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 30,
        preferredSource: "curated",
        userId: "user-two",
      },
      null
    );
    assert.equal(s2.questions.length, 30);
  });

  // 13. Exhaustion / insufficient curated bank handled gracefully
  await test("13. Insufficient curated question pool returns INSUFFICIENT_CURATED_QUESTIONS with counts", async () => {
    await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 30,
        preferredSource: "curated",
        userId: "user-exhaust",
      },
      null
    );
    await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 9,
        preferredSource: "curated",
        userId: "user-exhaust",
      },
      null
    );
    await assert.rejects(
      () =>
        createServerAssessment(
          {
            assessmentType: "topic_assessment",
            subject: "Python Fundamentals",
            topic: "Python Basics",
            difficulty: "Beginner",
            questionCount: 3,
            preferredSource: "curated",
            userId: "user-exhaust",
          },
          null
        ),
      (err: unknown) => {
        if (!(err instanceof AssessmentEngineError)) return false;
        return (
          err.code === "INSUFFICIENT_CURATED_QUESTIONS" &&
          err.details.availableCount === 1 &&
          err.details.requestedCount === 3 &&
          err.details.previouslyUsedCount === 39 &&
          err.message.includes("Python Fundamentals / Python Basics")
        );
      }
    );
  });

  // 14. Existing scoring & server-side answer-key protection continue working
  await test("14. Answer keys are hidden before submit and server scoring is authoritative", async () => {
    const session = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 2,
        preferredSource: "curated",
        userId: "user-score",
      },
      null
    );
    for (const q of session.questions) {
      assert.equal("correctAnswer" in q, false, "correctAnswer must not be exposed");
      assert.equal("explanation" in q, false, "explanation must not be exposed");
    }

    const answers: Record<string, string> = {};
    for (const q of session.questions) {
      const full = CURATED_QUESTIONS.find((c) => c.id === q.id)!;
      answers[q.id] = full.correctAnswer;
    }

    const scored = await scoreServerAssessment({
      assessmentId: session.assessmentId,
      attemptId: "att-score-test-1",
      answers,
      timeTakenSeconds: 45,
      authenticatedUserId: "user-score",
    });
    assert.ok(scored.result);
    assert.equal(scored.result.correctAnswers, 2);
    assert.equal(scored.result.percentage, 100);
  });

  // 15. Concurrent requests for same user cannot issue duplicate questions
  await test("15. Concurrent requests for same student are serialized and issue no duplicates", async () => {
    const [a, b] = await Promise.all([
      createServerAssessment(
        {
          assessmentType: "topic_assessment",
          subject: "Python",
          topic: "Python Fundamentals",
          difficulty: "Beginner",
          questionCount: 2,
          preferredSource: "curated",
          userId: "user-concurrent",
        },
        null
      ),
      createServerAssessment(
        {
          assessmentType: "topic_assessment",
          subject: "Python",
          topic: "Python Fundamentals",
          difficulty: "Beginner",
          questionCount: 2,
          preferredSource: "curated",
          userId: "user-concurrent",
        },
        null
      ),
    ]);
    const idsA = new Set(a.questions.map((q) => q.id));
    assert.equal(a.questions.length, 2);
    assert.equal(b.questions.length, 2);
    assert.ok(b.questions.every((q) => !idsA.has(q.id)), "Concurrent requests must not overlap");
  });

  // 16. Cross-attempt Gemini exclusion (second attempt rejects questions from first)
  await test("16. Second Gemini assessment rejects questions already issued in first attempt", async () => {
    const q1 = {
      questionText: "How does Python's garbage collector handle reference cycles involving objects with custom `__del__` methods?",
      questionType: "mcq",
      options: [
        "Since PEP 442, CPython can finalize and collect cycles with `__del__` safely in most cases",
        "It always causes an immediate segmentation fault",
        "It ignores all objects with `__del__` permanently",
        "It serializes them to disk automatically",
      ],
      correctAnswer: "Since PEP 442, CPython can finalize and collect cycles with `__del__` safely in most cases",
      explanation: "PEP 442 introduced safe object finalization for cyclic garbage.",
    };
    const q2 = {
      questionText: "Why can relying on dictionary insertion order affect memory layout invariants in modern CPython 3.7+?",
      questionType: "mcq",
      options: [
        "Compact dicts separate the sparse hash index array from the dense entries array preserving insertion order",
        "Dictionaries sort keys alphabetically on every write",
        "Dictionaries store entries in a doubly linked list only",
        "Insertion order disables hashing entirely",
      ],
      correctAnswer: "Compact dicts separate the sparse hash index array from the dense entries array preserving insertion order",
      explanation: "Compact dict design stores indices separately from entries.",
    };
    const q3 = {
      questionText: "What happens when a coroutine awaiting a `Future` is cancelled while holding an `asyncio.Lock` inside an `async with` block?",
      questionType: "mcq",
      options: [
        "`CancelledError` unwinds through the context manager's `__aexit__`, releasing the lock cleanly",
        "The lock remains permanently deadlocked",
        "Python silently ignores the cancellation",
        "The entire process terminates immediately",
      ],
      correctAnswer: "`CancelledError` unwinds through the context manager's `__aexit__`, releasing the lock cleanly",
      explanation: "Using `async with` ensures lock release even under cancellation.",
    };

    const mockAi1 = makeMockGemini([[q1]]);
    const s1 = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Internals",
        difficulty: "Advanced",
        questionCount: 1,
        preferredSource: "gemini",
        userId: "user-gem-cross",
      },
      mockAi1
    );
    assert.equal(s1.questions.length, 1);

    // Second attempt: Gemini first returns q1 (duplicate from s1), then replacement round returns q2
    const mockAi2 = makeMockGemini([[q1], [q2, q3]]);
    const s2 = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Internals",
        difficulty: "Advanced",
        questionCount: 1,
        preferredSource: "gemini",
        userId: "user-gem-cross",
      },
      mockAi2
    );
    assert.equal(s2.questions.length, 1);
    assert.notEqual(
      hashQuestionText(s1.questions[0].questionText),
      hashQuestionText(s2.questions[0].questionText),
      "Second Gemini attempt must not repeat a question from the first attempt"
    );
  });

  // 17. Simulated server restart: history passed via excludeQuestionHashes/Texts still blocks repeats
  await test("17. Persisted history passed after simulated server restart blocks repeated questions", async () => {
    const s1 = await createServerAssessment(
      {
        assessmentType: "daily_quiz",
        subject: "Python Fundamentals",
        topic: "Mixed Daily Review",
        difficulty: "Beginner",
        questionCount: 3,
        preferredSource: "curated",
        userId: "user-restart",
      },
      null
    );
    const savedHashes = s1.questions.map((q) => hashQuestionText(q.questionText));
    const savedTexts = s1.questions.map((q) => q.questionText);

    // Simulate server restart / new serverless instance
    resetAssessmentEngineState();

    const s2 = await createServerAssessment(
      {
        assessmentType: "daily_quiz",
        subject: "Python Fundamentals",
        topic: "Mixed Daily Review",
        difficulty: "Beginner",
        questionCount: 2,
        preferredSource: "curated",
        userId: "user-restart",
        excludeQuestionHashes: savedHashes,
        excludeQuestionTexts: savedTexts,
      },
      null
    );
    const ids1 = new Set(s1.questions.map((q) => q.id));
    assert.ok(s2.questions.every((q) => !ids1.has(q.id)));
  });

  // 18. Expanded Python curated bank: >=40 per difficulty, zero near-duplicates, 8x5 consecutive runs
  await test("18. Python curated bank has >=40 per difficulty, zero semantic duplicates, and supports 8 consecutive 5-question quizzes", async () => {
    const py = CURATED_QUESTIONS.filter((q) => q.subject === "Python Fundamentals" && q.isActive);
    const beg = py.filter((q) => q.difficulty === "Beginner");
    const inter = py.filter((q) => q.difficulty === "Intermediate");
    const adv = py.filter((q) => q.difficulty === "Advanced");
    assert.ok(beg.length >= 40, `Expected >=40 Beginner, got ${beg.length}`);
    assert.ok(inter.length >= 40, `Expected >=40 Intermediate, got ${inter.length}`);
    assert.ok(adv.length >= 40, `Expected >=40 Advanced, got ${adv.length}`);

    // Pairwise similarity check across entire CURATED_QUESTIONS bank
    for (let i = 0; i < CURATED_QUESTIONS.length; i++) {
      for (let j = i + 1; j < CURATED_QUESTIONS.length; j++) {
        const sim = computeQuestionSimilarity(
          CURATED_QUESTIONS[i].questionText,
          CURATED_QUESTIONS[j].questionText
        );
        assert.ok(
          sim < 0.72,
          `Near-duplicate detected (${sim.toFixed(3)}) between ${CURATED_QUESTIONS[i].id} and ${CURATED_QUESTIONS[j].id}`
        );
      }
    }

    // 8 consecutive 5-question Python Basics Beginner quizzes = 40 unique questions
    const seenIds = new Set<string>();
    for (let attempt = 1; attempt <= 8; attempt++) {
      const session = await createServerAssessment(
        {
          assessmentType: "topic_assessment",
          subject: "Python Fundamentals",
          topic: "Python Basics",
          difficulty: "Beginner",
          questionCount: 5,
          preferredSource: "curated",
          userId: "user-8x5",
        },
        null
      );
      assert.equal(session.questions.length, 5);
      for (const q of session.questions) {
        assert.equal(q.difficulty, "Beginner");
        assert.equal(q.topic, "Python Basics");
        assert.equal(seenIds.has(q.id), false, `Repeated ${q.id} on attempt ${attempt}`);
        seenIds.add(q.id);
      }
    }
    assert.equal(seenIds.size, 40);

    // 9th attempt must fail cleanly with INSUFFICIENT_CURATED_QUESTIONS citing Python Fundamentals / Python Basics
    await assert.rejects(
      () =>
        createServerAssessment(
          {
            assessmentType: "topic_assessment",
            subject: "Python Fundamentals",
            topic: "Python Basics",
            difficulty: "Beginner",
            questionCount: 5,
            preferredSource: "curated",
            userId: "user-8x5",
          },
          null
        ),
      (err: unknown) =>
        err instanceof AssessmentEngineError &&
        err.code === "INSUFFICIENT_CURATED_QUESTIONS" &&
        err.details.availableCount === 0 &&
        err.message.includes("Python Fundamentals / Python Basics")
    );
  });

  // 19. JavaScript history does not exhaust Python Basics, and errors cite the exact requested subject
  await test("19. JavaScript history is isolated from Python Basics and error messages match requested subject", async () => {
    const jsSession = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "JavaScript",
        topic: "Core JavaScript",
        difficulty: "Beginner",
        questionCount: 1,
        preferredSource: "curated",
        userId: "user-js-py",
      },
      null
    );
    assert.equal(jsSession.subject, "JavaScript");

    // Exhausted JavaScript reports JavaScript, not Python
    await assert.rejects(
      () =>
        createServerAssessment(
          {
            assessmentType: "topic_assessment",
            subject: "JavaScript",
            topic: "Core JavaScript",
            difficulty: "Beginner",
            questionCount: 1,
            preferredSource: "curated",
            userId: "user-js-py",
          },
          null
        ),
      (err: unknown) =>
        err instanceof AssessmentEngineError &&
        err.message.includes("JavaScript / Core JavaScript")
    );

    // Python Basics must still have its full 40-question pool for the same user
    const pySession = await createServerAssessment(
      {
        assessmentType: "topic_assessment",
        subject: "Python Fundamentals",
        topic: "Python Basics",
        difficulty: "Beginner",
        questionCount: 5,
        preferredSource: "curated",
        userId: "user-js-py",
      },
      null
    );
    assert.equal(pySession.subject, "Python Fundamentals");
    assert.equal(pySession.questions.length, 5);
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

run();
