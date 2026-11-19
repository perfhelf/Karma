<script setup lang="ts">
import { ref, onMounted, computed, watch } from 'vue'
import { Save, RefreshCw, Trash2 } from 'lucide-vue-next'
import { supabase } from '../lib/supabase'
import { useRouter } from 'vue-router'
import {
  baseCurrency as storeBaseCurrency,
  currencies as supportedCurrencies,
  exchangeRates as liveExchangeRates,
  fetchInitialData,
  isDemoMode,
  resetStore
} from '../stores/data'
import { apiRequest } from '../lib/api'
import { clearKarmaSession, karmaSession, verifyKarmaSession } from '../lib/session'
import { toLocalDateKey } from '../lib/date'
import { exchangeRate as calcExchangeRate, rateAgeStatus } from '../lib/currency'

interface AdminUser {
  id: string
  email?: string | null
  created_at?: string
  last_sign_in_at?: string | null
}

const router = useRouter()
const isSaving = ref(false)
const isRefreshingRates = ref(false)
const isDeleting = ref(false)

// User settings
const settings = ref({
  baseCurrency: storeBaseCurrency.value || 'CNY',
})

// Supported currencies and live rates
const currencies = supportedCurrencies
const displayBaseCurrency = computed(() => storeBaseCurrency.value || settings.value.baseCurrency || 'CNY')
const latestRateUpdate = computed(() => liveExchangeRates.value.map(rate => rate.updated_at).filter((value): value is string => !!value).sort().pop())

const rateHealth = computed(() => {
  const age = rateAgeStatus(latestRateUpdate.value)
  if (age === 'unavailable') return { label: '未初始化', className: 'text-red-500' }
  const hours = (Date.now() - new Date(latestRateUpdate.value!).getTime()) / 3_600_000
  if (hours > 96) return { label: '汇率严重陈旧，请检查定时任务', className: 'text-red-500' }
  const weekend = ['Sat', 'Sun'].includes(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short' }).format(new Date()))
  if (weekend) return { label: '周末休市，沿用最后有效值', className: 'text-amber-500' }
  if (age === 'stale') return { label: '汇率已陈旧，请检查定时任务', className: 'text-red-500' }
  if (age === 'delayed') return { label: '更新略有延迟', className: 'text-amber-500' }
  return { label: '汇率正常', className: 'text-green-500' }
})

const exchangeRates = computed(() => {
  const target = displayBaseCurrency.value
  return liveExchangeRates.value.map(rate => {
    let crossRate: number | null = null
    try {
      crossRate = calcExchangeRate(rate.currency_code, target, liveExchangeRates.value)
    } catch {
      if (target === 'CNY' && Number.isFinite(Number(rate.rate_to_cny)) && Number(rate.rate_to_cny) > 0) {
        crossRate = Number(rate.rate_to_cny)
      }
    }
    const timestamp = rate.market_timestamp || rate.updated_at
    const age = rateAgeStatus(timestamp)
    const isSeverelyStale = !rate.market_timestamp || Date.now() - new Date(rate.market_timestamp).getTime() > 96 * 3_600_000
    return {
      code: rate.currency_code,
      rate: crossRate,
      updated: rate.market_timestamp ? new Date(rate.market_timestamp).toLocaleString('zh-CN') : (rate.updated_at ? new Date(rate.updated_at).toLocaleString('zh-CN') : '未更新'),
      source: rate.source || 'unknown',
      ageStatus: age,
      stale: isSeverelyStale || age === 'stale' || age === 'unavailable',
    }
  })
})

async function refreshRates() {
  if (isDemoMode.value) {
    alert('访客试用模式下仅展示示例汇率，不请求后端刷新')
    return
  }
  if (isRefreshingRates.value) return
  isRefreshingRates.value = true
  try {
    await fetchInitialData(true)
  } catch (e: any) {
    console.error('Refresh rates error:', e)
    alert('刷新汇率失败: ' + (e?.message || '请稍后重试'))
  } finally {
    isRefreshingRates.value = false
  }
}

async function saveSettings() {
  if (isSaving.value) return
  if (isDemoMode.value) {
    storeBaseCurrency.value = settings.value.baseCurrency
    alert('访客试用模式下仅本地生效，无法保存至服务器')
    return
  }
  isSaving.value = true
  try {
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user?.id) {
      throw new Error('登录状态已失效，请重新登录')
    }

    const { error } = await supabase.from('user_settings').upsert({
      user_id: user.id,
      base_currency: settings.value.baseCurrency,
      updated_at: new Date().toISOString()
    })

    if (error) throw error
    storeBaseCurrency.value = settings.value.baseCurrency
    alert('设置已保存')
  } catch (e: any) {
    console.error('Save error:', e)
    alert('保存失败: ' + (e?.message || '请重试'))
  } finally {
    isSaving.value = false
  }
}

// ----------------------------------------
// CLEANING ALGORITHM (Data Decoupling)
// ----------------------------------------
async function handleDeleteAllData() {
  if (isDeleting.value) return
  if (isDemoMode.value) {
    alert('访客试用模式下无法执行真实账号注销与云端清理')
    return
  }

  const wasAdmin = isAdmin.value
  const confirmText = wasAdmin
    ? '⚠️ 此操作将永久清空您在 Karma 中的所有账单、附件、分类、账本和设置，但会保留管理员身份与登录状态（共享 Supabase 账号不会被删除）。\n\n确定继续吗？'
    : '⚠️ 此操作将永久删除您在 Karma 中的所有账单、附件、分类、账本和设置，并移除 Karma 授权后退出登录（共享 Supabase 账号不会被删除）。\n\n确定继续吗？'
  if (!confirm(confirmText)) return

  isDeleting.value = true
  try {
    const action = wasAdmin ? 'reset' : 'account'
    const result = await apiRequest<{ storageCleanupPending?: boolean }>('/api/cleanup', {
      method: 'POST',
      body: JSON.stringify({ action })
    })
    resetStore()
    if (result.storageCleanupPending) {
      alert('Karma 数据已删除，少量附件将由后台清理任务回收')
    } else {
      alert('Karma 数据和附件已清理完成')
    }
    if (!wasAdmin) {
      clearKarmaSession()
      await supabase.auth.signOut({ scope: 'local' })
      router.push('/login')
    } else {
      await verifyKarmaSession({ force: true })
      await fetchInitialData(true)
    }
  } catch (e: any) {
    console.error('Cleaning failed:', e)
    alert('清理失败，数据库未确认完成：' + (e?.message || '请稍后重试'))
  } finally {
    isDeleting.value = false
  }
}

// ----------------------------------------
// ADMIN AUTHORIZATION LOGIC
// ----------------------------------------
const isAdmin = computed(() => !isDemoMode.value && (karmaSession.value?.isAdmin ?? false))
const users = ref<AdminUser[]>([])
const authorizedUsersMap = ref<Map<string, string | null>>(new Map())
const loadingUsers = ref(false)
const searchQuery = ref('')

const authModalUser = ref<AdminUser | null>(null)
const authModalMode = ref<'new' | 'renew'>('new')
const authType = ref<'permanent' | 'timed'>('permanent')
const authExpiryDate = ref('')
const isAuthorizing = ref(false)
const revokingIds = ref<Set<string>>(new Set())

const minExpiryDate = computed(() => {
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  return toLocalDateKey(tomorrow)
})

function isAdminUserRecord(u: AdminUser): boolean {
  const sessionUser = karmaSession.value?.user
  if (karmaSession.value?.isAdmin && sessionUser?.id && u.id === sessionUser.id) {
    return true
  }
  const email = (u.email || '').trim().toLowerCase()
  if (karmaSession.value?.isAdmin && sessionUser?.email && email === sessionUser.email.trim().toLowerCase()) {
    return true
  }
  return email === 'perfhelf@gmail.com'
}

const authorizedUsers = computed(() => {
  return users.value.filter(u => authorizedUsersMap.value.has(u.id))
})

const unactionedUsers = computed(() => {
  return users.value.filter(u => !authorizedUsersMap.value.has(u.id) && !isAdminUserRecord(u))
})

const filteredUsers = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  if (!query) return unactionedUsers.value
  return unactionedUsers.value.filter(u =>
    (u.email?.toLowerCase() || '').includes(query) ||
    u.id.toLowerCase().includes(query)
  )
})

function getExpiryInfo(userId: string) {
  const expiresAt = authorizedUsersMap.value.get(userId)
  if (expiresAt === null || expiresAt === undefined) return { isPermanent: true, isExpired: false, daysLeft: Infinity }
  const expiry = new Date(expiresAt)
  if (Number.isNaN(expiry.getTime())) return { isPermanent: false, isExpired: true, daysLeft: 0 }
  const now = new Date()
  const daysLeft = Math.ceil((expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
  return { isPermanent: false, isExpired: daysLeft <= 0, daysLeft: Math.max(0, daysLeft) }
}

function setQuickExpiry(days: number) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  authExpiryDate.value = toLocalDateKey(date)
}

function openAuthModal(user: AdminUser, mode: 'new' | 'renew') {
  authModalUser.value = user
  authModalMode.value = mode
  authType.value = 'permanent'
  authExpiryDate.value = ''
}

function closeAuthModal() {
  if (isAuthorizing.value) return
  authModalUser.value = null
}

async function confirmAuthorization() {
  if (!authModalUser.value || isAuthorizing.value) return
  isAuthorizing.value = true

  try {
    let expiresAt: string | null = null
    if (authType.value === 'timed') {
      if (!authExpiryDate.value) {
        throw new Error('请选择授权到期日期')
      }
      const parsedDate = new Date(`${authExpiryDate.value}T23:59:59`)
      if (Number.isNaN(parsedDate.getTime())) {
        throw new Error('到期日期格式无效')
      }
      expiresAt = parsedDate.toISOString()
    }

    // Migration 07 permits only administrator identities to manage this table.
    if (authModalMode.value === 'new') {
      const { error } = await supabase.from('karma_authorized_users').insert({ user_id: authModalUser.value.id, expires_at: expiresAt })
      if (error) throw error
    } else {
      const { error } = await supabase.from('karma_authorized_users').update({ expires_at: expiresAt }).eq('user_id', authModalUser.value.id)
      if (error) throw error
    }

    authorizedUsersMap.value.set(authModalUser.value.id, expiresAt)
    authorizedUsersMap.value = new Map(authorizedUsersMap.value)

    const mode = authModalMode.value
    authModalUser.value = null
    alert(mode === 'new' ? '授权成功' : '续期成功')
  } catch (e: any) {
    alert('操作失败: ' + (e?.message || '请重试'))
  } finally {
    isAuthorizing.value = false
  }
}

async function revokeAuthorization(user: AdminUser) {
  if (revokingIds.value.has(user.id)) return
  const label = user.email || user.id
  if (!confirm(`⚠️ 严正警告：取消授权 ${label}？\n\n这将触发清洁算法，清除其所有 Karma 数据！`)) return

  revokingIds.value.add(user.id)
  try {
    const data = await apiRequest<{ storageCleanupPending?: boolean }>('/api/admin-users', {
      method: 'PATCH',
      body: JSON.stringify({ userId: user.id, action: 'revoke' })
    })

    authorizedUsersMap.value.delete(user.id)
    authorizedUsersMap.value = new Map(authorizedUsersMap.value)
    if (data.storageCleanupPending) {
      alert('已取消授权并清空数据库记录，少量附件将由后台清理任务回收')
    } else {
      alert('已取消授权并完成数据与附件清理')
    }
  } catch (e: any) {
    alert('失败: ' + (e?.message || '请重试'))
  } finally {
    revokingIds.value.delete(user.id)
  }
}

async function loadUsers() {
  if (!isAdmin.value || loadingUsers.value) return
  loadingUsers.value = true
  // 刷新前清空旧 Map，避免已撤销或删除的用户残留在界面中
  authorizedUsersMap.value = new Map()
  try {
    const data = await apiRequest<{ users?: AdminUser[] }>('/api/admin-users')
    users.value = Array.isArray(data.users) ? data.users : []

    // 循环分页拉取 karma_authorized_users，防止超过 1000 条被静默截断
    const nextMap = new Map<string, string | null>()
    const pageSize = 1000
    for (let offset = 0; ; offset += pageSize) {
      const { data: authData, error: authError } = await supabase
        .from('karma_authorized_users')
        .select('user_id, expires_at')
        .order('user_id', { ascending: true })
        .range(offset, offset + pageSize - 1)
      if (authError) throw authError
      const rows = authData || []
      rows.forEach((r: { user_id: string; expires_at: string | null }) => {
        nextMap.set(r.user_id, r.expires_at)
      })
      if (rows.length < pageSize) break
    }
    authorizedUsersMap.value = nextMap
  } catch (e: any) {
    console.error('Admin Load Failed', e)
    alert('授权中心加载失败: ' + (e?.message || '请稍后重试'))
  } finally {
    loadingUsers.value = false
  }
}

watch(isAdmin, (admin) => {
  if (admin) {
    void loadUsers()
  }
}, { immediate: true })

onMounted(async () => {
  if (isDemoMode.value) {
    settings.value.baseCurrency = storeBaseCurrency.value || 'CNY'
    return
  }

  try {
    const { data: { user } } = await supabase.auth.getUser()
    if (user) {
      const { data, error } = await supabase.from('user_settings').select('base_currency').eq('user_id', user.id).maybeSingle()
      if (error) {
        console.warn('Failed to load user_settings:', error)
      } else if (data?.base_currency) {
        settings.value.baseCurrency = data.base_currency
        storeBaseCurrency.value = data.base_currency
      }
    }
  } catch (e) {
    console.warn('Settings mount load warning:', e)
  }
})
</script>

<template>
  <div class="max-w-4xl space-y-6">
    <!-- Header -->
    <div>
      <h1 class="text-3xl font-bold text-gray-900 dark:text-white">设置</h1>
      <p class="text-gray-500 dark:text-slate-400 mt-1">配置账户和系统偏好</p>
    </div>

    <!-- Demo Mode Banner -->
    <div v-if="isDemoMode" class="p-4 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 text-amber-800 dark:text-amber-200 text-sm">
      当前处于访客试用模式，设置变更仅在本地临时生效，不会同步到云端服务器。
    </div>

    <!-- Currency Settings -->
    <div class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-gray-100 dark:border-slate-700">
      <h2 class="text-xl font-semibold text-gray-900 dark:text-white mb-4">货币设置</h2>

      <div class="space-y-4">
        <div>
          <label class="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-2">默认结算币种</label>
          <select
            v-model="settings.baseCurrency"
            class="w-full max-w-xs px-4 py-3 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-hidden text-gray-900 dark:text-white"
          >
            <option v-for="c in currencies" :key="c.code" :value="c.code" :disabled="c.code !== settings.baseCurrency && !exchangeRates.some(rate => rate.code === c.code)">{{ c.name }} ({{ c.code }})</option>
          </select>
          <p class="text-sm text-gray-500 dark:text-slate-400 mt-2">所有账单将自动换算为此币种进行统计</p>
        </div>
      </div>

      <button
        type="button"
        @click="saveSettings"
        :disabled="isSaving"
        class="flex items-center gap-2 mt-6 px-6 py-3 bg-primary-500 text-white rounded-xl hover:bg-primary-600 disabled:bg-gray-400 transition-all"
      >
        <Save :size="18" />
        <span>{{ isSaving ? '保存中...' : '保存设置' }}</span>
      </button>
    </div>

    <!-- Exchange Rates -->
    <div class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-gray-100 dark:border-slate-700">
      <div class="flex items-center justify-between flex-wrap gap-3 mb-4">
        <div>
          <h2 class="text-xl font-semibold text-gray-900 dark:text-white">汇率参考（对 {{ displayBaseCurrency }}）</h2>
          <p class="text-sm text-gray-500 dark:text-slate-400 mt-1">Yahoo Finance 延迟行情；工作日每 12 小时更新，周末跳过</p>
          <p class="text-xs mt-1" :class="rateHealth.className">{{ rateHealth.label }}</p>
        </div>
        <button
          type="button"
          @click="refreshRates"
          :disabled="isRefreshingRates"
          class="flex items-center gap-2 px-4 py-2 text-gray-600 dark:text-slate-400 hover:text-primary-500 disabled:opacity-50 transition-colors"
        >
          <RefreshCw :size="18" :class="{ 'animate-spin': isRefreshingRates }" />
          <span>{{ isRefreshingRates ? '刷新中...' : (latestRateUpdate ? `最后更新 ${new Date(latestRateUpdate).toLocaleString('zh-CN')}` : '等待首次更新') }}</span>
        </button>
      </div>

      <div class="overflow-hidden rounded-xl border border-gray-200 dark:border-slate-600">
        <table class="w-full">
          <thead class="bg-gray-50 dark:bg-slate-700">
            <tr>
              <th class="px-6 py-3 text-left text-sm font-medium text-gray-500 dark:text-slate-400">币种</th>
              <th class="px-6 py-3 text-right text-sm font-medium text-gray-500 dark:text-slate-400">对 {{ displayBaseCurrency }} 汇率</th>
              <th class="px-6 py-3 text-right text-sm font-medium text-gray-500 dark:text-slate-400">更新时间</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200 dark:divide-slate-600">
            <tr v-for="rate in exchangeRates" :key="rate.code" class="hover:bg-gray-50 dark:hover:bg-slate-700/50">
              <td class="px-6 py-4 text-gray-900 dark:text-white font-medium">{{ rate.code }}</td>
              <td class="px-6 py-4 text-right text-gray-700 dark:text-slate-300">
                {{ rate.rate !== null && Number.isFinite(rate.rate) ? rate.rate.toFixed(4) : '汇率缺失' }}
              </td>
              <td class="px-6 py-4 text-right text-gray-500 dark:text-slate-400">
                {{ rate.updated }}
                <span v-if="rate.stale" class="block text-xs text-red-500">陈旧</span>
                <span v-else-if="rate.ageStatus === 'delayed'" class="block text-xs text-amber-500">略有延迟</span>
                <span class="block text-xs text-gray-400">{{ rate.source }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Danger Zone (Cleaning Algorithm) -->
    <div class="bg-red-50 dark:bg-red-900/10 rounded-2xl p-6 shadow-xs border border-red-100 dark:border-red-900/30">
      <h2 class="text-xl font-semibold text-red-600 dark:text-red-400 mb-4">危险区域</h2>
      <p v-if="isAdmin" class="text-sm text-red-600/80 dark:text-red-400/80 mb-6">
        执行"清空 Karma 数据"将触发<b>清洁算法</b>：系统会递归删除您在 Karma 中的所有账本、分类、账单、设置以及<b>R2 存储中的所有附件</b>，但会保留管理员身份与当前登录状态（共享 Supabase 账号不会被删除）。此操作不可恢复。
      </p>
      <p v-else class="text-sm text-red-600/80 dark:text-red-400/80 mb-6">
        执行"彻底注销"将触发<b>清洁算法</b>：系统会递归删除您在 Karma 中的所有账本、分类、账单、设置以及<b>R2 存储中的所有附件</b>，并移除 Karma 授权后退出登录（共享 Supabase 账号不会被删除）。此操作不可恢复。
      </p>

      <button
        type="button"
        @click="handleDeleteAllData"
        :disabled="isDeleting"
        class="flex items-center gap-2 px-6 py-3 bg-white dark:bg-slate-800 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 rounded-xl hover:bg-red-600 hover:text-white hover:border-transparent disabled:opacity-50 transition-all shadow-xs"
      >
        <Trash2 :size="18" />
        <span>{{ isDeleting ? '正在清洁数据...' : (isAdmin ? '清空所有 Karma 数据' : '彻底注销并清空数据') }}</span>
      </button>
    </div>

    <!-- ADMIN ZONE -->
    <div v-if="isAdmin" class="bg-gray-900 text-white rounded-2xl p-6 shadow-lg border border-gray-700 mt-12">
            <div class="flex items-center justify-between mb-6">
                <h2 class="text-xl font-bold text-green-400 flex items-center gap-2">
                    🛡️ 授权中心 (Matrix Auth)
                </h2>
                <div class="flex items-center gap-3">
                     <button
                        type="button"
                        @click="loadUsers"
                        :disabled="loadingUsers"
                        class="px-3 py-1 text-xs bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-md transition-colors disabled:opacity-50 flex items-center gap-2 border border-gray-700"
                    >
                        <RefreshCw class="w-3 h-3" :class="{ 'animate-spin': loadingUsers }" />
                        刷新列表
                    </button>
                    <div class="text-xs bg-red-600 text-white px-2 py-1 rounded font-bold">ADMIN</div>
                </div>
            </div>

        <!-- Authorized Users -->
        <div class="mb-8">
            <h3 class="text-gray-400 text-sm font-bold uppercase mb-4 tracking-wider">✅ 已授权用户 ({{ authorizedUsers.length }})</h3>
            <div class="space-y-3">
                <div v-if="authorizedUsers.length === 0" class="p-4 text-center text-gray-500 bg-gray-800 rounded-xl">暂无授权用户</div>
                <div v-for="user in authorizedUsers" :key="user.id" class="flex justify-between items-center bg-gray-800 p-4 rounded-xl border border-gray-700">
                    <div>
                        <div class="font-mono text-green-300">{{ user.email || '(无邮箱)' }}</div>
                        <div class="text-xs text-gray-500 mt-1 flex gap-2">
                             <span>ID: {{ user.id.slice(0, 8) }}...</span>
                             <span v-if="getExpiryInfo(user.id).isPermanent" class="text-blue-400">永久授权</span>
                             <span v-else-if="getExpiryInfo(user.id).isExpired" class="text-red-400">已过期</span>
                             <span v-else class="text-yellow-400">剩余 {{ getExpiryInfo(user.id).daysLeft }} 天</span>
                        </div>
                    </div>
                    <div class="flex gap-2">
                        <button type="button" class="px-3 py-1 text-xs border border-green-500 text-green-500 rounded hover:bg-green-500/10" @click="openAuthModal(user, 'renew')">续期</button>
                        <button
                          type="button"
                          :disabled="revokingIds.has(user.id)"
                          class="px-3 py-1 text-xs border border-red-500 text-red-500 rounded hover:bg-red-500/10 disabled:opacity-50"
                          @click="revokeAuthorization(user)"
                        >{{ revokingIds.has(user.id) ? '处理中...' : '取消' }}</button>
                    </div>
                </div>
            </div>
        </div>

        <!-- All Users -->
        <div>
            <h3 class="text-gray-400 text-sm font-bold uppercase mb-4 tracking-wider">用户列表 ({{ unactionedUsers.length }} 待授权)</h3>
             <input v-model="searchQuery" type="text" placeholder="🔍 搜索邮箱..." class="w-full bg-gray-800 border-none rounded-lg px-4 py-3 text-white mb-4 focus:ring-2 focus:ring-green-500 outline-hidden" />

             <div class="space-y-2 max-h-96 overflow-y-auto pr-2">
                <div v-if="loadingUsers" class="text-center py-4 text-gray-500">加载中...</div>
                <div v-for="user in filteredUsers" :key="user.id" class="flex justify-between items-center bg-gray-800/50 p-3 rounded-lg hover:bg-gray-800 transition-colors">
                     <div class="text-sm text-gray-300 font-mono">{{ user.email || '(无邮箱)' }}</div>
                     <button type="button" class="px-3 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-500" @click="openAuthModal(user, 'new')">授权</button>
                </div>
             </div>
        </div>
    </div>


    <!-- Auth Modal -->
    <div v-if="authModalUser" class="fixed inset-0 bg-black/80 flex items-center justify-center z-50 backdrop-blur-sm" @click.self="closeAuthModal">
      <div class="bg-gray-900 border border-green-500/30 p-8 rounded-2xl w-full max-w-sm shadow-2xl">
        <h3 class="text-xl text-green-400 font-bold mb-6">{{ authModalMode === 'new' ? '授权用户' : '续期授权' }}</h3>
        <p class="text-gray-300 font-mono mb-6 border-b border-gray-800 pb-4">{{ authModalUser.email || authModalUser.id }}</p>

        <div class="space-y-4 mb-8">
          <label class="flex items-center gap-3 text-gray-300 cursor-pointer">
            <input type="radio" v-model="authType" value="permanent" :disabled="isAuthorizing" class="accent-green-500 w-5 h-5" />
            永久授权
          </label>
          <label class="flex items-center gap-3 text-gray-300 cursor-pointer">
            <input type="radio" v-model="authType" value="timed" :disabled="isAuthorizing" class="accent-green-500 w-5 h-5" />
            限时授权
          </label>
        </div>

        <div v-if="authType === 'timed'" class="mb-8 space-y-3">
          <input type="date" v-model="authExpiryDate" :min="minExpiryDate" :disabled="isAuthorizing" class="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-2 text-white outline-hidden focus:border-green-500" />
          <div class="flex gap-2">
            <button type="button" :disabled="isAuthorizing" class="flex-1 bg-gray-800 text-xs py-2 rounded text-gray-400 hover:text-white disabled:opacity-50" @click="setQuickExpiry(30)">+30天</button>
            <button type="button" :disabled="isAuthorizing" class="flex-1 bg-gray-800 text-xs py-2 rounded text-gray-400 hover:text-white disabled:opacity-50" @click="setQuickExpiry(180)">+180天</button>
            <button type="button" :disabled="isAuthorizing" class="flex-1 bg-gray-800 text-xs py-2 rounded text-gray-400 hover:text-white disabled:opacity-50" @click="setQuickExpiry(365)">+1年</button>
          </div>
        </div>

        <div class="flex gap-3">
          <button type="button" :disabled="isAuthorizing" class="flex-1 py-3 border border-gray-600 text-gray-400 rounded-xl hover:bg-gray-800 disabled:opacity-50" @click="closeAuthModal">取消</button>
          <button type="button" class="flex-1 py-3 bg-green-600 text-white rounded-xl hover:bg-green-500 font-bold disabled:opacity-50" @click="confirmAuthorization" :disabled="isAuthorizing || (authType === 'timed' && !authExpiryDate)">
            {{ isAuthorizing ? '处理中...' : '确认' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
