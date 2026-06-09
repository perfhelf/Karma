import type { Env } from '../_lib/types'
import { emptyOptionsResponse, errorMessage, jsonResponse, methodNotAllowed, readJsonBody } from '../_lib/http'
import { deleteObject } from '../_lib/r2'
import { requireUser } from '../_lib/supabase'

interface DeleteBody {
  key?: string
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'POST, OPTIONS'

  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)
  if (request.method !== 'POST') return methodNotAllowed(request, methods)

  try {
    const auth = await requireUser(request, env)
    if ('error' in auth) {
      return jsonResponse(request, { error: auth.error }, auth.error === 'Unauthorized' ? 401 : 401, methods)
    }

    const { key } = await readJsonBody<DeleteBody>(request)
    if (!key) {
      return jsonResponse(request, { error: 'Key is required' }, 400, methods)
    }

    await deleteObject(env, key)
    console.log(`[R2] Deleted: ${key}`)

    return jsonResponse(request, { success: true, deleted: key }, 200, methods)
  } catch (error) {
    console.error('Delete error:', error)
    return jsonResponse(request, { error: errorMessage(error) }, 500, methods)
  }
}
