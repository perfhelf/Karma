import { ref } from 'vue'
import { apiRequest, ApiError } from './api'
import { supabase } from './supabase'

export interface KarmaSession {
  user: { id: string; email?: string }
  isAdmin: boolean
  authorizationExpiresAt: string | null
}

const SESSION_CACHE_TTL_MS = 30_000

const AUTHORIZATION_ERROR_CODES = new Set([
  'authorization_required',
  'authorization_expired',
  'unauthorized',
  'invalid_token',
])

interface SessionCacheEntry {
  token: string
  userId: string
  session: KarmaSession & { ok: true }
  expiresAt: number
}

let cachedEntry: SessionCacheEntry | null = null
let inFlightVerify: { token: string; generation: number; promise: Promise<KarmaSession & { ok: true }> } | null = null
let cacheGeneration = 0

export const karmaSession = ref<KarmaSession | null>(null)
export const sessionWarning = ref<string | null>(null)

export function setSessionWarning(message: string | null) {
  sessionWarning.value = message
}

export function clearSessionWarning() {
  sessionWarning.value = null
}

export function clearSessionCache() {
  cacheGeneration += 1
  cachedEntry = null
  inFlightVerify = null
}

export function clearKarmaSession() {
  clearSessionCache()
  karmaSession.value = null
  sessionWarning.value = null
}

export function isAuthorizationError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false
  if (AUTHORIZATION_ERROR_CODES.has(error.code)) return true
  if (error.status === 401) return true
  if (error.status === 403 && error.code !== 'forbidden_object' && error.code !== 'admin_required') return true
  return false
}

export async function verifyKarmaSession(options: { force?: boolean } = {}) {
  const { data: { session: authSession } } = await supabase.auth.getSession()
  const token = authSession?.access_token
  const userId = authSession?.user?.id || ''

  if (!token) {
    clearKarmaSession()
    throw new ApiError('登录已过期，请重新登录', 'unauthorized', 401)
  }

  const now = Date.now()
  if (
    !options.force &&
    cachedEntry &&
    cachedEntry.token === token &&
    cachedEntry.userId === userId &&
    now < cachedEntry.expiresAt
  ) {
    karmaSession.value = cachedEntry.session
    sessionWarning.value = null
    return cachedEntry.session
  }

  if (!options.force && inFlightVerify && inFlightVerify.token === token) {
    return inFlightVerify.promise
  }

  const generation = cacheGeneration
  const promise = apiRequest<KarmaSession & { ok: true }>('/api/session')
    .then((verified) => {
      if (generation === cacheGeneration) {
        karmaSession.value = verified
        sessionWarning.value = null
        cachedEntry = {
          token,
          userId: verified.user?.id || userId,
          session: verified,
          expiresAt: Date.now() + SESSION_CACHE_TTL_MS,
        }
      }
      return verified
    })
    .catch((error) => {
      if (generation === cacheGeneration) {
        if (isAuthorizationError(error)) {
          karmaSession.value = null
          cachedEntry = null
        } else if (cachedEntry && cachedEntry.token !== token) {
          cachedEntry = null
        }
      }
      throw error
    })
    .finally(() => {
      if (inFlightVerify?.generation === generation && inFlightVerify.token === token) {
        inFlightVerify = null
      }
    })

  inFlightVerify = { token, generation, promise }
  return promise
}
