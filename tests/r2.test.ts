import { describe, expect, it, vi } from 'vitest'
import { buildObjectKey, canDeleteObjectKey, deleteObjects, isUserNamespacedKey, userObjectPrefix } from '../functions/_lib/r2'

describe('R2 ownership', () => {
  it('binds new object keys to the authenticated user', () => {
    const key = buildObjectKey('user-a', '发票 1.pdf', new Date('2026-07-11T00:00:00Z'), '12345678-1234-1234-1234-123456789abc')
    expect(key.startsWith(userObjectPrefix('user-a'))).toBe(true)
    expect(isUserNamespacedKey(key, 'user-b')).toBe(false)
    expect(key).not.toContain('发票')
  })
  it('never grants an administrator-style arbitrary key bypass', () => {
    expect(canDeleteObjectKey('karma/user-b/file.pdf', 'user-a', false)).toBe(false)
    expect(canDeleteObjectKey('karma/legacy/file.pdf', 'user-a', true)).toBe(true)
  })

  it('retries and confirms that R2 objects are actually gone', async () => {
    let headCalls = 0
    const bucket = {
      delete: async () => undefined,
      head: async () => (++headCalls < 2 ? { key: 'karma/user-a/file.png' } : null),
    } as unknown as R2Bucket
    vi.useFakeTimers()
    const pending = deleteObjects({ IMG_BUCKET: bucket }, ['karma/user-a/file.png'])
    await vi.runAllTimersAsync()
    const result = await pending
    vi.useRealTimers()
    expect(result).toEqual({ deleted: 1, failed: [] })
    expect(headCalls).toBe(3)
  })

  it('reports storage cleanup pending when an object still exists', async () => {
    const bucket = {
      delete: async () => undefined,
      head: async () => ({ key: 'karma/user-a/file.png' }),
    } as unknown as R2Bucket
    vi.useFakeTimers()
    const pending = deleteObjects({ IMG_BUCKET: bucket }, ['karma/user-a/file.png'])
    await vi.runAllTimersAsync()
    const result = await pending
    vi.useRealTimers()
    expect(result).toEqual({ deleted: 0, failed: ['karma/user-a/file.png'] })
  })

})
