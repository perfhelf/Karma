import { describe, expect, it } from 'vitest'
import {
  isWithinDateRange,
  isoWeekBucket,
  localDateKeyToIso,
  toLocalDateKey,
  todayLocalDateKey,
} from '../src/lib/date'

describe('local accounting dates', () => {
  it('includes the complete local end date and excludes the next local day', () => {
    const endOfDayLocal = new Date(2026, 6, 11, 23, 59, 59, 999).toISOString()
    const startOfNextDayLocal = new Date(2026, 6, 12, 0, 0, 0, 0).toISOString()
    expect(isWithinDateRange(endOfDayLocal, '', '2026-07-11')).toBe(true)
    expect(isWithinDateRange(startOfNextDayLocal, '', '2026-07-11')).toBe(false)
  })

  it('includes the complete local start date and excludes the previous local day', () => {
    const startOfDayLocal = new Date(2026, 6, 11, 0, 0, 0, 0).toISOString()
    const endOfPrevDayLocal = new Date(2026, 6, 10, 23, 59, 59, 999).toISOString()
    expect(isWithinDateRange(startOfDayLocal, '2026-07-11', '')).toBe(true)
    expect(isWithinDateRange(endOfPrevDayLocal, '2026-07-11', '')).toBe(false)
  })

  it('round-trips a local date via a safe midday instant in any timezone', () => {
    expect(toLocalDateKey(localDateKeyToIso('2026-07-11'))).toBe('2026-07-11')
    expect(toLocalDateKey(localDateKeyToIso('2026-01-01'))).toBe('2026-01-01')
    expect(toLocalDateKey(localDateKeyToIso('2026-12-31'))).toBe('2026-12-31')
    expect(todayLocalDateKey(new Date(2026, 6, 11, 0, 15, 0))).toBe('2026-07-11')
  })

  it('rejects invalid local date keys and safely falls back on invalid date strings', () => {
    expect(() => localDateKeyToIso('not-a-date')).toThrow('Invalid transaction date')
    expect(toLocalDateKey('invalid-value-extra')).toBe('invalid-va')
  })

  it('uses ISO week-year at year boundaries independently of local timezone', () => {
    expect(isoWeekBucket(new Date(2021, 0, 1, 12, 0, 0))).toEqual({ week: 53, year: 2020 })
    expect(isoWeekBucket(localDateKeyToIso('2021-01-01'))).toEqual({ week: 53, year: 2020 })
    expect(isoWeekBucket(new Date(2026, 11, 31, 12, 0, 0))).toEqual({ week: 53, year: 2026 })
    expect(isoWeekBucket(new Date(2027, 0, 1, 12, 0, 0))).toEqual({ week: 53, year: 2026 })
    expect(isoWeekBucket(new Date(2027, 0, 4, 12, 0, 0))).toEqual({ week: 1, year: 2027 })
  })
})
