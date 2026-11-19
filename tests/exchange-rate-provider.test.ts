import { describe, expect, it } from 'vitest'
import { parseYahooQuote } from '../functions/_lib/exchange-rate-provider'
import type { CurrencyDefinition } from '../functions/_lib/exchange-rate-catalog'

const FIXED_NOW = new Date('2026-07-11T12:00:00Z')
const RECENT_TS = Math.floor(new Date('2026-07-11T11:00:00Z').getTime() / 1000)

const direct: CurrencyDefinition = { code: 'EUR', name: 'Euro', symbols: ['EURUSD=X'], direction: 'currency_usd' }
const inverse: CurrencyDefinition = { code: 'JPY', name: 'Yen', symbols: ['JPY=X'], direction: 'usd_currency' }

const payload = (close: number, timestamp = RECENT_TS) => ({
  chart: { result: [{ timestamp: [timestamp], indicators: { quote: [{ close: [close] }] } }] },
})

describe('Yahoo quote normalization', () => {
  it('keeps direct currency/USD quotes with explicit now', () => {
    const quote = parseYahooQuote(payload(1.18), direct, 'EURUSD=X', FIXED_NOW)
    expect(quote.usdPerUnit).toBeCloseTo(1.18)
    expect(quote.marketTimestamp).toBe('2026-07-11T11:00:00.000Z')
  })

  it('inverts USD/currency quotes with explicit now', () => {
    const quote = parseYahooQuote(payload(160), inverse, 'JPY=X', FIXED_NOW)
    expect(quote.usdPerUnit).toBeCloseTo(0.00625)
  })

  it('rejects chart errors, empty results, and non-positive prices with specific messages', () => {
    expect(() =>
      parseYahooQuote({ chart: { error: { code: 'Not Found' } } }, direct, 'EURUSD=X', FIXED_NOW),
    ).toThrow('Yahoo chart error for EURUSD=X')

    expect(() =>
      parseYahooQuote({ chart: { result: [] } }, direct, 'EURUSD=X', FIXED_NOW),
    ).toThrow('Yahoo chart returned no result for EURUSD=X')

    expect(() =>
      parseYahooQuote(payload(0), direct, 'EURUSD=X', FIXED_NOW),
    ).toThrow('Yahoo chart returned an invalid price for EURUSD=X')

    expect(() =>
      parseYahooQuote(payload(-1.5), direct, 'EURUSD=X', FIXED_NOW),
    ).toThrow('Yahoo chart returned an invalid price for EURUSD=X')
  })

  it('rejects a quote without a market timestamp', () => {
    expect(() =>
      parseYahooQuote({ chart: { result: [{ meta: { regularMarketPrice: 1.2 } }] } }, direct, 'EURUSD=X', FIXED_NOW),
    ).toThrow('Yahoo chart returned no market timestamp for EURUSD=X')
  })

  it('rejects quotes stale by more than 30 days', () => {
    const staleTs = Math.floor((FIXED_NOW.getTime() - (30 * 24 * 60 * 60 * 1000 + 60_000)) / 1000)
    expect(() =>
      parseYahooQuote(payload(1.18, staleTs), direct, 'EURUSD=X', FIXED_NOW),
    ).toThrow('Stale market timestamp for EURUSD=X')
  })

  it('rejects future market timestamps beyond 5 minutes skew while allowing slight clock skew', () => {
    const allowedFutureTs = Math.floor((FIXED_NOW.getTime() + 4 * 60 * 1000) / 1000)
    expect(parseYahooQuote(payload(1.18, allowedFutureTs), direct, 'EURUSD=X', FIXED_NOW).usdPerUnit).toBeCloseTo(1.18)

    const tooFarFutureTs = Math.floor((FIXED_NOW.getTime() + 6 * 60 * 1000) / 1000)
    expect(() =>
      parseYahooQuote(payload(1.18, tooFarFutureTs), direct, 'EURUSD=X', FIXED_NOW),
    ).toThrow('Future market timestamp for EURUSD=X')
  })

  it('does not overwrite meta.regularMarketTime when timestamps[index] is null', () => {
    const quote = parseYahooQuote(
      {
        chart: {
          result: [
            {
              meta: { regularMarketPrice: 1.15, regularMarketTime: RECENT_TS },
              timestamp: [null],
              indicators: { quote: [{ close: [1.21] }] },
            },
          ],
        },
      },
      direct,
      'EURUSD=X',
      FIXED_NOW,
    )
    expect(quote.usdPerUnit).toBeCloseTo(1.21)
    expect(quote.marketTimestamp).toBe('2026-07-11T11:00:00.000Z')
  })
})
