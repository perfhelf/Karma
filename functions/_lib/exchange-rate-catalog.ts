export type QuoteDirection = 'currency_usd' | 'usd_currency'

export interface CurrencyDefinition {
  code: string
  name: string
  symbols: string[]
  direction: QuoteDirection
}

export const CURRENCY_CATALOG: CurrencyDefinition[] = [
  { code: 'USD', name: '美元', symbols: [], direction: 'currency_usd' },
  { code: 'CNY', name: '人民币', symbols: ['CNY=X', 'USDCNY=X'], direction: 'usd_currency' },
  { code: 'CNH', name: '离岸人民币', symbols: ['CNH=X', 'USDCNH=X'], direction: 'usd_currency' },
  { code: 'EUR', name: '欧元', symbols: ['EURUSD=X'], direction: 'currency_usd' },
  { code: 'GBP', name: '英镑', symbols: ['GBPUSD=X'], direction: 'currency_usd' },
  { code: 'AUD', name: '澳元', symbols: ['AUDUSD=X'], direction: 'currency_usd' },
  { code: 'NZD', name: '新西兰元', symbols: ['NZDUSD=X'], direction: 'currency_usd' },
  { code: 'JPY', name: '日元', symbols: ['JPY=X', 'USDJPY=X'], direction: 'usd_currency' },
  { code: 'HKD', name: '港币', symbols: ['HKD=X', 'USDHKD=X'], direction: 'usd_currency' },
  { code: 'CAD', name: '加元', symbols: ['CAD=X', 'USDCAD=X'], direction: 'usd_currency' },
  { code: 'CHF', name: '瑞士法郎', symbols: ['CHF=X', 'USDCHF=X'], direction: 'usd_currency' },
  { code: 'SGD', name: '新加坡元', symbols: ['SGD=X', 'USDSGD=X'], direction: 'usd_currency' },
  { code: 'MYR', name: '马来西亚林吉特', symbols: ['MYR=X', 'USDMYR=X'], direction: 'usd_currency' },
  { code: 'THB', name: '泰铢', symbols: ['THB=X', 'USDTHB=X'], direction: 'usd_currency' },
  { code: 'ZAR', name: '南非兰特', symbols: ['ZAR=X', 'USDZAR=X'], direction: 'usd_currency' },
  { code: 'SEK', name: '瑞典克朗', symbols: ['SEK=X', 'USDSEK=X'], direction: 'usd_currency' },
  { code: 'NOK', name: '挪威克朗', symbols: ['NOK=X', 'USDNOK=X'], direction: 'usd_currency' },
  { code: 'MXN', name: '墨西哥比索', symbols: ['MXN=X', 'USDMXN=X'], direction: 'usd_currency' },
  { code: 'BRL', name: '巴西雷亚尔', symbols: ['BRL=X', 'USDBRL=X'], direction: 'usd_currency' },
]
