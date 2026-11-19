import type { Env } from '../_lib/types'
import {
  InvalidJsonBodyError,
  apiError,
  apiSuccess,
  emptyOptionsResponse,
  errorMessage,
  isValidUuid,
  methodNotAllowed,
  readJsonBody,
} from '../_lib/http'
import { CleanupError, cleanupAccount } from '../_lib/cleanup'
import { requireAdmin } from '../_lib/supabase'

interface AdminBody {
  email?: unknown
  password?: unknown
  userId?: unknown
  action?: unknown
}

interface AdminUserSummary {
  id: string
  email: string | null
  created_at: string | null
  last_sign_in_at: string | null
}

function toAdminUserSummary(user: {
  id: string
  email?: string | null
  created_at?: string | null
  last_sign_in_at?: string | null
}): AdminUserSummary {
  return {
    id: user.id,
    email: user.email ?? null,
    created_at: user.created_at ?? null,
    last_sign_in_at: user.last_sign_in_at ?? null,
  }
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'GET, POST, PUT, DELETE, PATCH, OPTIONS'
  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)
  if (!['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(request.method)) {
    return methodNotAllowed(request, methods)
  }

  try {
    const admin = await requireAdmin(request, env)
    if ('error' in admin) return apiError(request, admin.code, admin.error, admin.status, methods)
    const supabase = admin.supabase

    if (request.method === 'GET') {
      const allUsers: AdminUserSummary[] = []
      for (let page = 1; ; page += 1) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 })
        if (error) throw error
        allUsers.push(...data.users.map(toAdminUserSummary))
        if (data.users.length < 1000) break
      }
      return apiSuccess(request, { users: allUsers }, 200, methods)
    }

    const body = await readJsonBody<AdminBody>(request)

    if (request.method === 'POST') {
      if (typeof body.email !== 'string' || !body.email.trim() || typeof body.password !== 'string' || !body.password) {
        return apiError(request, 'credentials_required', 'Email and password required', 400, methods)
      }
      const { data, error } = await supabase.auth.admin.createUser({
        email: body.email.trim(),
        password: body.password,
        email_confirm: true,
      })
      if (error) throw error
      return apiSuccess(request, { user: data.user ? toAdminUserSummary(data.user) : null }, 201, methods)
    }

    if (request.method === 'PUT') {
      if (body.userId === undefined || body.userId === null || body.userId === '') {
        return apiError(request, 'user_id_required', 'User ID required', 400, methods)
      }
      if (!isValidUuid(body.userId)) {
        return apiError(request, 'invalid_user_id', 'A valid userId UUID is required', 400, methods)
      }

      const updateData: Record<string, string> = {}
      if (body.email !== undefined) {
        if (typeof body.email !== 'string' || !body.email.trim()) {
          return apiError(request, 'invalid_update_payload', 'Email must be a non-empty string', 400, methods)
        }
        updateData.email = body.email.trim()
      }
      if (body.password !== undefined) {
        if (typeof body.password !== 'string' || !body.password) {
          return apiError(request, 'invalid_update_payload', 'Password must be a non-empty string', 400, methods)
        }
        updateData.password = body.password
      }
      if (Object.keys(updateData).length === 0) {
        return apiError(request, 'empty_update', 'At least one of email or password is required', 400, methods)
      }

      const { data, error } = await supabase.auth.admin.updateUserById(body.userId, updateData)
      if (error) throw error
      return apiSuccess(request, { user: data.user ? toAdminUserSummary(data.user) : null }, 200, methods)
    }

    if (body.userId === undefined || body.userId === null || body.userId === '') {
      return apiError(request, 'user_id_required', 'User ID required', 400, methods)
    }
    if (!isValidUuid(body.userId)) {
      return apiError(request, 'invalid_user_id', 'A valid userId UUID is required', 400, methods)
    }
    if (request.method === 'PATCH' && body.action !== 'revoke') {
      return apiError(request, 'invalid_action', 'PATCH requires the revoke action', 400, methods)
    }
    if (body.userId.toLowerCase() === admin.caller.id.toLowerCase()) {
      return apiError(request, 'cannot_target_self', 'Administrators cannot revoke or delete their own account', 403, methods)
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
    if (error instanceof InvalidJsonBodyError) {
      return apiError(request, error.code, error.message, error.status, methods)
    }
    if (error instanceof CleanupError) {
      return apiError(request, error.code, error.message, error.status, methods)
    }
    if (errorMessage(error) === 'migration_required') {
      return apiError(request, 'migration_required', 'Database hardening migration 07 must be applied first', 503, methods)
    }
    console.error('Admin API error:', error)
    return apiError(request, 'admin_api_failed', 'Admin operation failed', 500, methods)
  }
}
