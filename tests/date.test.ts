import { describe, expect, it } from 'vitest'
import { isWithinDateRange, isoWeekBucket, localDateKeyToIso, toLocalDateKey } from '../src/lib/date'

describe('local accounting dates', () => {
  it('includes the complete end date', () => {
    expect(isWithinDateRange('2026-07-11T23:59:59+08:00', '', '2026-07-11')).toBe(true)
  })
  it('round-trips a local date via a safe midday instant', () => {
    expect(toLocalDateKey(localDateKeyToIso('2026-07-11'))).toBe('2026-07-11')
  })
  it('uses ISO week-year at year boundaries', () => {
    expect(isoWeekBucket('2021-01-01T12:00:00+08:00')).toEqual({ week: 53, year: 2020 })
  })
})
