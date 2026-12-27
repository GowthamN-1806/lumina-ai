import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "motion/react";
import {
  User, Mail, ShieldCheck, LogOut, Save, Loader2, CheckCircle2, AlertCircle,
  ArrowLeft, Flame, Trophy, Calendar, Clock, BookOpen, Target, BarChart3,
  Award, Bookmark, Compass, FileText, Briefcase, MessageSquare, Pencil, X,
  TrendingUp, TrendingDown, Lock, Sparkles, ChevronRight, RefreshCw
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ANALYTICS_UPDATED_EVENT } from "../services/learningActivityService";
import {
  fetchProfileDashboardData,
  type ProfileDashboardData,
} from "../services/profileDashboardService";
import {
  ActivityHeatmap,
  ResultDonutChart,
  ScoreTrendLineChart,
  TopicBarChart,
} from "./analytics/AnalyticsCharts";

function formatDate(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatDateTime(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function KpiCard({
  icon: Icon,
  label,
  value,
  hint,
  accentClass,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  hint: string;
  accentClass: string;
}) {
  return (
    <div className="glass-card border border-[var(--border)] rounded-2xl p-5 sm:p-6 bg-[var(--surface)] flex flex-col justify-between space-y-3 hover:border-primary/40 transition-all">
      <div className="flex items-center justify-between">
        <span className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--text-muted)]">
          {label}
        </span>
        <div className={`p-2 rounded-xl border ${accentClass}`}>
          <Icon className="h-4.5 w-4.5" />
        </div>
      </div>
      <div>
        <p className="text-2xl sm:text-3xl font-extrabold text-[var(--text-primary)] tracking-tight">
          {value}
        </p>
        <p className="text-xs text-[var(--text-muted)] mt-1">{hint}</p>
      </div>
    </div>
  );
}

export default function ProfilePage() {
  const navigate = useNavigate();
  const { user, profile, loading, profileLoading, updateProfile, signOut } = useAuth();

  const [fullName, setFullName] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [dashboard, setDashboard] = useState<ProfileDashboardData | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);

  useEffect(() => {
    setFullName(profile?.full_name || user?.user_metadata?.full_name || user?.user_metadata?.name || "");
  }, [profile, user]);

  const loadDashboard = React.useCallback(async () => {
    if (!user?.id) {
      setDashboard(null);
      return;
    }
    setDashboardLoading(true);
    try {
      const data = await fetchProfileDashboardData(user.id);
      setDashboard(data);
    } catch {
      setDashboard(null);
    } finally {
      setDashboardLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    void loadDashboard();
    const handleRefresh = () => {
      if (user?.id) {
        void loadDashboard();
      }
    };
    window.addEventListener("focus", handleRefresh);
    window.addEventListener(ANALYTICS_UPDATED_EVENT, handleRefresh);
    return () => {
      window.removeEventListener("focus", handleRefresh);
      window.removeEventListener(ANALYTICS_UPDATED_EVENT, handleRefresh);
    };
  }, [loadDashboard, user?.id]);

  if (loading) {
    return (
      <div className="min-h-[75vh] flex items-center justify-center pt-28 pb-16">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-[75vh] flex items-center justify-center px-4 pt-28 pb-16">
        <div className="glass-card border border-[var(--border)] rounded-3xl p-8 sm:p-10 max-w-md w-full text-center space-y-5 bg-[var(--surface)]">
          <div className="mx-auto h-16 w-16 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
            <BarChart3 className="h-8 w-8" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text-primary)]">
            Learning Analytics
          </h1>
          <p className="text-sm sm:text-[15px] text-[var(--text-muted)] leading-relaxed">
            Sign in to view your personalized learning streak, course progress, quiz performance analytics, skills, and achievements.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <Link to="/login" state={{ from: "/profile" }} className="flex-1 py-3.5 btn-premium-primary text-sm font-bold">
              Sign In
            </Link>
            <Link to="/signup" className="flex-1 py-3.5 btn-premium-secondary text-sm font-semibold">
              Create Account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const displayName = profile?.full_name || user.user_metadata?.full_name || user.email?.split("@")[0] || "Scholar";
  const avatarUrl = profile?.avatar_url || user.user_metadata?.avatar_url || user.user_metadata?.picture || null;
  const initials = displayName
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part: string) => part[0]?.toUpperCase())
    .join("");
  const isEmailVerified = Boolean(user.email_confirmed_at);
  const provider = user.app_metadata?.provider || "email";
  const createdAt = formatDate(user.created_at || profile?.created_at);

  const completedCourses = dashboard
    ? dashboard.courses.filter((c) => c.status === "completed" || (c.progress !== null && c.progress >= 100))
    : [];
  const inProgressCourses = dashboard
    ? dashboard.courses.filter((c) => c.status !== "completed" && (c.progress === null || c.progress < 100))
    : [];
  const assessedSkillsCount = dashboard ? dashboard.skills.filter((s) => s.assessed).length : 0;
  const earnedAchievementsCount = dashboard ? dashboard.achievements.filter((a) => a.earned).length : 0;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);

    if (!fullName.trim()) {
      setStatusMessage({ type: "error", text: "Display name cannot be empty." });
      return;
    }

    setSaving(true);
    const { error } = await updateProfile({ full_name: fullName.trim() });
    setSaving(false);

    if (error) {
      setStatusMessage({ type: "error", text: error });
    } else {
      setStatusMessage({ type: "success", text: "Profile updated successfully." });
      setEditOpen(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    navigate("/");
  };

  const evidenceLabel = (type: string) => {
    if (type === "provider_verified") return "Provider verified";
    if (type === "assessment") return "Assessment-verified";
    if (type === "activity") return "Activity detected";
    return "Personal learning goal";
  };

  const skillBadgeClass = (level: string, assessed: boolean) => {
    if (!assessed) return "bg-[var(--surface-secondary)] text-[var(--text-muted)] border-[var(--border)]";
    if (level === "Proficient") return "bg-emerald-500/10 text-emerald-500 border-emerald-500/25";
    if (level === "Developing") return "bg-primary/10 text-primary border-primary/25";
    return "bg-amber-500/10 text-amber-500 border-amber-500/25";
  };

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 pt-28 pb-28">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="space-y-8"
      >
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Link
            to="/"
            className="inline-flex items-center space-x-2 text-sm sm:text-[15px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
          >
            <ArrowLeft className="h-4.5 w-4.5" />
            <span>Back to Home</span>
          </Link>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={dashboardLoading}
              className="inline-flex items-center space-x-2 px-4 py-2.5 rounded-xl text-sm font-bold text-[var(--text-primary)] bg-[var(--surface-secondary)] border border-[var(--border)] hover:border-primary/40 hover:text-primary disabled:opacity-60 cursor-pointer"
              title="Refresh learning analytics"
            >
              <RefreshCw className={`h-4 w-4 ${dashboardLoading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setStatusMessage(null);
                setEditOpen((prev) => !prev);
              }}
              className="inline-flex items-center space-x-2 px-4.5 py-2.5 rounded-xl text-sm font-bold text-[var(--text-primary)] bg-[var(--surface-secondary)] border border-[var(--border)] hover:border-primary/40 hover:text-primary cursor-pointer"
            >
              {editOpen ? <X className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
              <span>{editOpen ? "Close Editor" : "Edit Profile"}</span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center space-x-2 px-4.5 py-2.5 rounded-xl text-sm font-bold text-rose-500 bg-rose-500/10 border border-rose-500/20 hover:bg-rose-500/20 cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>

        {/* A. Student Overview Header */}
        <section className="glass-card border border-[var(--border)] rounded-3xl p-7 sm:p-10 bg-[var(--surface)] shadow-[var(--shadow-lg)] relative overflow-hidden">
          <div className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-primary/15 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 -left-24 h-56 w-56 rounded-full bg-secondary/10 blur-3xl" />

          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="flex flex-col sm:flex-row sm:items-center gap-5 min-w-0">
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt={displayName}
                  className="h-22 w-22 rounded-2xl object-cover border-2 border-primary/35 shadow-xl shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="h-22 w-22 rounded-2xl bg-gradient-to-tr from-primary to-secondary flex items-center justify-center text-white text-3xl font-extrabold shadow-xl shrink-0">
                  {initials || "S"}
                </div>
              )}

              <div className="space-y-2 min-w-0">
                <div className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-mono font-bold uppercase tracking-wider">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Student Analytics Dashboard</span>
                </div>
                <h1 className="text-3xl sm:text-4xl font-extrabold text-[var(--text-primary)] tracking-tight truncate">
                  {displayName}
                </h1>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-[var(--text-muted)]">
                  <span className="inline-flex items-center space-x-1.5">
                    <Mail className="h-4 w-4 text-primary" />
                    <span className="truncate">{user.email}</span>
                  </span>
                  <span className="inline-flex items-center space-x-1.5">
                    <Calendar className="h-4 w-4 text-secondary" />
                    <span>Member since {createdAt}</span>
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold uppercase bg-primary/10 text-primary border border-primary/20">
                    {provider}
                  </span>
                  {isEmailVerified && (
                    <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>Verified</span>
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 shrink-0">
              <Link
                to="/tutor"
                className="inline-flex items-center space-x-2 px-5 py-3 btn-premium-primary text-sm font-bold shadow-lg shadow-primary/25"
              >
                <MessageSquare className="h-4.5 w-4.5" />
                <span>Ask AI Tutor</span>
              </Link>
              <Link
                to="/"
                className="inline-flex items-center space-x-2 px-5 py-3 btn-premium-secondary text-sm font-semibold"
              >
                <Compass className="h-4.5 w-4.5" />
                <span>Explore Courses</span>
              </Link>
            </div>
          </div>

          {statusMessage && !editOpen && (
            <div
              role="status"
              className={`relative z-10 mt-5 flex items-center space-x-2.5 p-3.5 rounded-2xl border text-sm ${
                statusMessage.type === "success"
                  ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-500"
                  : "bg-rose-500/10 border-rose-500/25 text-rose-500"
              }`}
            >
              {statusMessage.type === "success" ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {/* Collapsible Profile Editor */}
          <AnimatePresence initial={false}>
            {editOpen && (
              <motion.form
                onSubmit={handleSave}
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.22 }}
                className="relative z-10 overflow-hidden"
              >
                <div className="mt-7 pt-7 border-t border-[var(--border)] space-y-4">
                  {statusMessage && (
                    <div
                      role="status"
                      className={`flex items-start space-x-2.5 p-3.5 rounded-2xl border text-sm ${
                        statusMessage.type === "success"
                          ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-500"
                          : "bg-rose-500/10 border-rose-500/25 text-rose-500"
                      }`}
                    >
                      {statusMessage.type === "success" ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      )}
                      <span>{statusMessage.text}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label htmlFor="profile-name" className="block text-sm font-semibold text-[var(--text-primary)]">
                        Full Name
                      </label>
                      <input
                        id="profile-name"
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Your full name"
                        className="w-full px-4 py-3.5 rounded-xl bg-[var(--input)] border border-[var(--input-border)] text-[var(--text-primary)] text-sm sm:text-[15px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
                      />
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="profile-email" className="block text-sm font-semibold text-[var(--text-primary)]">
                        Email Address (Auth Account)
                      </label>
                      <input
                        id="profile-email"
                        type="email"
                        value={user.email || ""}
                        disabled
                        className="w-full px-4 py-3.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border)] text-[var(--text-muted)] text-sm cursor-not-allowed opacity-80"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={saving || profileLoading}
                      className="px-6 py-3 btn-premium-primary text-sm font-bold inline-flex items-center space-x-2 disabled:opacity-60"
                    >
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                      <span>{saving ? "Saving..." : "Save Changes"}</span>
                    </button>
                    <Link to="/forgot-password" className="px-5 py-3 btn-premium-secondary text-sm font-semibold">
                      Change Password
                    </Link>
                  </div>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
        </section>

        {/* Diagnostic notice when any analytics table query fails */}
        {dashboard && dashboard.warnings.length > 0 && (
          <div
            role="alert"
            className="flex items-start space-x-3 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-500 text-xs sm:text-sm"
          >
            <AlertCircle className="h-4.5 w-4.5 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">Some analytics tables could not be loaded:</p>
              <p className="font-mono text-xs break-all opacity-90">{dashboard.warnings.join(" | ")}</p>
            </div>
          </div>
        )}

        {/* B. Key Performance Indicators */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl sm:text-2xl font-extrabold text-[var(--text-primary)]">
              Performance Snapshot
            </h2>
            {dashboardLoading && <Loader2 className="h-5 w-5 animate-spin text-primary" />}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            <KpiCard
              icon={Flame}
              label="Current Streak"
              value={dashboard && dashboard.hasMeaningfulActivity ? `${dashboard.streak.currentStreak}d` : "—"}
              hint={dashboard?.hasMeaningfulActivity ? `Last active: ${formatDate(dashboard.streak.lastActivityDate)}` : "Complete a quiz to start"}
              accentClass="bg-amber-500/10 text-amber-500 border-amber-500/20"
            />
            <KpiCard
              icon={Trophy}
              label="Longest Streak"
              value={dashboard && dashboard.streak.longestStreak > 0 ? `${dashboard.streak.longestStreak}d` : "—"}
              hint={dashboard?.streak.longestStreak ? "Best consecutive run" : "No streak recorded yet"}
              accentClass="bg-primary/10 text-primary border-primary/20"
            />
            <KpiCard
              icon={Calendar}
              label="Learning Days"
              value={dashboard && dashboard.streak.totalActiveDays > 0 ? String(dashboard.streak.totalActiveDays) : "—"}
              hint={dashboard?.streak.monthlyActiveDays ? `${dashboard.streak.monthlyActiveDays} in last 30 days` : "Meaningful activity days"}
              accentClass="bg-secondary/10 text-secondary border-secondary/20"
            />
            <KpiCard
              icon={Clock}
              label="Recorded Hours"
              value={dashboard?.totalLearningHours !== null && dashboard?.totalLearningHours !== undefined ? `${dashboard.totalLearningHours}h` : "—"}
              hint={dashboard?.totalLearningHours !== null && dashboard?.totalLearningHours !== undefined ? "From timed sessions" : "No timed sessions logged"}
              accentClass="bg-emerald-500/10 text-emerald-500 border-emerald-500/20"
            />
            <KpiCard
              icon={BookOpen}
              label="Courses Tracked"
              value={dashboard && dashboard.courses.length > 0 ? String(dashboard.courses.length) : "—"}
              hint={dashboard?.courses.length ? `${inProgressCourses.length} in progress` : "No cloud courses yet"}
              accentClass="bg-secondary/10 text-secondary border-secondary/20"
            />
            <KpiCard
              icon={Target}
              label="Goals Completed"
              value={dashboard && dashboard.courses.length > 0 ? String(completedCourses.length) : "—"}
              hint={completedCourses.length > 0 ? "Verified learning goals" : "Set or complete a goal"}
              accentClass="bg-emerald-500/10 text-emerald-500 border-emerald-500/20"
            />
            <KpiCard
              icon={BarChart3}
              label="Avg Quiz Score"
              value={dashboard?.quizStats.averageScore !== null && dashboard?.quizStats.averageScore !== undefined ? `${dashboard.quizStats.averageScore}%` : "—"}
              hint={dashboard?.quizStats.totalAttempts ? `${dashboard.quizStats.totalAttempts} quiz attempt(s)` : "No quizzes completed yet"}
              accentClass="bg-primary/10 text-primary border-primary/20"
            />
            <KpiCard
              icon={Award}
              label="Skills Assessed"
              value={assessedSkillsCount > 0 ? String(assessedSkillsCount) : "—"}
              hint={assessedSkillsCount > 0 ? "Backed by quiz results" : "Complete topic quizzes"}
              accentClass="bg-amber-500/10 text-amber-500 border-amber-500/20"
            />
          </div>
        </section>

        {/* C. Learning Activity Heatmap */}
        <section className="glass-card border border-[var(--border)] rounded-3xl p-6 sm:p-8 bg-[var(--surface)] space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold text-[var(--text-primary)] flex items-center space-x-2.5">
                <Flame className="h-5 w-5 text-amber-500" />
                <span>Learning Activity Consistency</span>
              </h2>
              <p className="text-sm text-[var(--text-muted)] mt-1">
                Last 16 weeks of meaningful recorded learning activity (quizzes and timed study events — not mere logins).
              </p>
            </div>
            {dashboard && (
              <div className="flex items-center gap-4 text-xs sm:text-sm font-mono shrink-0">
                <span className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border)]">
                  7d: <strong className="text-primary">{dashboard.streak.weeklyActiveDays}</strong> active
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border)]">
                  30d: <strong className="text-emerald-500">{dashboard.streak.monthlyActiveDays}</strong> active
                </span>
              </div>
            )}
          </div>

          {dashboard ? (
            <ActivityHeatmap days={dashboard.heatmap} />
          ) : (
            <div className="py-8 text-center text-sm text-[var(--text-muted)]">Loading activity graph...</div>
          )}
        </section>

        {/* E. Assessment & Performance Analytics */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl sm:text-2xl font-extrabold text-[var(--text-primary)]">
              Assessment &amp; Performance Analytics
            </h2>
            {dashboard?.quizStats.improvementDelta !== null && dashboard?.quizStats.improvementDelta !== undefined && (
              <span
                className={`inline-flex items-center space-x-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold border ${
                  dashboard.quizStats.improvementDelta >= 0
                    ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/25"
                    : "bg-amber-500/10 text-amber-500 border-amber-500/25"
                }`}
              >
                {dashboard.quizStats.improvementDelta >= 0 ? (
                  <TrendingUp className="h-3.5 w-3.5" />
                ) : (
                  <TrendingDown className="h-3.5 w-3.5" />
                )}
                <span>
                  {dashboard.quizStats.improvementDelta >= 0 ? "+" : ""}
                  {dashboard.quizStats.improvementDelta}% recent trend
                </span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 glass-card border border-[var(--border)] rounded-3xl p-6 sm:p-7 bg-[var(--surface)] space-y-4">
              <h3 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">Score Progression</h3>
              <ScoreTrendLineChart points={dashboard?.quizStats.trend ?? []} />
            </div>

            <div className="lg:col-span-5 glass-card border border-[var(--border)] rounded-3xl p-6 sm:p-7 bg-[var(--surface)] space-y-4">
              <h3 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">Result Distribution</h3>
              <ResultDonutChart data={dashboard?.quizStats.distribution ?? { strong: 0, developing: 0, needsReview: 0 }} />
            </div>

            <div className="lg:col-span-12 glass-card border border-[var(--border)] rounded-3xl p-6 sm:p-7 bg-[var(--surface)] space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">Topic-Wise Performance</h3>
                {dashboard?.quizStats.bestScore !== null && dashboard?.quizStats.bestScore !== undefined && (
                  <span className="text-xs font-mono font-bold text-emerald-500">
                    Highest Score: {dashboard.quizStats.bestScore}%
                  </span>
                )}
              </div>
              <TopicBarChart items={dashboard?.quizStats.byTopic ?? []} />
            </div>
          </div>
        </section>

        {/* D. Course Progress + F. Skills & Upskilling */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 glass-card border border-[var(--border)] rounded-3xl p-6 sm:p-8 bg-[var(--surface)] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-extrabold text-[var(--text-primary)] flex items-center space-x-2">
                  <BookOpen className="h-5 w-5 text-secondary" />
                  <span>Course Progress</span>
                </h2>
                <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-1">
                  Personal learning goals are clearly separated from assessment-verified or provider-confirmed completion.
                </p>
              </div>
              {dashboard && dashboard.courses.length > 0 && (
                <span className="text-xs font-mono text-[var(--text-muted)]">
                  {completedCourses.length} completed · {inProgressCourses.length} active
                </span>
              )}
            </div>

            {dashboard && dashboard.courses.length > 0 ? (
              <div className="space-y-3.5">
                {dashboard.courses.slice(0, 6).map((course) => (
                  <div
                    key={course.id}
                    className="p-4 sm:p-5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm sm:text-base font-bold text-[var(--text-primary)] truncate">
                          {course.title}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)] mt-0.5">
                          {course.provider && <span>{course.provider}</span>}
                          <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-semibold">
                            {evidenceLabel(course.evidenceType)}
                          </span>
                          <span>Updated {formatDate(course.updatedAt)}</span>
                        </div>
                      </div>
                      <span className="text-sm font-mono font-extrabold text-primary shrink-0">
                        {course.progress !== null ? `${course.progress}%` : course.status || "Tracked"}
                      </span>
                    </div>
                    {course.progress !== null && (
                      <div className="h-2.5 w-full rounded-full bg-[var(--background)] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${course.progress >= 100 ? "bg-emerald-500" : "bg-primary"}`}
                          style={{ width: `${course.progress}%` }}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-6 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] text-center space-y-2">
                <p className="text-sm font-semibold text-[var(--text-primary)]">No tracked cloud courses yet</p>
                <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
                  External provider completions are never fabricated or assumed from link clicks. Local bookmarks remain available on your Dashboard.
                </p>
              </div>
            )}
          </section>

          <section className="lg:col-span-5 glass-card border border-[var(--border)] rounded-3xl p-6 sm:p-8 bg-[var(--surface)] space-y-5">
            <div>
              <h2 className="text-xl font-extrabold text-[var(--text-primary)] flex items-center space-x-2">
                <Award className="h-5 w-5 text-emerald-500" />
                <span>Skills &amp; Upskilling</span>
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Levels use quiz evidence: Learning (&lt;50% or unassessed), Developing (50–79%), Proficient (≥80%).
              </p>
            </div>

            {dashboard && dashboard.skills.length > 0 ? (
              <div className="space-y-3">
                {dashboard.skills.slice(0, 8).map((item) => (
                  <div
                    key={item.skill}
                    className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[var(--text-primary)] truncate">{item.skill}</p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {item.assessed
                          ? `${item.attempts} assessment(s) · Avg ${item.averageScore}%`
                          : "Studied · Not yet assessed"}
                      </p>
                    </div>
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-bold border shrink-0 ${skillBadgeClass(item.level, item.assessed)}`}
                    >
                      {item.level}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-6 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] text-center">
                <p className="text-sm text-[var(--text-muted)]">
                  Complete practice quizzes on any topic to earn transparent assessment-based skill levels here.
                </p>
              </div>
            )}
          </section>
        </div>

        {/* G. Achievements & Learning History Timeline */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-6 glass-card border border-[var(--border)] rounded-3xl p-6 sm:p-8 bg-[var(--surface)] space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-extrabold text-[var(--text-primary)] flex items-center space-x-2">
                <Trophy className="h-5 w-5 text-amber-500" />
                <span>Achievements</span>
              </h2>
              <span className="text-xs font-mono font-bold text-primary">
                {earnedAchievementsCount}/{dashboard?.achievements.length ?? 6} earned
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {(dashboard?.achievements ?? []).map((ach) => (
                <div
                  key={ach.id}
                  className={`p-4 rounded-2xl border flex items-start space-x-3 transition-all ${
                    ach.earned
                      ? "bg-primary/10 border-primary/30"
                      : "bg-[var(--surface-secondary)] border-[var(--border)] opacity-65"
                  }`}
                >
                  <div
                    className={`p-2 rounded-xl shrink-0 ${
                      ach.earned ? "bg-emerald-500/20 text-emerald-500" : "bg-[var(--background)] text-[var(--text-muted)]"
                    }`}
                  >
                    {ach.earned ? <CheckCircle2 className="h-4.5 w-4.5" /> : <Lock className="h-4.5 w-4.5" />}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[var(--text-primary)] leading-snug">{ach.title}</p>
                    <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">{ach.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="lg:col-span-6 glass-card border border-[var(--border)] rounded-3xl p-6 sm:p-8 bg-[var(--surface)] space-y-5">
            <h2 className="text-xl font-extrabold text-[var(--text-primary)] flex items-center space-x-2">
              <Clock className="h-5 w-5 text-primary" />
              <span>Learning Timeline</span>
            </h2>

            {dashboard && dashboard.timeline.length > 0 ? (
              <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
                {dashboard.timeline.map((event) => (
                  <div
                    key={event.id}
                    className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--text-primary)] truncate">{event.title}</p>
                      {event.subtitle && (
                        <p className="text-xs text-[var(--text-muted)] mt-0.5">{event.subtitle}</p>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-[var(--text-muted)] shrink-0">
                      {formatDateTime(event.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-6 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] text-center">
                <p className="text-sm text-[var(--text-muted)]">
                  Your recorded quizzes, generated notes, interview prep, and learning sessions will appear here chronologically.
                </p>
              </div>
            )}
          </section>
        </div>

        {/* H. Learning Library */}
        <section className="glass-card border border-[var(--border)] rounded-3xl p-6 sm:p-8 bg-[var(--surface)] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-extrabold text-[var(--text-primary)] flex items-center space-x-2">
              <Bookmark className="h-5 w-5 text-primary" />
              <span>Learning Library</span>
            </h2>
            <Link to="/" className="inline-flex items-center space-x-1 text-sm font-bold text-primary hover:underline">
              <span>Open Main Dashboard</span>
              <ChevronRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] text-center space-y-1.5">
              <Bookmark className="h-5 w-5 mx-auto text-primary" />
              <p className="text-2xl font-extrabold text-[var(--text-primary)]">{dashboard?.bookmarks.length ?? 0}</p>
              <p className="text-xs font-semibold text-[var(--text-muted)]">Bookmarked Courses</p>
            </div>
            <div className="p-5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] text-center space-y-1.5">
              <Compass className="h-5 w-5 mx-auto text-secondary" />
              <p className="text-2xl font-extrabold text-[var(--text-primary)]">{dashboard?.roadmaps.length ?? 0}</p>
              <p className="text-xs font-semibold text-[var(--text-muted)]">Saved Roadmaps</p>
            </div>
            <div className="p-5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] text-center space-y-1.5">
              <FileText className="h-5 w-5 mx-auto text-emerald-500" />
              <p className="text-2xl font-extrabold text-[var(--text-primary)]">{dashboard?.materials.length ?? 0}</p>
              <p className="text-xs font-semibold text-[var(--text-muted)]">Study Materials</p>
            </div>
            <div className="p-5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] text-center space-y-1.5">
              <Briefcase className="h-5 w-5 mx-auto text-amber-500" />
              <p className="text-2xl font-extrabold text-[var(--text-primary)]">{dashboard?.interviewMaterials.length ?? 0}</p>
              <p className="text-xs font-semibold text-[var(--text-muted)]">Interview Guides</p>
            </div>
          </div>
        </section>
      </motion.div>
    </div>
  );
}
