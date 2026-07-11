import { ref } from 'vue'
import { apiRequest, ApiError } from './api'

export interface KarmaSession {
  user: { id: string; email?: string }
  isAdmin: boolean
  authorizationExpiresAt: string | null
}

export const karmaSession = ref<KarmaSession | null>(null)

export async function verifyKarmaSession() {
  try {
    const session = await apiRequest<KarmaSession & { ok: true }>('/api/session')
    karmaSession.value = session
    return session
  } catch (error) {
    karmaSession.value = null
    throw error
  }
}

export function clearKarmaSession() { karmaSession.value = null }
export function isAuthorizationError(error: unknown) {
  return error instanceof ApiError && ['authorization_required', 'authorization_expired', 'unauthorized', 'invalid_token'].includes(error.code)
}
