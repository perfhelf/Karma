import { getISOWeek, getISOWeekYear } from 'date-fns'

export function toLocalDateKey(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function todayLocalDateKey(now = new Date()) { return toLocalDateKey(now) }

export function localDateKeyToIso(dateKey: string) {
  const date = new Date(`${dateKey}T12:00:00`)
  if (Number.isNaN(date.getTime())) throw new Error('Invalid transaction date')
  return date.toISOString()
}

export function isWithinDateRange(value: string, start?: string, end?: string) {
  const key = toLocalDateKey(value)
  return (!start || key >= start) && (!end || key <= end)
}

export function isoWeekBucket(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value)
  return { week: getISOWeek(date), year: getISOWeekYear(date) }
}
