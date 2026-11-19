import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CURRENCY_CATALOG } from '../functions/_lib/exchange-rate-catalog'
import { crossRate, isShanghaiWeekend, shouldRefreshRates } from '../functions/_lib/exchange-rates'

function mockRatesSupabase(result: { data: unknown; error: unknown }) {
  const select = vi.fn().mockResolvedValue(result)
  const from = vi.fn().mockReturnValue({ select })
  return { from } as unknown as SupabaseClient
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
})
