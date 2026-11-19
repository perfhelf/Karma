import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../functions/_lib/types'

const { createClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}))

import { onRequest } from '../functions/api/cleanup'

const USER_A = '11111111-1111-4111-8111-111111111111'

function baseEnv(): Env {
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
    ADMIN_EMAILS: 'owner@example.com',
  }
}

function postCleanup(body: unknown, token?: string) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Origin: 'https://karma.xuebz.com',
  }
  if (token) headers.Authorization = `Bearer ${token}`
  return new Request('https://karma.xuebz.com/api/cleanup', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function mockSupabaseAuth(options: {
  email?: string
  authRecord: { expires_at?: string | null } | null
  getUserReject?: Error
}) {
  const rpc = vi.fn()
  const supabase = {
    auth: {
      getUser: options.getUserReject
        ? vi.fn().mockRejectedValue(options.getUserReject)
        : vi.fn().mockResolvedValue({
            data: { user: { id: USER_A, email: options.email ?? 'member@example.com', role: 'authenticated' } },
            error: null,
          }),
    },
    from: vi.fn((table: string) => {
      if (table === 'karma_authorized_users') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: options.authRecord, error: null }),
            }),
          }),
        }
      }
      throw new Error(`Unexpected query to ${table}`)
    }),
    rpc,
  }
  createClientMock.mockReturnValue(supabase)
  return { supabase, rpc }
}

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('POST /api/cleanup authorization, validation, and error envelope', () => {
  it('rejects unapproved and expired Karma users attempting account cleanup with 403', async () => {
    const unapproved = mockSupabaseAuth({ authRecord: null })
    const resUnapproved = await onRequest({
      request: postCleanup({ action: 'account' }, 'valid-token'),
      env: baseEnv(),
    } as Parameters<typeof onRequest>[0])

    expect(resUnapproved.status).toBe(403)
    expect(await resUnapproved.json()).toEqual({
      ok: false,
      code: 'authorization_required',
      error: 'Karma authorization required',
    })
    expect(unapproved.rpc).not.toHaveBeenCalled()

    const expired = mockSupabaseAuth({ authRecord: { expires_at: '2020-01-01T00:00:00Z' } })
    const resExpired = await onRequest({
      request: postCleanup({ action: 'account' }, 'valid-token'),
      env: baseEnv(),
    } as Parameters<typeof onRequest>[0])

    expect(resExpired.status).toBe(403)
    expect(await resExpired.json()).toEqual({
      ok: false,
      code: 'authorization_expired',
      error: 'Karma authorization has expired',
    })
    expect(expired.rpc).not.toHaveBeenCalled()
  })

  it('returns 400 when transactionId or ledgerId is not a valid UUID', async () => {
    mockSupabaseAuth({ authRecord: { expires_at: null } })

    const badTxRes = await onRequest({
      request: postCleanup({ action: 'transaction', transactionId: 'not-a-uuid' }, 'valid-token'),
      env: baseEnv(),
    } as Parameters<typeof onRequest>[0])
    expect(badTxRes.status).toBe(400)
    expect(await badTxRes.json()).toEqual({
      ok: false,
      code: 'invalid_transaction_id',
      error: 'A valid transactionId UUID is required',
    })

    const badLedgerRes = await onRequest({
      request: postCleanup({ action: 'ledger', ledgerId: '12345' }, 'valid-token'),
      env: baseEnv(),
    } as Parameters<typeof onRequest>[0])
    expect(badLedgerRes.status).toBe(400)
    expect(await badLedgerRes.json()).toEqual({
      ok: false,
      code: 'invalid_ledger_id',
      error: 'A valid ledgerId UUID is required',
    })
  })

  it('returns 403 when a non-admin invokes reset and 400 on malformed JSON body', async () => {
    mockSupabaseAuth({ authRecord: { expires_at: null } })

    const resetRes = await onRequest({
      request: postCleanup({ action: 'reset' }, 'valid-token'),
      env: baseEnv(),
    } as Parameters<typeof onRequest>[0])
    expect(resetRes.status).toBe(403)
    expect((await resetRes.json() as { code: string }).code).toBe('admin_required')

    const arrayBodyRes = await onRequest({
      request: postCleanup('["account"]', 'valid-token'),
      env: baseEnv(),
    } as Parameters<typeof onRequest>[0])
    expect(arrayBodyRes.status).toBe(400)
    expect((await arrayBodyRes.json() as { code: string }).code).toBe('invalid_json')
  })

  it('catches top-level exceptions and returns CORS JSON 500 without leaking internal details', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockSupabaseAuth({
      authRecord: { expires_at: null },
      getUserReject: new Error('secret internal postgres stack details'),
    })

    const res = await onRequest({
      request: postCleanup({ action: 'account' }, 'valid-token'),
      env: baseEnv(),
    } as Parameters<typeof onRequest>[0])

    expect(res.status).toBe(500)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://karma.xuebz.com')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    const body = await res.json() as { ok: boolean; code: string; error: string }
    expect(body).toEqual({
      ok: false,
      code: 'cleanup_failed',
      error: 'Database cleanup did not complete',
    })
    expect(body.error).not.toContain('secret internal')
    expect(errorSpy).toHaveBeenCalledTimes(1)
  })
})
