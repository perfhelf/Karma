import { describe, expect, it } from 'vitest'
import { crossRate, isShanghaiWeekend } from '../functions/_lib/exchange-rates'

describe('rate refresh scheduling', () => {
  it('skips Shanghai weekends even across UTC boundaries', () => {
    expect(isShanghaiWeekend(new Date('2026-07-10T16:30:00Z'))).toBe(true)
    expect(isShanghaiWeekend(new Date('2026-07-13T02:00:00Z'))).toBe(false)
  })
  it('calculates anchored cross rates', () => {
    expect(crossRate({ EUR: 1.2, JPY: 1 / 160 }, 'EUR', 'JPY')).toBeCloseTo(192)
  })
})
