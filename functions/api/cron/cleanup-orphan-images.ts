/**
 * Cloudflare Pages Function - /api/cron/cleanup-orphan-images
 *
 * Karma 孤儿数据防护：
 * - R2 前缀: karma/
 * - 引用来源: transactions.attachments JSONB 数组
 * - 宽限期: 7 天
 * - 调度: cron-job.org 每周日 12:00 Asia/Shanghai
 */

import type { Env } from '../../_lib/types'
import { errorMessage, jsonResponse } from '../../_lib/http'
import { deleteObjects, listObjects } from '../../_lib/r2'
import { createSupabaseAdmin } from '../../_lib/supabase'

const GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return jsonResponse(request, { error: 'Method not allowed' }, 405, 'GET, POST, OPTIONS')
  }

  const url = new URL(request.url)
  const cronSecret = env.CRON_SECRET

  if (cronSecret) {
    const secret = request.headers.get('x-cron-secret') || url.searchParams.get('secret')
    if (secret !== cronSecret) {
      return jsonResponse(request, { error: 'Unauthorized' }, 401)
    }
  }

  try {
    const supabase = createSupabaseAdmin(env)
    const r2Objects = await listObjects(env, 'karma/')

    if (r2Objects.length === 0) {
      return jsonResponse(request, { message: 'No R2 objects found', orphans: 0 })
    }

    const referencedKeys = new Set<string>()
    let offset = 0
    let hasMore = true

    while (hasMore) {
      const { data: transactions, error } = await supabase
        .from('transactions')
        .select('attachments')
        .not('attachments', 'is', null)
        .range(offset, offset + 499)

      if (error) throw error

      if (!transactions || transactions.length < 500) hasMore = false

      for (const transaction of transactions || []) {
        const attachments = transaction.attachments || []
        for (const attachment of attachments) {
          if (attachment?.key) referencedKeys.add(attachment.key)
        }
      }

      offset += 500
    }

    const now = Date.now()
    const orphans = r2Objects.filter((object) => {
      if (referencedKeys.has(object.key)) return false
      if (!object.uploaded) return false
      return now - object.uploaded.getTime() > GRACE_PERIOD_MS
    })

    if (orphans.length === 0) {
      return jsonResponse(request, {
        message: 'No orphans found',
        total_r2: r2Objects.length,
        referenced: referencedKeys.size,
      })
    }

    const keys = orphans.map(object => object.key)
    await deleteObjects(env, keys)

    console.log(`[Orphan Cleanup] Karma: deleted ${keys.length} orphans`)

    return jsonResponse(request, {
      message: 'Orphan cleanup complete',
      total_r2: r2Objects.length,
      referenced: referencedKeys.size,
      deleted: keys.length,
    })
  } catch (error) {
    console.error('[Orphan Cleanup] Error:', error)
    return jsonResponse(request, {
      error: 'Orphan cleanup failed',
      detail: errorMessage(error),
    }, 500)
  }
}
