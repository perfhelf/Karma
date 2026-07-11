import type { Env } from '../_lib/types'
import { apiError, apiSuccess, emptyOptionsResponse, errorMessage, methodNotAllowed, readJsonBody } from '../_lib/http'
import { authenticateUser, requireUser } from '../_lib/supabase'
import { cleanupAccount, cleanupLedger, cleanupTransaction } from '../_lib/cleanup'

interface CleanupBody {
  action?: 'transaction' | 'ledger' | 'account' | 'reset'
  transactionId?: string
  ledgerId?: string
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'POST, OPTIONS'
  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)
  if (request.method !== 'POST') return methodNotAllowed(request, methods)

  const body = await readJsonBody<CleanupBody>(request)
  const identity = await authenticateUser(request, env)
  if ('error' in identity) return apiError(request, identity.code, identity.error, identity.status, methods)

  try {
    let result: { deleted: number; failed: string[] }
    if (body.action === 'account') {
      result = await cleanupAccount(env, identity.supabase, identity.user.id, !identity.isAdmin)
    } else {
      const auth = await requireUser(request, env)
      if ('error' in auth) return apiError(request, auth.code, auth.error, auth.status, methods)

      if (body.action === 'transaction' && body.transactionId) {
        result = await cleanupTransaction(env, auth.supabase, auth.user.id, body.transactionId)
      } else if (body.action === 'ledger' && body.ledgerId) {
        result = await cleanupLedger(env, auth.supabase, auth.user.id, body.ledgerId)
      } else if (body.action === 'reset' && auth.isAdmin) {
        result = await cleanupAccount(env, auth.supabase, auth.user.id, false)
      } else if (body.action === 'reset') {
        return apiError(request, 'admin_required', 'Only an administrator can reset without revoking Karma access', 403, methods)
      } else {
        return apiError(request, 'invalid_cleanup_request', 'A valid cleanup action and identifier are required', 400, methods)
      }
    }

    const pending = result.failed.length > 0
    return apiSuccess(request, {
      success: true,
      dbDeleted: true,
      storageCleanupPending: pending,
      storageDeleted: result.deleted,
      storageFailed: result.failed.length,
    }, pending ? 202 : 200, methods)
  } catch (error) {
    if (errorMessage(error) === 'migration_required') {
      return apiError(request, 'migration_required', 'Database hardening migration 07 must be applied before cleanup', 503, methods)
    }
    console.error('Cleanup database phase failed:', error)
    return apiError(request, 'cleanup_failed', 'Database cleanup did not complete', 500, methods)
  }
}
