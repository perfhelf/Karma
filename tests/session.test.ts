import { afterEach, describe, expect, it, vi } from 'vitest'

const { getSessionMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
}))

vi.mock('../src/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: getSessionMock,
    },
  },
}))

import { ApiError } from '../src/lib/api'
import {
  clearKarmaSession,
  isAuthorizationError,
  karmaSession,
  verifyKarmaSession,
} from '../src/lib/session'

afterEach(() => {
  clearKarmaSession()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('isAuthorizationError', () => {
  it('recognizes 401 and Karma authorization 403 errors as session auth failures', () => {
    expect(isAuthorizationError(new ApiError('Unauthorized', 'unauthorized', 401))).toBe(true)
    expect(isAuthorizationError(new ApiError('Invalid token', 'invalid_token', 401))).toBe(true)
    expect(isAuthorizationError(new ApiError('Any 401', 'custom_401', 401))).toBe(true)
    expect(isAuthorizationError(new ApiError('Required', 'authorization_required', 403))).toBe(true)
    expect(isAuthorizationError(new ApiError('Expired', 'authorization_expired', 403))).toBe(true)
    expect(isAuthorizationError(new ApiError('Forbidden', 'forbidden', 403))).toBe(true)
  })

  it('excludes resource/admin 403, 5xx service errors, and network exceptions', () => {
    expect(isAuthorizationError(new ApiError('Forbidden object', 'forbidden_object', 403))).toBe(false)
    expect(isAuthorizationError(new ApiError('Admin required', 'admin_required', 403))).toBe(false)
    expect(isAuthorizationError(new ApiError('Check failed', 'authorization_check_failed', 503))).toBe(false)
    expect(isAuthorizationError(new ApiError('Bad gateway', 'api_error', 502))).toBe(false)
    expect(isAuthorizationError(new ApiError('Server error', 'api_error', 500))).toBe(false)
    expect(isAuthorizationError(new TypeError('Failed to fetch'))).toBe(false)
    expect(isAuthorizationError(new Error('Network offline'))).toBe(false)
    expect(isAuthorizationError(null)).toBe(false)
    expect(isAuthorizationError({ status: 401, code: 'unauthorized' })).toBe(false)
  })
})

describe('verifyKarmaSession transient resilience', () => {
  it('preserves existing karmaSession on transient 503 and clears it on 403 authorization_expired', async () => {
    getSessionMock.mockResolvedValue({
      data: { session: { access_token: 'tok-1', user: { id: 'user-1' } } },
    })

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          user: { id: 'user-1', email: 'member@example.com' },
          isAdmin: false,
          authorizationExpiresAt: null,
        }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { ok: false, code: 'authorization_check_failed', error: 'Service unavailable' },
          { status: 503 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json(
          { ok: false, code: 'authorization_expired', error: 'Karma authorization has expired' },
          { status: 403 },
        ),
      )
    vi.stubGlobal('fetch', fetchMock)

    const initial = await verifyKarmaSession()
    expect(initial.user.id).toBe('user-1')
    expect(karmaSession.value?.user.id).toBe('user-1')

    // Cached call hits memory cache without extra fetch
    const cached = await verifyKarmaSession()
    expect(cached).toEqual(initial)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Forced refresh hitting 503 keeps existing karmaSession intact
    await expect(verifyKarmaSession({ force: true })).rejects.toThrow(ApiError)
    expect(karmaSession.value?.user.id).toBe('user-1')

    // Forced refresh hitting 403 authorization_expired clears karmaSession
    await expect(verifyKarmaSession({ force: true })).rejects.toThrow(ApiError)
    expect(karmaSession.value).toBeNull()
  })
})
