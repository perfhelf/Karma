-- 02_separate_karma_auth.sql
-- Separate Authorization Table for Karma Project (Idempotent & Hardened)

-- 1. Create the table
CREATE TABLE IF NOT EXISTS public.karma_authorized_users (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ, -- NULL means permanent
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Enable RLS
ALTER TABLE public.karma_authorized_users ENABLE ROW LEVEL SECURITY;

-- 3. Idempotently replace RLS Policies
-- Drop any legacy or previously applied policy names first
DROP POLICY IF EXISTS "Allow public read access" ON public.karma_authorized_users;
DROP POLICY IF EXISTS "Allow service_role full access" ON public.karma_authorized_users;
DROP POLICY IF EXISTS "Allow admin insert/update" ON public.karma_authorized_users;
DROP POLICY IF EXISTS "Users can view own Karma authorization" ON public.karma_authorized_users;
DROP POLICY IF EXISTS "Admin can manage Karma authorization" ON public.karma_authorized_users;

-- Authenticated users can only check their own authorization row (admin can view all).
-- Restricting TO authenticated prevents anonymous (anon) table enumeration.
CREATE POLICY "Users can view own Karma authorization"
ON public.karma_authorized_users
FOR SELECT
TO authenticated
USING (
    auth.uid() = user_id
    OR lower(COALESCE(auth.jwt() ->> 'email', '')) = 'perfhelf@gmail.com'
);

-- Admin manages all rows using the JWT email claim (avoids querying auth.users directly,
-- which would raise permission denied for regular authenticated sessions).
CREATE POLICY "Admin can manage Karma authorization"
ON public.karma_authorized_users
FOR ALL
TO authenticated
USING (lower(COALESCE(auth.jwt() ->> 'email', '')) = 'perfhelf@gmail.com')
WITH CHECK (lower(COALESCE(auth.jwt() ->> 'email', '')) = 'perfhelf@gmail.com');
