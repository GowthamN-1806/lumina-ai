-- ============================================================================
-- LUMINA AI — Persistent Student Assessment Question History Migration
-- Target: NEW Supabase project (lumina-ai-production-new) ONLY
--
-- SAFETY NOTES:
--   - Non-destructive: creates a new table; does NOT alter or drop existing tables.
--   - Do NOT execute against the old Supabase project.
--   - Answer keys (correct_answer / explanation) are NEVER stored in this table.
--   - Safe to re-run (IF NOT EXISTS / DROP POLICY IF EXISTS).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.student_question_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  assessment_id text NOT NULL,
  attempt_id text,
  subject text NOT NULL,
  topic text NOT NULL,
  difficulty text NOT NULL
    CHECK (difficulty IN ('Beginner', 'Intermediate', 'Advanced')),
  question_source text NOT NULL
    CHECK (question_source IN ('curated', 'gemini', 'mixed')),
  question_id text,
  question_text text NOT NULL,
  question_hash text NOT NULL,
  used_at timestamptz NOT NULL DEFAULT now()
);

-- Fast lookups for excluding previously presented questions per student
CREATE INDEX IF NOT EXISTS idx_student_question_history_user_used
  ON public.student_question_history (user_id, used_at DESC);

CREATE INDEX IF NOT EXISTS idx_student_question_history_user_filter
  ON public.student_question_history (user_id, subject, topic, difficulty);

CREATE INDEX IF NOT EXISTS idx_student_question_history_user_hash
  ON public.student_question_history (user_id, question_hash);

-- Prevent race-condition duplicate entries within the same assessment
CREATE UNIQUE INDEX IF NOT EXISTS uidx_student_question_history_user_assessment_hash
  ON public.student_question_history (user_id, assessment_id, question_hash);

-- Enable Row Level Security
ALTER TABLE public.student_question_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "student_question_history_select_own" ON public.student_question_history;
CREATE POLICY "student_question_history_select_own" ON public.student_question_history
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "student_question_history_insert_own" ON public.student_question_history;
CREATE POLICY "student_question_history_insert_own" ON public.student_question_history
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "student_question_history_update_own" ON public.student_question_history;
CREATE POLICY "student_question_history_update_own" ON public.student_question_history
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "student_question_history_delete_own" ON public.student_question_history;
CREATE POLICY "student_question_history_delete_own" ON public.student_question_history
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

NOTIFY pgrst, 'reload schema';
