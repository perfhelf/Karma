import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../functions/_lib/types'

const { createClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}))

import { onRequest } from '../functions/api/r2-delete'

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'

interface MockSupabaseOptions {
  userId?: string
  email?: string
  ownRefs?: Array<{ id: string }>
  otherRefs?: Array<{ id: string }>
}

function setupAuthedSupabase(options: MockSupabaseOptions = {}) {
  const userId = options.userId ?? USER_A
  const email = options.email ?? 'member@example.com'
  const ownRefs = options.ownRefs ?? []
  const otherRefs = options.otherRefs ?? []

  const supabase = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: userId, email, role: 'authenticated' } },
        error: null,
      }),
    },
    from: vi.fn((table: string) => {
      if (table === 'karma_authorized_users') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: { expires_at: null }, error: null }),
            }),
          }),
        }
      }
      if (table === 'transactions') {
        return {
          select: () => ({
            eq: () => ({
              contains: () => ({
                limit: vi.fn().mockResolvedValue({ data: ownRefs, error: null }),
              }),
            }),
            neq: () => ({
              contains: () => ({
                limit: vi.fn().mockResolvedValue({ data: otherRefs, error: null }),
              }),
            }),
          }),
        }
      }
      throw new Error(`Unexpected table ${table}`)
    }),
  }

  createClientMock.mockReturnValue(supabase)
  return supabase
}

function makeEnv(bucketOverrides: { head?: ReturnType<typeof vi.fn>; delete?: ReturnType<typeof vi.fn> } = {}): {
  env: Env
  head: ReturnType<typeof vi.fn>
  del: ReturnType<typeof vi.fn>
} {
  const head = bucketOverrides.head ?? vi.fn().mockResolvedValue(null)
  const del = bucketOverrides.delete ?? vi.fn().mockResolvedValue(undefined)
  return {
    env: {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
      ADMIN_EMAILS: 'owner@example.com',
      IMG_BUCKET: { head, delete: del } as unknown as R2Bucket,
    },
    head,
    del,
  }
}

function postDelete(body: unknown, token = 'valid-token') {
  return new Request('https://karma.xuebz.com/api/r2-delete', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('POST /api/r2-delete security boundaries', () => {
  it('blocks cross-user UUID namespace IDOR with 403 without touching R2', async () => {
    setupAuthedSupabase({ userId: USER_A })
    const { env, head, del } = makeEnv()

    const res = await onRequest({
      request: postDelete({ key: `karma/${USER_B}/2026/07/receipt.png` }),
      env,
    } as Parameters<typeof onRequest>[0])

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({
      ok: false,
      code: 'forbidden_object',
      error: 'Object does not belong to the current user',
    })
    expect(head).not.toHaveBeenCalled()
    expect(del).not.toHaveBeenCalled()
  })

  it('blocks legacy key deletion when R2 customMetadata.ownerId belongs to another user', async () => {
    setupAuthedSupabase({ userId: USER_A, ownRefs: [{ id: 'tx-1' }], otherRefs: [] })
    const { env, del } = makeEnv({
      head: vi.fn().mockResolvedValue({ customMetadata: { ownerId: USER_B } }),
    })

    const res = await onRequest({
      request: postDelete({ key: 'karma/legacy-receipt.png' }),
      env,
    } as Parameters<typeof onRequest>[0])

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({
      ok: false,
      code: 'forbidden_object',
      error: 'Object does not belong to the current user',
    })
    expect(del).not.toHaveBeenCalled()
  })

  it('blocks legacy key deletion when another user also references the object', async () => {
    setupAuthedSupabase({ userId: USER_A, ownRefs: [{ id: 'tx-a' }], otherRefs: [{ id: 'tx-b' }] })
    const { env, del } = makeEnv({
      head: vi.fn().mockResolvedValue({ customMetadata: {} }),
    })

    const res = await onRequest({
      request: postDelete({ key: 'karma/legacy-shared.png' }),
      env,
    } as Parameters<typeof onRequest>[0])

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({
      ok: false,
      code: 'forbidden_object',
      error: 'Object is referenced by another user',
    })
    expect(del).not.toHaveBeenCalled()
  })

  it('blocks legacy key deletion when the caller has no transaction referencing it', async () => {
    setupAuthedSupabase({ userId: USER_A, ownRefs: [], otherRefs: [] })
    const { env, del } = makeEnv({
      head: vi.fn().mockResolvedValue({ customMetadata: {} }),
    })

    const res = await onRequest({
      request: postDelete({ key: 'karma/legacy-unreferenced.png' }),
      env,
    } as Parameters<typeof onRequest>[0])

    expect(res.status).toBe(403)
    expect(del).not.toHaveBeenCalled()
  })

  it('allows deleting own namespaced object and verified exclusive legacy object', async () => {
    setupAuthedSupabase({ userId: USER_A, ownRefs: [{ id: 'tx-a' }], otherRefs: [] })
    const { env, del } = makeEnv({
      head: vi.fn().mockResolvedValue({ customMetadata: { ownerId: USER_A } }),
    })

    const ownKey = `karma/${USER_A}/2026/07/mine.png`
    const ownRes = await onRequest({
      request: postDelete({ key: ownKey }),
      env,
    } as Parameters<typeof onRequest>[0])
    expect(ownRes.status).toBe(200)
    expect(await ownRes.json()).toEqual({ ok: true, success: true, deleted: ownKey })

    const legacyKey = 'karma/legacy-mine.png'
    const legacyRes = await onRequest({
      request: postDelete({ key: legacyKey }),
      env,
    } as Parameters<typeof onRequest>[0])
    expect(legacyRes.status).toBe(200)
    expect(await legacyRes.json()).toEqual({ ok: true, success: true, deleted: legacyKey })
    expect(del).toHaveBeenCalledTimes(2)
  })

  it('rejects non-karma keys and invalid JSON payloads with 400', async () => {
    setupAuthedSupabase({ userId: USER_A })
    const { env, del } = makeEnv()

    const badKeyRes = await onRequest({
      request: postDelete({ key: 'other-site/logo.png' }),
      env,
    } as Parameters<typeof onRequest>[0])
    expect(badKeyRes.status).toBe(400)
    expect((await badKeyRes.json() as { code: string }).code).toBe('invalid_key')

    const nullBodyRes = await onRequest({
      request: postDelete('null'),
      env,
    } as Parameters<typeof onRequest>[0])
    expect(nullBodyRes.status).toBe(400)
    expect((await nullBodyRes.json() as { code: string }).code).toBe('invalid_json')
    expect(del).not.toHaveBeenCalled()
  })
})
