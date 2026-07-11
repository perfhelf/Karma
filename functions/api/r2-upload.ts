import type { Env } from '../_lib/types'
import { apiError, apiSuccess, emptyOptionsResponse, errorMessage, methodNotAllowed } from '../_lib/http'
import { requireUser } from '../_lib/supabase'
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES, buildObjectKey, publicUrl, putObject } from '../_lib/r2'

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'POST, OPTIONS'
  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)
  if (request.method !== 'POST') return methodNotAllowed(request, methods)

  const auth = await requireUser(request, env)
  if ('error' in auth) return apiError(request, auth.code, auth.error, auth.status, methods)

  try {
    const formData = await request.formData()
    const file = formData.get('file')
    if (!(file instanceof File)) return apiError(request, 'file_required', 'No file provided', 400, methods)
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return apiError(request, 'file_too_large', 'Attachments must be between 1 byte and 10 MB', 413, methods)
    }
    if (!ALLOWED_UPLOAD_TYPES.has(file.type)) {
      return apiError(request, 'unsupported_file_type', 'Only JPEG, PNG, WebP, GIF, HEIC/HEIF and PDF files are allowed', 415, methods)
    }

    const key = buildObjectKey(auth.user.id, file.name)
    await putObject(env, key, await file.arrayBuffer(), file.type, auth.user.id)
    return apiSuccess(request, { key, url: publicUrl(env, key) }, 200, methods)
  } catch (error) {
    console.error('Upload error:', error)
    return apiError(request, 'upload_failed', errorMessage(error), 500, methods)
  }
}
