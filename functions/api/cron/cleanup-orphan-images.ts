import type { AttachmentRecord, Env } from '../../_lib/types'
import { apiError, apiSuccess, methodNotAllowed, requireCronSecret } from '../../_lib/http'
import { deleteObjects, isKarmaKey, listObjects } from '../../_lib/r2'
import { createSupabaseAdmin } from '../../_lib/supabase'

const GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000
const PAGE_SIZE = 500

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'POST'
  if (request.method !== 'POST') return methodNotAllowed(request, methods)

  try {
    const cron = await requireCronSecret(request, env.CRON_SECRET)
    if (!cron.ok) return apiError(request, cron.code, cron.error, cron.status, methods)

    const supabase = createSupabaseAdmin(env)
    const r2Objects = await listObjects(env, 'karma/')
    const referencedKeys = new Set<string>()
    let lastId: string | null = null

    while (true) {
      let query = supabase
        .from('transactions')
        .select('id, attachments')
        .not('attachments', 'is', null)
        .neq('attachments', '[]')
        .order('id', { ascending: true })
        .limit(PAGE_SIZE)

      if (lastId !== null) query = query.gt('id', lastId)

      const { data, error } = await query
      if (error) throw error

      const rows = (data || []) as Array<{ id: string; attachments?: AttachmentRecord[] | null }>
      for (const transaction of rows) {
        for (const attachment of Array.isArray(transaction.attachments) ? transaction.attachments : []) {
          if (typeof attachment?.key === 'string' && attachment.key.length > 0) {
            referencedKeys.add(attachment.key)
          }
        }
      }
      if (rows.length < PAGE_SIZE) break
      lastId = rows[rows.length - 1]!.id
    }

    const now = Date.now()
    const keys = r2Objects
      .filter(object => isKarmaKey(object.key) && !referencedKeys.has(object.key) && object.uploaded && now - object.uploaded.getTime() > GRACE_PERIOD_MS)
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
    return apiError(request, 'orphan_cleanup_failed', 'Orphan cleanup failed', 500, methods)
  }
}
