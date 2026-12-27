import React, { useState, useEffect, useRef, useCallback } from "react";
import { Link } from "react-router-dom";
import { motion, AnimatePresence } from "motion/react";
import {
  Zap, Target, Timer, Award, ChevronLeft, ChevronRight, CheckCircle2, XCircle,
  AlertCircle, Loader2, History, Play, RotateCcw, Clock, BookOpen, ShieldCheck,
  Sparkles, BarChart3
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import {
  createAssessment,
  generateAttemptId,
  getAssessmentHistory,
  submitAssessment,
  summarizeAssessments,
} from "../services/assessmentService";
import type {
  AssessmentDifficulty,
  AssessmentHistoryItem,
  AssessmentSession,
  AssessmentSubmissionResult,
  AssessmentType,
  QuestionSource,
} from "../types/assessment";

const SUBJECT_OPTIONS = [
  "Python Fundamentals",
  "Web Development",
  "JavaScript",
  "SQL & Databases",
  "Data Science & ML",
  "Computer Science",
];

const DEFAULT_TOPIC_BY_SUBJECT: Record<string, string> = {
  "Python Fundamentals": "Python Basics",
  "Web Development": "HTML & CSS",
  JavaScript: "Core JavaScript",
  "SQL & Databases": "SQL Queries",
  "Data Science & ML": "Machine Learning Basics",
  "Computer Science": "Data Structures & Algorithms",
};

const MODE_CARDS: Array<{
  type: AssessmentType;
  title: string;
  desc: string;
  badge: string;
  icon: React.ComponentType<{ className?: string }>;
  defaultCount: number;
  defaultDuration?: number;
}> = [
  {
    type: "daily_quiz",
    title: "Daily Quiz",
    desc: "Quick randomized questions to build your daily learning consistency.",
    badge: "5 Questions",
    icon: Zap,
    defaultCount: 5,
  },
  {
    type: "topic_assessment",
    title: "Topic Assessment",
    desc: "Deeply evaluate a specific subject and topic of your choice.",
    badge: "Focused",
    icon: Target,
    defaultCount: 10,
  },
  {
    type: "mock_test",
    title: "Mock Test",
    desc: "Timed exam simulation with countdown timer and auto-submission.",
    badge: "Timed",
    icon: Timer,
    defaultCount: 10,
    defaultDuration: 15,
  },
  {
    type: "skill_assessment",
    title: "Skill Assessment",
    desc: "Measure your current proficiency across Beginner, Intermediate, or Advanced.",
    badge: "Proficiency",
    icon: Award,
    defaultCount: 10,
  },
];

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function AssessmentCentrePage() {
  const { user } = useAuth();

  const [view, setView] = useState<"select" | "configure" | "active" | "result" | "history">("select");
  const [selectedType, setSelectedType] = useState<AssessmentType>("topic_assessment");

  // Configuration
  const [subject, setSubject] = useState("Python Fundamentals");
  const [topic, setTopic] = useState("Python Basics");
  const [difficulty, setDifficulty] = useState<AssessmentDifficulty>("Beginner");
  const [questionCount, setQuestionCount] = useState(10);
  const [durationMinutes, setDurationMinutes] = useState(15);
  const [preferredSource, setPreferredSource] = useState<QuestionSource>("mixed");

  // Active session
  const [session, setSession] = useState<AssessmentSession | null>(null);
  const [attemptId, setAttemptId] = useState<string>("");
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [startedAtMs, setStartedAtMs] = useState<number>(0);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);

  // Loading & errors
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Results & history
  const [result, setResult] = useState<AssessmentSubmissionResult | null>(null);
  const [history, setHistory] = useState<AssessmentHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const autoSubmittedRef = useRef(false);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    const { items, error: hErr } = await getAssessmentHistory();
    setHistory(items);
    setHistoryError(hErr);
    setHistoryLoading(false);
  }, []);

  useEffect(() => {
    if (view === "history" && user) {
      void loadHistory();
    }
  }, [view, user, loadHistory]);

  const handlePerformSubmit = useCallback(async () => {
    if (!session || submitting || autoSubmittedRef.current) return;
    autoSubmittedRef.current = true;
    setConfirmSubmitOpen(false);
    setSubmitting(true);
    setError(null);

    const timeTakenSeconds = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
    try {
      const outcome = await submitAssessment({
        attemptId,
        session,
        answers,
        timeTakenSeconds,
      });
      setResult(outcome);
      setView("result");
    } catch (err: any) {
      autoSubmittedRef.current = false;
      setError(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to submit assessment. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }, [session, submitting, startedAtMs, attemptId, answers]);

  // Countdown timer for timed assessments
  useEffect(() => {
    if (view !== "active" || secondsLeft === null) return;
    if (secondsLeft <= 0) {
      void handlePerformSubmit();
      return;
    }
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev !== null ? Math.max(0, prev - 1) : null));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [view, secondsLeft, handlePerformSubmit]);

  const handleChooseMode = (mode: (typeof MODE_CARDS)[number]) => {
    setError(null);
    setSelectedType(mode.type);
    setQuestionCount(mode.defaultCount);
    if (mode.defaultDuration) {
      setDurationMinutes(mode.defaultDuration);
    }
    if (mode.type === "daily_quiz") {
      setTopic("Mixed Daily Review");
    } else if (topic === "Mixed Daily Review") {
      setTopic("Python Basics");
    }
    setView("configure");
  };

  const handleStart = async () => {
    setError(null);
    setLoading(true);
    autoSubmittedRef.current = false;
    try {
      const created = await createAssessment({
        assessmentType: selectedType,
        subject,
        topic: topic.trim() || subject,
        difficulty,
        questionCount,
        durationMinutes: selectedType === "mock_test" ? durationMinutes : undefined,
        preferredSource,
      });
      setSession(created);
      setAttemptId(generateAttemptId());
      setAnswers({});
      setCurrentIdx(0);
      setResult(null);
      setStartedAtMs(Date.now());
      setSecondsLeft(created.durationMinutes ? created.durationMinutes * 60 : null);
      setView("active");
    } catch (err: any) {
      setError(
        err?.response?.data?.error ||
          err?.message ||
          "Could not start assessment. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  const summary = summarizeAssessments(history);
  const currentQuestion = session?.questions[currentIdx];
  const answeredCount = Object.keys(answers).length;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-28 pb-28">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28 }}
        className="space-y-8"
      >
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-mono font-bold uppercase tracking-wider mb-2">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Assessment Centre</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-[var(--text-primary)] tracking-tight">
              Test &amp; Verify Your Skills
            </h1>
            <p className="text-sm sm:text-base text-[var(--text-muted)] mt-1">
              Server-scored assessments combining curated questions and Gemini AI generation.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setView("select");
              }}
              className={`px-4 py-2.5 rounded-xl text-sm font-bold border cursor-pointer transition-all ${
                view === "select" || view === "configure"
                  ? "bg-primary text-white border-primary"
                  : "bg-[var(--surface-secondary)] text-[var(--text-primary)] border-[var(--border)] hover:border-primary/40"
              }`}
            >
              Assessments
            </button>
            <button
              type="button"
              onClick={() => setView("history")}
              className={`px-4 py-2.5 rounded-xl text-sm font-bold border inline-flex items-center space-x-2 cursor-pointer transition-all ${
                view === "history"
                  ? "bg-primary text-white border-primary"
                  : "bg-[var(--surface-secondary)] text-[var(--text-primary)] border-[var(--border)] hover:border-primary/40"
              }`}
            >
              <History className="h-4 w-4" />
              <span>History</span>
            </button>
          </div>
        </div>

        {!user && view !== "active" && (
          <div className="p-4 rounded-2xl bg-primary/10 border border-primary/20 flex flex-wrap items-center justify-between gap-3 text-sm">
            <span className="text-[var(--text-primary)]">
              You are taking assessments as a guest.{" "}
              <strong className="text-primary">Sign in</strong> to persist your scores and update your analytics dashboard.
            </span>
            <Link to="/login" state={{ from: "/assessments" }} className="px-4 py-2 btn-premium-primary text-xs font-bold">
              Sign In
            </Link>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start space-x-2.5 p-4 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm"
          >
            <AlertCircle className="h-4.5 w-4.5 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <AnimatePresence mode="wait">
          {/* 1. MODE SELECTION */}
          {view === "select" && (
            <motion.div
              key="select"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="grid grid-cols-1 md:grid-cols-2 gap-5"
            >
              {MODE_CARDS.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.type}
                    type="button"
                    onClick={() => handleChooseMode(card)}
                    className="glass-card border border-[var(--border)] rounded-3xl p-7 bg-[var(--surface)] text-left space-y-4 hover:border-primary/50 hover:-translate-y-0.5 transition-all cursor-pointer group"
                  >
                    <div className="flex items-center justify-between">
                      <div className="p-3 rounded-2xl bg-primary/10 border border-primary/20 text-primary group-hover:scale-105 transition-transform">
                        <Icon className="h-6 w-6" />
                      </div>
                      <span className="px-3 py-1 rounded-full text-xs font-mono font-bold bg-[var(--surface-secondary)] border border-[var(--border)] text-[var(--text-muted)]">
                        {card.badge}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="text-xl font-extrabold text-[var(--text-primary)]">{card.title}</h2>
                      <p className="text-sm text-[var(--text-muted)] leading-relaxed">{card.desc}</p>
                    </div>
                    <div className="inline-flex items-center space-x-1.5 text-sm font-bold text-primary">
                      <span>Configure &amp; Start</span>
                      <ChevronRight className="h-4 w-4" />
                    </div>
                  </button>
                );
              })}
            </motion.div>
          )}

          {/* 2. CONFIGURATION */}
          {view === "configure" && (
            <motion.div
              key="configure"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="glass-card border border-[var(--border)] rounded-3xl p-7 sm:p-10 bg-[var(--surface)] space-y-6"
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-4">
                <h2 className="text-2xl font-extrabold text-[var(--text-primary)]">
                  Configure {MODE_CARDS.find((m) => m.type === selectedType)?.title}
                </h2>
                <button
                  type="button"
                  onClick={() => setView("select")}
                  className="text-sm font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Change Mode
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <label htmlFor="asmt-subject" className="block text-sm font-semibold text-[var(--text-primary)]">
                    Subject
                  </label>
                  <select
                    id="asmt-subject"
                    value={subject}
                    onChange={(e) => {
                      const nextSubject = e.target.value;
                      setError(null);
                      setSubject(nextSubject);
                      if (selectedType !== "daily_quiz") {
                        setTopic(DEFAULT_TOPIC_BY_SUBJECT[nextSubject] || nextSubject);
                      }
                    }}
                    className="w-full px-4 py-3.5 rounded-xl bg-[var(--input)] border border-[var(--input-border)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-primary"
                  >
                    {SUBJECT_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label htmlFor="asmt-topic" className="block text-sm font-semibold text-[var(--text-primary)]">
                    Topic
                  </label>
                  <input
                    id="asmt-topic"
                    type="text"
                    value={topic}
                    onChange={(e) => {
                      setError(null);
                      setTopic(e.target.value);
                    }}
                    placeholder="e.g., Python Basics, React Hooks"
                    className="w-full px-4 py-3.5 rounded-xl bg-[var(--input)] border border-[var(--input-border)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-primary"
                  />
                </div>

                <div className="space-y-2">
                  <label htmlFor="asmt-difficulty" className="block text-sm font-semibold text-[var(--text-primary)]">
                    Difficulty
                  </label>
                  <select
                    id="asmt-difficulty"
                    value={difficulty}
                    onChange={(e) => {
                      setError(null);
                      setDifficulty(e.target.value as AssessmentDifficulty);
                    }}
                    className="w-full px-4 py-3.5 rounded-xl bg-[var(--input)] border border-[var(--input-border)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-primary"
                  >
                    <option value="Beginner">Beginner</option>
                    <option value="Intermediate">Intermediate</option>
                    <option value="Advanced">Advanced</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <label htmlFor="asmt-source" className="block text-sm font-semibold text-[var(--text-primary)]">
                    Question Source
                  </label>
                  <select
                    id="asmt-source"
                    value={preferredSource}
                    onChange={(e) => {
                      setError(null);
                      setPreferredSource(e.target.value as QuestionSource);
                    }}
                    className="w-full px-4 py-3.5 rounded-xl bg-[var(--input)] border border-[var(--input-border)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-primary"
                  >
                    <option value="mixed">Auto (Gemini AI + Curated)</option>
                    <option value="gemini">Gemini AI (Original Questions)</option>
                    <option value="curated">Curated Question Bank</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <label htmlFor="asmt-count" className="block text-sm font-semibold text-[var(--text-primary)]">
                    Number of Questions
                  </label>
                  <select
                    id="asmt-count"
                    value={questionCount}
                    onChange={(e) => {
                      setError(null);
                      setQuestionCount(Number(e.target.value));
                    }}
                    className="w-full px-4 py-3.5 rounded-xl bg-[var(--input)] border border-[var(--input-border)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-primary"
                  >
                    <option value={5}>5 Questions</option>
                    <option value={10}>10 Questions</option>
                    <option value={15}>15 Questions</option>
                    <option value={20}>20 Questions</option>
                  </select>
                </div>

                {selectedType === "mock_test" && (
                  <div className="space-y-2">
                    <label htmlFor="asmt-duration" className="block text-sm font-semibold text-[var(--text-primary)]">
                      Duration (minutes)
                    </label>
                    <select
                      id="asmt-duration"
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(Number(e.target.value))}
                      className="w-full px-4 py-3.5 rounded-xl bg-[var(--input)] border border-[var(--input-border)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-primary"
                    >
                      <option value={5}>5 Minutes</option>
                      <option value={10}>10 Minutes</option>
                      <option value={15}>15 Minutes</option>
                      <option value={30}>30 Minutes</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="pt-3 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setView("select")}
                  className="px-6 py-3.5 btn-premium-secondary text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleStart}
                  disabled={loading}
                  className="px-8 py-3.5 btn-premium-primary text-sm sm:text-base font-bold inline-flex items-center space-x-2 disabled:opacity-60"
                >
                  {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Play className="h-4.5 w-4.5" />}
                  <span>{loading ? "Preparing Assessment..." : "Start Assessment"}</span>
                </button>
              </div>
            </motion.div>
          )}

          {/* 3. ACTIVE ASSESSMENT PLAYER */}
          {view === "active" && session && currentQuestion && (
            <motion.div
              key="active"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="glass-card border border-[var(--border)] rounded-3xl p-6 sm:p-9 bg-[var(--surface)] space-y-6"
            >
              {/* Status Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
                <div className="space-y-0.5">
                  <p className="text-xs font-mono font-bold uppercase tracking-wider text-primary">
                    {session.subject} · {session.difficulty}
                  </p>
                  <p className="text-sm font-semibold text-[var(--text-muted)]">
                    Question {currentIdx + 1} of {session.questions.length} · {answeredCount} answered
                  </p>
                </div>

                {secondsLeft !== null && (
                  <div
                    className={`inline-flex items-center space-x-2 px-4 py-2 rounded-xl font-mono font-bold text-sm border ${
                      secondsLeft <= 60
                        ? "bg-rose-500/10 text-rose-500 border-rose-500/30"
                        : "bg-primary/10 text-primary border-primary/25"
                    }`}
                  >
                    <Clock className="h-4 w-4" />
                    <span>{formatTimer(secondsLeft)}</span>
                  </div>
                )}
              </div>

              {/* Progress Bar */}
              <div className="h-2 w-full rounded-full bg-[var(--background)] overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all duration-300"
                  style={{ width: `${((currentIdx + 1) / session.questions.length) * 100}%` }}
                />
              </div>

              {/* Question */}
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-lg sm:text-2xl font-bold text-[var(--text-primary)] leading-snug">
                    {currentQuestion.questionText}
                  </h2>
                  <span className="text-xs font-mono px-2.5 py-1 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border)] text-[var(--text-muted)] shrink-0">
                    {currentQuestion.marks} {currentQuestion.marks === 1 ? "mark" : "marks"}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  {currentQuestion.options.map((opt) => {
                    const isSelected = answers[currentQuestion.id] === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setAnswers((prev) => ({ ...prev, [currentQuestion.id]: opt }))}
                        className={`w-full p-4 sm:p-5 rounded-2xl border text-left text-sm sm:text-base font-semibold transition-all cursor-pointer ${
                          isSelected
                            ? "border-primary bg-primary/15 text-primary shadow-sm"
                            : "border-[var(--border)] bg-[var(--surface-secondary)] text-[var(--text-primary)] hover:border-primary/40"
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Question Navigator Pills */}
              <div className="flex flex-wrap gap-2 pt-2">
                {session.questions.map((q, idx) => {
                  const isAnswered = Boolean(answers[q.id]);
                  const isCurrent = idx === currentIdx;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setCurrentIdx(idx)}
                      className={`h-9 w-9 rounded-xl text-xs font-mono font-bold border cursor-pointer transition-all ${
                        isCurrent
                          ? "bg-primary text-white border-primary"
                          : isAnswered
                            ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30"
                            : "bg-[var(--surface-secondary)] text-[var(--text-muted)] border-[var(--border)]"
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>

              {/* Navigation Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[var(--border)]">
                <div className="flex gap-3">
                  <button
                    type="button"
                    disabled={currentIdx === 0}
                    onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                    className="px-5 py-3 btn-premium-secondary text-sm font-bold inline-flex items-center space-x-1 disabled:opacity-50"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span>Previous</span>
                  </button>
                  <button
                    type="button"
                    disabled={currentIdx === session.questions.length - 1}
                    onClick={() => setCurrentIdx((i) => Math.min(session.questions.length - 1, i + 1))}
                    className="px-5 py-3 btn-premium-secondary text-sm font-bold inline-flex items-center space-x-1 disabled:opacity-50"
                  >
                    <span>Next</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setConfirmSubmitOpen(true)}
                  className="px-7 py-3 btn-premium-primary text-sm font-bold disabled:opacity-60"
                >
                  {submitting ? "Scoring..." : "Submit Assessment"}
                </button>
              </div>

              {/* Confirmation Modal */}
              {confirmSubmitOpen && (
                <div className="p-5 rounded-2xl bg-[var(--surface-secondary)] border border-primary/35 space-y-3">
                  <p className="text-sm font-bold text-[var(--text-primary)]">
                    Submit your assessment? You answered {answeredCount} of {session.questions.length} questions.
                  </p>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => setConfirmSubmitOpen(false)}
                      className="px-5 py-2.5 btn-premium-secondary text-xs font-bold"
                    >
                      Keep Reviewing
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handlePerformSubmit()}
                      className="px-5 py-2.5 btn-premium-primary text-xs font-bold inline-flex items-center space-x-2"
                    >
                      {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>Confirm Submit</span>
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {/* 4. RESULTS & REVIEW */}
          {view === "result" && result && (
            <motion.div
              key="result"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-6"
            >
              <div className="glass-card border border-[var(--border)] rounded-3xl p-8 sm:p-10 bg-[var(--surface)] text-center space-y-6">
                <div className="mx-auto h-16 w-16 rounded-2xl bg-primary/15 border border-primary/25 flex items-center justify-center text-primary">
                  <Award className="h-9 w-9" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-mono font-bold uppercase tracking-wider text-primary">
                    {result.subject} · {result.topic} · {result.difficulty}
                  </p>
                  <h2 className="text-4xl sm:text-5xl font-extrabold text-[var(--text-primary)]">
                    {result.percentage}%
                  </h2>
                  <p className="text-sm text-[var(--text-muted)]">
                    Score: {result.score} / {result.maxMarks} marks · Time: {formatTimer(result.timeTakenSeconds)} · Source: {result.questionSource}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-4 max-w-md mx-auto">
                  <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
                    <p className="text-xl font-extrabold text-emerald-500">{result.correctAnswers}</p>
                    <p className="text-xs text-[var(--text-muted)]">Correct</p>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/20">
                    <p className="text-xl font-extrabold text-rose-500">{result.incorrectAnswers}</p>
                    <p className="text-xs text-[var(--text-muted)]">Incorrect</p>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)]">
                    <p className="text-xl font-extrabold text-[var(--text-primary)]">{result.unansweredCount}</p>
                    <p className="text-xs text-[var(--text-muted)]">Skipped</p>
                  </div>
                </div>

                {/* Persistence badge (3 honest states) */}
                <div className="flex justify-center">
                  {result.persisted && (!result.persistenceWarnings || result.persistenceWarnings.length === 0) ? (
                    <span className="inline-flex items-center space-x-1.5 px-4 py-1.5 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-500 border border-emerald-500/25">
                      <ShieldCheck className="h-4 w-4" />
                      <span>Assessment saved to your Supabase Analytics</span>
                    </span>
                  ) : result.persisted && result.persistenceWarnings && result.persistenceWarnings.length > 0 ? (
                    <span className="inline-flex items-center space-x-1.5 px-4 py-1.5 rounded-full text-xs font-bold bg-amber-500/10 text-amber-500 border border-amber-500/25 max-w-xl text-left">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>
                        Assessment saved, but supplementary activity tracking failed:{" "}
                        {result.persistenceWarnings.join(" | ")}
                      </span>
                    </span>
                  ) : result.persistenceError ? (
                    <span className="inline-flex items-center space-x-1.5 px-4 py-1.5 rounded-full text-xs font-bold bg-rose-500/10 text-rose-500 border border-rose-500/25 max-w-xl text-left">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>Assessment failed to save: {result.persistenceError}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center space-x-1.5 px-4 py-1.5 rounded-full text-xs font-semibold bg-[var(--surface-secondary)] text-[var(--text-muted)] border border-[var(--border)]">
                      <span>Guest attempt (not saved to cloud)</span>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setView("select")}
                    className="px-6 py-3 btn-premium-primary text-sm font-bold inline-flex items-center space-x-2"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>Take Another Assessment</span>
                  </button>
                  <Link to="/profile" className="px-6 py-3 btn-premium-secondary text-sm font-semibold inline-flex items-center space-x-2">
                    <BarChart3 className="h-4 w-4" />
                    <span>View Analytics</span>
                  </Link>
                </div>
              </div>

              {/* Answer Review */}
              <div className="space-y-4">
                <h3 className="text-xl font-extrabold text-[var(--text-primary)]">Question Review &amp; Explanations</h3>
                {result.review.map((item, idx) => (
                  <div
                    key={item.questionId}
                    className="glass-card border border-[var(--border)] rounded-2xl p-5 sm:p-6 bg-[var(--surface)] space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                        Q{idx + 1}. {item.questionText}
                      </p>
                      {item.isCorrect ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0" />
                      ) : (
                        <XCircle className="h-5 w-5 text-rose-500 shrink-0" />
                      )}
                    </div>
                    <div className="text-xs sm:text-sm space-y-1">
                      <p>
                        <span className="text-[var(--text-muted)]">Your answer: </span>
                        <span className={item.isCorrect ? "font-bold text-emerald-500" : "font-bold text-rose-500"}>
                          {item.selectedAnswer ?? "Not answered"}
                        </span>
                      </p>
                      {!item.isCorrect && (
                        <p>
                          <span className="text-[var(--text-muted)]">Correct answer: </span>
                          <span className="font-bold text-emerald-500">{item.correctAnswer}</span>
                        </p>
                      )}
                    </div>
                    <p className="text-xs sm:text-sm text-[var(--text-secondary)] bg-[var(--surface-secondary)] p-3.5 rounded-xl border border-[var(--border)]">
                      {item.explanation}
                    </p>
                  </div>
                ))}
              </div>
            </motion.div>
          )}

          {/* 5. HISTORY */}
          {view === "history" && (
            <motion.div
              key="history"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-5"
            >
              {!user ? (
                <div className="glass-card border border-[var(--border)] rounded-3xl p-8 bg-[var(--surface)] text-center space-y-4">
                  <BookOpen className="h-8 w-8 mx-auto text-primary" />
                  <p className="text-sm text-[var(--text-muted)]">Sign in to view your saved assessment history.</p>
                  <Link to="/login" state={{ from: "/assessments" }} className="inline-block px-6 py-3 btn-premium-primary text-sm font-bold">
                    Sign In
                  </Link>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="glass-card border border-[var(--border)] rounded-2xl p-4 bg-[var(--surface)] text-center">
                      <p className="text-2xl font-extrabold text-[var(--text-primary)]">{summary.totalAttempts}</p>
                      <p className="text-xs text-[var(--text-muted)]">Attempts</p>
                    </div>
                    <div className="glass-card border border-[var(--border)] rounded-2xl p-4 bg-[var(--surface)] text-center">
                      <p className="text-2xl font-extrabold text-[var(--text-primary)]">
                        {summary.averagePercentage !== null ? `${summary.averagePercentage}%` : "—"}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">Avg Score</p>
                    </div>
                    <div className="glass-card border border-[var(--border)] rounded-2xl p-4 bg-[var(--surface)] text-center">
                      <p className="text-2xl font-extrabold text-[var(--text-primary)]">
                        {summary.bestPercentage !== null ? `${summary.bestPercentage}%` : "—"}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">Best Score</p>
                    </div>
                    <div className="glass-card border border-[var(--border)] rounded-2xl p-4 bg-[var(--surface)] text-center">
                      <p className="text-2xl font-extrabold text-[var(--text-primary)]">{summary.topicsAssessed}</p>
                      <p className="text-xs text-[var(--text-muted)]">Topics</p>
                    </div>
                  </div>

                  {historyError && (
                    <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-sm">
                      {historyError}
                    </div>
                  )}

                  {historyLoading ? (
                    <div className="flex justify-center py-10">
                      <Loader2 className="h-6 w-6 animate-spin text-primary" />
                    </div>
                  ) : history.length > 0 ? (
                    <div className="space-y-3">
                      {history.map((item) => (
                        <div
                          key={item.id}
                          className="glass-card border border-[var(--border)] rounded-2xl p-5 bg-[var(--surface)] flex flex-wrap items-center justify-between gap-3"
                        >
                          <div>
                            <p className="text-base font-bold text-[var(--text-primary)]">{item.topic}</p>
                            <p className="text-xs text-[var(--text-muted)]">
                              {item.difficulty || "Standard"} · {item.createdAt ? new Date(item.createdAt).toLocaleString() : "—"}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-xl font-extrabold text-primary">
                              {item.percentage !== null ? `${item.percentage}%` : "—"}
                            </p>
                            {item.score !== null && item.totalQuestions !== null && (
                              <p className="text-xs text-[var(--text-muted)]">
                                {item.score} / {item.totalQuestions}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="glass-card border border-[var(--border)] rounded-3xl p-8 bg-[var(--surface)] text-center text-sm text-[var(--text-muted)]">
                      No assessment attempts recorded yet. Start your first assessment to build your history!
                    </div>
                  )}
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
