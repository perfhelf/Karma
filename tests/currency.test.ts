import { describe, expect, it } from 'vitest'
import { convertCurrency, exchangeRate, type CurrencyRate } from '../src/lib/currency'

const rates: CurrencyRate[] = [
  { currency_code: 'USD', usd_per_unit: 1, rate_to_cny: 7.2 },
  { currency_code: 'CNY', usd_per_unit: 1 / 7.2, rate_to_cny: 1 },
  { currency_code: 'EUR', usd_per_unit: 1.2, rate_to_cny: 8.64 },
  { currency_code: 'JPY', usd_per_unit: 1 / 160, rate_to_cny: 0.045 },
]

describe('currency conversion', () => {
  it('uses USD as a cross-rate anchor', () => {
    expect(exchangeRate('EUR', 'JPY', rates)).toBeCloseTo(192)
    expect(convertCurrency(100, 'USD', 'CNY', rates)).toBeCloseTo(720)
    expect(convertCurrency(720, 'CNY', 'USD', rates)).toBeCloseTo(100)
  })
  it('returns one for identical currencies', () => expect(exchangeRate('CNY', 'CNY', rates)).toBe(1))
  it('fails closed when a rate is missing', () => expect(() => exchangeRate('EUR', 'GBP', rates)).toThrow())
})
