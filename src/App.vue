<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { Menu, AlertTriangle, RefreshCw, X } from 'lucide-vue-next'
import Sidebar from './components/Sidebar.vue'
import { fetchInitialData, isDemoMode, resetStore } from './stores/data'
import { supabase } from './lib/supabase'
import { useTheme } from './composables/useTheme'
import {
  clearSessionWarning,
  isAuthorizationError,
  sessionWarning,
  setSessionWarning,
  verifyKarmaSession,
} from './lib/session'

const router = useRouter()
const route = useRoute()
const isReady = ref(false)
const isMobileMenuOpen = ref(false)
const initError = ref<string | null>(null)
const isRetryingInit = ref(false)
const isRetryingSession = ref(false)

const showAppChrome = computed(() => route.name !== 'Login' && Boolean(route.meta.requiresAuth))

let authSubscription: { unsubscribe: () => void } | null = null

// Init theme (module-level singleton)
useTheme()

async function initializeApp() {
  initError.value = null
  try {
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    const sessionPromise = supabase.auth.getSession()
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('会话初始化超时，请检查网络后重试')), 8000)
    })

    let sessionResult: Awaited<ReturnType<typeof supabase.auth.getSession>>
    try {
      sessionResult = await Promise.race([sessionPromise, timeoutPromise])
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId)
    }

    const session = sessionResult.data.session

    if (session) {
      if (isDemoMode.value) {
        isDemoMode.value = false
      }
      try {
        await verifyKarmaSession()
        await fetchInitialData()
      } catch (err) {
        if (isAuthorizationError(err)) {
          resetStore()
          await supabase.auth.signOut({ scope: 'local' })
          if (route.name !== 'Login') await router.replace('/login')
          return
        }
        initError.value = err instanceof Error ? err.message : '初始化数据失败，请稍后重试'
        return
      }
    } else if (route.meta.requiresAuth && !isDemoMode.value) {
      await router.replace('/login')
    }
  } catch (e) {
    console.warn('Initialization error:', e)
    if (route.name !== 'Login' && !isDemoMode.value) {
      initError.value = e instanceof Error ? e.message : '启动失败，请检查网络连接后重试'
    }
  } finally {
    isReady.value = true
  }
}

async function retryInit() {
  isRetryingInit.value = true
  try {
    await initializeApp()
  } finally {
    isRetryingInit.value = false
  }
}

async function handleBackToLogin() {
  resetStore()
  initError.value = null
  try {
    await supabase.auth.signOut({ scope: 'local' })
  } finally {
    await router.replace('/login')
  }
}

async function retrySessionCheck() {
  isRetryingSession.value = true
  try {
    await verifyKarmaSession({ force: true })
    clearSessionWarning()
  } catch (err) {
    if (isAuthorizationError(err)) {
      resetStore()
      await supabase.auth.signOut({ scope: 'local' })
      if (route.name !== 'Login') await router.replace('/login')
    } else {
      setSessionWarning('网络或授权验证服务仍不可用，已保留当前会话，请稍后再试。')
    }
  } finally {
    isRetryingSession.value = false
  }
}

onMounted(async () => {
  const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      resetStore()
      initError.value = null
      if (route.name !== 'Login') {
        void router.push('/login')
      }
    } else if (event === 'SIGNED_IN') {
      // LoginView manages its own verify -> profile upsert -> fetchInitialData(true) -> redirect flow
      if (route.name === 'Login') return
      isDemoMode.value = false
      void verifyKarmaSession().then(async () => {
        initError.value = null
        await fetchInitialData()
      }).catch(async (err) => {
        if (isAuthorizationError(err)) {
          resetStore()
          await supabase.auth.signOut({ scope: 'local' })
          if (route.name !== 'Login') {
            await router.push('/login')
          }
        } else {
          console.warn('Transient error on SIGNED_IN:', err)
          setSessionWarning('网络或授权验证服务暂时不可用，已保留当前会话，请稍后重试。')
        }
      })
    } else if (event === 'TOKEN_REFRESHED') {
      void verifyKarmaSession({ force: true }).then(() => {
        clearSessionWarning()
      }).catch(async (err) => {
        if (isAuthorizationError(err)) {
          resetStore()
          await supabase.auth.signOut({ scope: 'local' })
          if (route.name !== 'Login') {
            await router.push('/login')
          }
        } else {
          console.warn('Transient error on TOKEN_REFRESHED:', err)
          setSessionWarning('令牌刷新后授权校验暂时不可用，已保留当前会话，请稍后重试。')
        }
      })
    }
  })
  authSubscription = subscription

  await initializeApp()
})

onUnmounted(() => {
  authSubscription?.unsubscribe()
  authSubscription = null
})
</script>

<template>
  <!-- Loading Spinner -->
  <div v-if="!isReady" class="flex h-[100dvh] items-center justify-center bg-gray-50 dark:bg-slate-900">
    <div class="text-center">
      <img src="/logo.svg" alt="Logo" class="w-16 h-16 animate-bounce mx-auto mb-4" />
      <p class="text-gray-500 dark:text-slate-400 font-medium">正在启动 鲲侯·Karma...</p>
    </div>
  </div>

  <!-- Initialization Error Screen (Never drop into empty shell page) -->
  <div
    v-else-if="initError && route.name !== 'Login' && !isDemoMode"
    class="flex h-[100dvh] items-center justify-center bg-gray-50 dark:bg-slate-900 px-4"
  >
    <div class="w-full max-w-md bg-white dark:bg-slate-800 rounded-2xl p-8 shadow-lg border border-gray-100 dark:border-slate-700 text-center space-y-5">
      <div class="w-14 h-14 mx-auto rounded-full bg-amber-50 dark:bg-amber-900/30 text-amber-500 flex items-center justify-center">
        <AlertTriangle :size="28" />
      </div>
      <div>
        <h2 class="text-xl font-bold text-gray-900 dark:text-white">初始化加载失败</h2>
        <p class="text-sm text-gray-500 dark:text-slate-400 mt-2 break-words">{{ initError }}</p>
      </div>
      <div class="flex flex-col sm:flex-row gap-3 pt-2">
        <button
          @click="retryInit"
          :disabled="isRetryingInit"
          class="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 bg-primary-600 hover:bg-primary-700 disabled:bg-gray-400 text-white rounded-xl font-medium transition-all"
        >
          <RefreshCw :size="16" :class="{ 'animate-spin': isRetryingInit }" />
          <span>{{ isRetryingInit ? '重试中...' : '重试' }}</span>
        </button>
        <button
          @click="handleBackToLogin"
          :disabled="isRetryingInit"
          class="flex-1 px-4 py-3 bg-gray-100 dark:bg-slate-700 hover:bg-gray-200 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 rounded-xl font-medium transition-all"
        >
          返回登录
        </button>
      </div>
    </div>
  </div>

  <!-- Main App -->
  <div v-else class="flex h-[100dvh] bg-gray-50 dark:bg-slate-900 font-sans text-slate-800 dark:text-slate-200">
    <!-- Mobile Sidebar Overlay -->
    <div 
      v-if="isMobileMenuOpen && showAppChrome" 
      class="fixed inset-0 bg-black/50 z-40 lg:hidden"
      @click="isMobileMenuOpen = false"
    ></div>

    <!-- Sidebar (Hidden on Login / non-auth routes) -->
    <Sidebar 
      v-if="showAppChrome" 
      :is-mobile-open="isMobileMenuOpen"
      @close="isMobileMenuOpen = false"
    />

    <!-- Main Content -->
    <main class="flex-1 flex flex-col h-full min-h-0 overflow-hidden transition-all duration-300">
      <!-- Mobile Header -->
      <div v-if="showAppChrome" class="lg:hidden p-4 bg-white dark:bg-slate-800 border-b border-gray-200 dark:border-slate-700 flex items-center justify-between flex-shrink-0">
        <div class="flex items-center gap-2">
           <img src="/logo.svg" alt="Logo" class="w-8 h-8" />
           <h1 class="text-xl font-bold text-primary-600 dark:text-primary-400">鲲侯·Karma</h1>
        </div>
        <button @click="isMobileMenuOpen = true" class="p-2 text-gray-600 dark:text-slate-300">
          <Menu :size="24" />
        </button>
      </div>

      <!-- Transient Session Warning Banner -->
      <div
        v-if="sessionWarning && showAppChrome"
        class="px-4 py-2.5 bg-amber-50 dark:bg-amber-900/30 border-b border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-sm flex items-center justify-between gap-3 flex-shrink-0"
      >
        <div class="flex items-center gap-2 min-w-0">
          <AlertTriangle :size="16" class="shrink-0" />
          <span class="truncate">{{ sessionWarning }}</span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button
            @click="retrySessionCheck"
            :disabled="isRetryingSession"
            class="px-2.5 py-1 text-xs font-medium bg-amber-100 dark:bg-amber-800/60 hover:bg-amber-200 dark:hover:bg-amber-800 rounded-lg transition-colors disabled:opacity-50"
          >
            {{ isRetryingSession ? '验证中...' : '重试' }}
          </button>
          <button
            @click="clearSessionWarning"
            class="p-1 hover:bg-amber-100 dark:hover:bg-amber-800/60 rounded-lg transition-colors"
            title="关闭提示"
          >
            <X :size="14" />
          </button>
        </div>
      </div>

      <!-- Page Content -->
      <div :class="['flex-1 overflow-auto', route.name === 'Login' ? 'flex items-center justify-center' : 'p-4 lg:p-8']">
        <div :class="route.name !== 'Login' ? 'container mx-auto max-w-7xl' : 'w-full h-full'">
          <router-view v-slot="{ Component }">
            <component :is="Component" />
          </router-view>
        </div>
      </div>
    </main>
  </div>
</template>

<style>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* Global scrollbar styling */
::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
::-webkit-scrollbar-track {
  background: transparent;
}
::-webkit-scrollbar-thumb {
  background: #cbd5e1;
  border-radius: 4px;
}
.dark ::-webkit-scrollbar-thumb {
  background: #475569;
}
::-webkit-scrollbar-thumb:hover {
  background: #94a3b8;
}
</style>
