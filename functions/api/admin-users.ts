import type { Env } from '../_lib/types'
import { apiError, apiSuccess, emptyOptionsResponse, errorMessage, methodNotAllowed, readJsonBody } from '../_lib/http'
import { cleanupAccount } from '../_lib/cleanup'
import { requireAdmin } from '../_lib/supabase'

interface AdminBody { email?: string; password?: string; userId?: string; action?: string }

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'GET, POST, PUT, DELETE, PATCH, OPTIONS'
  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)

  const admin = await requireAdmin(request, env)
  if ('error' in admin) return apiError(request, admin.code, admin.error, admin.status, methods)
  const supabase = admin.supabase

  try {
    if (request.method === 'GET') {
      const allUsers: unknown[] = []
      for (let page = 1; ; page += 1) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 })
        if (error) throw error
        allUsers.push(...data.users)
        if (data.users.length < 1000) break
      }
      return apiSuccess(request, { users: allUsers }, 200, methods)
    }

    if (!['POST', 'PUT', 'DELETE', 'PATCH'].includes(request.method)) return methodNotAllowed(request, methods)
    const body = await readJsonBody<AdminBody>(request)

    if (request.method === 'POST') {
      if (!body.email || !body.password) return apiError(request, 'credentials_required', 'Email and password required', 400, methods)
      const { data, error } = await supabase.auth.admin.createUser({ email: body.email, password: body.password, email_confirm: true })
      if (error) throw error
      return apiSuccess(request, { user: data.user }, 201, methods)
    }

    if (request.method === 'PUT') {
      if (!body.userId) return apiError(request, 'user_id_required', 'User ID required', 400, methods)
      const updateData: Record<string, string> = {}
      if (body.email) updateData.email = body.email
      if (body.password) updateData.password = body.password
      const { data, error } = await supabase.auth.admin.updateUserById(body.userId, updateData)
      if (error) throw error
      return apiSuccess(request, { user: data.user }, 200, methods)
    }

    if (!body.userId) return apiError(request, 'user_id_required', 'User ID required', 400, methods)
    if (request.method === 'PATCH' && body.action !== 'revoke') {
      return apiError(request, 'invalid_action', 'PATCH requires the revoke action', 400, methods)
    }

    const storage = await cleanupAccount(env, supabase, body.userId, true)
    const pending = storage.failed.length > 0
    return apiSuccess(request, {
      success: true,
      dbDeleted: true,
      authUserPreserved: true,
      storageCleanupPending: pending,
      storageDeleted: storage.deleted,
      storageFailed: storage.failed.length,
    }, pending ? 202 : 200, methods)
  } catch (error) {
    if (errorMessage(error) === 'migration_required') {
      return apiError(request, 'migration_required', 'Database hardening migration 07 must be applied first', 503, methods)
    }
    console.error('Admin API error:', error)
    return apiError(request, 'admin_api_failed', errorMessage(error), 500, methods)
  }
}
