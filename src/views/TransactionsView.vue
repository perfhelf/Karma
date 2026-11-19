<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { Search, Download, Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-vue-next'
import {
  transactions,
  ledgers,
  parentCategories,
  getSubcategories,
  getCategoryById,
  getLedgerById,
  baseCurrency,
  deleteTransaction,
  formatCurrency,
  transactionAmount,
  type Transaction
} from '../stores/data'
import TransactionDetailModal from '../components/TransactionDetailModal.vue'
import { isWithinDateRange, toLocalDateKey, todayLocalDateKey } from '../lib/date'

const PAGE_SIZE = 50

const searchQuery = ref('')
const dateRange = ref({ start: '', end: '' })
const amountRange = ref<{ min: string | number; max: string | number }>({ min: '', max: '' })
const selectedLedger = ref('')
const selectedCategory = ref('')
const currentPage = ref(1)

const activeLedgers = computed(() => ledgers.value.filter(l => !l.is_archived))
const archivedLedgers = computed(() => ledgers.value.filter(l => l.is_archived))

function parseOptionalNumber(value: string | number | null | undefined): number | null {
  if (value === '' || value === null || value === undefined) return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function getLedgerLabel(ledgerId: string | null): string {
  if (!ledgerId) return '未指定账本（总账户）'
  const ledger = getLedgerById(ledgerId)
  if (!ledger) return '📒 未归类/默认账本'
  const icon = ledger.icon || '📒'
  return ledger.is_archived ? `${icon} ${ledger.name} (已归档)` : `${icon} ${ledger.name}`
}

// All filtered transactions (untruncated — used for pagination & CSV export)
const filteredTransactions = computed(() => {
  let result = [...transactions.value].sort((a, b) =>
    new Date(b.transaction_date).getTime() - new Date(a.transaction_date).getTime()
  )

  if (searchQuery.value.trim()) {
    const query = searchQuery.value.trim().toLowerCase()
    result = result.filter(t =>
      (t.description || '').toLowerCase().includes(query) ||
      (getCategoryById(t.category_id)?.name || '').toLowerCase().includes(query)
    )
  }

  if (selectedLedger.value) {
    if (selectedLedger.value === 'unassigned') {
      result = result.filter(t => t.ledger_id === null)
    } else {
      result = result.filter(t => t.ledger_id === selectedLedger.value)
    }
  }

  if (selectedCategory.value) {
    // If selected category is a parent, include all its subcategories
    const category = getCategoryById(selectedCategory.value)
    if (category && category.parent_id === null) {
      const subIds = getSubcategories(category.id).map(c => c.id)
      result = result.filter(t => t.category_id === selectedCategory.value || (t.category_id && subIds.includes(t.category_id)))
    } else {
      result = result.filter(t => t.category_id === selectedCategory.value)
    }
  }

  if (dateRange.value.start || dateRange.value.end) {
    result = result.filter(t => isWithinDateRange(t.transaction_date, dateRange.value.start, dateRange.value.end))
  }

  const minAmount = parseOptionalNumber(amountRange.value.min)
  if (minAmount !== null) {
    result = result.filter(t => {
      const amt = transactionAmount(t)
      return Number.isFinite(amt) && amt >= minAmount
    })
  }

  const maxAmount = parseOptionalNumber(amountRange.value.max)
  if (maxAmount !== null) {
    result = result.filter(t => {
      const amt = transactionAmount(t)
      return Number.isFinite(amt) && amt <= maxAmount
    })
  }

  return result
})

// Reset page to 1 when any filter changes
watch(
  [
    searchQuery,
    selectedLedger,
    selectedCategory,
    () => dateRange.value.start,
    () => dateRange.value.end,
    () => amountRange.value.min,
    () => amountRange.value.max,
  ],
  () => {
    currentPage.value = 1
  }
)

const totalCount = computed(() => filteredTransactions.value.length)
const totalPages = computed(() => Math.max(1, Math.ceil(totalCount.value / PAGE_SIZE)))

watch(totalPages, (pages) => {
  if (currentPage.value > pages) {
    currentPage.value = pages
  }
})

const paginatedTransactions = computed(() => {
  const start = (currentPage.value - 1) * PAGE_SIZE
  return filteredTransactions.value.slice(start, start + PAGE_SIZE)
})

const displayRange = computed(() => {
  if (totalCount.value === 0) return { start: 0, end: 0 }
  const start = (currentPage.value - 1) * PAGE_SIZE + 1
  const end = Math.min(currentPage.value * PAGE_SIZE, totalCount.value)
  return { start, end }
})

function goToPage(page: number) {
  const clamped = Math.min(Math.max(1, page), totalPages.value)
  currentPage.value = clamped
}

function clearFilters() {
  searchQuery.value = ''
  selectedLedger.value = ''
  selectedCategory.value = ''
  dateRange.value = { start: '', end: '' }
  amountRange.value = { min: '', max: '' }
  currentPage.value = 1
}

// Escape CSV cell against RFC 4180 quoting and spreadsheet formula injection (=, +, -, @, \t, \r)
function escapeCsvCell(value: unknown): string {
  let str = String(value ?? '')
  if (/^[\t\r\n]*[=+\-@]/.test(str) || str.startsWith('\t') || str.startsWith('\r')) {
    str = `'${str}`
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function exportCsv() {
  const rows = filteredTransactions.value
  if (rows.length === 0) {
    alert('当前没有可导出的记录')
    return
  }

  const settledCurrency = baseCurrency.value || 'CNY'
  const header = ['日期', '类型', '分类', '账本', '原币金额', '原币种', `折算金额(${settledCurrency})`, '备注']

  const lines = [
    header.map(escapeCsvCell).join(','),
    ...rows.map(txn => {
      const dateStr = toLocalDateKey(txn.transaction_date)
      const typeStr = txn.type === 'income' ? '收入' : '支出'
      const categoryName = getCategoryById(txn.category_id)?.name || '未分类'
      const ledgerName = getLedgerLabel(txn.ledger_id)
      const originalAmount = Number(txn.original_amount ?? txn.amount)
      const settled = transactionAmount(txn)
      const settledStr = Number.isFinite(settled) ? settled.toFixed(2) : ''
      return [
        dateStr,
        typeStr,
        categoryName,
        ledgerName,
        Number.isFinite(originalAmount) ? originalAmount.toFixed(2) : '',
        txn.currency || settledCurrency,
        settledStr,
        txn.description || '',
      ].map(escapeCsvCell).join(',')
    }),
  ]

  const csvContent = '\uFEFF' + lines.join('\r\n')
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `karma-transactions-${todayLocalDateKey()}.csv`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

const selectedTransaction = ref<Transaction | null>(null)
const isDeletingTransaction = ref(false)

function handleCloseDetailModal() {
  if (!isDeletingTransaction.value) {
    selectedTransaction.value = null
  }
}

async function handleDeleteTransaction(id: string) {
  if (isDeletingTransaction.value) return
  isDeletingTransaction.value = true
  try {
    await deleteTransaction(id)
    selectedTransaction.value = null
  } catch (e: any) {
    console.error(e)
    alert('删除失败: ' + (e?.message || '请重试'))
  } finally {
    isDeletingTransaction.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <!-- Header -->
    <div class="flex items-center justify-between flex-wrap gap-4">
      <div>
        <h1 class="text-3xl font-bold text-gray-900 dark:text-white">账单列表</h1>
        <p class="text-gray-500 dark:text-slate-400 mt-1">
          <template v-if="totalCount > 0">
            共 {{ totalCount }} 条记录，当前第 {{ displayRange.start }}–{{ displayRange.end }} 条
          </template>
          <template v-else>
            共 0 条记录
          </template>
        </p>
      </div>
      <button
        type="button"
        @click="exportCsv"
        :disabled="totalCount === 0"
        class="flex items-center gap-2 px-4 py-2 bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-slate-300 rounded-xl hover:bg-gray-200 dark:hover:bg-slate-600 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
      >
        <Download :size="18" />
        <span>导出 CSV</span>
      </button>
    </div>

    <!-- Filters -->
    <div class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-gray-100 dark:border-slate-700 space-y-4">
      <!-- Row 1 -->
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <!-- Search -->
        <div class="relative">
          <Search :size="18" class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜索备注、分类..."
            class="w-full pl-10 pr-4 py-2.5 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-primary-500 outline-hidden text-gray-900 dark:text-white placeholder-gray-400"
          />
        </div>

        <!-- Ledger Filter -->
        <div class="relative">
          <select
            v-model="selectedLedger"
            class="w-full px-4 py-2.5 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl outline-hidden text-gray-900 dark:text-white appearance-none cursor-pointer"
          >
            <option value="">全部账本（汇总全部）</option>
            <option value="unassigned">未指定账本（总账户）</option>
            <optgroup v-if="activeLedgers.length" label="使用中的账本">
              <option v-for="ledger in activeLedgers" :key="ledger.id" :value="ledger.id">
                {{ ledger.icon || '📒' }} {{ ledger.name }}
              </option>
            </optgroup>
            <optgroup v-if="archivedLedgers.length" label="已归档账本">
              <option v-for="ledger in archivedLedgers" :key="ledger.id" :value="ledger.id">
                {{ ledger.icon || '📒' }} {{ ledger.name }} (已归档)
              </option>
            </optgroup>
          </select>
          <ChevronDown :size="18" class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
        </div>

        <!-- Category Filter (Grouped) -->
        <div class="relative">
          <select
            v-model="selectedCategory"
            class="w-full px-4 py-2.5 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl outline-hidden text-gray-900 dark:text-white appearance-none cursor-pointer"
          >
            <option value="">全部分类</option>
            <template v-for="parent in parentCategories" :key="parent.id">
              <option :value="parent.id" class="font-bold">
                {{ parent.icon }} {{ parent.name }} (全部)
              </option>
              <option
                v-for="sub in getSubcategories(parent.id)"
                :key="sub.id"
                :value="sub.id"
                class="pl-4"
              >
                &nbsp;&nbsp;&nbsp;&nbsp;{{ sub.icon }} {{ sub.name }}
              </option>
            </template>
          </select>
          <ChevronDown :size="18" class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
        </div>
      </div>

      <!-- Row 2 -->
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <!-- Date Range -->
        <div class="flex items-center gap-2">
          <Calendar :size="18" class="text-gray-400 shrink-0" />
          <input v-model="dateRange.start" type="date" class="flex-1 min-w-0 px-3 py-2.5 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl outline-hidden text-gray-900 dark:text-white text-sm" />
          <span class="text-gray-400 shrink-0">至</span>
          <input v-model="dateRange.end" type="date" class="flex-1 min-w-0 px-3 py-2.5 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl outline-hidden text-gray-900 dark:text-white text-sm" />
        </div>

        <!-- Amount Range -->
        <div class="flex items-center gap-2">
          <span class="text-gray-400 text-sm shrink-0">金额</span>
          <input v-model="amountRange.min" type="number" step="0.01" placeholder="最低" class="flex-1 min-w-0 px-3 py-2.5 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl outline-hidden text-gray-900 dark:text-white placeholder-gray-400 text-sm" />
          <span class="text-gray-400 shrink-0">-</span>
          <input v-model="amountRange.max" type="number" step="0.01" placeholder="最高" class="flex-1 min-w-0 px-3 py-2.5 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl outline-hidden text-gray-900 dark:text-white placeholder-gray-400 text-sm" />
        </div>

        <!-- Clear Button -->
        <button
          type="button"
          @click="clearFilters"
          class="flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-400 rounded-xl hover:bg-gray-200 dark:hover:bg-slate-600 transition-all"
        >
          清除筛选
        </button>
      </div>
    </div>

    <!-- Transactions Table -->
    <div class="bg-white dark:bg-slate-800 rounded-2xl shadow-xs border border-gray-100 dark:border-slate-700 overflow-hidden">
      <div v-if="totalCount === 0" class="text-center py-16 text-gray-400 dark:text-slate-500">
        <p class="text-lg">暂无匹配记录</p>
        <p class="text-sm mt-1">尝试调整筛选条件</p>
      </div>

      <div v-else class="overflow-x-auto">
        <table class="w-full">
          <thead class="bg-gray-50 dark:bg-slate-700">
            <tr>
              <th class="px-4 py-3 text-left text-sm font-medium text-gray-500 dark:text-slate-400">日期</th>
              <th class="px-4 py-3 text-left text-sm font-medium text-gray-500 dark:text-slate-400">分类</th>
              <th class="px-4 py-3 text-left text-sm font-medium text-gray-500 dark:text-slate-400">账本</th>
              <th class="px-4 py-3 text-left text-sm font-medium text-gray-500 dark:text-slate-400">备注</th>
              <th class="px-4 py-3 text-right text-sm font-medium text-gray-500 dark:text-slate-400">金额</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100 dark:divide-slate-700">
            <tr v-for="txn in paginatedTransactions" :key="txn.id" class="hover:bg-gray-50 dark:hover:bg-slate-700/50 cursor-pointer" @click="selectedTransaction = txn">
              <td class="px-4 py-3 text-sm text-gray-700 dark:text-slate-300">{{ toLocalDateKey(txn.transaction_date) }}</td>
              <td class="px-4 py-3 text-sm">
                <span class="flex items-center gap-2">
                  <span>{{ getCategoryById(txn.category_id)?.icon || '📁' }}</span>
                  <span class="text-gray-700 dark:text-slate-300">{{ getCategoryById(txn.category_id)?.name || '未分类' }}</span>
                </span>
              </td>
              <td class="px-4 py-3 text-sm text-gray-500 dark:text-slate-400">
                {{ getLedgerLabel(txn.ledger_id) }}
              </td>
              <td class="px-4 py-3 text-sm text-gray-700 dark:text-slate-300 max-w-xs truncate">{{ txn.description }}</td>
              <td class="px-4 py-3 text-sm text-right font-medium" :class="txn.type === 'income' ? 'text-green-500' : 'text-red-500'">
                {{ txn.type === 'income' ? '+' : '-' }}{{ formatCurrency(transactionAmount(txn)) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Pagination -->
      <div v-if="totalPages > 1" class="flex items-center justify-between flex-wrap gap-3 px-4 py-3 border-t border-gray-100 dark:border-slate-700 bg-gray-50/50 dark:bg-slate-800/50">
        <span class="text-sm text-gray-500 dark:text-slate-400">
          第 {{ currentPage }} / {{ totalPages }} 页（每页 {{ PAGE_SIZE }} 条）
        </span>
        <div class="flex items-center gap-2">
          <button
            type="button"
            :disabled="currentPage <= 1"
            @click="goToPage(currentPage - 1)"
            class="flex items-center gap-1 px-3 py-1.5 text-sm rounded-lg bg-white dark:bg-slate-700 border border-gray-200 dark:border-slate-600 text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <ChevronLeft :size="16" />
            <span>上一页</span>
          </button>
          <select
            :value="currentPage"
            @change="goToPage(Number(($event.target as HTMLSelectElement).value))"
            class="px-2.5 py-1.5 text-sm rounded-lg bg-white dark:bg-slate-700 border border-gray-200 dark:border-slate-600 text-gray-700 dark:text-slate-200 outline-hidden"
          >
            <option v-for="p in totalPages" :key="p" :value="p">第 {{ p }} 页</option>
          </select>
          <button
            type="button"
            :disabled="currentPage >= totalPages"
            @click="goToPage(currentPage + 1)"
            class="flex items-center gap-1 px-3 py-1.5 text-sm rounded-lg bg-white dark:bg-slate-700 border border-gray-200 dark:border-slate-600 text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <span>下一页</span>
            <ChevronRight :size="16" />
          </button>
        </div>
      </div>
    </div>
  </div>

    <!-- Detail Modal -->
    <TransactionDetailModal
      :transaction="selectedTransaction"
      :is-open="!!selectedTransaction"
      :is-deleting="isDeletingTransaction"
      @close="handleCloseDetailModal"
      @delete="handleDeleteTransaction"
    />


</template>

