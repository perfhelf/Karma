import { describe, expect, it } from 'vitest'
import { authorizationStatus, isAdminEmail } from '../functions/_lib/authorization'

describe('Karma authorization', () => {
  it('supports permanent and future authorization', () => {
    expect(authorizationStatus({ expires_at: null })).toBe('active')
    expect(authorizationStatus({ expires_at: '2030-01-01T00:00:00Z' }, new Date('2026-01-01'))).toBe('active')
  })
  it('rejects missing and expired authorization', () => {
    expect(authorizationStatus(null)).toBe('missing')
    expect(authorizationStatus({ expires_at: '2025-01-01T00:00:00Z' }, new Date('2026-01-01'))).toBe('expired')
  })
  it('uses the same fixed administrator identity as SQL RLS', () => {
    expect(isAdminEmail('PERFHELF@gmail.com')).toBe(true)
    expect(isAdminEmail('admin@example.com')).toBe(false)
  })
})
