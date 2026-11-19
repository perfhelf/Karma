export interface CurrencyRate {
  currency_code: string
  usd_per_unit: number
  rate_to_cny: number
  source?: string
  source_symbol?: string | null
  market_timestamp?: string
  updated_at?: string
}

export const SUPPORTED_CURRENCIES = [
  ['CNY', '人民币'], ['USD', '美元'], ['CNH', '离岸人民币'], ['EUR', '欧元'], ['GBP', '英镑'],
  ['AUD', '澳元'], ['NZD', '新西兰元'], ['JPY', '日元'], ['HKD', '港币'], ['CAD', '加元'],
  ['CHF', '瑞士法郎'], ['SGD', '新加坡元'], ['MYR', '马来西亚林吉特'], ['THB', '泰铢'],
  ['ZAR', '南非兰特'], ['SEK', '瑞典克朗'], ['NOK', '挪威克朗'], ['MXN', '墨西哥比索'], ['BRL', '巴西雷亚尔'],
].map(([code, name]) => ({ code: code!, name: name! }))

export function ratesByCode(rates: CurrencyRate[]) {
  return Object.fromEntries(rates.map(rate => [rate.currency_code, Number(rate.usd_per_unit)])) as Record<string, number>
}

export function exchangeRate(source: string, target: string, rates: CurrencyRate[]) {
  if (source === target) return 1
  const lookup = ratesByCode(rates)
  const sourceRate = lookup[source]
  const targetRate = lookup[target]
  if (
    sourceRate === undefined ||
    targetRate === undefined ||
    !Number.isFinite(sourceRate) ||
    sourceRate <= 0 ||
    !Number.isFinite(targetRate) ||
    targetRate <= 0
  ) {
    throw new Error(`缺少 ${source} 或 ${target} 有效汇率`)
  }
  const rate = sourceRate / targetRate
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`无效的 ${source} 到 ${target} 汇率`)
  }
  return rate
}


export function exchangeRateMarketTimestamp(source: string, target: string, rates: CurrencyRate[]) {
  const relevant = source === target ? [source] : [source, target]
  const validTimes: number[] = []
  for (const code of relevant) {
    const value = rates.find(rate => rate.currency_code === code)?.market_timestamp
    if (!value) continue
    const ms = new Date(value).getTime()
    if (Number.isFinite(ms)) validTimes.push(ms)
  }
  if (validTimes.length === 0) return undefined
  return new Date(Math.min(...validTimes)).toISOString()
}

export function convertCurrency(amount: number, source: string, target: string, rates: CurrencyRate[]) {
  return amount * exchangeRate(source, target, rates)
}

export function formatMoney(amount: number, currency: string) {
  if (!Number.isFinite(amount)) return '汇率缺失'
  const normalized = Math.abs(amount) < 1e-9 ? 0 : amount
  try {
    return new Intl.NumberFormat('zh-CN', { style: 'currency', currency, maximumFractionDigits: ['JPY'].includes(currency) ? 0 : 2 }).format(normalized)
  } catch {
    return `${currency} ${normalized.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`
  }
}

export function rateAgeStatus(updatedAt: string | undefined, now = new Date()) {
  if (!updatedAt) return 'unavailable' as const
  const updatedMs = new Date(updatedAt).getTime()
  if (!Number.isFinite(updatedMs)) return 'unavailable' as const
  const hours = (now.getTime() - updatedMs) / 3_600_000
  if (hours <= 20) return 'fresh' as const
  if (hours <= 48) return 'delayed' as const
  return 'stale' as const
}
