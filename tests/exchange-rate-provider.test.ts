import { describe, expect, it } from 'vitest'
import { parseYahooQuote } from '../functions/_lib/exchange-rate-provider'
import type { CurrencyDefinition } from '../functions/_lib/exchange-rate-catalog'

const direct: CurrencyDefinition = { code: 'EUR', name: 'Euro', symbols: ['EURUSD=X'], direction: 'currency_usd' }
const inverse: CurrencyDefinition = { code: 'JPY', name: 'Yen', symbols: ['JPY=X'], direction: 'usd_currency' }
const payload = (close: number) => ({ chart: { result: [{ timestamp: [1_700_000_000], indicators: { quote: [{ close: [close] }] } }] } })

describe('Yahoo quote normalization', () => {
  it('keeps direct currency/USD quotes', () => expect(parseYahooQuote(payload(1.18), direct, 'EURUSD=X').usdPerUnit).toBeCloseTo(1.18))
  it('inverts USD/currency quotes', () => expect(parseYahooQuote(payload(160), inverse, 'JPY=X').usdPerUnit).toBeCloseTo(0.00625))
  it('rejects invalid prices', () => expect(() => parseYahooQuote(payload(0), direct, 'EURUSD=X')).toThrow())
  it('rejects a quote without a market timestamp', () => expect(() => parseYahooQuote({ chart: { result: [{ meta: { regularMarketPrice: 1.2 } }] } }, direct, 'EURUSD=X')).toThrow(/timestamp/))
})
