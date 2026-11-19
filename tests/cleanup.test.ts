import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  attachmentKeys,
  cleanupStorage,
  resolveDeletableAttachmentKeys,
} from '../functions/_lib/cleanup'
import type { Env } from '../functions/_lib/types'

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'

function createRefCheckSupabase(result: { data: Array<{ id: string }> | null; error: unknown }) {
  const limit = vi.fn().mockResolvedValue(result)
  const contains = vi.fn().mockReturnValue({ limit })
  const select = vi.fn().mockReturnValue({ contains })
  const from = vi.fn().mockReturnValue({ select })
  return {
    client: { from } as unknown as SupabaseClient,
    from,
    contains,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('attachmentKeys filtering', () => {
  it('filters out non-karma keys, path traversal, NUL bytes, and other users namespaces', () => {
    const keys = attachmentKeys(
      [
        {
          attachments: [
            { key: `karma/${USER_A}/2026/07/a.png` },
            { key: `karma/${USER_A}/2026/07/a.png` },
            { key: `karma/${USER_B}/2026/07/b.png` },
            { key: 'karma/legacy-receipt.pdf' },
            { key: 'other-site/asset.png' },
            { key: 'karma/../etc/passwd' },
            { key: `karma/${USER_A}/../${USER_B}/escape.png` },
            { key: 'karma/bad\0key.png' },
            { key: 'karma/' },
            { key: '' },
            {},
          ],
        },
        { attachments: null },
      ],
      USER_A,
    )

    expect(keys).toEqual([`karma/${USER_A}/2026/07/a.png`, 'karma/legacy-receipt.pdf'])
  })
})

describe('database-first storage cleanup result', () => {
  it('turns an R2 infrastructure exception into pending keys without stderr noise', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const deleter = vi.fn().mockRejectedValue(new Error('missing binding'))
    const result = await cleanupStorage(
      {} as Env,
      [`karma/${USER_A}/a.png`, `karma/${USER_A}/b.png`, 'other/ignored.png', 'karma/../bad.png'],
      deleter,
    )

    expect(deleter).toHaveBeenCalledWith({}, [`karma/${USER_A}/a.png`, `karma/${USER_A}/b.png`])
    expect(result).toEqual({ deleted: 0, failed: [`karma/${USER_A}/a.png`, `karma/${USER_A}/b.png`] })
    expect(errorSpy).toHaveBeenCalledTimes(1)
  })
})

describe('resolveDeletableAttachmentKeys ownership and legacy verification', () => {
  it('allows own namespaced keys and skips non-karma or cross-user namespaced keys', async () => {
    const headSpy = vi.fn()
    const env: Env = { IMG_BUCKET: { head: headSpy } as unknown as R2Bucket }
    const { client, from } = createRefCheckSupabase({ data: [], error: null })

    const resolved = await resolveDeletableAttachmentKeys(env, client, USER_A, [
      `karma/${USER_A}/2026/07/mine.png`,
      `karma/${USER_B}/2026/07/theirs.png`,
      'blog/shared.png',
      'karma/../escape.png',
    ])

    expect(resolved).toEqual({
      deletable: [`karma/${USER_A}/2026/07/mine.png`],
      deferred: [],
    })
    expect(headSpy).not.toHaveBeenCalled()
    expect(from).not.toHaveBeenCalled()
  })

  it('refuses legacy key deletion when R2 customMetadata.ownerId belongs to another user', async () => {
    const headSpy = vi.fn().mockResolvedValue({ customMetadata: { ownerId: USER_B } })
    const env: Env = { IMG_BUCKET: { head: headSpy } as unknown as R2Bucket }
    const { client, from } = createRefCheckSupabase({ data: [], error: null })

    const resolved = await resolveDeletableAttachmentKeys(env, client, USER_A, ['karma/legacy-shared.png'])

    expect(resolved).toEqual({ deletable: [], deferred: [] })
    expect(headSpy).toHaveBeenCalledWith('karma/legacy-shared.png')
    expect(from).not.toHaveBeenCalled()
  })

  it('refuses legacy key deletion when any remaining transaction still references it', async () => {
    const headSpy = vi.fn().mockResolvedValue({ customMetadata: { ownerId: USER_A } })
    const env: Env = { IMG_BUCKET: { head: headSpy } as unknown as R2Bucket }
    const { client } = createRefCheckSupabase({ data: [{ id: 'tx-still-using-it' }], error: null })

    const resolved = await resolveDeletableAttachmentKeys(env, client, USER_A, ['karma/legacy-ref.png'])

    expect(resolved).toEqual({ deletable: [], deferred: [] })
  })

  it('allows legacy key deletion when ownerId matches and no remaining DB references exist', async () => {
    const headSpy = vi.fn().mockResolvedValue({ customMetadata: { ownerId: USER_A } })
    const env: Env = { IMG_BUCKET: { head: headSpy } as unknown as R2Bucket }
    const { client } = createRefCheckSupabase({ data: [], error: null })

    const resolved = await resolveDeletableAttachmentKeys(env, client, USER_A, ['karma/legacy-ok.png'])

    expect(resolved).toEqual({ deletable: ['karma/legacy-ok.png'], deferred: [] })
  })

  it('fails closed into deferred when R2 head or DB reference verification errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const headSpy = vi
      .fn()
      .mockRejectedValueOnce(new Error('R2 head timeout'))
      .mockResolvedValueOnce({ customMetadata: {} })
    const env: Env = { IMG_BUCKET: { head: headSpy } as unknown as R2Bucket }
    const { client } = createRefCheckSupabase({ data: null, error: { message: 'DB unavailable' } })

    const resolved = await resolveDeletableAttachmentKeys(env, client, USER_A, [
      'karma/legacy-head-err.png',
      'karma/legacy-db-err.png',
    ])

    expect(resolved).toEqual({
      deletable: [],
      deferred: ['karma/legacy-head-err.png', 'karma/legacy-db-err.png'],
    })
    expect(errorSpy).toHaveBeenCalledTimes(2)
  })
})
