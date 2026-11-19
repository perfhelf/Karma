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
import { requireUser } from '../_lib/supabase'
import { CleanupError, cleanupAccount, cleanupLedger, cleanupTransaction } from '../_lib/cleanup'

interface CleanupBody {
  action?: unknown
  transactionId?: unknown
  ledgerId?: unknown
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'POST, OPTIONS'
  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)
  if (request.method !== 'POST') return methodNotAllowed(request, methods)

  try {
    const auth = await requireUser(request, env)
    if ('error' in auth) return apiError(request, auth.code, auth.error, auth.status, methods)

    const body = await readJsonBody<CleanupBody>(request)
    let result: { deleted: number; failed: string[] }

    if (body.action === 'account') {
      result = await cleanupAccount(env, auth.supabase, auth.user.id, !auth.isAdmin)
    } else if (body.action === 'transaction') {
      if (!isValidUuid(body.transactionId)) {
        return apiError(request, 'invalid_transaction_id', 'A valid transactionId UUID is required', 400, methods)
      }
      result = await cleanupTransaction(env, auth.supabase, auth.user.id, body.transactionId)
    } else if (body.action === 'ledger') {
      if (!isValidUuid(body.ledgerId)) {
        return apiError(request, 'invalid_ledger_id', 'A valid ledgerId UUID is required', 400, methods)
      }
      result = await cleanupLedger(env, auth.supabase, auth.user.id, body.ledgerId)
    } else if (body.action === 'reset') {
      if (!auth.isAdmin) {
        return apiError(request, 'admin_required', 'Only an administrator can reset without revoking Karma access', 403, methods)
      }
      result = await cleanupAccount(env, auth.supabase, auth.user.id, false)
    } else {
      return apiError(request, 'invalid_cleanup_request', 'A valid cleanup action and identifier are required', 400, methods)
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
    if (error instanceof InvalidJsonBodyError) {
      return apiError(request, error.code, error.message, error.status, methods)
    }
    if (error instanceof CleanupError) {
      return apiError(request, error.code, error.message, error.status, methods)
    }
    if (errorMessage(error) === 'migration_required') {
      return apiError(request, 'migration_required', 'Database hardening migration 07 must be applied before cleanup', 503, methods)
    }
    console.error('Cleanup database phase failed:', error)
    return apiError(request, 'cleanup_failed', 'Database cleanup did not complete', 500, methods)
  }
}
