import type { Env } from '../_lib/types'
import { apiError, apiSuccess, emptyOptionsResponse, methodNotAllowed } from '../_lib/http'
import { requireUser } from '../_lib/supabase'
import {
  ALLOWED_UPLOAD_TYPES,
  MAX_MULTIPART_BYTES,
  MAX_UPLOAD_BYTES,
  buildObjectKey,
  detectUploadMimeType,
  isMatchingUploadMimeType,
  publicUrl,
  putObject,
} from '../_lib/r2'

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'POST, OPTIONS'
  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)
  if (request.method !== 'POST') return methodNotAllowed(request, methods)

  try {
    const auth = await requireUser(request, env)
    if ('error' in auth) return apiError(request, auth.code, auth.error, auth.status, methods)

    const contentType = request.headers.get('Content-Type') || ''
    if (!/^multipart\/form-data\b/i.test(contentType)) {
      return apiError(request, 'invalid_content_type', 'Content-Type must be multipart/form-data', 400, methods)
    }

    const contentLengthHeader = request.headers.get('Content-Length')
    if (contentLengthHeader !== null) {
      const contentLength = Number(contentLengthHeader)
      if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_BYTES) {
        return apiError(request, 'file_too_large', 'Attachments must be 10 MB or smaller', 413, methods)
      }
    }

    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return apiError(request, 'invalid_multipart', 'Malformed multipart form data', 400, methods)
    }

    const file = formData.get('file')
    if (!(file instanceof File)) return apiError(request, 'file_required', 'No file provided', 400, methods)
    if (file.size === 0) {
      return apiError(request, 'empty_file', 'Attachment file cannot be empty', 400, methods)
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return apiError(request, 'file_too_large', 'Attachments must be 10 MB or smaller', 413, methods)
    }
    if (!ALLOWED_UPLOAD_TYPES.has(file.type)) {
      return apiError(request, 'unsupported_file_type', 'Only JPEG, PNG, WebP, GIF, HEIC/HEIF and PDF files are allowed', 415, methods)
    }

    const buffer = await file.arrayBuffer()
    if (buffer.byteLength === 0) {
      return apiError(request, 'empty_file', 'Attachment file cannot be empty', 400, methods)
    }
    if (buffer.byteLength > MAX_UPLOAD_BYTES) {
      return apiError(request, 'file_too_large', 'Attachments must be 10 MB or smaller', 413, methods)
    }

    const detectedType = detectUploadMimeType(buffer)
    if (!isMatchingUploadMimeType(file.type, detectedType)) {
      return apiError(request, 'unsupported_file_type', 'File content does not match the declared file type', 415, methods)
    }

    const key = buildObjectKey(auth.user.id, file.name, new Date(), crypto.randomUUID(), file.type)
    await putObject(env, key, buffer, file.type, auth.user.id)
    return apiSuccess(request, { key, url: publicUrl(env, key) }, 200, methods)
  } catch (error) {
    console.error('Upload error:', error)
    return apiError(request, 'upload_failed', 'Failed to upload attachment', 500, methods)
  }
}
