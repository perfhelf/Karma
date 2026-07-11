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

export interface UserContext {
  supabase: SupabaseClient
  user: AuthedUser
  isAdmin: boolean
  authorizationExpiresAt: string | null
}

export interface AdminContext {
  supabase: SupabaseClient
  caller: AuthedUser
}

export interface AttachmentRecord {
  key?: string
  url?: string
  name?: string
  type?: string
}

export interface ExchangeRateRow {
  currency_code: string
  usd_per_unit: number
  rate_to_cny: number
  source: string
  source_symbol: string | null
  market_timestamp: string
  updated_at: string
}
