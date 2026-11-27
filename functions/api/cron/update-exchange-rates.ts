import type { Env } from '../../_lib/types'
import { apiError, apiSuccess, methodNotAllowed, requireCronSecret } from '../../_lib/http'
import { createSupabaseAdmin } from '../../_lib/supabase'
import { isShanghaiWeekend, refreshExchangeRates, shouldRefreshRates } from '../../_lib/exchange-rates'

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'POST'
  if (request.method !== 'POST') return methodNotAllowed(request, methods)

  try {
    const cron = await requireCronSecret(request, env.CRON_SECRET)
    if (!cron.ok) return apiError(request, cron.code, cron.error, cron.status, methods)

    const now = new Date()
    if (isShanghaiWeekend(now)) return apiSuccess(request, { skipped: true, reason: 'market_weekend' }, 200, methods)

    const supabase = createSupabaseAdmin(env)
    if (!await shouldRefreshRates(supabase, now)) {
      return apiSuccess(request, { skipped: true, reason: 'recently_updated' }, 200, methods)
    }
    const result = await refreshExchangeRates(supabase, now, { bucket: env.IMG_BUCKET })
    return apiSuccess(request, {
      updated: result.updated,
      written: result.written,
      skippedDbWrite: result.skippedDbWrite,
      r2Synced: result.r2Synced,
      failed: result.failed.map(item => item.currency),
      partial: result.failed.length > 0,
      refreshedAt: now.toISOString(),
    }, result.failed.length ? 207 : 200, methods)
  } catch (error) {
    console.error('Exchange rate refresh failed:', error)
    return apiError(request, 'exchange_rate_refresh_failed', 'Exchange rate refresh failed', 502, methods)
  }
}
