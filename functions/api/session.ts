import type { Env } from '../_lib/types'
import { apiError, apiSuccess, emptyOptionsResponse, methodNotAllowed } from '../_lib/http'
import { requireUser } from '../_lib/supabase'

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'GET, OPTIONS'
  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)
  if (request.method !== 'GET') return methodNotAllowed(request, methods)

  try {
    const auth = await requireUser(request, env)
    if ('error' in auth) return apiError(request, auth.code, auth.error, auth.status, methods)

    return apiSuccess(request, {
      user: auth.user,
      isAdmin: auth.isAdmin,
      authorizationExpiresAt: auth.authorizationExpiresAt,
    }, 200, methods)
  } catch (error) {
    console.error('Session verification error:', error)
    return apiError(request, 'session_check_failed', 'Unable to verify session', 500, methods)
  }
}
