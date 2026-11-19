-- Karma Accounting System: Complete Baseline Database Schema
-- Version 3.0 - Unified Fresh-Install Baseline (incorporates migrations 02 through 08)
--
-- Usage:
--   - Brand-new database: run this file alone (includes all tables, RPCs, triggers,
--     constraints, indexes, and hardened RLS policies).
--   - Existing database upgrade: run 07_comprehensive_health_hardening.sql (if not yet applied)
--     followed by 08_security_and_integrity_hardening.sql.
-- Safe to re-run without conflicting with 07/08.

BEGIN;

-- ============================================================================
-- 1. Extensions
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================================
-- 2. Core Tables
-- ============================================================================

-- 2a. Shared Profiles Table (Heartbeat Sync across Matrix apps)
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT,
    last_active_at TIMESTAMPTZ,
    last_active_site_origin TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2b. Isolated Karma Authorization Table
CREATE TABLE IF NOT EXISTS public.karma_authorized_users (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ, -- NULL means permanent
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2c. Exchange Rates Table (USD-anchored live/delayed FX rates)
CREATE TABLE IF NOT EXISTS public.exchange_rates (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    currency_code TEXT NOT NULL UNIQUE,
    rate_to_cny NUMERIC(20, 6) NOT NULL,
    usd_per_unit NUMERIC(24, 12),
    source TEXT,
    source_symbol TEXT,
    market_timestamp TIMESTAMPTZ,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT chk_exchange_rates_rate_to_cny_positive CHECK (rate_to_cny IS NULL OR rate_to_cny > 0),
    CONSTRAINT chk_exchange_rates_usd_per_unit_positive CHECK (usd_per_unit IS NULL OR usd_per_unit > 0)
);

-- 2d. User Settings Table
CREATE TABLE IF NOT EXISTS public.user_settings (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
    base_currency TEXT NOT NULL DEFAULT 'CNY',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2e. Ledgers Table
CREATE TABLE IF NOT EXISTS public.ledgers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
    name TEXT NOT NULL,
    icon TEXT DEFAULT '📒',
    color TEXT DEFAULT '#22c55e',
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT chk_ledgers_not_default_and_archived CHECK (NOT (is_default AND is_archived))
);

-- 2f. Categories Table
CREATE TABLE IF NOT EXISTS public.categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
    name TEXT NOT NULL,
    parent_id UUID REFERENCES public.categories(id) ON DELETE CASCADE,
    icon TEXT DEFAULT '📁',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT chk_categories_no_self_parent CHECK (parent_id IS NULL OR parent_id <> id)
);

-- 2g. Transactions Table
-- Note: snapshot fields (original_amount, amount_base, base_currency, exchange_rate_to_base,
-- exchange_rate_timestamp) remain nullable for rollout compatibility with legacy clients.
CREATE TABLE IF NOT EXISTS public.transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
    ledger_id UUID REFERENCES public.ledgers(id) ON DELETE SET NULL,     -- NULL = 总账户
    category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL, -- NULL = 未分类
    amount NUMERIC(20, 2) NOT NULL,
    original_amount NUMERIC(20, 2),
    amount_base NUMERIC(20, 2),
    base_currency TEXT,
    exchange_rate_to_base NUMERIC(20, 10),
    exchange_rate_timestamp TIMESTAMPTZ,
    currency TEXT NOT NULL DEFAULT 'CNY',
    type TEXT NOT NULL DEFAULT 'expense',
    description TEXT,
    attachments JSONB NOT NULL DEFAULT '[]'::jsonb, -- Array of { key, url, name, type }
    transaction_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT chk_transactions_type CHECK (type IN ('expense', 'income')),
    CONSTRAINT chk_transactions_amount_positive CHECK (amount > 0),
    CONSTRAINT chk_transactions_exchange_rate_positive CHECK (exchange_rate_to_base IS NULL OR exchange_rate_to_base > 0),
    CONSTRAINT chk_transactions_attachments_array CHECK (jsonb_typeof(attachments) = 'array')
);

-- ============================================================================
-- 3. Authorization, Cleanup RPCs & Integrity Triggers
-- ============================================================================

-- 3a. Active Karma authorization check (used by RLS policies)
CREATE OR REPLACE FUNCTION public.karma_has_access()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    lower(COALESCE(auth.jwt() ->> 'email', '')) = 'perfhelf@gmail.com'
    OR EXISTS (
      SELECT 1
      FROM public.karma_authorized_users AS access_grant
      WHERE access_grant.user_id = auth.uid()
        AND (access_grant.expires_at IS NULL OR access_grant.expires_at > NOW())
    )
  );
$$;
REVOKE ALL ON FUNCTION public.karma_has_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.karma_has_access() TO authenticated, service_role;

-- 3b. Transactional ledger deletion RPC (service_role only)
CREATE OR REPLACE FUNCTION public.karma_delete_ledger(target_user_id UUID, target_ledger_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  IF target_user_id IS NULL OR target_ledger_id IS NULL THEN
    RAISE EXCEPTION 'user_id and ledger_id are required';
  END IF;

  DELETE FROM public.transactions
  WHERE user_id = target_user_id AND ledger_id = target_ledger_id;

  DELETE FROM public.ledgers
  WHERE id = target_ledger_id AND user_id = target_user_id;
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  IF deleted_count = 0 THEN
    RAISE EXCEPTION 'ledger not found or permission denied';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.karma_delete_ledger(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.karma_delete_ledger(UUID, UUID) TO service_role;

-- 3c. Transactional Karma account data cleanup RPC (service_role only; preserves shared auth.users/profiles)
CREATE OR REPLACE FUNCTION public.karma_cleanup_user_data(target_user_id UUID, revoke_access BOOLEAN DEFAULT TRUE)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF target_user_id IS NULL THEN
    RAISE EXCEPTION 'user_id is required';
  END IF;

  DELETE FROM public.transactions WHERE user_id = target_user_id;
  DELETE FROM public.categories WHERE user_id = target_user_id;
  DELETE FROM public.ledgers WHERE user_id = target_user_id;
  DELETE FROM public.user_settings WHERE user_id = target_user_id;
  -- profiles and auth.users are shared with other applications and are intentionally preserved.
  IF revoke_access THEN
    DELETE FROM public.karma_authorized_users WHERE user_id = target_user_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.karma_cleanup_user_data(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.karma_cleanup_user_data(UUID, BOOLEAN) TO service_role;

-- 3d. Auto-touch updated_at on public.profiles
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

-- 3e. Category hierarchy ownership & cycle guard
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

-- 3f. Transaction attachment namespace & cross-user FK ownership guard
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

    IF left(att_key, length(expected_prefix)) = expected_prefix
       AND length(att_key) > length(expected_prefix) THEN
      CONTINUE;
    END IF;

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
-- 4. Row Level Security (RLS)
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.karma_authorized_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exchange_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledgers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

-- 4a. Profiles Policies
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
    ON public.profiles FOR SELECT TO authenticated
    USING (auth.uid() = id);
CREATE POLICY "Users can insert own profile"
    ON public.profiles FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = id);
CREATE POLICY "Users can update own profile"
    ON public.profiles FOR UPDATE TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- 4b. Karma Authorized Users Policies
DROP POLICY IF EXISTS "Allow public read access" ON public.karma_authorized_users;
DROP POLICY IF EXISTS "Allow service_role full access" ON public.karma_authorized_users;
DROP POLICY IF EXISTS "Allow admin insert/update" ON public.karma_authorized_users;
DROP POLICY IF EXISTS "Users can view own Karma authorization" ON public.karma_authorized_users;
DROP POLICY IF EXISTS "Admin can manage Karma authorization" ON public.karma_authorized_users;
CREATE POLICY "Users can view own Karma authorization"
    ON public.karma_authorized_users FOR SELECT TO authenticated
    USING (auth.uid() = user_id OR lower(COALESCE(auth.jwt() ->> 'email', '')) = 'perfhelf@gmail.com');
CREATE POLICY "Admin can manage Karma authorization"
    ON public.karma_authorized_users FOR ALL TO authenticated
    USING (lower(COALESCE(auth.jwt() ->> 'email', '')) = 'perfhelf@gmail.com')
    WITH CHECK (lower(COALESCE(auth.jwt() ->> 'email', '')) = 'perfhelf@gmail.com');

-- 4c. Exchange Rates Policies (Karma-authorized read only)
DROP POLICY IF EXISTS "Everyone can view exchange rates" ON public.exchange_rates;
DROP POLICY IF EXISTS "Authorized users can view exchange rates" ON public.exchange_rates;
CREATE POLICY "Authorized users can view exchange rates"
    ON public.exchange_rates FOR SELECT TO authenticated
    USING (public.karma_has_access());

-- 4d. User Settings Policies
DROP POLICY IF EXISTS "Users can manage own settings" ON public.user_settings;
DROP POLICY IF EXISTS "Users can view own settings" ON public.user_settings;
DROP POLICY IF EXISTS "Users can insert own settings" ON public.user_settings;
DROP POLICY IF EXISTS "Users can update own settings" ON public.user_settings;
DROP POLICY IF EXISTS "Users can delete own settings" ON public.user_settings;
CREATE POLICY "Users can view own settings"
    ON public.user_settings FOR SELECT TO authenticated
    USING (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can insert own settings"
    ON public.user_settings FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can update own settings"
    ON public.user_settings FOR UPDATE TO authenticated
    USING (auth.uid() = user_id AND public.karma_has_access())
    WITH CHECK (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can delete own settings"
    ON public.user_settings FOR DELETE TO authenticated
    USING (auth.uid() = user_id AND public.karma_has_access());

-- 4e. Ledgers Policies (no direct authenticated DELETE; ledger deletions go through POST /api/cleanup)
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

-- 4f. Categories Policies (with same-user non-self parent_id check)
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

-- 4g. Transactions Policies (no direct authenticated DELETE; transaction deletions go through POST /api/cleanup)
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
-- 5. Indexes
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_ledgers_user_id
    ON public.ledgers (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ledgers_one_default_per_user
    ON public.ledgers (user_id)
    WHERE is_default = TRUE;

CREATE INDEX IF NOT EXISTS idx_categories_user_id
    ON public.categories (user_id);

CREATE INDEX IF NOT EXISTS idx_categories_parent_id
    ON public.categories (parent_id);

CREATE INDEX IF NOT EXISTS idx_transactions_user_id
    ON public.transactions (user_id);

CREATE INDEX IF NOT EXISTS idx_transactions_date
    ON public.transactions (transaction_date);

CREATE INDEX IF NOT EXISTS idx_transactions_ledger_id
    ON public.transactions (ledger_id);

CREATE INDEX IF NOT EXISTS idx_transactions_user_date_id
    ON public.transactions (user_id, transaction_date DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_user_ledger
    ON public.transactions (user_id, ledger_id);

CREATE INDEX IF NOT EXISTS idx_transactions_category_id
    ON public.transactions (category_id);

CREATE INDEX IF NOT EXISTS idx_transactions_attachments_gin
    ON public.transactions USING GIN (attachments);

-- ============================================================================
-- 6. Initial Seed Exchange Rates (USD-anchored fallback; live Cron refreshes all catalog currencies)
-- ============================================================================

INSERT INTO public.exchange_rates (currency_code, rate_to_cny, usd_per_unit, source, source_symbol, market_timestamp, updated_at) VALUES
    ('USD', 7.25,  1.0,            'legacy_seed', 'USD',   NOW(), NOW()),
    ('CNY', 1.00,  1.0 / 7.25,     'legacy_seed', 'CNY=X', NOW(), NOW()),
    ('EUR', 7.85,  7.85 / 7.25,    'legacy_seed', 'EUR=X', NOW(), NOW()),
    ('GBP', 9.15,  9.15 / 7.25,    'legacy_seed', 'GBP=X', NOW(), NOW()),
    ('JPY', 0.047, 0.047 / 7.25,   'legacy_seed', 'JPY=X', NOW(), NOW()),
    ('HKD', 0.93,  0.93 / 7.25,    'legacy_seed', 'HKD=X', NOW(), NOW()),
    ('AUD', 4.65,  4.65 / 7.25,    'legacy_seed', 'AUD=X', NOW(), NOW()),
    ('MYR', 1.62,  1.62 / 7.25,    'legacy_seed', 'MYR=X', NOW(), NOW()),
    ('THB', 0.21,  0.21 / 7.25,    'legacy_seed', 'THB=X', NOW(), NOW()),
    ('SGD', 5.35,  5.35 / 7.25,    'legacy_seed', 'SGD=X', NOW(), NOW())
ON CONFLICT (currency_code) DO NOTHING;

COMMIT;
