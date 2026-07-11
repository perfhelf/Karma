import { describe, expect, it } from 'vitest'
import { CURRENCY_CATALOG } from '../functions/_lib/exchange-rate-catalog'

describe('exchange-rate catalog', () => {
  it('contains unique supported codes and explicit quote directions', () => {
    const codes = CURRENCY_CATALOG.map(item => item.code)
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes).toHaveLength(19)
    expect(CURRENCY_CATALOG.find(item => item.code === 'EUR')?.direction).toBe('currency_usd')
    for (const code of ['CNY','CNH','JPY','HKD','CAD','CHF','SGD','MYR','THB','ZAR','SEK','NOK','MXN','BRL']) {
      expect(CURRENCY_CATALOG.find(item => item.code === code)?.direction).toBe('usd_currency')
    }
  })
})
