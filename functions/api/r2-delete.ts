import type { Env } from '../_lib/types'
import { apiError, apiSuccess, emptyOptionsResponse, errorMessage, methodNotAllowed, readJsonBody } from '../_lib/http'
import { canDeleteObjectKey, deleteObject, isUserNamespacedKey } from '../_lib/r2'
import { requireUser } from '../_lib/supabase'

interface DeleteBody { key?: string }

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'POST, OPTIONS'
  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)
  if (request.method !== 'POST') return methodNotAllowed(request, methods)

  const auth = await requireUser(request, env)
  if ('error' in auth) return apiError(request, auth.code, auth.error, auth.status, methods)

  try {
    const { key } = await readJsonBody<DeleteBody>(request)
    if (!key || !key.startsWith('karma/')) return apiError(request, 'invalid_key', 'A valid Karma object key is required', 400, methods)

    let ownsKey = isUserNamespacedKey(key, auth.user.id)
    if (!ownsKey) {
      const { data, error } = await auth.supabase
        .from('transactions')
        .select('id')
        .eq('user_id', auth.user.id)
        .contains('attachments', [{ key }])
        .limit(1)
      if (error) throw error
      ownsKey = !!data?.length
    }
    if (!canDeleteObjectKey(key, auth.user.id, ownsKey)) return apiError(request, 'forbidden_object', 'Object does not belong to the current user', 403, methods)

    await deleteObject(env, key)
    return apiSuccess(request, { success: true, deleted: key }, 200, methods)
  } catch (error) {
    console.error('Delete error:', error)
    return apiError(request, 'delete_failed', errorMessage(error), 500, methods)
  }
}
