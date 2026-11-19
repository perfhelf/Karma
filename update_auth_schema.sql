-- 1. Profiles Table (Heartbeat Sync - Shared across Matrix apps)
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT,
    last_active_at TIMESTAMPTZ,
    last_active_site_origin TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Safely add columns if table exists in public schema but columns don't
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'last_active_at'
    ) THEN
        ALTER TABLE public.profiles ADD COLUMN last_active_at TIMESTAMPTZ;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'last_active_site_origin'
    ) THEN
        ALTER TABLE public.profiles ADD COLUMN last_active_site_origin TEXT;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'updated_at'
    ) THEN
        ALTER TABLE public.profiles ADD COLUMN updated_at TIMESTAMPTZ DEFAULT NOW();
    END IF;
END $$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Keep profiles.updated_at fresh on updates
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

-- Drop existing policies to avoid conflicts
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;

CREATE POLICY "Users can view own profile"
    ON public.profiles FOR SELECT
    TO authenticated
    USING (auth.uid() = id);

CREATE POLICY "Users can update own profile"
    ON public.profiles FOR UPDATE
    TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

CREATE POLICY "Users can insert own profile"
    ON public.profiles FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = id);


-- 2. Legacy Authorized Users Table (DEPRECATED for Karma)
-- Karma now uses the isolated `public.karma_authorized_users` table (see 02_separate_karma_auth.sql / 07).
-- Keep this block safe and remove the legacy broad public-read policy to prevent cross-user enumeration.
CREATE TABLE IF NOT EXISTS public.authorized_users (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ, -- NULL means permanent
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.authorized_users ENABLE ROW LEVEL SECURITY;

-- Drop dangerous/legacy policies
DROP POLICY IF EXISTS "Authorized users is public read" ON public.authorized_users;
DROP POLICY IF EXISTS "Only Perfhelf can manage authorized_users" ON public.authorized_users;

-- [SECURITY] Removed broad `USING (true)` read policy that exposed all authorized user IDs
-- to every authenticated account:
--   CREATE POLICY "Authorized users is public read"
--       ON public.authorized_users FOR SELECT TO authenticated USING (true);

-- Admin Policy (Case-insensitive JWT email check)
CREATE POLICY "Only Perfhelf can manage authorized_users"
    ON public.authorized_users FOR ALL
    TO authenticated
    USING (lower(COALESCE(auth.jwt() ->> 'email', '')) = 'perfhelf@gmail.com')
    WITH CHECK (lower(COALESCE(auth.jwt() ->> 'email', '')) = 'perfhelf@gmail.com');
