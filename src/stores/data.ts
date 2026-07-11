import { ref, computed } from 'vue'
import { supabase } from '../lib/supabase'
import { generateMockTransactions, mockLedgers, mockCategories } from './mockData'
import { apiRequest } from '../lib/api'
import { convertCurrency, exchangeRate, exchangeRateMarketTimestamp, formatMoney, SUPPORTED_CURRENCIES, type CurrencyRate } from '../lib/currency'

// ============================================
// UNIFIED DATA STORE FOR KARMA (Supabase + R2)
// ============================================

const isLoading = ref(false)
const error = ref<string | null>(null)
export const isDemoMode = ref(false)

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
            '🤺', '🤾', '⛳', '🏇', '🧘', '🏄', '🏊', '🤽', '🚣', '攀', '🚵', '🚴', '🏆',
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

const demoExchangeRates: CurrencyRate[] = [
    { currency_code: 'USD', usd_per_unit: 1, rate_to_cny: 7.25, updated_at: new Date().toISOString() },
    { currency_code: 'CNY', usd_per_unit: 1 / 7.25, rate_to_cny: 1, updated_at: new Date().toISOString() },
    { currency_code: 'EUR', usd_per_unit: 1.08, rate_to_cny: 7.83, updated_at: new Date().toISOString() },
    { currency_code: 'GBP', usd_per_unit: 1.27, rate_to_cny: 9.21, updated_at: new Date().toISOString() },
    { currency_code: 'JPY', usd_per_unit: 1 / 158, rate_to_cny: 0.0459, updated_at: new Date().toISOString() },
    { currency_code: 'HKD', usd_per_unit: 1 / 7.8, rate_to_cny: 0.929, updated_at: new Date().toISOString() },
    { currency_code: 'AUD', usd_per_unit: 0.66, rate_to_cny: 4.785, updated_at: new Date().toISOString() },
    { currency_code: 'SGD', usd_per_unit: 0.74, rate_to_cny: 5.365, updated_at: new Date().toISOString() },
]

// ==================== COMPUTED STATS ====================

export function transactionAmount(transaction: Transaction, targetCurrency = baseCurrency.value) {
    const snapshotAmount = Number(transaction.amount_base ?? transaction.amount)
    const snapshotCurrency = transaction.base_currency || transaction.currency
    if (snapshotCurrency === targetCurrency) return snapshotAmount
    try { return convertCurrency(snapshotAmount, snapshotCurrency, targetCurrency, exchangeRates.value) }
    catch { return Number.NaN }
}


export const missingRateCurrencies = computed(() => {
    const available = new Set(exchangeRates.value.map(rate => rate.currency_code))
    const missing = new Set<string>()
    for (const transaction of transactions.value) {
        const source = transaction.base_currency || transaction.currency
        if (source !== baseCurrency.value && (!available.has(source) || !available.has(baseCurrency.value))) missing.add(source)
    }
    return [...missing].sort()
})

export function calculateTotal(txns: Transaction[], type: 'expense' | 'income') {
    return txns.filter(t => t.type === type).reduce((sum, t) => {
        const amount = transactionAmount(t)
        return Number.isFinite(amount) ? sum + amount : sum
    }, 0)
}

export function getLedgerBalance(ledgerId: string | null) {
    const txns = transactions.value.filter(t =>
        ledgerId === null ? true : t.ledger_id === ledgerId
    )
    const income = calculateTotal(txns, 'income')
    const expense = calculateTotal(txns, 'expense')
    return income - expense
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
        if (!t.category_id) {
            const groupName = '未分类'
            const amount = transactionAmount(t)
            if (Number.isFinite(amount)) result[groupName] = (result[groupName] || 0) + amount
            return
        }
        const cat = getCategoryById(t.category_id)
        if (!cat) return
        let groupName = cat.name
        if (cat.parent_id) {
            const parent = getCategoryById(cat.parent_id)
            if (parent) groupName = parent.name
        }
        const amount = transactionAmount(t)
        if (Number.isFinite(amount)) result[groupName] = (result[groupName] || 0) + amount
    })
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

export async function uploadFileToR2(file: File): Promise<Attachment> {
    const formData = new FormData()
    formData.append('file', file)

    try {
        if (isDemoMode.value) {
            // Mock upload
            await new Promise(r => setTimeout(r, 500))
            return {
                key: `mock-key-${Date.now()}`,
                url: URL.createObjectURL(file), // Local blob url for preview
                name: file.name,
                type: file.type
            }
        }

        const { data: { session } } = await supabase.auth.getSession()
        if (file.size > 10 * 1024 * 1024) throw new Error('附件不能超过 10 MB')
        const response = await fetch('/api/r2-upload', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${session?.access_token}`
            },
            body: formData
        })

        if (!response.ok) {
            throw new Error('Upload failed')
        }

        const { key, url } = await response.json()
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

export function resetStore() {
    isInitialized.value = false
    ledgers.value = []
    categories.value = []
    transactions.value = []
    exchangeRates.value = []
    baseCurrency.value = 'CNY'
    isLoading.value = false
    error.value = null
}

// Initialize Data
async function fetchPaged(table: 'ledgers' | 'categories' | 'transactions' | 'exchange_rates', orderColumn?: string) {
    const rows: any[] = []
    const pageSize = 500
    for (let offset = 0; ; offset += pageSize) {
        let query = supabase.from(table).select('*')
        if (orderColumn) query = query.order(orderColumn, { ascending: table !== 'transactions' })
        const { data, error: queryError } = await query.range(offset, offset + pageSize - 1)
        if (queryError) throw queryError
        rows.push(...(data || []))
        if (!data || data.length < pageSize) break
    }
    return rows
}

export async function fetchInitialData(force = false) {
    if ((!force && isInitialized.value) || isLoading.value) return
    isLoading.value = true
    error.value = null
    try {
        if (isDemoMode.value) {
            ledgers.value = mockLedgers
            categories.value = mockCategories
            if (transactions.value.length === 0) transactions.value = generateMockTransactions()
            exchangeRates.value = demoExchangeRates
            baseCurrency.value = 'CNY'
            isInitialized.value = true
            return
        }
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) throw new Error('Not authenticated')
        const [ledgerRows, categoryRows, transactionRows, rateRows, settingsResult] = await Promise.all([
            fetchPaged('ledgers', 'created_at'), fetchPaged('categories'), fetchPaged('transactions', 'transaction_date'),
            fetchPaged('exchange_rates'), supabase.from('user_settings').select('base_currency').eq('user_id', user.id).maybeSingle(),
        ])
        if (settingsResult.error) throw settingsResult.error
        ledgers.value = ledgerRows as Ledger[]
        categories.value = categoryRows as Category[]
        transactions.value = transactionRows as Transaction[]
        exchangeRates.value = rateRows as CurrencyRate[]
        baseCurrency.value = settingsResult.data?.base_currency || 'CNY'
        isInitialized.value = true
    } catch (e: any) {
        console.error('Failed to fetch data:', e)
        error.value = e.message
        throw e
    } finally { isLoading.value = false }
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

    const ledgerPayload = {
        ...ledger,
        user_id: user?.id // Explicitly passing it guarantees it (if SQL default fails for some reason)
    }

    const { data, error } = await supabase
        .from('ledgers')
        .insert([ledgerPayload])
        .select()
        .single()

    if (error) throw error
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

    const { data, error } = await supabase
        .from('ledgers')
        .update(updates)
        .eq('id', id)
        .select()
        .single()

    if (error) throw error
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

// ---- Transaction Actions ----
export async function addTransaction(transaction: Omit<Transaction, 'id' | 'created_at' | 'attachments'> & { files?: File[] }) {

    // 1. Upload files to R2 first (Decoupled Storage)
    const uploadedAttachments: Attachment[] = []

    if (transaction.files && transaction.files.length > 0) {
        // Parallel uploads
        const uploadPromises = transaction.files.map(file => uploadFileToR2(file))
        const results = await Promise.all(uploadPromises)

        uploadedAttachments.push(...results)
    }

    // 2. Prepare DB record (Metadata + Attachment Keys)
    // Get current user for robustness
    const { data: { user } } = await supabase.auth.getUser()

    const originalAmount = Number(transaction.amount)
    const rateToBase = exchangeRate(transaction.currency, baseCurrency.value, exchangeRates.value)
    const dbRecord = {
        ledger_id: transaction.ledger_id, category_id: transaction.category_id,
        amount: originalAmount, original_amount: originalAmount,
        amount_base: originalAmount * rateToBase, base_currency: baseCurrency.value,
        exchange_rate_to_base: rateToBase,
        exchange_rate_timestamp: exchangeRateMarketTimestamp(transaction.currency, baseCurrency.value, exchangeRates.value),
        currency: transaction.currency, type: transaction.type, description: transaction.description,
        transaction_date: transaction.transaction_date, attachments: uploadedAttachments, user_id: user?.id
    }

    // 3. Insert into Supabase
    if (isDemoMode.value) {
        const newTxn: Transaction = {
            id: `mock-txn-${Date.now()}`,
            ...dbRecord,
            created_at: new Date().toISOString()
        }
        // ... (mock logic unchanged)
        transactions.value.unshift(newTxn)
        transactions.value.sort((a, b) => new Date(b.transaction_date).getTime() - new Date(a.transaction_date).getTime())
        return newTxn
    }

    const { data, error } = await supabase
        .from('transactions')
        .insert([dbRecord])
        .select()
        .single()

    if (error) throw error
    if (data) {
        transactions.value.unshift(data)
        // Re-sort if date is not newest?
        transactions.value.sort((a, b) => new Date(b.transaction_date).getTime() - new Date(a.transaction_date).getTime())
    }
    return data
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
// Implemented properly now
export async function addCategory(category: Omit<Category, 'id'>) {
    if (isDemoMode.value) {
        const newCat = { ...category, id: `mock-cat-${Date.now()}` }
        categories.value.push(newCat)
        return newCat
    }

    const { data: { user } } = await supabase.auth.getUser()

    const { data, error } = await supabase
        .from('categories')
        .insert([{
            ...category,
            user_id: user?.id
        }])
        .select()
        .single()

    if (error) throw error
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

    const { data, error } = await supabase
        .from('categories')
        .update(updates)
        .eq('id', id)
        .select()
        .single()

    if (error) throw error
    if (data) {
        const idx = categories.value.findIndex(c => c.id === id)
        if (idx !== -1) categories.value[idx] = data
    }
    return data
}

export async function deleteCategory(id: string) {
    if (isDemoMode.value) {
        categories.value = categories.value.filter(c => c.id !== id)
        // Also remove subs? Or UI handles it logic?
        // Simple filter for now.
        return
    }

    const { error } = await supabase
        .from('categories')
        .delete()
        .eq('id', id)

    if (error) throw error
    categories.value = categories.value.filter(c => c.id !== id)
}
