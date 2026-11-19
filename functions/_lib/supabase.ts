import { createClient } from '@supabase/supabase-js'
import type { AdminContext, Env, UserContext } from './types'
import { getBearerToken } from './http'
import { authorizationStatus, isAdminEmail } from './authorization'

interface AuthFailure { error: string; code: string; status: number }
interface AuthIdentity {
  supabase: ReturnType<typeof createSupabaseAdmin>
  user: { id: string; email?: string; role?: string }
  isAdmin: boolean
}

export function createSupabaseAdmin(env: Env) {
  const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim()
  const supabaseServiceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  if (!supabaseUrl || !supabaseServiceKey) throw new Error('Supabase service credentials are not configured')
  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

export async function authenticateUser(request: Request, env: Env): Promise<AuthIdentity | AuthFailure> {
  const token = getBearerToken(request)
  if (!token) return { error: 'Unauthorized', code: 'unauthorized', status: 401 }

  const supabase = createSupabaseAdmin(env)
  const { data: { user }, error } = await supabase.auth.getUser(token)
  if (error || !user) return { error: 'Invalid token', code: 'invalid_token', status: 401 }

  return {
    supabase,
    user: { id: user.id, email: user.email, role: user.role },
    isAdmin: isAdminEmail(user.email, env.ADMIN_EMAILS),
  }
}

export async function requireUser(request: Request, env: Env): Promise<UserContext | { error: string; code: string; status: number }> {
  const auth = await authenticateUser(request, env)
  if ('error' in auth) return auth

  if (auth.isAdmin) {
    return { ...auth, authorizationExpiresAt: null }
  }

  const { data, error } = await auth.supabase
    .from('karma_authorized_users')
    .select('expires_at')
    .eq('user_id', auth.user.id)
    .maybeSingle()

  if (error) return { error: 'Unable to verify Karma authorization', code: 'authorization_check_failed', status: 503 }

  const status = authorizationStatus(data)
  if (status !== 'active') {
    return {
      error: status === 'expired' ? 'Karma authorization has expired' : 'Karma authorization required',
      code: status === 'expired' ? 'authorization_expired' : 'authorization_required',
      status: 403,
    }
  }

  return { ...auth, authorizationExpiresAt: data?.expires_at ?? null }
}

export async function requireAdmin(request: Request, env: Env): Promise<AdminContext | { error: string; code: string; status: number }> {
  const auth = await authenticateUser(request, env)
  if ('error' in auth) return auth
  if (!auth.isAdmin) return { error: 'Admin access required', code: 'admin_required', status: 403 }
  return { supabase: auth.supabase, caller: auth.user }
}
