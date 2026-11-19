import { describe, expect, it } from 'vitest'
import { CURRENCY_CATALOG } from '../functions/_lib/exchange-rate-catalog'

const DIRECT_CODES = ['USD', 'EUR', 'GBP', 'AUD', 'NZD'] as const
const INVERSE_CODES = ['CNY', 'CNH', 'JPY', 'HKD', 'CAD', 'CHF', 'SGD', 'MYR', 'THB', 'ZAR', 'SEK', 'NOK', 'MXN', 'BRL'] as const

describe('exchange-rate catalog', () => {
  it('contains all 19 unique supported currencies with complete quote directions and non-empty symbols', () => {
    const codes = CURRENCY_CATALOG.map(item => item.code)
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes).toHaveLength(19)
    expect(DIRECT_CODES.length + INVERSE_CODES.length).toBe(19)
    expect([...codes].sort()).toEqual([...DIRECT_CODES, ...INVERSE_CODES].sort())

    for (const code of DIRECT_CODES) {
      const item = CURRENCY_CATALOG.find(entry => entry.code === code)
      expect(item?.direction).toBe('currency_usd')
      expect(item?.name.trim().length).toBeGreaterThan(0)
    }

    for (const code of INVERSE_CODES) {
      const item = CURRENCY_CATALOG.find(entry => entry.code === code)
      expect(item?.direction).toBe('usd_currency')
      expect(item?.name.trim().length).toBeGreaterThan(0)
    }

    const seenSymbols = new Set<string>()
    for (const item of CURRENCY_CATALOG) {
      if (item.code === 'USD') {
        expect(item.symbols).toEqual([])
      } else {
        expect(item.symbols.length).toBeGreaterThan(0)
        for (const symbol of item.symbols) {
          expect(symbol.trim().length).toBeGreaterThan(0)
          expect(seenSymbols.has(symbol)).toBe(false)
          seenSymbols.add(symbol)
        }
      }
    }
  })
})
