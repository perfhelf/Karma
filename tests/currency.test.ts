import { describe, expect, it } from 'vitest'
import {
  SUPPORTED_CURRENCIES,
  convertCurrency,
  exchangeRate,
  exchangeRateMarketTimestamp,
  formatMoney,
  rateAgeStatus,
  type CurrencyRate,
} from '../src/lib/currency'
import { CURRENCY_CATALOG } from '../functions/_lib/exchange-rate-catalog'

const rates: CurrencyRate[] = [
  { currency_code: 'USD', usd_per_unit: 1, rate_to_cny: 7.2, market_timestamp: '2026-07-11T10:00:00.000Z' },
  { currency_code: 'CNY', usd_per_unit: 1 / 7.2, rate_to_cny: 1, market_timestamp: '2026-07-11T09:00:00.000Z' },
  { currency_code: 'EUR', usd_per_unit: 1.2, rate_to_cny: 8.64, market_timestamp: '2026-07-11T08:00:00.000Z' },
  { currency_code: 'JPY', usd_per_unit: 1 / 160, rate_to_cny: 0.045, market_timestamp: 'not-a-valid-date' },
]

describe('currency conversion and validation', () => {
  it('uses USD as a cross-rate anchor', () => {
    expect(exchangeRate('EUR', 'JPY', rates)).toBeCloseTo(192)
    expect(convertCurrency(100, 'USD', 'CNY', rates)).toBeCloseTo(720)
    expect(convertCurrency(720, 'CNY', 'USD', rates)).toBeCloseTo(100)
  })

  it('returns one for identical currencies', () => {
    expect(exchangeRate('CNY', 'CNY', rates)).toBe(1)
  })

  it('fails closed with explicit messages when a rate is missing or non-positive/non-finite', () => {
    expect(() => exchangeRate('EUR', 'GBP', rates)).toThrow('缺少 EUR 或 GBP 有效汇率')

    const brokenRates: CurrencyRate[] = [
      { currency_code: 'USD', usd_per_unit: 1, rate_to_cny: 7.2 },
      { currency_code: 'ZERO', usd_per_unit: 0, rate_to_cny: 0 },
      { currency_code: 'NEG', usd_per_unit: -0.5, rate_to_cny: -3.6 },
      { currency_code: 'NAN', usd_per_unit: Number.NaN, rate_to_cny: Number.NaN },
      { currency_code: 'INF', usd_per_unit: Number.POSITIVE_INFINITY, rate_to_cny: Number.POSITIVE_INFINITY },
    ]

    expect(() => exchangeRate('ZERO', 'USD', brokenRates)).toThrow('缺少 ZERO 或 USD 有效汇率')
    expect(() => exchangeRate('USD', 'NEG', brokenRates)).toThrow('缺少 USD 或 NEG 有效汇率')
    expect(() => exchangeRate('NAN', 'USD', brokenRates)).toThrow('缺少 NAN 或 USD 有效汇率')
    expect(() => exchangeRate('INF', 'USD', brokenRates)).toThrow('缺少 INF 或 USD 有效汇率')
  })

  it('filters invalid dates in exchangeRateMarketTimestamp and returns the earliest valid instant', () => {
    expect(exchangeRateMarketTimestamp('USD', 'CNY', rates)).toBe('2026-07-11T09:00:00.000Z')
    expect(exchangeRateMarketTimestamp('EUR', 'JPY', rates)).toBe('2026-07-11T08:00:00.000Z')
    expect(exchangeRateMarketTimestamp('JPY', 'JPY', rates)).toBeUndefined()
    expect(exchangeRateMarketTimestamp('GBP', 'GBP', rates)).toBeUndefined()
  })

  it('normalizes negative zero and guards non-finite amounts in formatMoney', () => {
    expect(formatMoney(-0, 'CNY')).not.toContain('-')
    expect(formatMoney(-1e-12, 'USD')).not.toContain('-')
    expect(formatMoney(Number.NaN, 'CNY')).toBe('汇率缺失')
    expect(formatMoney(Number.POSITIVE_INFINITY, 'USD')).toBe('汇率缺失')
  })

  it('classifies exchange rate freshness across boundary hours and invalid inputs', () => {
    const now = new Date('2026-07-11T12:00:00Z')
    expect(rateAgeStatus(undefined, now)).toBe('unavailable')
    expect(rateAgeStatus('', now)).toBe('unavailable')
    expect(rateAgeStatus('invalid-timestamp', now)).toBe('unavailable')
    expect(rateAgeStatus('2026-07-10T16:00:00Z', now)).toBe('fresh') // exactly 20h
    expect(rateAgeStatus('2026-07-10T15:59:59Z', now)).toBe('delayed') // > 20h
    expect(rateAgeStatus('2026-07-09T12:00:00Z', now)).toBe('delayed') // exactly 48h
    expect(rateAgeStatus('2026-07-09T11:59:59Z', now)).toBe('stale') // > 48h
  })

  it('keeps frontend SUPPORTED_CURRENCIES synchronized with backend CURRENCY_CATALOG', () => {
    expect(SUPPORTED_CURRENCIES).toHaveLength(19)
    expect(CURRENCY_CATALOG).toHaveLength(19)

    const frontendMap = new Map(SUPPORTED_CURRENCIES.map(item => [item.code, item.name]))
    const backendMap = new Map(CURRENCY_CATALOG.map(item => [item.code, item.name]))

    expect([...frontendMap.keys()].sort()).toEqual([...backendMap.keys()].sort())
    for (const [code, name] of backendMap) {
      expect(frontendMap.get(code)).toBe(name)
    }
  })
})
