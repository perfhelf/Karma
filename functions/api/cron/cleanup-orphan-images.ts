import type { Env } from '../../_lib/types'
import { apiError, apiSuccess, methodNotAllowed, requireCronSecret } from '../../_lib/http'
import { deleteObjects, listObjects } from '../../_lib/r2'
import { createSupabaseAdmin } from '../../_lib/supabase'

const GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'POST'
  if (request.method !== 'POST') return methodNotAllowed(request, methods)
  const cron = requireCronSecret(request, env.CRON_SECRET)
  if (!cron.ok) return apiError(request, cron.code, cron.error, cron.status, methods)

  try {
    const supabase = createSupabaseAdmin(env)
    const r2Objects = await listObjects(env, 'karma/')
    const referencedKeys = new Set<string>()
    let offset = 0

    while (true) {
      const { data, error } = await supabase
        .from('transactions')
        .select('attachments')
        .not('attachments', 'is', null)
        .range(offset, offset + 499)
      if (error) throw error
      for (const transaction of data || []) {
        for (const attachment of Array.isArray(transaction.attachments) ? transaction.attachments : []) {
          if (attachment?.key) referencedKeys.add(attachment.key)
        }
      }
      if (!data || data.length < 500) break
      offset += 500
    }

    const now = Date.now()
    const keys = r2Objects
      .filter(object => !referencedKeys.has(object.key) && object.uploaded && now - object.uploaded.getTime() > GRACE_PERIOD_MS)
      .map(object => object.key)
    const result = await deleteObjects(env, keys)

    return apiSuccess(request, {
      totalR2: r2Objects.length,
      referenced: referencedKeys.size,
      deleted: result.deleted,
      failed: result.failed.length,
      storageCleanupPending: result.failed.length > 0,
    }, result.failed.length ? 207 : 200, methods)
  } catch (error) {
    console.error('[Orphan Cleanup] Error:', error)
    return apiError(request, 'orphan_cleanup_failed', error instanceof Error ? error.message : String(error), 500, methods)
  }
}
