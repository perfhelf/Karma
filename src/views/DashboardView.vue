<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { TrendingUp, TrendingDown, Wallet, PieChart, ChevronDown } from 'lucide-vue-next'
import VChart from 'vue-echarts'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { BarChart, PieChart as EchartsPie } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent, DataZoomComponent } from 'echarts/components'
import { format } from 'date-fns'
import { isoWeekBucket } from '../lib/date'
import { useTheme } from '../composables/useTheme'
import {
  transactions,
  categories,
  calculateTotal,
  getExpenseByCategory,
  formatCurrency,
  transactionAmount,
  missingRateCurrencies,
} from '../stores/data'

// Register ECharts components
use([CanvasRenderer, BarChart, EchartsPie, GridComponent, TooltipComponent, LegendComponent, DataZoomComponent])

// Dark mode tracking for ECharts
const { theme } = useTheme()
const isDark = ref(typeof document !== 'undefined' && document.documentElement.classList.contains('dark'))
let themeObserver: MutationObserver | null = null

function syncDarkState() {
  if (typeof document !== 'undefined') {
    isDark.value = document.documentElement.classList.contains('dark')
  }
}

watch(theme, () => {
  // Defer slightly so useTheme's class toggle completes first
  queueMicrotask(syncDarkState)
})

onMounted(() => {
  syncDarkState()
  if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    themeObserver = new MutationObserver(syncDarkState)
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  }
})

onBeforeUnmount(() => {
  themeObserver?.disconnect()
  themeObserver = null
})

// Current selections
const selectedYear = ref(new Date().getFullYear())
const selectedPeriod = ref<'week' | 'month' | 'year'>('month')
const selectedType = ref<'all' | 'expense' | 'income'>('all')

// Available years (always includes current year & selectedYear, plus calendar & ISO week years from transactions)
const availableYears = computed(() => {
  const years = new Set<number>([new Date().getFullYear(), selectedYear.value])
  for (const t of transactions.value) {
    const date = new Date(t.transaction_date)
    if (Number.isNaN(date.getTime())) continue
    years.add(date.getFullYear())
    years.add(isoWeekBucket(date).year)
  }
  return Array.from(years).sort((a, b) => b - a)
})

const periods = [
  { value: 'week', label: '周线' },
  { value: 'month', label: '月线' },
  { value: 'year', label: '年线' },
] as const

// Strict ISO-8601 week helpers: Jan 4 is always in W01 of isoYear
function getIsoWeek1Monday(isoYear: number): Date {
  const jan4 = new Date(isoYear, 0, 4)
  const dayOfWeek = jan4.getDay() || 7 // Monday = 1 .. Sunday = 7
  return new Date(isoYear, 0, 4 - (dayOfWeek - 1))
}

function getIsoWeeksInYear(isoYear: number): number {
  const w1 = getIsoWeek1Monday(isoYear)
  const nextW1 = getIsoWeek1Monday(isoYear + 1)
  const diffDays = (
    Date.UTC(nextW1.getFullYear(), nextW1.getMonth(), nextW1.getDate()) -
    Date.UTC(w1.getFullYear(), w1.getMonth(), w1.getDate())
  ) / 86_400_000
  return Math.round(diffDays / 7)
}

// Calendar-year transactions (for month view)
const yearTransactions = computed(() => {
  return transactions.value.filter(t => {
    const date = new Date(t.transaction_date)
    return !Number.isNaN(date.getTime()) && date.getFullYear() === selectedYear.value
  })
})

// ISO-week-year transactions (for week view — never truncated by calendar year)
const isoYearTransactions = computed(() => {
  return transactions.value.filter(t => {
    const date = new Date(t.transaction_date)
    return !Number.isNaN(date.getTime()) && isoWeekBucket(date).year === selectedYear.value
  })
})

// Unified scope for summary cards, category pie chart, and category breakdown
const scopedTransactions = computed(() => {
  if (selectedPeriod.value === 'year') return transactions.value
  if (selectedPeriod.value === 'week') return isoYearTransactions.value
  return yearTransactions.value
})

// Preserve user's dataZoom window across non-structural updates (e.g. series filter / theme toggle)
let currentZoom = { start: 0, end: 100 }

watch([selectedPeriod, selectedYear], () => {
  currentZoom = { start: 0, end: 100 }
})

function handleDataZoom(event: any) {
  const payload = Array.isArray(event?.batch) && event.batch.length > 0 ? event.batch[0] : event
  if (typeof payload?.start === 'number' && typeof payload?.end === 'number') {
    currentZoom = { start: payload.start, end: payload.end }
  }
}

// Group transactions by period
const periodData = computed(() => {
  const txns = transactions.value

  if (selectedPeriod.value === 'year') {
    const currentYear = new Date().getFullYear()
    const txnYears = txns
      .map(t => new Date(t.transaction_date).getFullYear())
      .filter(y => Number.isFinite(y))
    const startYear = txnYears.length > 0 ? Math.min(2020, ...txnYears) : 2020
    const endYear = txnYears.length > 0 ? Math.max(currentYear, ...txnYears) : currentYear
    const years = Array.from({ length: endYear - startYear + 1 }, (_, i) => startYear + i)

    const expense = years.map(y =>
      calculateTotal(txns.filter(t => new Date(t.transaction_date).getFullYear() === y), 'expense')
    )
    const income = years.map(y =>
      calculateTotal(txns.filter(t => new Date(t.transaction_date).getFullYear() === y), 'income')
    )
    return { labels: years.map(String), expense, income, tooltips: undefined as string[] | undefined }
  }

  if (selectedPeriod.value === 'month') {
    const currentYearTxns = yearTransactions.value
    const months = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
    const expense = months.map((_, i) =>
      calculateTotal(currentYearTxns.filter(t => new Date(t.transaction_date).getMonth() === i), 'expense')
    )
    const income = months.map((_, i) =>
      calculateTotal(currentYearTxns.filter(t => new Date(t.transaction_date).getMonth() === i), 'income')
    )
    return { labels: months, expense, income, tooltips: undefined as string[] | undefined }
  }

  // Week line: Strict ISO-8601 weeks for selectedYear (52 or 53 weeks)
  const w1Monday = getIsoWeek1Monday(selectedYear.value)
  const weeksCount = getIsoWeeksInYear(selectedYear.value)
  const weekLabels: string[] = []
  const tooltips: string[] = []

  for (let w = 1; w <= weeksCount; w++) {
    const start = new Date(w1Monday.getFullYear(), w1Monday.getMonth(), w1Monday.getDate() + (w - 1) * 7)
    const end = new Date(w1Monday.getFullYear(), w1Monday.getMonth(), w1Monday.getDate() + (w - 1) * 7 + 6)
    weekLabels.push(`第${w}周`)
    tooltips.push(`${format(start, 'yyyy-MM-dd')} ~ ${format(end, 'yyyy-MM-dd')}`)
  }

  const weeklyExpense = new Array<number>(weeksCount).fill(0)
  const weeklyIncome = new Array<number>(weeksCount).fill(0)

  isoYearTransactions.value.forEach(t => {
    const { week } = isoWeekBucket(t.transaction_date)
    const idx = week - 1
    if (idx >= 0 && idx < weeksCount) {
      const amount = transactionAmount(t)
      if (!Number.isFinite(amount)) return
      if (t.type === 'expense') weeklyExpense[idx] = (weeklyExpense[idx] ?? 0) + amount
      else weeklyIncome[idx] = (weeklyIncome[idx] ?? 0) + amount
    }
  })

  return {
    labels: weekLabels,
    expense: weeklyExpense,
    income: weeklyIncome,
    tooltips,
  }
})

// Stats — always synchronized with current view scope (year / month / week)
const totalExpense = computed(() => calculateTotal(scopedTransactions.value, 'expense'))
const totalIncome = computed(() => calculateTotal(scopedTransactions.value, 'income'))
const balance = computed(() => {
  const diff = totalIncome.value - totalExpense.value
  return Math.abs(diff) < 1e-9 ? 0 : diff
})

// Subtitle label (no duplicated "财务概览")
const periodSubtitle = computed(() => {
  if (selectedPeriod.value === 'year') return '全部年份财务概览'
  if (selectedPeriod.value === 'week') return `${selectedYear.value}年（ISO周）财务概览`
  return `${selectedYear.value}年 财务概览`
})

// Bar chart options
const chartOptions = computed(() => {
  const data = periodData.value
  const dark = isDark.value
  const axisTextColor = dark ? '#94a3b8' : '#64748b'
  const axisLineColor = dark ? '#334155' : '#e2e8f0'
  const legendTextColor = dark ? '#cbd5e1' : '#64748b'
  const series = []

  if (selectedType.value === 'all' || selectedType.value === 'expense') {
    series.push({
      name: '支出',
      type: 'bar',
      data: data.expense,
      itemStyle: { color: '#ef4444', borderRadius: [2, 2, 0, 0] },
      barMaxWidth: 40,
    })
  }

  if (selectedType.value === 'all' || selectedType.value === 'income') {
    series.push({
      name: '收入',
      type: 'bar',
      data: data.income,
      itemStyle: { color: '#22c55e', borderRadius: [2, 2, 0, 0] },
      barMaxWidth: 40,
    })
  }

  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: dark ? '#1e293b' : '#ffffff',
      borderColor: dark ? '#334155' : '#e2e8f0',
      textStyle: { color: dark ? '#f1f5f9' : '#0f172a', fontSize: 13 },
      formatter: (params: unknown) => {
        const items = Array.isArray(params) ? params : params ? [params] : []
        if (!items.length) return ''
        const first = items[0] as { dataIndex?: number; axisValue?: string }
        const index = first.dataIndex ?? 0
        let title = String(first.axisValue ?? '')

        if (selectedPeriod.value === 'week' && data.tooltips && data.tooltips[index]) {
          title += `<br/><span style="color:#94a3b8;font-size:12px">${data.tooltips[index]}</span>`
        }

        let result = `<b>${title}</b><br/>`
        items.forEach((p: any) => {
          result += `${p.marker ?? ''} ${p.seriesName ?? ''}: ${formatCurrency(Number(p.value ?? 0))}<br/>`
        })
        return result
      },
    },
    legend: {
      data: selectedType.value === 'all' ? ['支出', '收入'] : [selectedType.value === 'expense' ? '支出' : '收入'],
      bottom: 0,
      textStyle: { color: legendTextColor },
    },
    grid: { left: '2%', right: '2%', bottom: '15%', top: '5%', containLabel: true },
    dataZoom: [
      {
        type: 'slider',
        show: true,
        xAxisIndex: [0],
        start: currentZoom.start,
        end: currentZoom.end,
        bottom: 35,
        height: 20,
        borderColor: 'transparent',
        backgroundColor: dark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(0, 0, 0, 0.05)',
        fillerColor: 'rgba(34, 197, 94, 0.25)',
        handleStyle: { color: '#22c55e' },
        textStyle: { color: axisTextColor },
      },
      {
        type: 'inside',
        xAxisIndex: [0],
        start: currentZoom.start,
        end: currentZoom.end,
      }
    ],
    xAxis: {
      type: 'category',
      data: data.labels,
      axisLabel: { color: axisTextColor, interval: 'auto' },
      axisLine: { lineStyle: { color: axisLineColor } },
    },
    yAxis: {
      type: 'value',
      axisLabel: {
        color: axisTextColor,
        formatter: (value: number) => Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(0)}k` : String(value),
      },
      splitLine: { lineStyle: { color: axisLineColor, type: 'dashed' } },
    },
    series,
  }
})

// Category data for pie chart — synced with scopedTransactions
const categoryStats = computed(() => {
  const expenseData = getExpenseByCategory(scopedTransactions.value)
  return Object.entries(expenseData).map(([name, value]) => {
    const cat = categories.value.find(c => c.name === name)
    return { name: `${cat?.icon || '📁'} ${name.replace(/[<>&"']/g, '')}`, value, icon: cat?.icon || '📁' }
  }).sort((a, b) => b.value - a.value)
})

const categoryChartOptions = computed(() => {
  const dark = isDark.value
  return {
    tooltip: {
      trigger: 'item',
      backgroundColor: dark ? '#1e293b' : '#ffffff',
      borderColor: dark ? '#334155' : '#e2e8f0',
      textStyle: { color: dark ? '#f1f5f9' : '#0f172a', fontSize: 13 },
      formatter: (item: any) => {
        if (!item) return ''
        return `${item.name ?? ''}: ${formatCurrency(Number(item.value ?? 0))} (${item.percent ?? 0}%)`
      },
    },
    series: [{
      type: 'pie',
      radius: ['40%', '70%'],
      avoidLabelOverlap: false,
      itemStyle: { borderRadius: 8, borderColor: dark ? '#1e293b' : '#ffffff', borderWidth: 2 },
      label: { show: true, formatter: '{b}\n{d}%', color: dark ? '#cbd5e1' : '#334155' },
      data: categoryStats.value.slice(0, 8),
    }],
  }
})
</script>

<template>
  <div class="space-y-6">
    <!-- Header with Period & Year Selector -->
    <div class="flex items-center justify-between flex-wrap gap-4">
      <div>
        <h1 class="text-3xl font-bold text-gray-900 dark:text-white">仪表盘</h1>
        <p class="text-gray-500 dark:text-slate-400 mt-1">{{ periodSubtitle }}</p>
      </div>
      
      <div class="flex items-center gap-3">
        <!-- Year Selector (Only for Week/Month) -->
        <div v-if="selectedPeriod !== 'year'" class="relative">
          <select
            v-model="selectedYear"
            class="px-4 py-2 bg-white dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl text-gray-700 dark:text-slate-300 appearance-none cursor-pointer pr-10 outline-hidden"
          >
            <option v-for="year in availableYears" :key="year" :value="year">{{ year }}年</option>
          </select>
          <ChevronDown :size="16" class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
        </div>
        
        <!-- Period Selector -->
        <div class="flex items-center gap-1 bg-gray-100 dark:bg-slate-700 p-1 rounded-xl">
          <button
            v-for="period in periods"
            :key="period.value"
            @click="selectedPeriod = period.value as any"
            :class="[
              'px-4 py-2 rounded-lg text-sm font-medium transition-all',
              selectedPeriod === period.value
                ? 'bg-white dark:bg-slate-600 text-primary-600 dark:text-primary-400 shadow-xs'
                : 'text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-300'
            ]"
          >
            {{ period.label }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="missingRateCurrencies.length" class="p-4 rounded-xl bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-300">部分账单缺少 {{ missingRateCurrencies.join(', ') }} 汇率，已从汇总中排除，避免错误换算。</div>

    <!-- Stats Cards -->
    <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
      <div class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-gray-100 dark:border-slate-700">
        <div class="flex items-center justify-between">
          <div>
            <p class="text-sm text-gray-500 dark:text-slate-400">总支出</p>
            <p class="text-2xl font-bold mt-1 text-red-500">{{ formatCurrency(totalExpense) }}</p>
          </div>
          <div class="p-3 rounded-xl bg-red-50 dark:bg-red-900/20 text-red-500">
            <TrendingDown :size="24" />
          </div>
        </div>
      </div>

      <div class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-gray-100 dark:border-slate-700">
        <div class="flex items-center justify-between">
          <div>
            <p class="text-sm text-gray-500 dark:text-slate-400">总收入</p>
            <p class="text-2xl font-bold mt-1 text-green-500">{{ formatCurrency(totalIncome) }}</p>
          </div>
          <div class="p-3 rounded-xl bg-green-50 dark:bg-green-900/20 text-green-500">
            <TrendingUp :size="24" />
          </div>
        </div>
      </div>

      <div class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-gray-100 dark:border-slate-700">
        <div class="flex items-center justify-between">
          <div>
            <p class="text-sm text-gray-500 dark:text-slate-400">结余</p>
            <p :class="['text-2xl font-bold mt-1', balance >= 0 ? 'text-primary-500' : 'text-red-500']">
              {{ formatCurrency(balance) }}
            </p>
          </div>
          <div class="p-3 rounded-xl bg-primary-50 dark:bg-primary-900/20 text-primary-500">
            <Wallet :size="24" />
          </div>
        </div>
      </div>
    </div>

    <!-- Chart Section -->
    <div class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-gray-100 dark:border-slate-700">
      <div class="flex items-center justify-between mb-4">
        <h2 class="text-xl font-semibold text-gray-900 dark:text-white">收支趋势</h2>
        
        <div class="flex items-center gap-1 bg-gray-100 dark:bg-slate-700 p-1 rounded-xl">
          <button
            @click="selectedType = 'all'"
            :class="['px-3 py-1.5 rounded-lg text-sm font-medium transition-all', selectedType === 'all' ? 'bg-white dark:bg-slate-600 text-gray-700 dark:text-white shadow-xs' : 'text-gray-500']"
          >全部</button>
          <button
            @click="selectedType = 'expense'"
            :class="['px-3 py-1.5 rounded-lg text-sm font-medium transition-all', selectedType === 'expense' ? 'bg-red-500 text-white shadow-xs' : 'text-gray-500']"
          >支出</button>
          <button
            @click="selectedType = 'income'"
            :class="['px-3 py-1.5 rounded-lg text-sm font-medium transition-all', selectedType === 'income' ? 'bg-green-500 text-white shadow-xs' : 'text-gray-500']"
          >收入</button>
        </div>
      </div>
      
      <v-chart :option="chartOptions" style="height: 350px" autoresize @datazoom="handleDataZoom" />
    </div>

    <!-- Category Section -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-gray-100 dark:border-slate-700">
        <div class="flex items-center gap-2 mb-4">
          <PieChart :size="20" class="text-gray-400" />
          <h2 class="text-xl font-semibold text-gray-900 dark:text-white">支出分类</h2>
        </div>
        <v-chart :option="categoryChartOptions" style="height: 280px" autoresize />
      </div>

      <div class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-gray-100 dark:border-slate-700">
        <h2 class="text-xl font-semibold text-gray-900 dark:text-white mb-4">分类明细</h2>
        <div class="space-y-3 max-h-72 overflow-y-auto pr-2 custom-scrollbar">
          <div
            v-for="cat in categoryStats.slice(0, 10)"
            :key="cat.name"
            class="flex items-center justify-between p-3 bg-gray-50 dark:bg-slate-700/50 rounded-xl"
          >
            <span class="font-medium text-gray-700 dark:text-slate-300">{{ cat.name }}</span>
            <span class="font-semibold text-red-500">{{ formatCurrency(cat.value) }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.custom-scrollbar::-webkit-scrollbar {
  width: 4px;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background: #cbd5e1;
  border-radius: 4px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}
</style>
