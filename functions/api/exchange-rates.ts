import type { Env } from '../_lib/types'
import { apiError, apiSuccess, emptyOptionsResponse, methodNotAllowed } from '../_lib/http'
import { createSupabaseAdmin } from '../_lib/supabase'
import {
  latestRateUpdatedAt,
  normalizeStoredRateRow,
  readExchangeRatesSnapshotFromR2,
  writeExchangeRatesSnapshotToR2,
  type ExchangeRateSnapshotRow,
} from '../_lib/exchange-rates'

const METHODS = 'GET, OPTIONS'
const CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, METHODS)
  if (request.method !== 'GET') return methodNotAllowed(request, METHODS)

  try {
    const cached = await readExchangeRatesSnapshotFromR2(env.IMG_BUCKET)
    if (cached && cached.rates.length > 0) {
      return apiSuccess(request, {
        rates: cached.rates,
        updatedAt: cached.updatedAt,
        source: 'r2',
      }, 200, METHODS, CACHE_HEADERS)
    }

    const supabase = createSupabaseAdmin(env)
    const { data, error } = await supabase
      .from('exchange_rates')
      .select('currency_code, usd_per_unit, rate_to_cny, source, source_symbol, market_timestamp, updated_at')
      .order('currency_code', { ascending: true })

    if (error) {
      console.error('Failed to load exchange rates from Supabase fallback:', error)
      return apiError(request, 'exchange_rates_unavailable', 'Unable to load exchange rates', 502, METHODS)
    }

    const rates = (Array.isArray(data) ? data : [])
      .map(row => normalizeStoredRateRow(row))
      .filter((row): row is ExchangeRateSnapshotRow => row !== null)

    const updatedAt = latestRateUpdatedAt(rates, new Date().toISOString())
    if (rates.length > 0 && env.IMG_BUCKET) {
      await writeExchangeRatesSnapshotToR2(env.IMG_BUCKET, rates, updatedAt)
    }

    return apiSuccess(request, {
      rates,
      updatedAt,
      source: 'supabase',
    }, 200, METHODS, CACHE_HEADERS)
  } catch (error) {
    console.error('Exchange rates endpoint failed:', error)
    return apiError(request, 'exchange_rates_unavailable', 'Unable to load exchange rates', 502, METHODS)
  }
}
