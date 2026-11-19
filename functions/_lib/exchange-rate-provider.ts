import type { CurrencyDefinition } from './exchange-rate-catalog'

const YAHOO_CHART_BASE_URL = 'https://query1.finance.yahoo.com/v8/finance/chart'
const DEFAULT_REQUEST_TIMEOUT_MS = 8_000
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000
const MAX_QUOTE_AGE_MS = 30 * 24 * 60 * 60 * 1000

export interface ProviderQuote {
  currencyCode: string
  usdPerUnit: number
  symbol: string
  marketTimestamp: string
  provider: 'yahoo_chart'
}

export interface FetchQuoteOptions {
  deadlineMs?: number
  now?: Date
}

interface YahooChartPayload {
  chart?: {
    error?: unknown
    result?: Array<{
      meta?: { regularMarketPrice?: number; regularMarketTime?: number }
      timestamp?: Array<number | null>
      indicators?: { quote?: Array<{ close?: Array<number | null> }> }
    }>
  }
}

export function parseYahooQuote(
  payload: YahooChartPayload,
  definition: CurrencyDefinition,
  symbol: string,
  now = new Date(),
): ProviderQuote {
  if (payload.chart?.error) throw new Error(`Yahoo chart error for ${symbol}`)
  const result = payload.chart?.result?.[0]
  if (!result) throw new Error(`Yahoo chart returned no result for ${symbol}`)

  const timestamps = result.timestamp || []
  const closes = result.indicators?.quote?.[0]?.close || []
  let raw = result.meta?.regularMarketPrice
  let timestamp = result.meta?.regularMarketTime

  for (let index = Math.min(timestamps.length, closes.length) - 1; index >= 0; index -= 1) {
    const close = closes[index]
    if (typeof close === 'number' && Number.isFinite(close) && close > 0) {
      raw = close
      const candidateTimestamp = timestamps[index]
      if (typeof candidateTimestamp === 'number' && Number.isFinite(candidateTimestamp) && candidateTimestamp > 0) {
        timestamp = candidateTimestamp
      }
      break
    }
  }

  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    throw new Error(`Yahoo chart returned an invalid price for ${symbol}`)
  }

  const usdPerUnit = definition.direction === 'currency_usd' ? raw : 1 / raw
  if (!Number.isFinite(usdPerUnit) || usdPerUnit <= 0) throw new Error(`Invalid normalized rate for ${symbol}`)

  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
    throw new Error(`Yahoo chart returned no market timestamp for ${symbol}`)
  }
  const marketTimestamp = new Date(timestamp * 1000)
  const nowMs = now.getTime()
  if (marketTimestamp.getTime() > nowMs + MAX_FUTURE_SKEW_MS) {
    throw new Error(`Future market timestamp for ${symbol}`)
  }
  if (nowMs - marketTimestamp.getTime() > MAX_QUOTE_AGE_MS) {
    throw new Error(`Stale market timestamp for ${symbol}`)
  }

  return {
    currencyCode: definition.code,
    usdPerUnit,
    symbol,
    marketTimestamp: marketTimestamp.toISOString(),
    provider: 'yahoo_chart',
  }
}

export async function fetchYahooQuote(
  definition: CurrencyDefinition,
  options: FetchQuoteOptions = {},
): Promise<ProviderQuote> {
  const now = options.now ?? new Date()
  if (definition.code === 'USD') {
    return { currencyCode: 'USD', usdPerUnit: 1, symbol: 'USD', marketTimestamp: now.toISOString(), provider: 'yahoo_chart' }
  }

  const failures: string[] = []
  for (const symbol of definition.symbols) {
    const remainingMs = options.deadlineMs !== undefined
      ? options.deadlineMs - Date.now()
      : DEFAULT_REQUEST_TIMEOUT_MS
    if (remainingMs <= 0) {
      failures.push(`${symbol}:timeout budget exhausted`)
      break
    }
    const timeoutMs = Math.min(DEFAULT_REQUEST_TIMEOUT_MS, remainingMs)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const url = `${YAHOO_CHART_BASE_URL}/${encodeURIComponent(symbol)}?range=5d&interval=1h&includePrePost=false&events=history`
      const response = await fetch(url, {
        headers: { 'User-Agent': 'KarmaExchangeRates/1.0' },
        signal: controller.signal,
        cf: { cacheTtl: 0, cacheEverything: false },
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return parseYahooQuote(await response.json() as YahooChartPayload, definition, symbol, now)
    } catch (error) {
      failures.push(`${symbol}:${error instanceof Error ? error.message : String(error)}`)
    } finally {
      clearTimeout(timeout)
    }
  }

  throw new Error(`No Yahoo quote available for ${definition.code} (${failures.join('; ')})`)
}
