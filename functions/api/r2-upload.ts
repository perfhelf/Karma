import type { Env } from '../_lib/types'
import { emptyOptionsResponse, errorMessage, jsonResponse, methodNotAllowed } from '../_lib/http'
import { requireUser } from '../_lib/supabase'
import { publicUrl, putObject } from '../_lib/r2'

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context
  const methods = 'POST, OPTIONS'

  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)
  if (request.method !== 'POST') return methodNotAllowed(request, methods)

  try {
    const auth = await requireUser(request, env)
    if ('error' in auth) {
      return jsonResponse(request, { error: auth.error }, auth.error === 'Unauthorized' ? 401 : 401, methods)
    }

    const formData = await request.formData()
    const file = formData.get('file')
    const folder = String(formData.get('folder') || 'karma')

    if (!(file instanceof File)) {
      return jsonResponse(request, { error: 'No file provided' }, 400, methods)
    }

    const now = new Date()
    const year = now.getFullYear()
    const month = String(now.getMonth() + 1).padStart(2, '0')
    const timestamp = Date.now()
    const random = Math.random().toString(36).substring(2, 8)
    const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '')
    const key = `${folder}/${year}/${month}/${timestamp}-${random}-${safeName}`

    await putObject(env, key, await file.arrayBuffer(), file.type)

    return jsonResponse(request, {
      key,
      url: publicUrl(env, key),
    }, 200, methods)
  } catch (error) {
    console.error('Upload error:', error)
    return jsonResponse(request, { error: errorMessage(error) }, 500, methods)
  }
}
