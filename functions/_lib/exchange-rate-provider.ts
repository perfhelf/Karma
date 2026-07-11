import type { CurrencyDefinition } from './exchange-rate-catalog'

const YAHOO_CHART_BASE_URL = 'https://query1.finance.yahoo.com/v8/finance/chart'
const TIMEOUT_MS = 10_000

export interface ProviderQuote {
  currencyCode: string
  usdPerUnit: number
  symbol: string
  marketTimestamp: string
  provider: 'yahoo_chart'
}

interface YahooChartPayload {
  chart?: {
    error?: unknown
    result?: Array<{
      meta?: { regularMarketPrice?: number; regularMarketTime?: number }
      timestamp?: number[]
      indicators?: { quote?: Array<{ close?: Array<number | null> }> }
    }>
  }
}

export function parseYahooQuote(payload: YahooChartPayload, definition: CurrencyDefinition, symbol: string): ProviderQuote {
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
      timestamp = timestamps[index]
      break
    }
  }

  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    throw new Error(`Yahoo chart returned an invalid price for ${symbol}`)
  }

  const usdPerUnit = definition.direction === 'currency_usd' ? raw : 1 / raw
  if (!Number.isFinite(usdPerUnit) || usdPerUnit <= 0) throw new Error(`Invalid normalized rate for ${symbol}`)

  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) throw new Error(`Yahoo chart returned no market timestamp for ${symbol}`)
  const marketTimestamp = new Date(timestamp * 1000)
  if (marketTimestamp.getTime() > Date.now() + 5 * 60 * 1000) throw new Error(`Future market timestamp for ${symbol}`)

  return {
    currencyCode: definition.code,
    usdPerUnit,
    symbol,
    marketTimestamp: marketTimestamp.toISOString(),
    provider: 'yahoo_chart',
  }
}

export async function fetchYahooQuote(definition: CurrencyDefinition): Promise<ProviderQuote> {
  if (definition.code === 'USD') {
    return { currencyCode: 'USD', usdPerUnit: 1, symbol: 'USD', marketTimestamp: new Date().toISOString(), provider: 'yahoo_chart' }
  }

  const failures: string[] = []
  for (const symbol of definition.symbols) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      const url = `${YAHOO_CHART_BASE_URL}/${encodeURIComponent(symbol)}?range=5d&interval=1h&includePrePost=false&events=history`
      const response = await fetch(url, {
        headers: { 'User-Agent': 'KarmaExchangeRates/1.0' },
        signal: controller.signal,
        cf: { cacheTtl: 0, cacheEverything: false },
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return parseYahooQuote(await response.json() as YahooChartPayload, definition, symbol)
    } catch (error) {
      failures.push(`${symbol}:${error instanceof Error ? error.message : String(error)}`)
    } finally {
      clearTimeout(timeout)
    }
  }

  throw new Error(`No Yahoo quote available for ${definition.code} (${failures.join('; ')})`)
}
