import { ref, computed, watch } from 'vue'

export type Theme = 'light' | 'dark' | 'auto'

function getStoredTheme(): Theme {
    if (typeof window === 'undefined') return 'auto'
    try {
        const stored = localStorage.getItem('theme')
        if (stored === 'light' || stored === 'dark' || stored === 'auto') {
            return stored
        }
    } catch (e) {
        console.warn('LocalStorage access denied', e)
    }
    return 'auto'
}

const theme = ref<Theme>(getStoredTheme())
const systemPrefersDark = ref<boolean>(
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
        : false
)

const isDark = computed(() =>
    theme.value === 'dark' || (theme.value === 'auto' && systemPrefersDark.value)
)

function applyTheme() {
    if (typeof document === 'undefined') return
    document.documentElement.classList.toggle('dark', isDark.value)
}

let initialized = false

function ensureThemeInitialized() {
    if (initialized || typeof window === 'undefined') return
    initialized = true

    if (typeof window.matchMedia === 'function') {
        try {
            const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
            systemPrefersDark.value = mediaQuery.matches
            mediaQuery.addEventListener('change', (event: MediaQueryListEvent) => {
                systemPrefersDark.value = event.matches
                if (theme.value === 'auto') applyTheme()
            })
        } catch (e) {
            console.warn('Theme media query listener unavailable', e)
        }
    }

    watch(theme, (newTheme) => {
        try {
            localStorage.setItem('theme', newTheme)
        } catch (e) {
            console.warn('LocalStorage write denied', e)
        }
        applyTheme()
    })

    applyTheme()
}

export function useTheme() {
    ensureThemeInitialized()

    function toggleNext() {
        const modes: Theme[] = ['light', 'dark', 'auto']
        const nextIndex = (modes.indexOf(theme.value) + 1) % modes.length
        theme.value = modes[nextIndex] as Theme
    }

    return {
        theme,
        isDark,
        toggleNext
    }
}
