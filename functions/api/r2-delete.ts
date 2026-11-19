import type { Env } from '../_lib/types'
import {
  InvalidJsonBodyError,
  apiError,
  apiSuccess,
  emptyOptionsResponse,
  methodNotAllowed,
  readJsonBody,
} from '../_lib/http'
import {
  canDeleteObjectKey,
  deleteObject,
  headObject,
  isKarmaKey,
  isOtherUsersNamespacedKey,
  isUserNamespacedKey,
} from '../_lib/r2'
import { requireUser } from '../_lib/supabase'

interface DeleteBody { key?: unknown }

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'POST, OPTIONS'
  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)
  if (request.method !== 'POST') return methodNotAllowed(request, methods)

  try {
    const auth = await requireUser(request, env)
    if ('error' in auth) return apiError(request, auth.code, auth.error, auth.status, methods)

    const body = await readJsonBody<DeleteBody>(request)
    if (typeof body.key !== 'string' || !isKarmaKey(body.key)) {
      return apiError(request, 'invalid_key', 'A valid Karma object key is required', 400, methods)
    }
    const key = body.key

    if (isOtherUsersNamespacedKey(key, auth.user.id)) {
      return apiError(request, 'forbidden_object', 'Object does not belong to the current user', 403, methods)
    }

    let ownsKey = isUserNamespacedKey(key, auth.user.id)
    if (!ownsKey) {
      const metadata = await headObject(env, key)
      const ownerId = metadata?.customMetadata?.ownerId
      if (ownerId && ownerId !== auth.user.id) {
        return apiError(request, 'forbidden_object', 'Object does not belong to the current user', 403, methods)
      }

      const { data: ownRefs, error: ownRefError } = await auth.supabase
        .from('transactions')
        .select('id')
        .eq('user_id', auth.user.id)
        .contains('attachments', [{ key }])
        .limit(1)
      if (ownRefError) throw ownRefError
      if (!ownRefs?.length) {
        return apiError(request, 'forbidden_object', 'Object does not belong to the current user', 403, methods)
      }

      const { data: otherRefs, error: otherRefError } = await auth.supabase
        .from('transactions')
        .select('id')
        .neq('user_id', auth.user.id)
        .contains('attachments', [{ key }])
        .limit(1)
      if (otherRefError) throw otherRefError
      if (otherRefs?.length) {
        return apiError(request, 'forbidden_object', 'Object is referenced by another user', 403, methods)
      }

      ownsKey = true
    }

    if (!canDeleteObjectKey(key, auth.user.id, ownsKey)) {
      return apiError(request, 'forbidden_object', 'Object does not belong to the current user', 403, methods)
    }

    await deleteObject(env, key)
    return apiSuccess(request, { success: true, deleted: key }, 200, methods)
  } catch (error) {
    if (error instanceof InvalidJsonBodyError) {
      return apiError(request, error.code, error.message, error.status, methods)
    }
    console.error('Delete error:', error)
    return apiError(request, 'delete_failed', 'Failed to delete object', 500, methods)
  }
}
