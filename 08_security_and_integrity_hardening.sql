-- Karma security and data-integrity hardening (Migration 08)
-- Apply manually in Supabase AFTER 07_comprehensive_health_hardening.sql
-- (For brand-new databases, run supabase_schema.sql alone; it already includes 02-08.)
-- Safe to re-run: all DDL/constraints/triggers/policies/indexes are idempotent.

BEGIN;

-- ============================================================================
-- 1. Ensure prerequisite schema columns & shared profiles table exist
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  last_active_at TIMESTAMPTZ,
  last_active_site_origin TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.ledgers ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT FALSE;
ALTER TABLE public.ledgers ALTER COLUMN user_id SET DEFAULT auth.uid();
ALTER TABLE public.categories ALTER COLUMN user_id SET DEFAULT auth.uid();
ALTER TABLE public.transactions ALTER COLUMN user_id SET DEFAULT auth.uid();
ALTER TABLE public.user_settings ALTER COLUMN user_id SET DEFAULT auth.uid();

-- ============================================================================
-- 2. Cleanup legacy anomalies & enforce business invariants (P2-25)
-- ============================================================================

-- 2a. Ledgers: non-null flags, archived cannot be default, max one default per user
UPDATE public.ledgers
SET is_default = COALESCE(is_default, FALSE),
    is_archived = COALESCE(is_archived, FALSE)
WHERE is_default IS NULL OR is_archived IS NULL;

UPDATE public.ledgers
SET is_default = FALSE
WHERE is_archived = TRUE AND is_default = TRUE;

WITH ranked_defaults AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at ASC NULLS LAST, id ASC) AS rn
  FROM public.ledgers
  WHERE is_default = TRUE
)
UPDATE public.ledgers AS l
SET is_default = FALSE
FROM ranked_defaults AS rd
WHERE l.id = rd.id AND rd.rn > 1;

ALTER TABLE public.ledgers
  ALTER COLUMN is_default SET DEFAULT FALSE,
  ALTER COLUMN is_default SET NOT NULL,
  ALTER COLUMN is_archived SET DEFAULT FALSE,
  ALTER COLUMN is_archived SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_ledgers_not_default_and_archived'
      AND conrelid = 'public.ledgers'::regclass
  ) THEN
    ALTER TABLE public.ledgers
      ADD CONSTRAINT chk_ledgers_not_default_and_archived
      CHECK (NOT (is_default AND is_archived));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ledgers_one_default_per_user
  ON public.ledgers (user_id)
  WHERE is_default = TRUE;

-- 2b. Categories: disallow self-parenting
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_categories_no_self_parent'
      AND conrelid = 'public.categories'::regclass
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT chk_categories_no_self_parent
      CHECK (parent_id IS NULL OR parent_id <> id) NOT VALID;
  END IF;
END $$;

-- 2c. Transactions: valid type, positive amount/rate, JSON array attachments
UPDATE public.transactions
SET attachments = '[]'::jsonb
WHERE attachments IS NULL;

ALTER TABLE public.transactions
  ALTER COLUMN attachments SET DEFAULT '[]'::jsonb,
  ALTER COLUMN attachments SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_transactions_type'
      AND conrelid = 'public.transactions'::regclass
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT chk_transactions_type
      CHECK (type IN ('expense', 'income')) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_transactions_amount_positive'
      AND conrelid = 'public.transactions'::regclass
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT chk_transactions_amount_positive
      CHECK (amount > 0) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_transactions_exchange_rate_positive'
      AND conrelid = 'public.transactions'::regclass
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT chk_transactions_exchange_rate_positive
      CHECK (exchange_rate_to_base IS NULL OR exchange_rate_to_base > 0) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_transactions_attachments_array'
      AND conrelid = 'public.transactions'::regclass
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT chk_transactions_attachments_array
      CHECK (jsonb_typeof(attachments) = 'array') NOT VALID;
  END IF;
END $$;

-- 2d. Exchange rates: strictly positive rate values when present
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_exchange_rates_usd_per_unit_positive'
      AND conrelid = 'public.exchange_rates'::regclass
  ) THEN
    ALTER TABLE public.exchange_rates
      ADD CONSTRAINT chk_exchange_rates_usd_per_unit_positive
      CHECK (usd_per_unit IS NULL OR usd_per_unit > 0) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_exchange_rates_rate_to_cny_positive'
      AND conrelid = 'public.exchange_rates'::regclass
  ) THEN
    ALTER TABLE public.exchange_rates
      ADD CONSTRAINT chk_exchange_rates_rate_to_cny_positive
      CHECK (rate_to_cny IS NULL OR rate_to_cny > 0) NOT VALID;
  END IF;
END $$;

-- ============================================================================
-- 3. Trigger guards: attachment namespace, cross-user FK ownership, cycle check
-- ============================================================================

-- 3a. Auto-touch updated_at on public.profiles
CREATE OR REPLACE FUNCTION public.karma_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_touch_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_touch_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.karma_touch_updated_at();

-- 3b. Categories: enforce same-user parent_id and prevent hierarchy cycles (P1-6 + P2-25)
CREATE OR REPLACE FUNCTION public.karma_validate_category_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  cur_parent UUID;
  parent_owner UUID;
  depth INTEGER := 0;
BEGIN
  IF NEW.user_id IS NULL THEN
    RAISE EXCEPTION 'category user_id is required' USING ERRCODE = '23502';
  END IF;

  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS NOT NULL AND NEW.parent_id = NEW.id THEN
    RAISE EXCEPTION 'category cannot be its own parent' USING ERRCODE = '22023';
  END IF;

  SELECT c.user_id
  INTO parent_owner
  FROM public.categories AS c
  WHERE c.id = NEW.parent_id;

  IF parent_owner IS NULL OR parent_owner <> NEW.user_id THEN
    RAISE EXCEPTION 'parent category does not belong to category owner' USING ERRCODE = '42501';
  END IF;

  cur_parent := NEW.parent_id;
  WHILE cur_parent IS NOT NULL LOOP
    depth := depth + 1;
    IF depth > 64 THEN
      RAISE EXCEPTION 'category hierarchy exceeds maximum depth or contains a cycle' USING ERRCODE = '22023';
    END IF;

    SELECT c.parent_id, c.user_id
    INTO cur_parent, parent_owner
    FROM public.categories AS c
    WHERE c.id = cur_parent;

    IF NOT FOUND THEN
      EXIT;
    END IF;

    IF parent_owner <> NEW.user_id THEN
      RAISE EXCEPTION 'category ancestor does not belong to category owner' USING ERRCODE = '42501';
    END IF;

    IF NEW.id IS NOT NULL AND cur_parent = NEW.id THEN
      RAISE EXCEPTION 'category hierarchy cycle detected' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_categories_validate_write ON public.categories;
CREATE TRIGGER trg_categories_validate_write
  BEFORE INSERT OR UPDATE ON public.categories
  FOR EACH ROW
  EXECUTE FUNCTION public.karma_validate_category_write();

-- 3c. Transactions: enforce attachments R2 key ownership & same-user FK ownership (P0-1 + P1-6)
CREATE OR REPLACE FUNCTION public.karma_validate_transaction_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  expected_prefix TEXT;
  att JSONB;
  att_key TEXT;
  old_keys TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF NEW.user_id IS NULL THEN
    RAISE EXCEPTION 'transaction user_id is required' USING ERRCODE = '23502';
  END IF;

  -- Verify ledger_id and category_id belong to NEW.user_id (blocks cross-tenant FK binding & UUID probing)
  IF NEW.ledger_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.ledgers AS l
      WHERE l.id = NEW.ledger_id AND l.user_id = NEW.user_id
    ) THEN
      RAISE EXCEPTION 'ledger_id does not belong to transaction owner' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.category_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.categories AS c
      WHERE c.id = NEW.category_id AND c.user_id = NEW.user_id
    ) THEN
      RAISE EXCEPTION 'category_id does not belong to transaction owner' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Enforce JSON array structure for attachments
  IF NEW.attachments IS NULL OR jsonb_typeof(NEW.attachments) <> 'array' THEN
    RAISE EXCEPTION 'attachments must be a JSON array' USING ERRCODE = '22023';
  END IF;

  expected_prefix := 'karma/' || NEW.user_id::text || '/';

  IF TG_OP = 'UPDATE'
     AND NEW.user_id = OLD.user_id
     AND OLD.attachments IS NOT NULL
     AND jsonb_typeof(OLD.attachments) = 'array' THEN
    SELECT COALESCE(array_agg(elem ->> 'key'), ARRAY[]::TEXT[])
    INTO old_keys
    FROM jsonb_array_elements(OLD.attachments) AS elem
    WHERE jsonb_typeof(elem) = 'object'
      AND jsonb_typeof(elem -> 'key') = 'string';
  END IF;

  FOR att IN SELECT value FROM jsonb_array_elements(NEW.attachments)
  LOOP
    IF jsonb_typeof(att) <> 'object' THEN
      RAISE EXCEPTION 'each attachment entry must be a JSON object' USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(att -> 'key') <> 'string' THEN
      RAISE EXCEPTION 'each attachment entry must contain a string key' USING ERRCODE = '22023';
    END IF;

    att_key := att ->> 'key';

    IF length(att_key) = 0
       OR att_key <> btrim(att_key)
       OR position(chr(92) IN att_key) > 0
       OR att_key ~ E'(^|/)\\.\\.(/|$)'
       OR att_key ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'invalid attachment key format' USING ERRCODE = '22023';
    END IF;

    -- Own user-namespaced key: karma/<user_id>/...
    IF left(att_key, length(expected_prefix)) = expected_prefix
       AND length(att_key) > length(expected_prefix) THEN
      CONTINUE;
    END IF;

    -- On UPDATE, allow keeping legacy non-namespaced karma/... keys already stored in OLD.attachments,
    -- while strictly rejecting keys outside karma/ or belonging to another user's karma/<other_uid>/ namespace.
    IF TG_OP = 'UPDATE'
       AND NEW.user_id = OLD.user_id
       AND att_key = ANY(old_keys)
       AND left(att_key, 6) = 'karma/'
       AND length(att_key) > 6
       AND att_key !~* '^karma/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' THEN
      CONTINUE;
    END IF;

    RAISE EXCEPTION 'attachment key must belong to the transaction owner namespace' USING ERRCODE = '42501';
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_transactions_validate_write ON public.transactions;
CREATE TRIGGER trg_transactions_validate_write
  BEFORE INSERT OR UPDATE ON public.transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.karma_validate_transaction_write();

-- ============================================================================
-- 4. Hardened RLS policies (P1-6 + P2-15)
--    - Remove direct authenticated DELETE on ledgers & transactions
--      (all ledger/transaction deletions flow through POST /api/cleanup using service_role)
--    - Enforce cross-user FK ownership in WITH CHECK for transactions & categories
-- ============================================================================

-- 4a. Ledgers: SELECT / INSERT / UPDATE only for authenticated users (no direct DELETE)
DROP POLICY IF EXISTS "Users can manage own ledgers" ON public.ledgers;
DROP POLICY IF EXISTS "Users can view own ledgers" ON public.ledgers;
DROP POLICY IF EXISTS "Users can insert own ledgers" ON public.ledgers;
DROP POLICY IF EXISTS "Users can update own ledgers" ON public.ledgers;
DROP POLICY IF EXISTS "Users can delete own ledgers" ON public.ledgers;

CREATE POLICY "Users can view own ledgers"
  ON public.ledgers FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.karma_has_access());

CREATE POLICY "Users can insert own ledgers"
  ON public.ledgers FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.karma_has_access());

CREATE POLICY "Users can update own ledgers"
  ON public.ledgers FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.karma_has_access())
  WITH CHECK (auth.uid() = user_id AND public.karma_has_access());

-- 4b. Categories: keep DELETE (used by client), harden parent_id ownership in WITH CHECK
DROP POLICY IF EXISTS "Users can manage own categories" ON public.categories;
DROP POLICY IF EXISTS "Users can view own categories" ON public.categories;
DROP POLICY IF EXISTS "Users can insert own categories" ON public.categories;
DROP POLICY IF EXISTS "Users can update own categories" ON public.categories;
DROP POLICY IF EXISTS "Users can delete own categories" ON public.categories;

CREATE POLICY "Users can view own categories"
  ON public.categories FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.karma_has_access());

CREATE POLICY "Users can insert own categories"
  ON public.categories FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND public.karma_has_access()
    AND (
      categories.parent_id IS NULL
      OR (
        categories.parent_id <> categories.id
        AND EXISTS (
          SELECT 1
          FROM public.categories AS parent_cat
          WHERE parent_cat.id = categories.parent_id
            AND parent_cat.user_id = auth.uid()
        )
      )
    )
  );

CREATE POLICY "Users can update own categories"
  ON public.categories FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.karma_has_access())
  WITH CHECK (
    auth.uid() = user_id
    AND public.karma_has_access()
    AND (
      categories.parent_id IS NULL
      OR (
        categories.parent_id <> categories.id
        AND EXISTS (
          SELECT 1
          FROM public.categories AS parent_cat
          WHERE parent_cat.id = categories.parent_id
            AND parent_cat.user_id = auth.uid()
        )
      )
    )
  );

CREATE POLICY "Users can delete own categories"
  ON public.categories FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.karma_has_access());

-- 4c. Transactions: SELECT / INSERT / UPDATE only (no direct DELETE), harden FK ownership
DROP POLICY IF EXISTS "Users can manage own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can view own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can insert own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can update own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can delete own transactions" ON public.transactions;

CREATE POLICY "Users can view own transactions"
  ON public.transactions FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.karma_has_access());

CREATE POLICY "Users can insert own transactions"
  ON public.transactions FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND public.karma_has_access()
    AND (
      transactions.ledger_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.ledgers AS l
        WHERE l.id = transactions.ledger_id
          AND l.user_id = auth.uid()
      )
    )
    AND (
      transactions.category_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.categories AS c
        WHERE c.id = transactions.category_id
          AND c.user_id = auth.uid()
      )
    )
  );

CREATE POLICY "Users can update own transactions"
  ON public.transactions FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.karma_has_access())
  WITH CHECK (
    auth.uid() = user_id
    AND public.karma_has_access()
    AND (
      transactions.ledger_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.ledgers AS l
        WHERE l.id = transactions.ledger_id
          AND l.user_id = auth.uid()
      )
    )
    AND (
      transactions.category_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.categories AS c
        WHERE c.id = transactions.category_id
          AND c.user_id = auth.uid()
      )
    )
  );

-- ============================================================================
-- 5. Performance & lookup indexes (P3)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_transactions_user_date_id
  ON public.transactions (user_id, transaction_date DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_user_ledger
  ON public.transactions (user_id, ledger_id);

CREATE INDEX IF NOT EXISTS idx_transactions_category_id
  ON public.transactions (category_id);

CREATE INDEX IF NOT EXISTS idx_categories_parent_id
  ON public.categories (parent_id);

CREATE INDEX IF NOT EXISTS idx_transactions_attachments_gin
  ON public.transactions USING GIN (attachments);

COMMIT;
