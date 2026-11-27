import { ref, computed } from 'vue'
import { supabase } from '../lib/supabase'
import { generateMockTransactions, mockLedgers, mockCategories } from './mockData'
import { apiRequest, ApiError } from '../lib/api'
import { clearKarmaSession, clearSessionCache, karmaSession } from '../lib/session'
import { convertCurrency, exchangeRate, exchangeRateMarketTimestamp, formatMoney, SUPPORTED_CURRENCIES, type CurrencyRate } from '../lib/currency'

// ============================================
// UNIFIED DATA STORE FOR KARMA (Supabase + R2)
// ============================================

const isLoading = ref(false)
const error = ref<string | null>(null)
export const isDemoMode = ref(false)
export const isAdmin = computed(() => karmaSession.value?.isAdmin ?? false)
export const sessionUser = computed(() => karmaSession.value?.user ?? null)
export { clearSessionCache }

// ==================== LEDGERS ====================
export interface Ledger {
    id: string
    name: string
    icon: string
    color: string
    is_default: boolean
    is_archived: boolean
}

export const ledgers = ref<Ledger[]>([])

export const emojiCategories = [
    {
        name: '表情 & 人物',
        icon: '😀',
        emojis: [
            '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃', '😉', '😊', '😇',
            '🥰', '😍', '🤩', '😘', '😗', '😚', '😙', '😋', '😛', '😜', '🤪', '😝', '🤑',
            '🤗', '🤭', '🤫', '🤔', '🤐', '🤨', '😐', '😑', '😶', '😏', '😒', '🙄', '😬',
            '🤥', '😌', '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕', '🤢', '🤮', '🤧', '🥵',
            '🥶', '🥴', '😵', '🤯', '🤠', '🥳', '😎', '🤓', '🧐', '😕', '😟', '🙁', '☹️',
            '👤', '👥', '🫂', '👶', '👧', '🧒', '👦', '👩', '🧑', '👨', '👵', '🧓', '👴'
        ]
    },
    {
        name: '活动',
        icon: '⚽',
        emojis: [
            '⚽', '🏀', '🏈', '⚾', '🥎', '🎾', '🏐', '🏉', '🥏', '🎱', '🪀', '🏓', '🏸',
            '🏒', '🏑', '🥍', '🏏', '🥅', '⛳', '🪁', '🏹', '🎣', '🤿', '🥊', '🥋', '🎽',
            '🛹', '🛼', '🛷', '⛸', '🥌', '🎿', '⛷', '🏂', '🪂', '🏋️', '🤼', '🤸', '⛹️',
            '🤺', '🤾', '⛳', '🏇', '🧘', '🏄', '🏊', '🤽', '🚣', '🚵', '🚴', '🏆',
            '🥇', '🥈', '🥉', '🏅', '🎖', '🏵', '🎗', '🎫', '🎟', '🎪', '🤹', '🎭', '🩰',
            '🎨', '🎬', '🎤', '🎧', '🎼', '🎹', '🥁', '🎷', '🎺', '🎸', '🪕', '🎻',
            '🎲', '♟', '🎯', '🎳', '🎮', '🎰', '🧩'
        ]
    },
    {
        name: '旅行 & 地点',
        icon: '✈️',
        emojis: [
            '🚗', '🚕', '🚙', '🚌', '🚎', '🏎', '🚓', '🚑', '🚒', '🚐', '🛻', '🚚', '🚛',
            '🚜', '🏍', '🛵', '🚲', '🛴', '🛺', '🚔', '🚍', '🚘', '🚖', '🚡', '🚠', '🚟',
            '🚃', '🚋', '🚞', '🚝', '🚄', '🚅', '🚈', '🚂', '🚆', '🚇', '🚊', '🚉', '✈️',
            '🛫', '🛬', '🛩', '💺', '🛰', '🚀', '🛸', '🚁', '🛶', '⛵', '🚤', '🛥', '🛳',
            '⛴', '🚢', '⚓', '⛽', '🚧', '🗿', '🗽', '🗼', '🏰', '🏯', '🏟', '🎡', '🎢',
            '🎠', '⛲', '⛱', '🏖', '🏝', '🌋', '⛰', '🏔', '🗻', '⛺',
            '🏠', '🏡', '🏘', '🏚', '🏗', '🏭', '🏢', '🏬', '🏣', '🏤', '🏥', '🏦', '🏨',
            '🏪', '🏫', '🏩', '💒', '🏛', '⛪', '🕌', '🕍', '🛕', '🕋', '⛩', '🛤', '🛣'
        ]
    },
    {
        name: '物体',
        icon: '💡',
        emojis: [
            '⌚', '📱', '📲', '💻', '⌨️', '🖥', '🖨', '🖱', '🖲', '🕹', '🗜', '💽', '💾',
            '💿', '📀', '📼', '📷', '📸', '📹', '🎥', '📽', '🎞', '📞', '☎️', '📟', '📠',
            '📺', '📻', '🎙', '🎚', '🎛', '🧭', '⏱', '⏲', '⏰', '🕰', '⌛', '⏳', '📡',
            '🔋', '🔌', '💡', '🔦', '🕯', '🪔', '🧯', '🛢', '💸', '💵', '💴', '💶', '💷',
            '💰', '💳', '💎', '⚖️', '🧰', '🔧', '🔨', '⚒', '🛠', '⛏', '🪚', '🔩', '⚙️',
            '🪤', '🧱', '⛓', '🧲', '🔫', '💣', '🧨', '🪓', '🔪', '🗡', '⚔️', '🛡', '🚬',
            '⚰️', '🪦', '⚱️', '🏺', '🔮', '📿', '🧿', '💈', '⚗️', '🔭', '🔬', '🕳', '🩹',
            '🩺', '💊', '💉', '🩸', '🧬', '🦠', '🧫', '🧪', '🌡', '🧹', '🪠', '🧺', '🧻',
            '🚽', '🚰', '🚿', '🛁', '🛀', '🧼', '🪥', '🪒', '🧽', '🪣', '🧴', '🛎', '🔑',
            '🗝', '🚪', '🪑', '🛋', '🛏', '🛌', '🧸', '🪆', '🖼', '🪞', '🪟', '🛍', '🛒',
            '🎁', '🎈', '🎏', '🎀', '🪄', '🪅', '🎊', '🎉', '🎎', '🏮', '🎐', '🧧', '✉️',
            '📩', '📨', '📧', '💌', '📥', '📤', '📦', '🏷', '🪧', '📪', '📫', '📬', '📭',
            '📮', '📯', '📜', '📃', '📄', '📑', '🧾', '📊', '📈', '📉', '🗒', '🗓', '📆',
            '📅', '🗑', '📇', '🗃', '🗳', '🗄', '📋', '📁', '📂', '🗂', '🗞', '📰', '📓',
            '📔', '📒', '📕', '📗', '📘', '📙', '📚', '📖', '🔖', '🧷', '🔗', '📎', '🖇',
            '📐', '📏', '🧮', '📌', '📍', '✂️', '🖊', '🖋', '✒️', '🖌', '🖍', '📝', '✏️',
            '🔍', '🔎', '🔏', '🔐', '🔒', '🔓'
        ]
    },
    {
        name: '符号 & 旗帜',
        icon: '❤️',
        emojis: [
            '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞',
            '💓', '💗', '💖', '💘', '💝', '💟', '☮️', '✝️', '☪️', '🕉', '☸️', '✡️', '🔯',
            '🕎', '☯️', '☦️', '🛐', '⛎', '♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏',
            '♐', '♑', '♒', '♓', '🆔', '⚛️', '🉑', '☢️', '☣️', '📴', '📳', '🈶', '🈚',
            '🈸', '🈺', '🈷️', '✴️', '🆚', '💮', '🉐', '㊙️', '㊗️', '🈴', '🈵', '🈹', '🈲',
            '🅰️', '🅱️', '🆎', '🆑', '🅾️', '🆘', '❌', '⭕', '🛑', '⛔', '📛', '🚫', '💯',
            '💢', '♨️', '🚷', '🚯', '🚳', '🚱', '🔞', '📵', '🚭', '❗️', '❕', '❓', '❔',
            '‼️', '⁉️', '🔅', '🔆', '〽️', '⚠️', '🚸', '🔱', '⚜️', '🔰', '♻️', '✅', '🈯',
            '💹', '❇️', '✳️', '❎', '🌐', '💠', 'Ⓜ️', '🌀', '💤', '🏧', '🚾', '♿', '🅿️',
            '🛗', '🈳', '🈂️', '🛂', '🛃', '🛄', '🛅', '🚹', '🚺', '🚼', '⚧', '🚻', '🚮',
            '🎦', '📶', '🈁', '🔣', 'ℹ️', '🔤', '🔡', '🔠', '🆖', '🆗', '🆙', '🆒', '🆕',
            '🆓', '0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣',
            '🔟', '🔢', '#️⃣', '*️⃣', '⏏️', '▶️', '⏸', '⏯', '⏹', '⏺', '⏭', '⏮', '⏩',
            '⏪', '🔀', '🔁', '🔂', '◀️', '🔼', '🔽', '⏫', '⏬', '➡️', '⬅️', '⬆️', '⬇️',
            '↗️', '↘️', '↙️', '↖️', '↕️', '↔️', '↪️', '↩️', '⤴️', '⤵️', '🔆', '🔃', '🔄',
            '🔙', '🔚', '🔛', '🔜', '🔝'
        ]
    }
]

export const ledgerIconOptions = emojiCategories.flatMap(c => c.emojis)

// ==================== CATEGORIES ====================
export interface Category {
    id: string
    name: string
    parent_id: string | null
    icon: string
}

export const categories = ref<Category[]>([])

// Computed: parent categories only
export const parentCategories = computed(() => {
    return categories.value.filter(c => c.parent_id === null)
})

// Get subcategories for a parent
export function getSubcategories(parentId: string) {
    return categories.value.filter(c => c.parent_id === parentId)
}

// Get category by ID
export function getCategoryById(id: string | null) {
    if (!id) return undefined
    return categories.value.find(c => c.id === id)
}

// ==================== TRANSACTIONS ====================
export interface Attachment {
    key: string
    url: string
    name: string
    type: string
}

export interface Transaction {
    id: string
    ledger_id: string | null  // null = 总账户
    category_id: string | null // null = 未分类
    amount: number
    original_amount?: number
    amount_base?: number
    base_currency?: string
    exchange_rate_to_base?: number
    exchange_rate_timestamp?: string
    currency: string
    type: 'expense' | 'income'
    description: string | null
    attachments: Attachment[] // JSONB Decoupled Storage
    transaction_date: string
    created_at: string
}

export const transactions = ref<Transaction[]>([])
export const exchangeRates = ref<CurrencyRate[]>([])
export const baseCurrency = ref('CNY')
export const exchangeRatesUpdatedAt = computed(() => {
    const values = exchangeRates.value.map(rate => rate.updated_at).filter((value): value is string => !!value).sort()
    return values[values.length - 1]
})

function createDemoExchangeRates(): CurrencyRate[] {
    const now = new Date().toISOString()
    return [
        { currency_code: 'USD', usd_per_unit: 1, rate_to_cny: 7.25, source: 'demo', market_timestamp: now, updated_at: now },
        { currency_code: 'CNY', usd_per_unit: 1 / 7.25, rate_to_cny: 1, source: 'demo', market_timestamp: now, updated_at: now },
        { currency_code: 'EUR', usd_per_unit: 1.08, rate_to_cny: 7.83, source: 'demo', market_timestamp: now, updated_at: now },
        { currency_code: 'GBP', usd_per_unit: 1.27, rate_to_cny: 9.21, source: 'demo', market_timestamp: now, updated_at: now },
        { currency_code: 'JPY', usd_per_unit: 1 / 158, rate_to_cny: 0.0459, source: 'demo', market_timestamp: now, updated_at: now },
        { currency_code: 'HKD', usd_per_unit: 1 / 7.8, rate_to_cny: 0.929, source: 'demo', market_timestamp: now, updated_at: now },
        { currency_code: 'AUD', usd_per_unit: 0.66, rate_to_cny: 4.785, source: 'demo', market_timestamp: now, updated_at: now },
        { currency_code: 'SGD', usd_per_unit: 0.74, rate_to_cny: 5.365, source: 'demo', market_timestamp: now, updated_at: now },
    ]
}

function cloneLedgers(items: Ledger[]): Ledger[] {
    return items.map(item => ({ ...item }))
}

function cloneCategories(items: Category[]): Category[] {
    return items.map(item => ({ ...item }))
}

function cloneTransactions(items: Transaction[]): Transaction[] {
    return items.map(item => ({
        ...item,
        attachments: Array.isArray(item.attachments) ? item.attachments.map(att => ({ ...att })) : []
    }))
}

function normalizeZero(value: number): number {
    if (!Number.isFinite(value)) return value
    return Math.abs(value) < 1e-9 ? 0 : value
}

// ==================== COMPUTED STATS ====================

export function transactionAmount(transaction: Transaction, targetCurrency = baseCurrency.value) {
    if (transaction.currency === targetCurrency) {
        return Number(transaction.amount ?? transaction.original_amount)
    }
    const snapshotAmount = Number(transaction.amount_base ?? transaction.amount)
    const snapshotCurrency = transaction.base_currency || transaction.currency
    if (snapshotCurrency === targetCurrency) return snapshotAmount
    try { return convertCurrency(snapshotAmount, snapshotCurrency, targetCurrency, exchangeRates.value) }
    catch { return Number.NaN }
}


export const missingRateCurrencies = computed(() => {
    const validRates = new Set(
        exchangeRates.value
            .filter(rate => Number.isFinite(Number(rate.usd_per_unit)) && Number(rate.usd_per_unit) > 0)
            .map(rate => rate.currency_code)
    )
    const missing = new Set<string>()
    for (const transaction of transactions.value) {
        if (transaction.currency === baseCurrency.value) continue
        const source = transaction.base_currency || transaction.currency
        if (source === baseCurrency.value) continue
        if (!validRates.has(source)) missing.add(source)
        if (!validRates.has(baseCurrency.value)) missing.add(baseCurrency.value)
    }
    return [...missing].sort()
})

export function calculateTotal(txns: Transaction[], type: 'expense' | 'income') {
    const total = txns.filter(t => t.type === type).reduce((sum, t) => {
        const amount = transactionAmount(t)
        return Number.isFinite(amount) ? sum + amount : sum
    }, 0)
    return normalizeZero(total)
}

export function getLedgerBalance(ledgerId: string | null) {
    const txns = transactions.value.filter(t =>
        ledgerId === null ? true : t.ledger_id === ledgerId
    )
    const income = calculateTotal(txns, 'income')
    const expense = calculateTotal(txns, 'expense')
    return normalizeZero(income - expense)
}

export const totalBalance = computed(() => getLedgerBalance(null))

export function getLedgerTransactionCount(ledgerId: string | null) {
    return transactions.value.filter(t =>
        ledgerId === null ? true : t.ledger_id === ledgerId
    ).length
}

export function getExpenseByCategory(txns: Transaction[]) {
    const result: Record<string, number> = {}
    txns.filter(t => t.type === 'expense').forEach(t => {
        const amount = transactionAmount(t)
        if (!Number.isFinite(amount)) return

        let groupName = '未分类'
        if (t.category_id) {
            const cat = getCategoryById(t.category_id)
            if (cat) {
                groupName = cat.name
                if (cat.parent_id) {
                    const parent = getCategoryById(cat.parent_id)
                    if (parent) groupName = parent.name
                }
            }
        }
        result[groupName] = (result[groupName] || 0) + amount
    })
    for (const key of Object.keys(result)) {
        result[key] = normalizeZero(result[key]!)
    }
    return result
}

// ==================== CURRENCIES ====================
export const currencies = SUPPORTED_CURRENCIES

// ==================== UTILITY FUNCTIONS ====================
export function formatCurrency(amount: number, currency = baseCurrency.value) {
    return formatMoney(amount, currency)
}

export function getLedgerById(id: string) {
    return ledgers.value.find(l => l.id === id)
}

// ==================== R2 STORAGE ACTIONS ====================

async function rollbackUploadedAttachments(attachments: Attachment[]) {
    if (isDemoMode.value || attachments.length === 0) return
    await Promise.allSettled(
        attachments.map(att =>
            apiRequest('/api/r2-delete', {
                method: 'POST',
                body: JSON.stringify({ key: att.key }),
            }).catch(cleanupError => {
                console.warn('Rollback R2 attachment failed:', att.key, cleanupError)
            })
        )
    )
}

export async function uploadFileToR2(file: File): Promise<Attachment> {
    try {
        if (file.size <= 0) throw new Error('附件不能为空文件')
        if (file.size > 10 * 1024 * 1024) throw new Error('附件不能超过 10 MB')

        if (isDemoMode.value) {
            // Mock upload
            await new Promise(r => setTimeout(r, 500))
            return {
                key: `mock-key-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                url: URL.createObjectURL(file), // Local blob url for preview
                name: file.name,
                type: file.type
            }
        }

        const formData = new FormData()
        formData.append('file', file)

        const { key, url } = await apiRequest<{ key: string; url: string }>('/api/r2-upload', {
            method: 'POST',
            body: formData,
        })

        if (!key || !url) {
            throw new ApiError('上传响应异常，缺少附件信息', 'upload_failed', 500)
        }

        return {
            key,
            url,
            name: file.name,
            type: file.type
        }
    } catch (e) {
        console.error('R2 Upload Error:', e)
        throw e
    }
}

// ==================== SUPABASE ACTIONS ====================

const isInitialized = ref(false)
let loadGeneration = 0
let inFlightLoad: { generation: number; promise: Promise<void> } | null = null
let loadedUserId: string | null = null

export function resetStore() {
    loadGeneration += 1
    inFlightLoad = null
    loadedUserId = null
    isDemoMode.value = false
    isInitialized.value = false
    ledgers.value = []
    categories.value = []
    transactions.value = []
    exchangeRates.value = []
    baseCurrency.value = 'CNY'
    isLoading.value = false
    error.value = null
    clearKarmaSession()
}

// Initialize Data with deterministic ordering
async function fetchPaged<T>(
    table: 'ledgers' | 'categories' | 'transactions' | 'exchange_rates',
    primaryOrder?: { column: string; ascending: boolean },
    idAscending = true
): Promise<T[]> {
    const rows: T[] = []
    const pageSize = 500
    for (let offset = 0; ; offset += pageSize) {
        let query = supabase.from(table).select('*')
        if (primaryOrder) {
            query = query.order(primaryOrder.column, { ascending: primaryOrder.ascending })
        }
        query = query.order('id', { ascending: idAscending })
        const { data, error: queryError } = await query.range(offset, offset + pageSize - 1)
        if (queryError) throw queryError
        const batch = (data || []) as T[]
        rows.push(...batch)
        if (batch.length < pageSize) break
    }
    return rows
}

async function fetchExchangeRates(): Promise<CurrencyRate[]> {
    try {
        const response = await fetch('/api/exchange-rates', {
            headers: { Accept: 'application/json' },
        })
        if (response.ok) {
            const payload = await response.json().catch(() => null) as { rates?: unknown } | null
            if (Array.isArray(payload?.rates) && payload.rates.length > 0) {
                return payload.rates as CurrencyRate[]
            }
        }
    } catch (endpointError) {
        console.warn('Exchange rates edge endpoint unavailable, falling back to Supabase:', endpointError)
    }
    return fetchPaged<CurrencyRate>('exchange_rates', undefined, true)
}

export async function fetchInitialData(force = false): Promise<void> {
    const modeMatches = isDemoMode.value ? loadedUserId === '__demo__' : loadedUserId !== '__demo__'

    if (!force) {
        if (inFlightLoad && modeMatches) {
            return inFlightLoad.promise
        }
        if (isInitialized.value && modeMatches) {
            return
        }
    }

    loadGeneration += 1
    const myGeneration = loadGeneration
    const isDemoAtStart = isDemoMode.value

    const runLoad = async () => {
        isLoading.value = true
        error.value = null
        try {
            if (isDemoAtStart) {
                const clonedLedgers = cloneLedgers(mockLedgers)
                const clonedCategories = cloneCategories(mockCategories)
                const clonedTransactions = cloneTransactions(generateMockTransactions())
                const clonedRates = createDemoExchangeRates()
                if (myGeneration !== loadGeneration || !isDemoMode.value) return
                ledgers.value = clonedLedgers
                categories.value = clonedCategories
                transactions.value = clonedTransactions
                exchangeRates.value = clonedRates
                baseCurrency.value = 'CNY'
                loadedUserId = '__demo__'
                isInitialized.value = true
                return
            }

            const { data: { user }, error: userError } = await supabase.auth.getUser()
            if (myGeneration !== loadGeneration || isDemoMode.value) return
            if (userError || !user) throw new ApiError('Not authenticated', 'unauthorized', 401)

            const [ledgerRows, categoryRows, transactionRows, rateRows, settingsResult] = await Promise.all([
                fetchPaged<Ledger>('ledgers', { column: 'created_at', ascending: true }, true),
                fetchPaged<Category>('categories', undefined, true),
                fetchPaged<Transaction>('transactions', { column: 'transaction_date', ascending: false }, false),
                fetchExchangeRates(),
                supabase.from('user_settings').select('base_currency').eq('user_id', user.id).maybeSingle(),
            ])

            if (myGeneration !== loadGeneration || isDemoMode.value) return
            if (settingsResult.error) throw settingsResult.error

            ledgers.value = ledgerRows
            categories.value = categoryRows
            transactions.value = transactionRows
            exchangeRates.value = rateRows
            baseCurrency.value = settingsResult.data?.base_currency || 'CNY'
            loadedUserId = user.id
            isInitialized.value = true
        } catch (e: unknown) {
            if (myGeneration !== loadGeneration) return
            console.error('Failed to fetch data:', e)
            error.value = e instanceof Error ? e.message : String(e)
            throw e
        } finally {
            if (inFlightLoad?.generation === myGeneration) {
                inFlightLoad = null
                isLoading.value = false
            }
        }
    }

    const promise = runLoad()
    inFlightLoad = { generation: myGeneration, promise }
    return promise
}

// ---- Ledger Actions ----
export async function addLedger(ledger: Omit<Ledger, 'id'>) {
    if (isDemoMode.value) {
        const newLedger = { ...ledger, id: `mock-ledger-${Date.now()}` }
        ledgers.value.push(newLedger)
        return newLedger
    }

    // Get current user for robustness (Client-side validation of auth)
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) throw new ApiError('登录已过期，请重新登录', 'unauthorized', 401)

    const ledgerPayload = {
        ...ledger,
        user_id: user.id
    }

    const { data, error: insertError } = await supabase
        .from('ledgers')
        .insert([ledgerPayload])
        .select()
        .single()

    if (insertError) throw insertError
    if (data) ledgers.value.push(data)
    return data
}

export async function updateLedger(id: string, updates: Partial<Ledger>) {
    if (isDemoMode.value) {
        const idx = ledgers.value.findIndex(l => l.id === id)
        if (idx !== -1) {
            ledgers.value[idx] = { ...ledgers.value[idx], ...updates } as Ledger
            return ledgers.value[idx]
        }
        return null
    }

    const { data, error: updateError } = await supabase
        .from('ledgers')
        .update(updates)
        .eq('id', id)
        .select()
        .single()

    if (updateError) throw updateError
    if (data) {
        const idx = ledgers.value.findIndex(l => l.id === id)
        if (idx !== -1) ledgers.value[idx] = data
    }
    return data
}

export async function deleteLedger(id: string) {
    if (isDemoMode.value) {
        ledgers.value = ledgers.value.filter(l => l.id !== id)
        transactions.value = transactions.value.filter(t => t.ledger_id !== id)
        return
    }
    const result = await apiRequest<{ storageCleanupPending?: boolean }>('/api/cleanup', {
        method: 'POST', body: JSON.stringify({ action: 'ledger', ledgerId: id })
    })
    ledgers.value = ledgers.value.filter(l => l.id !== id)
    transactions.value = transactions.value.filter(t => t.ledger_id !== id)
    if (result.storageCleanupPending) console.warn('账本已删除，部分附件等待后台清理')
}

function compareTransactionsDesc(a: Transaction, b: Transaction) {
    const diff = new Date(b.transaction_date).getTime() - new Date(a.transaction_date).getTime()
    return diff !== 0 ? diff : b.id.localeCompare(a.id)
}

// ---- Transaction Actions ----
export async function addTransaction(transaction: Omit<Transaction, 'id' | 'created_at' | 'attachments'> & { files?: File[] }) {
    // 1. Validate amount, type, exchange rate, and authentication BEFORE uploading to R2
    const originalAmount = Number(transaction.amount)
    if (!Number.isFinite(originalAmount) || originalAmount <= 0) {
        throw new Error('金额必须为大于 0 的有效数字')
    }
    if (transaction.type !== 'expense' && transaction.type !== 'income') {
        throw new Error('无效的交易类型')
    }

    const rateToBase = exchangeRate(transaction.currency, baseCurrency.value, exchangeRates.value)
    const rateTimestamp = exchangeRateMarketTimestamp(transaction.currency, baseCurrency.value, exchangeRates.value)

    let currentUserId: string | undefined
    if (!isDemoMode.value) {
        const { data: { user }, error: userError } = await supabase.auth.getUser()
        if (userError || !user) {
            throw new ApiError('登录已过期，请重新登录', 'unauthorized', 401)
        }
        currentUserId = user.id
    }

    // 2. Upload files to R2 (rollback already-uploaded files if any single upload fails)
    const uploadedAttachments: Attachment[] = []
    if (transaction.files && transaction.files.length > 0) {
        const settled = await Promise.allSettled(transaction.files.map(file => uploadFileToR2(file)))
        let firstError: unknown = null
        for (const result of settled) {
            if (result.status === 'fulfilled') {
                uploadedAttachments.push(result.value)
            } else if (!firstError) {
                firstError = result.reason
            }
        }
        if (firstError) {
            await rollbackUploadedAttachments(uploadedAttachments)
            throw firstError
        }
    }

    // 3. Prepare DB record (Metadata + Attachment Keys)
    const dbRecord = {
        ledger_id: transaction.ledger_id,
        category_id: transaction.category_id,
        amount: originalAmount,
        original_amount: originalAmount,
        amount_base: originalAmount * rateToBase,
        base_currency: baseCurrency.value,
        exchange_rate_to_base: rateToBase,
        exchange_rate_timestamp: rateTimestamp,
        currency: transaction.currency,
        type: transaction.type,
        description: transaction.description,
        transaction_date: transaction.transaction_date,
        attachments: uploadedAttachments,
        user_id: currentUserId
    }

    // 4. Insert into Demo store or Supabase (rollback R2 attachments if DB insert fails)
    if (isDemoMode.value) {
        const newTxn: Transaction = {
            id: `mock-txn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            ...dbRecord,
            created_at: new Date().toISOString()
        }
        transactions.value.unshift(newTxn)
        transactions.value.sort(compareTransactionsDesc)
        return newTxn
    }

    try {
        const { data, error: insertError } = await supabase
            .from('transactions')
            .insert([dbRecord])
            .select()
            .single()

        if (insertError) throw insertError
        if (data) {
            transactions.value.unshift(data)
            transactions.value.sort(compareTransactionsDesc)
        }
        return data
    } catch (insertErr) {
        await rollbackUploadedAttachments(uploadedAttachments)
        throw insertErr
    }
}

export async function deleteTransaction(id: string) {
    if (isDemoMode.value) {
        transactions.value = transactions.value.filter(t => t.id !== id)
        return
    }
    const result = await apiRequest<{ storageCleanupPending?: boolean }>('/api/cleanup', {
        method: 'POST', body: JSON.stringify({ action: 'transaction', transactionId: id })
    })
    transactions.value = transactions.value.filter(t => t.id !== id)
    if (result.storageCleanupPending) console.warn('账单已删除，部分附件等待后台清理')
}

// ---- Category Actions ----
export async function addCategory(category: Omit<Category, 'id'>) {
    if (isDemoMode.value) {
        const newCat = { ...category, id: `mock-cat-${Date.now()}` }
        categories.value.push(newCat)
        return newCat
    }

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) throw new ApiError('登录已过期，请重新登录', 'unauthorized', 401)

    const { data, error: insertError } = await supabase
        .from('categories')
        .insert([{
            ...category,
            user_id: user.id
        }])
        .select()
        .single()

    if (insertError) throw insertError
    if (data) categories.value.push(data)
    return data
}

export async function updateCategory(id: string, updates: Partial<Category>) {
    if (isDemoMode.value) {
        const idx = categories.value.findIndex(c => c.id === id)
        if (idx !== -1) {
            categories.value[idx] = { ...categories.value[idx], ...updates } as Category
            return categories.value[idx]
        }
        return null
    }

    const { data, error: updateError } = await supabase
        .from('categories')
        .update(updates)
        .eq('id', id)
        .select()
        .single()

    if (updateError) throw updateError
    if (data) {
        const idx = categories.value.findIndex(c => c.id === id)
        if (idx !== -1) categories.value[idx] = data
    }
    return data
}

function syncDeletedCategoriesInMemory(rootId: string) {
    const removedIds = new Set<string>([rootId])
    let expanded = true
    while (expanded) {
        expanded = false
        for (const cat of categories.value) {
            if (cat.parent_id && removedIds.has(cat.parent_id) && !removedIds.has(cat.id)) {
                removedIds.add(cat.id)
                expanded = true
            }
        }
    }
    categories.value = categories.value.filter(c => !removedIds.has(c.id))
    transactions.value = transactions.value.map(t =>
        t.category_id && removedIds.has(t.category_id)
            ? { ...t, category_id: null }
            : t
    )
}

export async function deleteCategory(id: string) {
    if (isDemoMode.value) {
        syncDeletedCategoriesInMemory(id)
        return
    }

    const { error: deleteError } = await supabase
        .from('categories')
        .delete()
        .eq('id', id)

    if (deleteError) throw deleteError
    syncDeletedCategoriesInMemory(id)
}

export function useDataStore() {
    return {
        isLoading,
        error,
        isDemoMode,
        isAdmin,
        sessionUser,
        ledgers,
        categories,
        parentCategories,
        transactions,
        exchangeRates,
        baseCurrency,
        exchangeRatesUpdatedAt,
        missingRateCurrencies,
        totalBalance,
        currencies,
        getSubcategories,
        getCategoryById,
        getLedgerById,
        transactionAmount,
        calculateTotal,
        getLedgerBalance,
        getLedgerTransactionCount,
        getExpenseByCategory,
        formatCurrency,
        uploadFileToR2,
        resetStore,
        fetchInitialData,
        addLedger,
        updateLedger,
        deleteLedger,
        addTransaction,
        deleteTransaction,
        addCategory,
        updateCategory,
        deleteCategory,
        clearSessionCache,
    }
}
