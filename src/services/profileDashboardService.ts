import { supabase } from "../lib/supabase";
import type {
  HeatmapDay,
  ResultDistribution,
  ScorePoint,
  TopicBarItem,
} from "../components/analytics/AnalyticsCharts";

export interface DashboardStreak {
  currentStreak: number;
  longestStreak: number;
  totalActiveDays: number;
  lastActivityDate: string | null;
  weeklyActiveDays: number;
  monthlyActiveDays: number;
}

export interface DashboardCourseProgress {
  id: string;
  courseId: string;
  title: string;
  provider: string | null;
  progress: number | null;
  status: string | null;
  evidenceType: "assessment" | "personal_goal" | "provider_verified" | "activity";
  updatedAt: string | null;
}

export interface DashboardQuizAttempt {
  id: string;
  topic: string;
  difficulty: string | null;
  score: number | null;
  date: string | null;
}

export interface DashboardQuizStats {
  totalAttempts: number;
  averageScore: number | null;
  bestScore: number | null;
  improvementDelta: number | null;
  trend: ScorePoint[];
  byTopic: TopicBarItem[];
  distribution: ResultDistribution;
  recentAttempts: DashboardQuizAttempt[];
}

export interface DashboardSkillItem {
  skill: string;
  level: "Learning" | "Developing" | "Proficient";
  assessed: boolean;
  averageScore: number | null;
  attempts: number;
}

export interface DashboardActivityEvent {
  id: string;
  type: "quiz" | "notes" | "interview" | "course" | "session";
  title: string;
  subtitle: string | null;
  timestamp: string;
}

export interface DashboardAchievement {
  id: string;
  title: string;
  description: string;
  earned: boolean;
}

export interface DashboardLibraryItem {
  id: string;
  title: string;
  subtitle: string | null;
  createdAt: string | null;
}

export interface ProfileDashboardData {
  streak: DashboardStreak;
  hasMeaningfulActivity: boolean;
  totalLearningHours: number | null;
  heatmap: HeatmapDay[];
  courses: DashboardCourseProgress[];
  quizStats: DashboardQuizStats;
  skills: DashboardSkillItem[];
  timeline: DashboardActivityEvent[];
  achievements: DashboardAchievement[];
  bookmarks: DashboardLibraryItem[];
  roadmaps: DashboardLibraryItem[];
  materials: DashboardLibraryItem[];
  interviewMaterials: DashboardLibraryItem[];
  tutorSessionsCount: number;
  warnings: string[];
}

function toNumberOrNull(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toStringOrNull(val: unknown): string | null {
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

function toLocalDateKey(input: Date): string {
  const y = input.getFullYear();
  const m = String(input.getMonth() + 1).padStart(2, "0");
  const d = String(input.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shortDateLabel(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function computeStreaksFromDateKeys(dateKeys: Set<string>): {
  current: number;
  longest: number;
  lastDate: string | null;
} {
  if (dateKeys.size === 0) {
    return { current: 0, longest: 0, lastDate: null };
  }

  const sorted = Array.from(dateKeys).sort(); // YYYY-MM-DD ascending
  let longest = 1;
  let run = 1;

  for (let i = 1; i < sorted.length; i++) {
    const prev = new Date(sorted[i - 1] + "T00:00:00");
    const curr = new Date(sorted[i] + "T00:00:00");
    const diffDays = Math.round((curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays === 1) {
      run += 1;
      if (run > longest) longest = run;
    } else if (diffDays > 1) {
      run = 1;
    }
  }

  const today = new Date();
  const todayKey = toLocalDateKey(today);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const yesterdayKey = toLocalDateKey(yesterday);

  let current = 0;
  if (dateKeys.has(todayKey) || dateKeys.has(yesterdayKey)) {
    const cursor = new Date(dateKeys.has(todayKey) ? today : yesterday);
    while (dateKeys.has(toLocalDateKey(cursor))) {
      current += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
  }

  return { current, longest, lastDate: sorted[sorted.length - 1] };
}

export async function fetchProfileDashboardData(userId: string): Promise<ProfileDashboardData> {
  const warnings: string[] = [];

  const [
    streakRes,
    progressRes,
    quizRes,
    activityRes,
    bookmarksRes,
    roadmapsRes,
    materialsRes,
    tutorRes,
  ] = await Promise.allSettled([
    supabase.from("student_streaks").select("*").eq("user_id", userId).maybeSingle(),
    supabase.from("course_progress").select("*").eq("user_id", userId).limit(50),
    supabase.from("quiz_attempts").select("*").eq("user_id", userId).limit(200),
    supabase.from("learning_activity").select("*").eq("user_id", userId).limit(365),
    supabase.from("bookmarked_courses").select("*").eq("user_id", userId).limit(50),
    supabase.from("saved_roadmaps").select("*").eq("user_id", userId).limit(50),
    supabase.from("generated_materials").select("*").eq("user_id", userId).limit(50),
    supabase.from("tutor_sessions").select("id", { count: "exact", head: true }).eq("user_id", userId),
  ]);

  const activeDayCounts = new Map<string, number>();
  const studiedSkills = new Set<string>();
  const timeline: DashboardActivityEvent[] = [];
  let totalDurationMinutes = 0;
  let hasDurationRecords = false;

  // 1. Learning Activity
  if (activityRes.status === "fulfilled") {
    if (activityRes.value.error) {
      const msg = `learning_activity: ${activityRes.value.error.message}`;
      console.error("[Analytics Dashboard] Query error:", msg);
      warnings.push(msg);
    } else if (Array.isArray(activityRes.value.data)) {
      activityRes.value.data.forEach((raw, idx) => {
        const row = raw as Record<string, unknown>;
        const ts = toStringOrNull(row.created_at ?? row.activity_date);
        const typeRaw = toStringOrNull(row.activity_type ?? row.event_type) || "session";
        const topic = toStringOrNull(row.topic ?? row.skill ?? row.subject) || "Learning Session";
        const skill = toStringOrNull(row.skill ?? row.topic ?? row.subject);
        const isPassiveView = typeRaw === "course_viewed" || typeRaw === "external_course_opened";
        if (skill && !isPassiveView) studiedSkills.add(skill);

        const mins = toNumberOrNull(row.duration_minutes ?? row.duration);
        if (mins !== null && mins > 0) {
          hasDurationRecords = true;
          totalDurationMinutes += mins;
        }

        if (ts) {
          // Only meaningful learning events (not passive course views) count toward heatmap & streaks
          if (!isPassiveView) {
            const d = new Date(ts);
            if (!Number.isNaN(d.getTime())) {
              const key = toLocalDateKey(d);
              activeDayCounts.set(key, (activeDayCounts.get(key) ?? 0) + 1);
            }
          }

          timeline.push({
            id: `act-${row.id ?? idx}`,
            type: typeRaw.includes("quiz")
              ? "quiz"
              : typeRaw.includes("note")
                ? "notes"
                : typeRaw.includes("interview")
                  ? "interview"
                  : typeRaw.includes("course")
                    ? "course"
                    : "session",
            title: typeRaw.includes("quiz")
              ? `Completed quiz: ${topic}`
              : typeRaw === "course_viewed"
                ? `Viewed course: ${topic}`
                : typeRaw.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) + `: ${topic}`,
            subtitle: mins !== null ? `${mins} min recorded` : isPassiveView ? "Course view (not counted as completion)" : null,
            timestamp: ts,
          });
        }
      });
    }
  }

  // 2. Quiz Attempts & Performance Analytics
  const parsedAttempts: DashboardQuizAttempt[] = [];
  const topicBuckets = new Map<string, number[]>();
  const distribution: ResultDistribution = { strong: 0, developing: 0, needsReview: 0 };

  if (quizRes.status === "fulfilled") {
    if (quizRes.value.error) {
      const msg = `quiz_attempts: ${quizRes.value.error.message}`;
      console.error("[Analytics Dashboard] Query error:", msg);
      warnings.push(msg);
    } else if (Array.isArray(quizRes.value.data)) {
      quizRes.value.data.forEach((raw, idx) => {
        const row = raw as Record<string, unknown>;
        const topic = toStringOrNull(row.topic ?? row.subject ?? row.course_title) || "General";
        const difficulty = toStringOrNull(row.difficulty ?? row.skill_level);
        const ts = toStringOrNull(row.created_at ?? row.attempted_at);

        let pct = toNumberOrNull(row.percentage ?? row.score_percentage);
        if (pct === null) {
          const score = toNumberOrNull(row.score);
          const total = toNumberOrNull(row.total_questions ?? row.max_score);
          if (score !== null && total !== null && total > 0) {
            pct = (score / total) * 100;
          } else if (score !== null && score <= 100) {
            pct = score;
          }
        }
        const roundedPct = pct !== null ? Math.min(100, Math.max(0, Math.round(pct))) : null;

        parsedAttempts.push({
          id: String(row.id ?? idx),
          topic,
          difficulty,
          score: roundedPct,
          date: ts,
        });

        if (roundedPct !== null) {
          const arr = topicBuckets.get(topic) ?? [];
          arr.push(roundedPct);
          topicBuckets.set(topic, arr);

          if (roundedPct >= 80) distribution.strong += 1;
          else if (roundedPct >= 50) distribution.developing += 1;
          else distribution.needsReview += 1;
        }

        if (ts) {
          const d = new Date(ts);
          if (!Number.isNaN(d.getTime())) {
            const key = toLocalDateKey(d);
            if (!activeDayCounts.has(key)) {
              activeDayCounts.set(key, 1);
            }
          }
          // Avoid duplicate timeline entries if learning_activity already logged this quiz
          if (activityRes.status !== "fulfilled" || !activityRes.value.data?.length) {
            timeline.push({
              id: `quiz-${row.id ?? idx}`,
              type: "quiz",
              title: `Quiz completed: ${topic}`,
              subtitle: roundedPct !== null ? `Score: ${roundedPct}%` : difficulty,
              timestamp: ts,
            });
          }
        }
      });
    }
  }

  parsedAttempts.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const scoredAttempts = parsedAttempts.filter((a) => a.score !== null) as Array<
    DashboardQuizAttempt & { score: number }
  >;

  const averageScore =
    scoredAttempts.length > 0
      ? Math.round(scoredAttempts.reduce((sum, a) => sum + a.score, 0) / scoredAttempts.length)
      : null;
  const bestScore =
    scoredAttempts.length > 0 ? Math.max(...scoredAttempts.map((a) => a.score)) : null;

  let improvementDelta: number | null = null;
  if (scoredAttempts.length >= 2) {
    const mid = Math.floor(scoredAttempts.length / 2);
    const earlierAvg = scoredAttempts.slice(0, mid).reduce((s, a) => s + a.score, 0) / mid;
    const recentAvg =
      scoredAttempts.slice(mid).reduce((s, a) => s + a.score, 0) / (scoredAttempts.length - mid);
    improvementDelta = Math.round(recentAvg - earlierAvg);
  }

  const trend: ScorePoint[] = scoredAttempts.slice(-10).map((a, idx) => ({
    label: a.date ? shortDateLabel(a.date) : `#${idx + 1}`,
    score: a.score,
    topic: a.topic,
  }));

  const byTopic: TopicBarItem[] = Array.from(topicBuckets.entries())
    .map(([topic, scores]) => ({
      topic,
      average: Math.round(scores.reduce((s, n) => s + n, 0) / scores.length),
      attempts: scores.length,
    }))
    .sort((a, b) => b.average - a.average);

  // 3. Build 16-week (112-day) Heatmap from real records
  const heatmap: HeatmapDay[] = [];
  const today = new Date();
  let weeklyActiveDays = 0;
  let monthlyActiveDays = 0;
  for (let i = 111; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = toLocalDateKey(d);
    const count = activeDayCounts.get(key) ?? 0;
    if (count > 0 && i < 7) weeklyActiveDays += 1;
    if (count > 0 && i < 30) monthlyActiveDays += 1;
    heatmap.push({
      date: key,
      count,
      label: d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }),
    });
  }

  const computedStreaks = computeStreaksFromDateKeys(new Set(activeDayCounts.keys()));
  let dbCurrent = 0;
  let dbLongest = 0;
  let dbTotalDays = 0;
  let dbLastDate: string | null = null;
  if (streakRes.status === "fulfilled" && !streakRes.value.error && streakRes.value.data) {
    const row = streakRes.value.data as Record<string, unknown>;
    dbCurrent = toNumberOrNull(row.current_streak) ?? 0;
    dbLongest = toNumberOrNull(row.longest_streak) ?? 0;
    dbTotalDays = toNumberOrNull(row.total_active_days ?? row.active_days) ?? 0;
    dbLastDate = toStringOrNull(row.last_activity_date ?? row.last_active_at ?? row.updated_at);
  }

  const streak: DashboardStreak = {
    currentStreak: Math.max(dbCurrent, computedStreaks.current),
    longestStreak: Math.max(dbLongest, computedStreaks.longest),
    totalActiveDays: Math.max(dbTotalDays, activeDayCounts.size),
    lastActivityDate: dbLastDate || computedStreaks.lastDate,
    weeklyActiveDays,
    monthlyActiveDays,
  };

  // 4. Course Progress (use explicit course_progress rows, and derive honest records from quizzes/activity when missing)
  let courses: DashboardCourseProgress[] = [];
  if (progressRes.status === "fulfilled") {
    if (progressRes.value.error) {
      const msg = `course_progress: ${progressRes.value.error.message}`;
      console.error("[Analytics Dashboard] Query error:", msg);
      warnings.push(msg);
    } else if (Array.isArray(progressRes.value.data)) {
      courses = progressRes.value.data.map((raw, idx) => {
        const row = raw as Record<string, unknown>;
        const pct = toNumberOrNull(row.progress_percentage ?? row.progress ?? row.completion_percentage);
        const evidenceRaw = toStringOrNull(row.evidence_type);
        const evidenceType: DashboardCourseProgress["evidenceType"] =
          evidenceRaw === "provider_verified"
            ? "provider_verified"
            : evidenceRaw === "assessment"
              ? "assessment"
              : evidenceRaw === "activity"
                ? "activity"
                : "personal_goal";
        return {
          id: String(row.id ?? idx),
          courseId: String(row.course_id ?? row.id ?? idx),
          title:
            toStringOrNull(row.course_title ?? row.course_name ?? row.title) ||
            String(row.course_id ?? "Tracked Course"),
          provider: toStringOrNull(row.platform ?? row.provider),
          progress: pct !== null ? Math.min(100, Math.max(0, Math.round(pct))) : null,
          status: toStringOrNull(row.status),
          evidenceType,
          updatedAt: toStringOrNull(row.updated_at ?? row.last_accessed_at ?? row.created_at),
        };
      });
    }
  }

  // Derive course-level engagement records for topics with real assessments when no explicit course_progress row exists
  const existingTitles = new Set(courses.map((c) => c.title.toLowerCase()));
  byTopic.forEach((topicStat) => {
    if (!existingTitles.has(topicStat.topic.toLowerCase())) {
      const latestAttempt = parsedAttempts
        .filter((a) => a.topic.toLowerCase() === topicStat.topic.toLowerCase())
        .pop();
      courses.push({
        id: `derived-${topicStat.topic.toLowerCase().replace(/\s+/g, "-")}`,
        courseId: topicStat.topic.toLowerCase().replace(/\s+/g, "-"),
        title: topicStat.topic,
        provider: "Lumina AI Assessment",
        progress: topicStat.average,
        status: topicStat.average >= 80 ? "Learning goal completed" : "Assessment in progress",
        evidenceType: "assessment",
        updatedAt: latestAttempt?.date ?? null,
      });
    }
  });

  // 5. Skills & Upskilling (transparent assessment-based thresholds)
  const skillsMap = new Map<string, DashboardSkillItem>();
  byTopic.forEach((item) => {
    const level: DashboardSkillItem["level"] =
      item.average >= 80 ? "Proficient" : item.average >= 50 ? "Developing" : "Learning";
    skillsMap.set(item.topic.toLowerCase(), {
      skill: item.topic,
      level,
      assessed: true,
      averageScore: item.average,
      attempts: item.attempts,
    });
  });

  studiedSkills.forEach((skill) => {
    if (!skillsMap.has(skill.toLowerCase())) {
      skillsMap.set(skill.toLowerCase(), {
        skill,
        level: "Learning",
        assessed: false,
        averageScore: null,
        attempts: 0,
      });
    }
  });

  const skills = Array.from(skillsMap.values()).sort((a, b) => {
    if (a.assessed !== b.assessed) return a.assessed ? -1 : 1;
    return (b.averageScore ?? 0) - (a.averageScore ?? 0);
  });

  // 6. Learning Library
  const bookmarks: DashboardLibraryItem[] =
    bookmarksRes.status === "fulfilled" && !bookmarksRes.value.error && Array.isArray(bookmarksRes.value.data)
      ? bookmarksRes.value.data.map((raw, idx) => {
          const row = raw as Record<string, unknown>;
          return {
            id: String(row.id ?? row.course_id ?? idx),
            title: toStringOrNull(row.course_title ?? row.course_name ?? row.title) || "Bookmarked Course",
            subtitle: toStringOrNull(row.platform),
            createdAt: toStringOrNull(row.created_at),
          };
        })
      : [];

  const roadmaps: DashboardLibraryItem[] =
    roadmapsRes.status === "fulfilled" && !roadmapsRes.value.error && Array.isArray(roadmapsRes.value.data)
      ? roadmapsRes.value.data.map((raw, idx) => {
          const row = raw as Record<string, unknown>;
          return {
            id: String(row.id ?? idx),
            title: toStringOrNull(row.learning_goal ?? row.title) || "Saved Roadmap",
            subtitle: toStringOrNull(row.skill_level ?? row.difficulty),
            createdAt: toStringOrNull(row.created_at),
          };
        })
      : [];

  const allMaterials: DashboardLibraryItem[] = [];
  const interviewMaterials: DashboardLibraryItem[] = [];

  if (materialsRes.status === "fulfilled" && !materialsRes.value.error && Array.isArray(materialsRes.value.data)) {
    materialsRes.value.data.forEach((raw, idx) => {
      const row = raw as Record<string, unknown>;
      const type = toStringOrNull(row.material_type ?? row.type) || "notes";
      const item: DashboardLibraryItem = {
        id: String(row.id ?? idx),
        title: toStringOrNull(row.title ?? row.topic ?? row.course_title) || "Study Material",
        subtitle: type,
        createdAt: toStringOrNull(row.created_at),
      };
      allMaterials.push(item);
      if (type.toLowerCase().includes("interview")) {
        interviewMaterials.push(item);
      }
      if (item.createdAt) {
        timeline.push({
          id: `mat-${item.id}`,
          type: type.toLowerCase().includes("interview") ? "interview" : "notes",
          title: `Generated ${type.replace(/_/g, " ")}: ${item.title}`,
          subtitle: "Study resource saved (not counted as assessment mastery)",
          timestamp: item.createdAt,
        });
      }
    });
  }

  const tutorSessionsCount =
    tutorRes.status === "fulfilled" && !tutorRes.value.error ? tutorRes.value.count ?? 0 : 0;

  // 7. Achievements computed strictly from real records
  const completedCoursesCount = courses.filter(
    (c) => c.status === "completed" || (c.progress !== null && c.progress >= 100)
  ).length;

  const achievements: DashboardAchievement[] = [
    {
      id: "first-quiz",
      title: "First Assessment Completed",
      description: "Complete your first practice quiz.",
      earned: parsedAttempts.length >= 1,
    },
    {
      id: "seven-day-streak",
      title: "7-Day Learning Streak",
      description: "Maintain meaningful learning activity for 7 consecutive days.",
      earned: streak.longestStreak >= 7,
    },
    {
      id: "first-goal",
      title: "First Learning Goal Achieved",
      description: "Reach 100% completion on a tracked learning goal.",
      earned: completedCoursesCount >= 1,
    },
    {
      id: "improved-score",
      title: "Performance Improver",
      description: "Improve your average score across multiple quiz attempts.",
      earned: improvementDelta !== null && improvementDelta > 0,
    },
    {
      id: "multi-topic",
      title: "Multi-Topic Explorer",
      description: "Complete assessments across 3 or more distinct topics.",
      earned: byTopic.length >= 3,
    },
    {
      id: "high-score",
      title: "Strong Mastery",
      description: "Score 80% or higher on an assessment.",
      earned: bestScore !== null && bestScore >= 80,
    },
  ];

  timeline.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return {
    streak,
    hasMeaningfulActivity: activeDayCounts.size > 0 || parsedAttempts.length > 0,
    totalLearningHours: hasDurationRecords ? Math.round((totalDurationMinutes / 60) * 10) / 10 : null,
    heatmap,
    courses,
    quizStats: {
      totalAttempts: parsedAttempts.length,
      averageScore,
      bestScore,
      improvementDelta,
      trend,
      byTopic,
      distribution,
      recentAttempts: [...parsedAttempts].reverse().slice(0, 6),
    },
    skills,
    timeline: timeline.slice(0, 12),
    achievements,
    bookmarks,
    roadmaps,
    materials: allMaterials,
    interviewMaterials,
    tutorSessionsCount,
    warnings,
  };
}
