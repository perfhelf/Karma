import type { SupabaseClient } from '@supabase/supabase-js'
import { CURRENCY_CATALOG } from './exchange-rate-catalog'
import { fetchYahooQuote, type ProviderQuote } from './exchange-rate-provider'

const CONCURRENCY = 4
const MIN_REFRESH_INTERVAL_MS = 11 * 60 * 60 * 1000
const TOTAL_FETCH_BUDGET_MS = 25_000
const SUPPORTED_CURRENCY_CODES = new Set(CURRENCY_CATALOG.map(item => item.code))

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function isShanghaiWeekend(date = new Date()) {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short' }).format(date)
  return weekday === 'Sat' || weekday === 'Sun'
}

export function crossRate(usdPerUnit: Record<string, number>, source: string, target: string) {
  if (!SUPPORTED_CURRENCY_CODES.has(source) || !SUPPORTED_CURRENCY_CODES.has(target)) {
    throw new Error(`Unsupported currency code: ${source} or ${target}`)
  }
  if (source === target) return 1
  const sourceRate = usdPerUnit[source]
  const targetRate = usdPerUnit[target]
  if (!isPositiveFiniteNumber(sourceRate) || !isPositiveFiniteNumber(targetRate)) {
    throw new Error(`Missing or invalid exchange rate for ${source} or ${target}`)
  }
  const ratio = sourceRate / targetRate
  if (!isPositiveFiniteNumber(ratio)) {
    throw new Error(`Invalid cross rate for ${source} to ${target}`)
  }
  return ratio
}

export async function shouldRefreshRates(supabase: SupabaseClient, now = new Date()) {
  const { data, error } = await supabase
    .from('exchange_rates')
    .select('currency_code, usd_per_unit, updated_at')
  if (error || !Array.isArray(data) || data.length === 0) return true

  const rowsByCode = new Map<string, { usd_per_unit?: number | string | null; updated_at?: string | null }>()
  for (const row of data) {
    if (typeof row?.currency_code === 'string') {
      rowsByCode.set(row.currency_code, row)
    }
  }

  let oldestUpdatedAt = Infinity
  for (const definition of CURRENCY_CATALOG) {
    const row = rowsByCode.get(definition.code)
    if (!row) return true
    const usdPerUnit = Number(row.usd_per_unit)
    if (!isPositiveFiniteNumber(usdPerUnit)) return true
    if (!row.updated_at) return true
    const updatedAtMs = new Date(row.updated_at).getTime()
    if (!Number.isFinite(updatedAtMs)) return true
    if (updatedAtMs < oldestUpdatedAt) oldestUpdatedAt = updatedAtMs
  }

  return now.getTime() - oldestUpdatedAt >= MIN_REFRESH_INTERVAL_MS
}

async function fetchQuotes(now: Date, budgetMs = TOTAL_FETCH_BUDGET_MS) {
  const quotes: ProviderQuote[] = []
  const failed: Array<{ currency: string; error: string }> = []
  const deadlineMs = Date.now() + budgetMs

  for (let index = 0; index < CURRENCY_CATALOG.length; index += CONCURRENCY) {
    const batch = CURRENCY_CATALOG.slice(index, index + CONCURRENCY)
    if (Date.now() >= deadlineMs) {
      for (const definition of batch) {
        failed.push({ currency: definition.code, error: 'timeout budget exhausted' })
      }
      continue
    }
    const results = await Promise.allSettled(
      batch.map(definition => fetchYahooQuote(definition, { deadlineMs, now })),
    )
    results.forEach((result, offset) => {
      const definition = batch[offset]!
      if (result.status === 'fulfilled') quotes.push(result.value)
      else failed.push({ currency: definition.code, error: result.reason instanceof Error ? result.reason.message : String(result.reason) })
    })
  }
  return { quotes, failed }
}

interface StoredExchangeRateRow {
  currency_code: string
  usd_per_unit: number | string | null
  source: string | null
  source_symbol: string | null
  market_timestamp: string | null
  updated_at: string | null
}

export async function refreshExchangeRates(supabase: SupabaseClient, now = new Date()) {
  const { quotes, failed } = await fetchQuotes(now)
  const cny = quotes.find(quote => quote.currencyCode === 'CNY')
  if (!cny || !isPositiveFiniteNumber(cny.usdPerUnit)) {
    throw new Error('CNY anchor quote is unavailable; existing rates were preserved')
  }

  const refreshedRows = quotes.map(quote => ({
    currency_code: quote.currencyCode,
    usd_per_unit: quote.usdPerUnit,
    rate_to_cny: quote.usdPerUnit / cny.usdPerUnit,
    source: quote.provider,
    source_symbol: quote.symbol,
    market_timestamp: quote.marketTimestamp,
    updated_at: now.toISOString(),
  }))

  // Recompute rate_to_cny for preserved currencies on partial refresh (207) so display rates
  // stay aligned with the updated CNY anchor while preserving their original updated_at.
  const recomputedRows: Array<{
    currency_code: string
    usd_per_unit: number
    rate_to_cny: number
    source: string | null
    source_symbol: string | null
    market_timestamp: string | null
    updated_at: string | null
  }> = []

  if (failed.length > 0) {
    const failedCodes = failed.map(item => item.currency)
    const { data: existingRows, error: existingError } = await supabase
      .from('exchange_rates')
      .select('currency_code, usd_per_unit, source, source_symbol, market_timestamp, updated_at')
      .in('currency_code', failedCodes)

    if (existingError) {
      console.error('Unable to load preserved exchange rates for rate_to_cny resync:', existingError)
    } else if (Array.isArray(existingRows)) {
      for (const row of existingRows as StoredExchangeRateRow[]) {
        const usdPerUnit = Number(row.usd_per_unit)
        if (!isPositiveFiniteNumber(usdPerUnit)) continue
        recomputedRows.push({
          currency_code: row.currency_code,
          usd_per_unit: usdPerUnit,
          rate_to_cny: usdPerUnit / cny.usdPerUnit,
          source: row.source,
          source_symbol: row.source_symbol,
          market_timestamp: row.market_timestamp,
          updated_at: row.updated_at,
        })
      }
    }
  }

  const rowsToUpsert = [...refreshedRows, ...recomputedRows]
  const { error } = await supabase.from('exchange_rates').upsert(rowsToUpsert, { onConflict: 'currency_code' })
  if (error) throw error
  return { updated: refreshedRows.map(row => row.currency_code), failed }
}
