-- Idempotent production gap fill. Do not run from the app deploy.
--
-- Already created by existing migrations, so this file does not recreate them
-- and does not change bucket privacy:
--   storage bucket audio-vault
--     20260820155200_create_audio_vault_bucket.sql
--     20260824150000_ensure_audio_vault_bucket_public.sql
--     20261007120000_audio_vault_public_select.sql
--   public.vocal_personas
--     20261008153000_vocal_personas.sql
--   authenticated own-object policies for references/{uid}
--     20261009143000_audio_vault_reference_owner_rw.sql
--   public.tracks task_id / status / error_message
--     20261008153000_vocal_personas.sql
--
-- Gap: an older vocal_personas table can still require name and can lack the
-- columns the vocal routes write. CREATE TABLE IF NOT EXISTS does not alter
-- that table. The reset migration drops it; this file only adds columns and
-- drops NOT NULL on name. No anon INSERT/DELETE. Authenticated SELECT stays
-- auth.uid() = user_id. Service-role writes bypass RLS.

DO $$
BEGIN
  IF to_regclass('public.vocal_personas') IS NULL THEN
    RAISE NOTICE 'public.vocal_personas is absent. Apply supabase/migrations/20261008153000_vocal_personas.sql.';
    RETURN;
  END IF;

  ALTER TABLE public.vocal_personas
    ADD COLUMN IF NOT EXISTS task_id text,
    ADD COLUMN IF NOT EXISTS user_id uuid,
    ADD COLUMN IF NOT EXISTS persona_id text,
    ADD COLUMN IF NOT EXISTS persona_name text,
    ADD COLUMN IF NOT EXISTS status text,
    ADD COLUMN IF NOT EXISTS error_message text,
    ADD COLUMN IF NOT EXISTS audio_url text,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz,
    ADD COLUMN IF NOT EXISTS created_at timestamptz;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'vocal_personas'
      AND column_name = 'name'
      AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.vocal_personas ALTER COLUMN name DROP NOT NULL;
  END IF;

  ALTER TABLE public.vocal_personas ENABLE ROW LEVEL SECURITY;
END $$;

DO $$
BEGIN
  IF to_regclass('public.vocal_personas') IS NULL THEN
    RETURN;
  END IF;

  DROP POLICY IF EXISTS "Artists read own vocal personas" ON public.vocal_personas;
  CREATE POLICY "Artists read own vocal personas"
    ON public.vocal_personas
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

  REVOKE ALL ON TABLE public.vocal_personas FROM PUBLIC;
  REVOKE ALL ON TABLE public.vocal_personas FROM anon;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.vocal_personas FROM authenticated;
  GRANT SELECT ON TABLE public.vocal_personas TO authenticated;
  GRANT ALL ON TABLE public.vocal_personas TO service_role;

  CREATE UNIQUE INDEX IF NOT EXISTS vocal_personas_task_id_uidx
    ON public.vocal_personas (task_id);
  CREATE INDEX IF NOT EXISTS vocal_personas_user_id_idx
    ON public.vocal_personas (user_id);
END $$;

NOTIFY pgrst, 'reload schema';
