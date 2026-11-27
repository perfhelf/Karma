import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Env } from '../functions/_lib/types'
import { CURRENCY_CATALOG } from '../functions/_lib/exchange-rate-catalog'
import {
  crossRate,
  EXCHANGE_RATES_R2_KEY,
  hasExchangeRateChanged,
  isShanghaiWeekend,
  refreshExchangeRates,
  shouldRefreshRates,
} from '../functions/_lib/exchange-rates'

const { createClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}))

import { onRequest as onExchangeRatesRequest } from '../functions/api/exchange-rates'

afterEach(() => {
  vi.clearAllMocks()
})

function mockRatesSupabase(result: { data: unknown; error: unknown }) {
  const select = vi.fn().mockResolvedValue(result)
  const from = vi.fn().mockReturnValue({ select })
  return { from } as unknown as SupabaseClient
}

function createMemoryR2Bucket(initial?: Record<string, string>) {
  const store = new Map<string, string>(Object.entries(initial ?? {}))
  const get = vi.fn(async (key: string) => {
    const raw = store.get(key)
    if (raw === undefined) return null
    return {
      json: async () => JSON.parse(raw),
      text: async () => raw,
    }
  })
  const head = vi.fn(async (key: string) => (store.has(key) ? { key } : null))
  const put = vi.fn(async (key: string, value: string) => {
    store.set(key, value)
  })
  return {
    bucket: { get, head, put } as unknown as R2Bucket,
    store,
    get,
    head,
    put,
  }
}

function buildCompleteRates(updatedAtIso: string) {
  return CURRENCY_CATALOG.map(item => ({
    currency_code: item.code,
    usd_per_unit: item.code === 'USD' ? 1 : 0.5,
    updated_at: updatedAtIso,
  }))
}

describe('rate refresh scheduling and cross-rate calculation', () => {
  it('skips Shanghai weekends even across UTC boundaries', () => {
    expect(isShanghaiWeekend(new Date('2026-07-10T16:30:00Z'))).toBe(true)
    expect(isShanghaiWeekend(new Date('2026-07-13T02:00:00Z'))).toBe(false)
  })

  it('calculates anchored cross rates and returns 1 for valid identical currencies', () => {
    expect(crossRate({ EUR: 1.2, JPY: 1 / 160 }, 'EUR', 'JPY')).toBeCloseTo(192)
    expect(crossRate({}, 'CNY', 'CNY')).toBe(1)
  })

  it('rejects unsupported currency codes and invalid/non-positive rates in crossRate', () => {
    expect(() => crossRate({ BTC: 60000 }, 'BTC', 'BTC')).toThrow(/Unsupported currency code/)
    expect(() => crossRate({ USD: 1, XXX: 2 }, 'USD', 'XXX')).toThrow(/Unsupported currency code/)
    expect(() => crossRate({ EUR: 0, USD: 1 }, 'EUR', 'USD')).toThrow(/Missing or invalid exchange rate/)
    expect(() => crossRate({ EUR: -1.2, USD: 1 }, 'EUR', 'USD')).toThrow(/Missing or invalid exchange rate/)
    expect(() => crossRate({ EUR: Number.POSITIVE_INFINITY, USD: 1 }, 'EUR', 'USD')).toThrow(
      /Missing or invalid exchange rate/,
    )
    expect(() => crossRate({ EUR: Number.NaN, USD: 1 }, 'EUR', 'USD')).toThrow(/Missing or invalid exchange rate/)
    expect(() => crossRate({ EUR: 1.2 }, 'EUR', 'USD')).toThrow(/Missing or invalid exchange rate/)
  })

  it('refreshes immediately when catalog currencies are missing', async () => {
    const now = new Date('2026-07-11T12:00:00Z')
    const onlyTwo = [
      { currency_code: 'USD', usd_per_unit: 1, updated_at: '2026-07-11T11:30:00Z' },
      { currency_code: 'CNY', usd_per_unit: 0.14, updated_at: '2026-07-11T11:30:00Z' },
    ]
    const supabase = mockRatesSupabase({ data: onlyTwo, error: null })
    expect(await shouldRefreshRates(supabase, now)).toBe(true)
  })

  it('refreshes immediately after a partial failure when any single currency is older than 11h', async () => {
    const now = new Date('2026-07-11T12:00:00Z')
    const rows = buildCompleteRates('2026-07-11T11:00:00Z') // 1h ago
    rows[rows.length - 1]!.updated_at = '2026-07-11T00:30:00Z' // 11.5h ago (stale from 207 partial failure)

    const supabase = mockRatesSupabase({ data: rows, error: null })
    expect(await shouldRefreshRates(supabase, now)).toBe(true)
  })

  it('refreshes when a currency has invalid usd_per_unit or updated_at', async () => {
    const now = new Date('2026-07-11T12:00:00Z')
    const rows = buildCompleteRates('2026-07-11T11:00:00Z')
    rows[2]!.usd_per_unit = 0

    const supabase = mockRatesSupabase({ data: rows, error: null })
    expect(await shouldRefreshRates(supabase, now)).toBe(true)
  })

  it('skips refresh when all 19 currencies are valid and within 11 hours, and refreshes at 11 hours', async () => {
    const now = new Date('2026-07-11T12:00:00Z')
    const freshRows = buildCompleteRates('2026-07-11T01:00:01Z') // 10h 59m 59s ago
    expect(await shouldRefreshRates(mockRatesSupabase({ data: freshRows, error: null }), now)).toBe(false)

    const dueRows = buildCompleteRates('2026-07-11T01:00:00Z') // exactly 11h ago
    expect(await shouldRefreshRates(mockRatesSupabase({ data: dueRows, error: null }), now)).toBe(true)
  })

  it('skips Supabase upsert when fetched rates are unchanged and backfills missing R2 snapshot', async () => {
    const now = new Date('2026-07-13T08:00:00Z')
    const existingRows = [
      {
        currency_code: 'USD',
        usd_per_unit: 1,
        rate_to_cny: 7.25,
        source: 'yahoo_chart',
        source_symbol: 'USD',
        market_timestamp: '2026-07-12T08:00:00Z',
        updated_at: '2026-07-12T08:00:00Z',
      },
      {
        currency_code: 'CNY',
        usd_per_unit: 1 / 7.25,
        rate_to_cny: 1,
        source: 'yahoo_chart',
        source_symbol: 'CNY=X',
        market_timestamp: '2026-07-12T08:00:00Z',
        updated_at: '2026-07-12T08:00:00Z',
      },
    ]
    const select = vi.fn().mockResolvedValue({ data: existingRows, error: null })
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const supabase = {
      from: vi.fn().mockReturnValue({ select, upsert }),
    } as unknown as SupabaseClient
    const r2 = createMemoryR2Bucket()

    const result = await refreshExchangeRates(supabase, now, {
      bucket: r2.bucket,
      fetchQuotesImpl: async () => ({
        quotes: [
          { currencyCode: 'USD', usdPerUnit: 1, symbol: 'USD', marketTimestamp: now.toISOString(), provider: 'yahoo_chart' },
          { currencyCode: 'CNY', usdPerUnit: 1 / 7.25, symbol: 'CNY=X', marketTimestamp: now.toISOString(), provider: 'yahoo_chart' },
        ],
        failed: [],
      }),
    })

    expect(result.skippedDbWrite).toBe(true)
    expect(result.written).toEqual([])
    expect(upsert).not.toHaveBeenCalled()
    expect(result.r2Synced).toBe(true)
    expect(r2.put).toHaveBeenCalledTimes(1)
    expect(r2.store.has(EXCHANGE_RATES_R2_KEY)).toBe(true)
  })

  it('upserts only changed rows and writes R2 snapshot when rates move', async () => {
    const now = new Date('2026-07-13T08:00:00Z')
    const existingRows = [
      {
        currency_code: 'USD',
        usd_per_unit: 1,
        rate_to_cny: 7.25,
        source: 'yahoo_chart',
        source_symbol: 'USD',
        market_timestamp: '2026-07-12T08:00:00Z',
        updated_at: '2026-07-12T08:00:00Z',
      },
      {
        currency_code: 'CNY',
        usd_per_unit: 1 / 7.25,
        rate_to_cny: 1,
        source: 'yahoo_chart',
        source_symbol: 'CNY=X',
        market_timestamp: '2026-07-12T08:00:00Z',
        updated_at: '2026-07-12T08:00:00Z',
      },
      {
        currency_code: 'EUR',
        usd_per_unit: 1.08,
        rate_to_cny: 1.08 * 7.25,
        source: 'yahoo_chart',
        source_symbol: 'EURUSD=X',
        market_timestamp: '2026-07-12T08:00:00Z',
        updated_at: '2026-07-12T08:00:00Z',
      },
    ]
    const select = vi.fn().mockResolvedValue({ data: existingRows, error: null })
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const supabase = {
      from: vi.fn().mockReturnValue({ select, upsert }),
    } as unknown as SupabaseClient
    const r2 = createMemoryR2Bucket()

    const result = await refreshExchangeRates(supabase, now, {
      bucket: r2.bucket,
      fetchQuotesImpl: async () => ({
        quotes: [
          { currencyCode: 'USD', usdPerUnit: 1, symbol: 'USD', marketTimestamp: now.toISOString(), provider: 'yahoo_chart' },
          { currencyCode: 'CNY', usdPerUnit: 1 / 7.25, symbol: 'CNY=X', marketTimestamp: now.toISOString(), provider: 'yahoo_chart' },
          { currencyCode: 'EUR', usdPerUnit: 1.1, symbol: 'EURUSD=X', marketTimestamp: now.toISOString(), provider: 'yahoo_chart' },
        ],
        failed: [],
      }),
    })

    expect(result.skippedDbWrite).toBe(false)
    expect(result.written).toEqual(['EUR'])
    expect(upsert).toHaveBeenCalledTimes(1)
    expect(result.r2Synced).toBe(true)
    const snapshot = JSON.parse(r2.store.get(EXCHANGE_RATES_R2_KEY)!)
    expect(snapshot.rates).toHaveLength(3)
    expect(hasExchangeRateChanged(existingRows[2], snapshot.rates.find((r: { currency_code: string }) => r.currency_code === 'EUR'))).toBe(true)
  })
})

describe('/api/exchange-rates public endpoint', () => {
  it('serves cached R2 rates with edge caching and zero Supabase queries', async () => {
    const r2 = createMemoryR2Bucket({
      [EXCHANGE_RATES_R2_KEY]: JSON.stringify({
        version: 1,
        updatedAt: '2026-07-13T08:00:00Z',
        rates: [
          {
            currency_code: 'USD',
            usd_per_unit: 1,
            rate_to_cny: 7.25,
            source: 'yahoo_chart',
            source_symbol: 'USD',
            market_timestamp: '2026-07-13T08:00:00Z',
            updated_at: '2026-07-13T08:00:00Z',
          },
        ],
      }),
    })
    const env: Env = { IMG_BUCKET: r2.bucket }
    const request = new Request('https://karma.xuebz.com/api/exchange-rates', {
      method: 'GET',
      headers: { Origin: 'https://karma.xuebz.com' },
    })

    const response = await onExchangeRatesRequest({ request, env } as Parameters<typeof onExchangeRatesRequest>[0])
    const body = await response.json() as { ok: boolean; source: string; rates: Array<{ currency_code: string }> }

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=3600')
    expect(body.ok).toBe(true)
    expect(body.source).toBe('r2')
    expect(body.rates).toHaveLength(1)
    expect(createClientMock).not.toHaveBeenCalled()
  })

  it('falls back to Supabase on R2 miss and backfills R2', async () => {
    const r2 = createMemoryR2Bucket()
    const order = vi.fn().mockResolvedValue({
      data: [
        {
          currency_code: 'CNY',
          usd_per_unit: 0.138,
          rate_to_cny: 1,
          source: 'yahoo_chart',
          source_symbol: 'CNY=X',
          market_timestamp: '2026-07-13T08:00:00Z',
          updated_at: '2026-07-13T08:00:00Z',
        },
      ],
      error: null,
    })
    const select = vi.fn().mockReturnValue({ order })
    createClientMock.mockReturnValue({ from: vi.fn().mockReturnValue({ select }) })

    const env: Env = {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
      IMG_BUCKET: r2.bucket,
    }
    const request = new Request('https://karma.xuebz.com/api/exchange-rates', {
      method: 'GET',
      headers: { Origin: 'https://karma.xuebz.com' },
    })

    const response = await onExchangeRatesRequest({ request, env } as Parameters<typeof onExchangeRatesRequest>[0])
    const body = await response.json() as { ok: boolean; source: string; rates: Array<{ currency_code: string }> }

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=3600')
    expect(body.ok).toBe(true)
    expect(body.source).toBe('supabase')
    expect(body.rates).toHaveLength(1)
    expect(r2.put).toHaveBeenCalledTimes(1)
    expect(r2.store.has(EXCHANGE_RATES_R2_KEY)).toBe(true)
  })
})
