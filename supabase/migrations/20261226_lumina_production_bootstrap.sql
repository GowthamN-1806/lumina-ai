-- ============================================================================
-- LUMINA AI — Consolidated Production Bootstrap Migration
-- Target: Fresh empty Supabase project (lumina-ai-production-new)
--
-- SAFETY NOTES:
--   - Does NOT drop tables, disable RLS, insert fake data, or store secrets.
--   - Preserves all existing table names and column expectations used by the
--     LUMINA AI frontend services (AuthContext, learningActivityService,
--     profileDashboardService, assessmentService).
--   - Safe to re-run (uses IF NOT EXISTS / DROP ... IF EXISTS).
--   - Do NOT run against the old Supabase project.
--   - Execute manually in the new Supabase project's SQL Editor after review.
-- ============================================================================

-- Ensure gen_random_uuid() is available
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. UTILITY FUNCTIONS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Automatically create a public.profiles row when a new auth.users record is
-- inserted (covers both verified email/password and Google OAuth signups).
-- Intentionally does NOT store email on public.profiles; the app reads email
-- directly from Supabase Auth (auth.users / session.user.email).
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name text;
  v_avatar_url text;
BEGIN
  v_full_name := NULLIF(
    btrim(
      COALESCE(
        NEW.raw_user_meta_data ->> 'full_name',
        NEW.raw_user_meta_data ->> 'name',
        split_part(COALESCE(NEW.email, ''), '@', 1),
        'Scholar'
      )
    ),
    ''
  );

  v_avatar_url := NULLIF(
    btrim(
      COALESCE(
        NEW.raw_user_meta_data ->> 'avatar_url',
        NEW.raw_user_meta_data ->> 'picture',
        ''
      )
    ),
    ''
  );

  INSERT INTO public.profiles (id, full_name, avatar_url)
  VALUES (NEW.id, COALESCE(v_full_name, 'Scholar'), v_avatar_url)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

-- ============================================================================
-- 2. TABLES (ordered for foreign-key dependencies)
-- ============================================================================

-- 2.1 profiles (1:1 with auth.users; intentionally no email column)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  full_name text,
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2.2 saved_roadmaps
CREATE TABLE IF NOT EXISTS public.saved_roadmaps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  learning_goal text NOT NULL,
  skill_level text,
  daily_study_time text,
  completion_target text,
  roadmap_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2.3 bookmarked_courses
CREATE TABLE IF NOT EXISTS public.bookmarked_courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  course_id text NOT NULL,
  course_title text NOT NULL,
  platform text,
  course_url text,
  difficulty text,
  course_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_bookmarked_courses_user_course UNIQUE (user_id, course_id)
);

-- 2.4 course_progress
CREATE TABLE IF NOT EXISTS public.course_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  course_id text NOT NULL,
  course_title text,
  platform text,
  progress_percentage numeric NOT NULL DEFAULT 0
    CHECK (progress_percentage >= 0 AND progress_percentage <= 100),
  status text NOT NULL DEFAULT 'in_progress',
  evidence_type text NOT NULL DEFAULT 'personal_goal'
    CHECK (evidence_type IN ('assessment', 'personal_goal', 'provider_verified', 'activity')),
  completed_phases jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_accessed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_course_progress_user_course UNIQUE (user_id, course_id)
);

-- 2.5 generated_materials
CREATE TABLE IF NOT EXISTS public.generated_materials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  course_id text,
  material_type text NOT NULL
    CHECK (material_type IN ('notes', 'interview_prep', 'revision', 'quiz')),
  title text NOT NULL,
  topic text,
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2.6 quiz_attempts (includes Assessment Foundation columns from 20261224_assessment_foundation.sql)
CREATE TABLE IF NOT EXISTS public.quiz_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  course_id text,
  material_id uuid REFERENCES public.generated_materials (id) ON DELETE SET NULL,
  source_key text,
  score numeric NOT NULL,
  total_questions integer NOT NULL CHECK (total_questions > 0),
  answers jsonb NOT NULL DEFAULT '[]'::jsonb,
  completed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  difficulty text,
  attempt_id text,
  assessment_id text,
  assessment_type text,
  subject text,
  question_source text,
  correct_answers integer,
  incorrect_answers integer,
  time_taken_seconds integer CHECK (time_taken_seconds IS NULL OR time_taken_seconds >= 0),
  percentage numeric CHECK (percentage IS NULL OR (percentage >= 0 AND percentage <= 100)),
  topic text
);

-- 2.7 learning_activity (allows multiple events per student per day)
CREATE TABLE IF NOT EXISTS public.learning_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  activity_date date NOT NULL,
  activity_type text NOT NULL,
  activity_count integer NOT NULL DEFAULT 1 CHECK (activity_count >= 0),
  study_minutes integer NOT NULL DEFAULT 0 CHECK (study_minutes >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  duration_minutes integer CHECK (duration_minutes IS NULL OR duration_minutes >= 0),
  skill text,
  topic text
);

-- 2.8 student_streaks (1 row per student)
CREATE TABLE IF NOT EXISTS public.student_streaks (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  current_streak integer NOT NULL DEFAULT 0 CHECK (current_streak >= 0),
  longest_streak integer NOT NULL DEFAULT 0 CHECK (longest_streak >= 0),
  last_activity_date date,
  updated_at timestamptz NOT NULL DEFAULT now(),
  total_active_days integer NOT NULL DEFAULT 0 CHECK (total_active_days >= 0)
);

-- 2.9 tutor_sessions
CREATE TABLE IF NOT EXISTS public.tutor_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  course_id text,
  course_title text,
  title text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2.10 tutor_messages
CREATE TABLE IF NOT EXISTS public.tutor_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.tutor_sessions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'model', 'system')),
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2.11 data_migrations (tracks per-user one-time client migrations)
CREATE TABLE IF NOT EXISTS public.data_migrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  migration_key text NOT NULL,
  migrated_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT uq_data_migrations_user_key UNIQUE (user_id, migration_key)
);

-- ============================================================================
-- 3. INDEXES
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_saved_roadmaps_user_created
  ON public.saved_roadmaps (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bookmarked_courses_user_created
  ON public.bookmarked_courses (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_course_progress_user_updated
  ON public.course_progress (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_generated_materials_user_created
  ON public.generated_materials (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_generated_materials_user_type
  ON public.generated_materials (user_id, material_type);

-- Reused from 20261224_assessment_foundation.sql
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user_created
  ON public.quiz_attempts (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user_topic
  ON public.quiz_attempts (user_id, topic);

-- Database-level idempotency for Assessment Centre attempts while allowing
-- legacy/course quizzes where attempt_id IS NULL.
CREATE UNIQUE INDEX IF NOT EXISTS uidx_quiz_attempts_user_attempt_id
  ON public.quiz_attempts (user_id, attempt_id)
  WHERE attempt_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_learning_activity_user_date
  ON public.learning_activity (user_id, activity_date DESC);

CREATE INDEX IF NOT EXISTS idx_learning_activity_user_type
  ON public.learning_activity (user_id, activity_type);

CREATE INDEX IF NOT EXISTS idx_tutor_sessions_user_updated
  ON public.tutor_sessions (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_tutor_messages_session_created
  ON public.tutor_messages (session_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_tutor_messages_user_id
  ON public.tutor_messages (user_id);

-- ============================================================================
-- 4. TRIGGERS
-- ============================================================================

-- Auth trigger: auto-create profile row for new email/password & Google OAuth users
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- updated_at triggers
DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_saved_roadmaps_updated_at ON public.saved_roadmaps;
CREATE TRIGGER trg_saved_roadmaps_updated_at
  BEFORE UPDATE ON public.saved_roadmaps
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_course_progress_updated_at ON public.course_progress;
CREATE TRIGGER trg_course_progress_updated_at
  BEFORE UPDATE ON public.course_progress
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_generated_materials_updated_at ON public.generated_materials;
CREATE TRIGGER trg_generated_materials_updated_at
  BEFORE UPDATE ON public.generated_materials
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_learning_activity_updated_at ON public.learning_activity;
CREATE TRIGGER trg_learning_activity_updated_at
  BEFORE UPDATE ON public.learning_activity
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_student_streaks_updated_at ON public.student_streaks;
CREATE TRIGGER trg_student_streaks_updated_at
  BEFORE UPDATE ON public.student_streaks
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_tutor_sessions_updated_at ON public.tutor_sessions;
CREATE TRIGGER trg_tutor_sessions_updated_at
  BEFORE UPDATE ON public.tutor_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 5. ROW LEVEL SECURITY (RLS) — ENABLE ON ALL 11 TABLES
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_roadmaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmarked_courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.generated_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_streaks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tutor_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tutor_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.data_migrations ENABLE ROW LEVEL SECURITY;

-- 5.1 profiles policies (ownership column: id)
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own" ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_delete_own" ON public.profiles;
CREATE POLICY "profiles_delete_own" ON public.profiles
  FOR DELETE TO authenticated
  USING (auth.uid() = id);

-- 5.2 saved_roadmaps policies
DROP POLICY IF EXISTS "saved_roadmaps_select_own" ON public.saved_roadmaps;
CREATE POLICY "saved_roadmaps_select_own" ON public.saved_roadmaps
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "saved_roadmaps_insert_own" ON public.saved_roadmaps;
CREATE POLICY "saved_roadmaps_insert_own" ON public.saved_roadmaps
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "saved_roadmaps_update_own" ON public.saved_roadmaps;
CREATE POLICY "saved_roadmaps_update_own" ON public.saved_roadmaps
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "saved_roadmaps_delete_own" ON public.saved_roadmaps;
CREATE POLICY "saved_roadmaps_delete_own" ON public.saved_roadmaps
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5.3 bookmarked_courses policies
DROP POLICY IF EXISTS "bookmarked_courses_select_own" ON public.bookmarked_courses;
CREATE POLICY "bookmarked_courses_select_own" ON public.bookmarked_courses
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "bookmarked_courses_insert_own" ON public.bookmarked_courses;
CREATE POLICY "bookmarked_courses_insert_own" ON public.bookmarked_courses
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "bookmarked_courses_update_own" ON public.bookmarked_courses;
CREATE POLICY "bookmarked_courses_update_own" ON public.bookmarked_courses
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "bookmarked_courses_delete_own" ON public.bookmarked_courses;
CREATE POLICY "bookmarked_courses_delete_own" ON public.bookmarked_courses
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5.4 course_progress policies
DROP POLICY IF EXISTS "course_progress_select_own" ON public.course_progress;
CREATE POLICY "course_progress_select_own" ON public.course_progress
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "course_progress_insert_own" ON public.course_progress;
CREATE POLICY "course_progress_insert_own" ON public.course_progress
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "course_progress_update_own" ON public.course_progress;
CREATE POLICY "course_progress_update_own" ON public.course_progress
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "course_progress_delete_own" ON public.course_progress;
CREATE POLICY "course_progress_delete_own" ON public.course_progress
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5.5 generated_materials policies
DROP POLICY IF EXISTS "generated_materials_select_own" ON public.generated_materials;
CREATE POLICY "generated_materials_select_own" ON public.generated_materials
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "generated_materials_insert_own" ON public.generated_materials;
CREATE POLICY "generated_materials_insert_own" ON public.generated_materials
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "generated_materials_update_own" ON public.generated_materials;
CREATE POLICY "generated_materials_update_own" ON public.generated_materials
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "generated_materials_delete_own" ON public.generated_materials;
CREATE POLICY "generated_materials_delete_own" ON public.generated_materials
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5.6 quiz_attempts policies
DROP POLICY IF EXISTS "quiz_attempts_select_own" ON public.quiz_attempts;
CREATE POLICY "quiz_attempts_select_own" ON public.quiz_attempts
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "quiz_attempts_insert_own" ON public.quiz_attempts;
CREATE POLICY "quiz_attempts_insert_own" ON public.quiz_attempts
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "quiz_attempts_update_own" ON public.quiz_attempts;
CREATE POLICY "quiz_attempts_update_own" ON public.quiz_attempts
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "quiz_attempts_delete_own" ON public.quiz_attempts;
CREATE POLICY "quiz_attempts_delete_own" ON public.quiz_attempts
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5.7 learning_activity policies
DROP POLICY IF EXISTS "learning_activity_select_own" ON public.learning_activity;
CREATE POLICY "learning_activity_select_own" ON public.learning_activity
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "learning_activity_insert_own" ON public.learning_activity;
CREATE POLICY "learning_activity_insert_own" ON public.learning_activity
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "learning_activity_update_own" ON public.learning_activity;
CREATE POLICY "learning_activity_update_own" ON public.learning_activity
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "learning_activity_delete_own" ON public.learning_activity;
CREATE POLICY "learning_activity_delete_own" ON public.learning_activity
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5.8 student_streaks policies
DROP POLICY IF EXISTS "student_streaks_select_own" ON public.student_streaks;
CREATE POLICY "student_streaks_select_own" ON public.student_streaks
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "student_streaks_insert_own" ON public.student_streaks;
CREATE POLICY "student_streaks_insert_own" ON public.student_streaks
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "student_streaks_update_own" ON public.student_streaks;
CREATE POLICY "student_streaks_update_own" ON public.student_streaks
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "student_streaks_delete_own" ON public.student_streaks;
CREATE POLICY "student_streaks_delete_own" ON public.student_streaks
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5.9 tutor_sessions policies
DROP POLICY IF EXISTS "tutor_sessions_select_own" ON public.tutor_sessions;
CREATE POLICY "tutor_sessions_select_own" ON public.tutor_sessions
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "tutor_sessions_insert_own" ON public.tutor_sessions;
CREATE POLICY "tutor_sessions_insert_own" ON public.tutor_sessions
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "tutor_sessions_update_own" ON public.tutor_sessions;
CREATE POLICY "tutor_sessions_update_own" ON public.tutor_sessions
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "tutor_sessions_delete_own" ON public.tutor_sessions;
CREATE POLICY "tutor_sessions_delete_own" ON public.tutor_sessions
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5.10 tutor_messages policies (also enforce parent session ownership)
DROP POLICY IF EXISTS "tutor_messages_select_own" ON public.tutor_messages;
CREATE POLICY "tutor_messages_select_own" ON public.tutor_messages
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "tutor_messages_insert_own" ON public.tutor_messages;
CREATE POLICY "tutor_messages_insert_own" ON public.tutor_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.tutor_sessions s
      WHERE s.id = session_id AND s.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "tutor_messages_update_own" ON public.tutor_messages;
CREATE POLICY "tutor_messages_update_own" ON public.tutor_messages
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.tutor_sessions s
      WHERE s.id = session_id AND s.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "tutor_messages_delete_own" ON public.tutor_messages;
CREATE POLICY "tutor_messages_delete_own" ON public.tutor_messages
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5.11 data_migrations policies
DROP POLICY IF EXISTS "data_migrations_select_own" ON public.data_migrations;
CREATE POLICY "data_migrations_select_own" ON public.data_migrations
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "data_migrations_insert_own" ON public.data_migrations;
CREATE POLICY "data_migrations_insert_own" ON public.data_migrations
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "data_migrations_update_own" ON public.data_migrations;
CREATE POLICY "data_migrations_update_own" ON public.data_migrations
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "data_migrations_delete_own" ON public.data_migrations;
CREATE POLICY "data_migrations_delete_own" ON public.data_migrations
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- ============================================================================
-- 6. RELOAD POSTGREST SCHEMA CACHE
-- ============================================================================

NOTIFY pgrst, 'reload schema';
