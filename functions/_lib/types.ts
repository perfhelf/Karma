import type { SupabaseClient } from '@supabase/supabase-js'

export interface Env {
  VITE_SUPABASE_URL?: string
  SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  R2_PUBLIC_DOMAIN?: string
  R2_BUCKET_NAME?: string
  CRON_SECRET?: string
  IMG_BUCKET?: R2Bucket
}

export interface AuthedUser {
  id: string
  email?: string
  role?: string
}

export interface AdminContext {
  supabase: SupabaseClient
  caller: AuthedUser
}
