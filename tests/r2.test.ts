import { describe, expect, it } from 'vitest'
import { buildObjectKey, canDeleteObjectKey, isUserNamespacedKey, userObjectPrefix } from '../functions/_lib/r2'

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
})
