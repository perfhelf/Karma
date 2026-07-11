import type { SupabaseClient } from '@supabase/supabase-js'
import { CURRENCY_CATALOG } from './exchange-rate-catalog'
import { fetchYahooQuote, type ProviderQuote } from './exchange-rate-provider'

const CONCURRENCY = 4
const MIN_REFRESH_INTERVAL_MS = 11 * 60 * 60 * 1000

export function isShanghaiWeekend(date = new Date()) {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short' }).format(date)
  return weekday === 'Sat' || weekday === 'Sun'
}

export function crossRate(usdPerUnit: Record<string, number>, source: string, target: string) {
  if (source === target) return 1
  const sourceRate = usdPerUnit[source]
  const targetRate = usdPerUnit[target]
  if (!sourceRate || !targetRate) throw new Error(`Missing exchange rate for ${source} or ${target}`)
  return sourceRate / targetRate
}

export async function shouldRefreshRates(supabase: SupabaseClient, now = new Date()) {
  const { data, error } = await supabase
    .from('exchange_rates')
    .select('updated_at')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error || !data?.updated_at) return true
  return now.getTime() - new Date(data.updated_at).getTime() >= MIN_REFRESH_INTERVAL_MS
}

async function fetchQuotes() {
  const quotes: ProviderQuote[] = []
  const failed: Array<{ currency: string; error: string }> = []
  for (let index = 0; index < CURRENCY_CATALOG.length; index += CONCURRENCY) {
    const batch = CURRENCY_CATALOG.slice(index, index + CONCURRENCY)
    const results = await Promise.allSettled(batch.map(fetchYahooQuote))
    results.forEach((result, offset) => {
      const definition = batch[offset]!
      if (result.status === 'fulfilled') quotes.push(result.value)
      else failed.push({ currency: definition.code, error: result.reason instanceof Error ? result.reason.message : String(result.reason) })
    })
  }
  return { quotes, failed }
}

export async function refreshExchangeRates(supabase: SupabaseClient, now = new Date()) {
  const { quotes, failed } = await fetchQuotes()
  const cny = quotes.find(quote => quote.currencyCode === 'CNY')
  if (!cny) throw new Error('CNY anchor quote is unavailable; existing rates were preserved')

  const rows = quotes.map(quote => ({
    currency_code: quote.currencyCode,
    usd_per_unit: quote.usdPerUnit,
    rate_to_cny: quote.usdPerUnit / cny.usdPerUnit,
    source: quote.provider,
    source_symbol: quote.symbol,
    market_timestamp: quote.marketTimestamp,
    updated_at: now.toISOString(),
  }))

  const { error } = await supabase.from('exchange_rates').upsert(rows, { onConflict: 'currency_code' })
  if (error) throw error
  return { updated: rows.map(row => row.currency_code), failed }
}
