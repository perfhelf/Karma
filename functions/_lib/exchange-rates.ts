import type { SupabaseClient } from '@supabase/supabase-js'
import { CURRENCY_CATALOG } from './exchange-rate-catalog'
import { fetchYahooQuote, type ProviderQuote } from './exchange-rate-provider'

const CONCURRENCY = 4
const MIN_REFRESH_INTERVAL_MS = 11 * 60 * 60 * 1000
const TOTAL_FETCH_BUDGET_MS = 25_000
const RATE_DIFF_EPSILON = 1e-12
const SUPPORTED_CURRENCY_CODES = new Set(CURRENCY_CATALOG.map(item => item.code))

export const EXCHANGE_RATES_R2_KEY = 'data/karma/exchange-rates.json'

export interface ExchangeRateSnapshotRow {
  currency_code: string
  usd_per_unit: number
  rate_to_cny: number
  source: string | null
  source_symbol: string | null
  market_timestamp: string | null
  updated_at: string | null
}

export interface ExchangeRateSnapshot {
  version: 1
  updatedAt: string
  rates: ExchangeRateSnapshotRow[]
}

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
  rate_to_cny?: number | string | null
  source: string | null
  source_symbol: string | null
  market_timestamp: string | null
  updated_at: string | null
}

export interface RefreshExchangeRatesOptions {
  bucket?: R2Bucket
  fetchQuotesImpl?: (now: Date, budgetMs?: number) => Promise<{ quotes: ProviderQuote[]; failed: Array<{ currency: string; error: string }> }>
}

export function normalizeStoredRateRow(row: StoredExchangeRateRow): ExchangeRateSnapshotRow | null {
  const usdPerUnit = Number(row.usd_per_unit)
  const rateToCny = Number(row.rate_to_cny)
  if (!row.currency_code || !isPositiveFiniteNumber(usdPerUnit) || !isPositiveFiniteNumber(rateToCny)) {
    return null
  }
  return {
    currency_code: row.currency_code,
    usd_per_unit: usdPerUnit,
    rate_to_cny: rateToCny,
    source: row.source ?? null,
    source_symbol: row.source_symbol ?? null,
    market_timestamp: row.market_timestamp ?? null,
    updated_at: row.updated_at ?? null,
  }
}

export function hasExchangeRateChanged(
  existing: StoredExchangeRateRow | undefined,
  next: ExchangeRateSnapshotRow,
): boolean {
  if (!existing) return true
  const prevUsd = Number(existing.usd_per_unit)
  const prevCny = Number(existing.rate_to_cny)
  if (!isPositiveFiniteNumber(prevUsd) || !isPositiveFiniteNumber(prevCny)) return true
  if (Math.abs(prevUsd - next.usd_per_unit) > RATE_DIFF_EPSILON) return true
  if (Math.abs(prevCny - next.rate_to_cny) > RATE_DIFF_EPSILON) return true
  if ((existing.source ?? null) !== (next.source ?? null)) return true
  if ((existing.source_symbol ?? null) !== (next.source_symbol ?? null)) return true
  return false
}

export function latestRateUpdatedAt(rates: ExchangeRateSnapshotRow[], fallback: string): string {
  const timestamps = rates
    .map(row => row.updated_at)
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .sort()
  return timestamps[timestamps.length - 1] ?? fallback
}

export async function readExchangeRatesSnapshotFromR2(bucket?: R2Bucket): Promise<ExchangeRateSnapshot | null> {
  if (!bucket) return null
  try {
    const object = await bucket.get(EXCHANGE_RATES_R2_KEY)
    if (!object) return null
    const parsed = await object.json<Partial<ExchangeRateSnapshot>>()
    if (!parsed || !Array.isArray(parsed.rates) || parsed.rates.length === 0) return null
    const normalized = parsed.rates
      .map(row => normalizeStoredRateRow(row as StoredExchangeRateRow))
      .filter((row): row is ExchangeRateSnapshotRow => row !== null)
    if (normalized.length === 0) return null
    const updatedAt = typeof parsed.updatedAt === 'string' && parsed.updatedAt
      ? parsed.updatedAt
      : latestRateUpdatedAt(normalized, new Date().toISOString())
    return { version: 1, updatedAt, rates: normalized }
  } catch (error) {
    console.error('Failed to read exchange rates snapshot from R2:', error)
    return null
  }
}

export async function writeExchangeRatesSnapshotToR2(
  bucket: R2Bucket | undefined,
  rates: ExchangeRateSnapshotRow[],
  updatedAt: string,
): Promise<boolean> {
  if (!bucket || rates.length === 0) return false
  try {
    const sorted = [...rates].sort((a, b) => a.currency_code.localeCompare(b.currency_code))
    const snapshot: ExchangeRateSnapshot = {
      version: 1,
      updatedAt,
      rates: sorted,
    }
    await bucket.put(EXCHANGE_RATES_R2_KEY, JSON.stringify(snapshot), {
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=3600',
      },
    })
    return true
  } catch (error) {
    console.error('Failed to write exchange rates snapshot to R2:', error)
    return false
  }
}

export async function refreshExchangeRates(
  supabase: SupabaseClient,
  now = new Date(),
  options: RefreshExchangeRatesOptions = {},
) {
  const { quotes, failed } = await (options.fetchQuotesImpl ?? fetchQuotes)(now)
  const cny = quotes.find(quote => quote.currencyCode === 'CNY')
  if (!cny || !isPositiveFiniteNumber(cny.usdPerUnit)) {
    throw new Error('CNY anchor quote is unavailable; existing rates were preserved')
  }

  const nowIso = now.toISOString()
  const refreshedRows: ExchangeRateSnapshotRow[] = quotes.map(quote => ({
    currency_code: quote.currencyCode,
    usd_per_unit: quote.usdPerUnit,
    rate_to_cny: quote.usdPerUnit / cny.usdPerUnit,
    source: quote.provider,
    source_symbol: quote.symbol,
    market_timestamp: quote.marketTimestamp,
    updated_at: nowIso,
  }))

  // Load existing rows once for both partial-refresh rate_to_cny resync and no-op write skipping.
  const existingByCode = new Map<string, StoredExchangeRateRow>()
  const { data: existingRows, error: existingError } = await supabase
    .from('exchange_rates')
    .select('currency_code, usd_per_unit, rate_to_cny, source, source_symbol, market_timestamp, updated_at')

  if (existingError) {
    console.error('Unable to load existing exchange rates for diff/resync:', existingError)
  } else if (Array.isArray(existingRows)) {
    for (const row of existingRows as StoredExchangeRateRow[]) {
      if (typeof row?.currency_code === 'string') {
        existingByCode.set(row.currency_code, row)
      }
    }
  }

  // Recompute rate_to_cny for preserved currencies on partial refresh (207) so display rates
  // stay aligned with the updated CNY anchor while preserving their original updated_at.
  const recomputedRows: ExchangeRateSnapshotRow[] = []
  if (failed.length > 0 && existingByCode.size > 0) {
    for (const item of failed) {
      const row = existingByCode.get(item.currency)
      if (!row) continue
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

  const candidateRows = [...refreshedRows, ...recomputedRows]
  const changedRows = existingError
    ? candidateRows
    : candidateRows.filter(row => hasExchangeRateChanged(existingByCode.get(row.currency_code), row))

  if (changedRows.length > 0) {
    const { error } = await supabase.from('exchange_rates').upsert(changedRows, { onConflict: 'currency_code' })
    if (error) throw error
  }

  // Build the latest complete snapshot (existing unchanged rows + newly written rows) for R2.
  const snapshotMap = new Map<string, ExchangeRateSnapshotRow>()
  for (const row of existingByCode.values()) {
    const normalized = normalizeStoredRateRow(row)
    if (normalized) snapshotMap.set(normalized.currency_code, normalized)
  }
  for (const row of changedRows) {
    snapshotMap.set(row.currency_code, row)
  }
  if (snapshotMap.size === 0) {
    for (const row of candidateRows) snapshotMap.set(row.currency_code, row)
  }
  const snapshotRows = [...snapshotMap.values()]

  let r2Synced = false
  if (options.bucket && snapshotRows.length > 0) {
    const shouldWriteR2 = changedRows.length > 0 || !(await options.bucket.head(EXCHANGE_RATES_R2_KEY).catch(() => null))
    if (shouldWriteR2) {
      r2Synced = await writeExchangeRatesSnapshotToR2(
        options.bucket,
        snapshotRows,
        latestRateUpdatedAt(snapshotRows, nowIso),
      )
    }
  }

  return {
    updated: refreshedRows.map(row => row.currency_code),
    written: changedRows.map(row => row.currency_code),
    skippedDbWrite: changedRows.length === 0,
    r2Synced,
    failed,
  }
}
