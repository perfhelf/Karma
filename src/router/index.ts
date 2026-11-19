import { createRouter, createWebHistory } from 'vue-router'
import { supabase } from '../lib/supabase'
import { isDemoMode, resetStore } from '../stores/data'
import { isAuthorizationError, setSessionWarning, verifyKarmaSession } from '../lib/session'

const routes = [
    {
        path: '/',
        name: 'Dashboard',
        component: () => import('../views/DashboardView.vue'),
        meta: { requiresAuth: true }
    },
    {
        path: '/transactions',
        name: 'Transactions',
        component: () => import('../views/TransactionsView.vue'),
        meta: { requiresAuth: true }
    },
    {
        path: '/transactions/new',
        name: 'NewTransaction',
        component: () => import('../views/NewTransactionView.vue'),
        meta: { requiresAuth: true }
    },
    {
        path: '/categories',
        name: 'Categories',
        component: () => import('../views/CategoriesView.vue'),
        meta: { requiresAuth: true }
    },
    {
        path: '/ledgers',
        name: 'Ledgers',
        component: () => import('../views/LedgersView.vue'),
        meta: { requiresAuth: true }
    },
    {
        path: '/settings',
        name: 'Settings',
        component: () => import('../views/SettingsView.vue'),
        meta: { requiresAuth: true }
    },
    {
        path: '/login',
        name: 'Login',
        component: () => import('../views/LoginView.vue'),
    },
    {
        path: '/:pathMatch(.*)*',
        name: 'NotFound',
        redirect: () => ({ name: 'Dashboard' }),
        meta: { requiresAuth: true }
    },
]

const router = createRouter({
    history: createWebHistory(),
    routes,
})

// Auth Guard — Vue Router 5 return pattern
router.beforeEach(async (to) => {
    // Check if route requires auth
    if (to.matched.some(record => record.meta.requiresAuth)) {
        if (isDemoMode.value) {
            return
        }

        const { data: { session } } = await supabase.auth.getSession()
        if (!session) return { name: 'Login' }

        try {
            await verifyKarmaSession()
        } catch (error) {
            if (isAuthorizationError(error)) {
                resetStore()
                await supabase.auth.signOut({ scope: 'local' })
                return { name: 'Login' }
            }
            console.warn('Transient session verification error:', error)
            setSessionWarning('网络或授权验证服务暂时不可用，已保留当前会话，请稍后重试。')
        }
    }

    // Check if user is already logged in and trying to access login page
    if (to.name === 'Login') {
        if (isDemoMode.value) return
        const { data: { session } } = await supabase.auth.getSession()
        if (session) {
            try {
                await verifyKarmaSession()
                return { name: 'Dashboard' }
            } catch (error) {
                if (isAuthorizationError(error)) {
                    resetStore()
                    await supabase.auth.signOut({ scope: 'local' })
                } else {
                    console.warn('Transient session check error on login route:', error)
                }
            }
        }
    }
})

export default router
