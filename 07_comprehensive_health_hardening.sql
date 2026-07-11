-- Karma comprehensive health hardening
-- Apply manually in Supabase before deploying the matching application version.
-- Safe to re-run: additive columns use IF NOT EXISTS and policies/functions are replaced explicitly.

BEGIN;

CREATE TABLE IF NOT EXISTS public.karma_authorized_users (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.karma_authorized_users ENABLE ROW LEVEL SECURITY;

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

ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS amount NUMERIC(20, 2);
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS original_amount NUMERIC(20, 2);
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS amount_base NUMERIC(20, 2);
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS base_currency TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS exchange_rate_to_base NUMERIC(20, 10);
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS exchange_rate_timestamp TIMESTAMPTZ;

UPDATE public.transactions AS tx
SET amount = COALESCE(tx.amount, tx.original_amount, tx.amount_base),
    original_amount = COALESCE(tx.original_amount, tx.amount, tx.amount_base),
    amount_base = COALESCE(
      tx.amount_base,
      CASE
        WHEN tx.currency = 'CNY' THEN COALESCE(tx.original_amount, tx.amount)
        ELSE COALESCE(tx.original_amount, tx.amount) * (
          SELECT rate.rate_to_cny FROM public.exchange_rates AS rate
          WHERE rate.currency_code = tx.currency
        )
      END
    ),
    base_currency = COALESCE(NULLIF(tx.base_currency, ''), CASE
      WHEN tx.amount_base IS NOT NULL OR tx.currency = 'CNY' OR EXISTS (
        SELECT 1 FROM public.exchange_rates AS rate WHERE rate.currency_code = tx.currency
      ) THEN 'CNY'
    END),
    exchange_rate_to_base = COALESCE(
      tx.exchange_rate_to_base,
      CASE
        WHEN tx.currency = 'CNY' THEN 1
        ELSE (SELECT rate.rate_to_cny FROM public.exchange_rates AS rate WHERE rate.currency_code = tx.currency)
      END
    );

-- New snapshot fields intentionally remain nullable during the migration-first rollout window.
-- The old client writes only amount/currency; the new client safely falls back to those fields.

ALTER TABLE public.exchange_rates ADD COLUMN IF NOT EXISTS usd_per_unit NUMERIC(24, 12);
ALTER TABLE public.exchange_rates ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE public.exchange_rates ADD COLUMN IF NOT EXISTS source_symbol TEXT;
ALTER TABLE public.exchange_rates ADD COLUMN IF NOT EXISTS market_timestamp TIMESTAMPTZ;

WITH anchor AS (
  SELECT COALESCE((SELECT rate_to_cny FROM public.exchange_rates WHERE currency_code = 'USD'), 7.25) AS usd_to_cny
)
UPDATE public.exchange_rates
SET usd_per_unit = COALESCE(usd_per_unit, rate_to_cny / (SELECT usd_to_cny FROM anchor)),
    source = COALESCE(source, 'legacy_seed'),
    source_symbol = COALESCE(source_symbol, currency_code),
    market_timestamp = COALESCE(market_timestamp, updated_at, NOW());

INSERT INTO public.exchange_rates (currency_code, rate_to_cny, usd_per_unit, source, source_symbol, market_timestamp, updated_at)
VALUES
  ('USD', 7.25, 1, 'legacy_seed', 'USD', NOW(), NOW()),
  ('CNY', 1, 1.0 / 7.25, 'legacy_seed', 'CNY=X', NOW(), NOW())
ON CONFLICT (currency_code) DO NOTHING;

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

CREATE OR REPLACE FUNCTION public.karma_cleanup_user_data(target_user_id UUID, revoke_access BOOLEAN DEFAULT TRUE)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF target_user_id IS NULL THEN RAISE EXCEPTION 'user_id is required'; END IF;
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

-- Authorization table: users see only themselves; administrator manages all.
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

-- Replace data policies so a valid Supabase account alone is not enough.
DROP POLICY IF EXISTS "Users can manage own settings" ON public.user_settings;
DROP POLICY IF EXISTS "Users can view own settings" ON public.user_settings;
DROP POLICY IF EXISTS "Users can insert own settings" ON public.user_settings;
DROP POLICY IF EXISTS "Users can update own settings" ON public.user_settings;
DROP POLICY IF EXISTS "Users can delete own settings" ON public.user_settings;
CREATE POLICY "Users can view own settings" ON public.user_settings FOR SELECT TO authenticated USING (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can insert own settings" ON public.user_settings FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can update own settings" ON public.user_settings FOR UPDATE TO authenticated USING (auth.uid() = user_id AND public.karma_has_access()) WITH CHECK (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can delete own settings" ON public.user_settings FOR DELETE TO authenticated USING (auth.uid() = user_id AND public.karma_has_access());

DROP POLICY IF EXISTS "Users can manage own ledgers" ON public.ledgers;
DROP POLICY IF EXISTS "Users can view own ledgers" ON public.ledgers;
DROP POLICY IF EXISTS "Users can insert own ledgers" ON public.ledgers;
DROP POLICY IF EXISTS "Users can update own ledgers" ON public.ledgers;
DROP POLICY IF EXISTS "Users can delete own ledgers" ON public.ledgers;
CREATE POLICY "Users can view own ledgers" ON public.ledgers FOR SELECT TO authenticated USING (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can insert own ledgers" ON public.ledgers FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can update own ledgers" ON public.ledgers FOR UPDATE TO authenticated USING (auth.uid() = user_id AND public.karma_has_access()) WITH CHECK (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can delete own ledgers" ON public.ledgers FOR DELETE TO authenticated USING (auth.uid() = user_id AND public.karma_has_access());

DROP POLICY IF EXISTS "Users can manage own categories" ON public.categories;
DROP POLICY IF EXISTS "Users can view own categories" ON public.categories;
DROP POLICY IF EXISTS "Users can insert own categories" ON public.categories;
DROP POLICY IF EXISTS "Users can update own categories" ON public.categories;
DROP POLICY IF EXISTS "Users can delete own categories" ON public.categories;
CREATE POLICY "Users can view own categories" ON public.categories FOR SELECT TO authenticated USING (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can insert own categories" ON public.categories FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can update own categories" ON public.categories FOR UPDATE TO authenticated USING (auth.uid() = user_id AND public.karma_has_access()) WITH CHECK (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can delete own categories" ON public.categories FOR DELETE TO authenticated USING (auth.uid() = user_id AND public.karma_has_access());

DROP POLICY IF EXISTS "Users can manage own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can view own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can insert own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can update own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can delete own transactions" ON public.transactions;
CREATE POLICY "Users can view own transactions" ON public.transactions FOR SELECT TO authenticated USING (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can insert own transactions" ON public.transactions FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can update own transactions" ON public.transactions FOR UPDATE TO authenticated USING (auth.uid() = user_id AND public.karma_has_access()) WITH CHECK (auth.uid() = user_id AND public.karma_has_access());
CREATE POLICY "Users can delete own transactions" ON public.transactions FOR DELETE TO authenticated USING (auth.uid() = user_id AND public.karma_has_access());

DROP POLICY IF EXISTS "Everyone can view exchange rates" ON public.exchange_rates;
DROP POLICY IF EXISTS "Authorized users can view exchange rates" ON public.exchange_rates;
CREATE POLICY "Authorized users can view exchange rates"
ON public.exchange_rates FOR SELECT TO authenticated
USING (public.karma_has_access());

COMMIT;
