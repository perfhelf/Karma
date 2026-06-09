import { createClient } from '@supabase/supabase-js'
import type { AdminContext, Env } from './types'
import { getBearerToken } from './http'

const ADMIN_EMAILS = ['perfhelf@gmail.com']

interface UserContext {
  supabase: ReturnType<typeof createSupabaseAdmin>
  user: {
    id: string
    email?: string
    role?: string
  }
}

export function createSupabaseAdmin(env: Env) {
  const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim()
  const supabaseServiceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim()

  if (!supabaseUrl || !supabaseServiceKey) {
    throw new Error('Supabase service credentials are not configured')
  }

  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

export async function requireUser(request: Request, env: Env): Promise<UserContext | { error: string }> {
  const token = getBearerToken(request)
  if (!token) return { error: 'Unauthorized' as const }

  const supabase = createSupabaseAdmin(env)
  const { data: { user }, error } = await supabase.auth.getUser(token)

  if (error || !user) return { error: 'Invalid token' as const }

  return {
    supabase,
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
    },
  }
}

export async function requireAdmin(request: Request, env: Env): Promise<AdminContext | { error: string }> {
  const result = await requireUser(request, env)
  if ('error' in result) return result

  const email = (result.user.email || '').toLowerCase()
  const whitelist = ADMIN_EMAILS.map(item => item.toLowerCase())

  if (!whitelist.includes(email)) {
    return { error: 'Admin access required' }
  }

  return {
    supabase: result.supabase,
    caller: result.user,
  }
}
