-- ============================================================================
-- LUMINA AI — Server-Only Active Assessment Sessions Migration
-- Target: NEW Supabase project (lumina-ai-production-new) ONLY
--
-- SECURITY DESIGN:
--   - RLS is ENABLED with ZERO policies for `anon` or `authenticated`.
--   - Postgres default-deny ensures NO browser/client JWT can ever read
--     `answer_key` or modify active assessment sessions directly.
--   - Accessible ONLY from the trusted backend server (e.g. Render) using
--     the server-only SUPABASE_SERVICE_ROLE_KEY environment variable.
--   - Do NOT execute against the old Supabase project.
--   - Safe to re-run (IF NOT EXISTS).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.assessment_sessions (
  assessment_id text PRIMARY KEY,
  user_id uuid REFERENCES auth.users (id) ON DELETE CASCADE,
  subject text NOT NULL,
  topic text NOT NULL,
  difficulty text NOT NULL
    CHECK (difficulty IN ('Beginner', 'Intermediate', 'Advanced')),
  question_source text NOT NULL
    CHECK (question_source IN ('curated', 'gemini', 'mixed')),
  session_payload jsonb NOT NULL,
  answer_key jsonb NOT NULL,
  submitted boolean NOT NULL DEFAULT false,
  attempt_id text,
  submission_result jsonb,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- If the table was created by an earlier draft of this migration, ensure new columns exist
ALTER TABLE public.assessment_sessions
  ADD COLUMN IF NOT EXISTS attempt_id text,
  ADD COLUMN IF NOT EXISTS submission_result jsonb;

CREATE INDEX IF NOT EXISTS idx_assessment_sessions_user_id
  ON public.assessment_sessions (user_id);

CREATE INDEX IF NOT EXISTS idx_assessment_sessions_expires_at
  ON public.assessment_sessions (expires_at);

CREATE UNIQUE INDEX IF NOT EXISTS uidx_assessment_sessions_attempt_id
  ON public.assessment_sessions (attempt_id)
  WHERE attempt_id IS NOT NULL;

-- Enable RLS with NO client policies (strictly server-only / default-deny)
ALTER TABLE public.assessment_sessions ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS trg_assessment_sessions_updated_at ON public.assessment_sessions;
CREATE TRIGGER trg_assessment_sessions_updated_at
  BEFORE UPDATE ON public.assessment_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

NOTIFY pgrst, 'reload schema';
