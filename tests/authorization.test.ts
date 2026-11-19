import { describe, expect, it } from 'vitest'
import { authorizationStatus, getAdminEmails, isAdminEmail } from '../functions/_lib/authorization'

describe('Karma authorization', () => {
  it('supports permanent and future authorization', () => {
    const now = new Date('2026-07-11T12:00:00.000Z')
    expect(authorizationStatus({ expires_at: null }, now)).toBe('active')
    expect(authorizationStatus({ expires_at: undefined }, now)).toBe('active')
    expect(authorizationStatus({}, now)).toBe('active')
    expect(authorizationStatus({ expires_at: '2026-07-11T12:00:00.001Z' }, now)).toBe('active')
    expect(authorizationStatus({ expires_at: '2030-01-01T00:00:00Z' }, now)).toBe('active')
  })

  it('rejects missing, blank, malformed, equal-to-now, and past authorization expirations', () => {
    const now = new Date('2026-07-11T12:00:00.000Z')
    expect(authorizationStatus(null, now)).toBe('missing')
    expect(authorizationStatus({ expires_at: '' }, now)).toBe('expired')
    expect(authorizationStatus({ expires_at: '   ' }, now)).toBe('expired')
    expect(authorizationStatus({ expires_at: 'not-a-valid-date' }, now)).toBe('expired')
    expect(authorizationStatus({ expires_at: '2026-07-11T12:00:00.000Z' }, now)).toBe('expired')
    expect(authorizationStatus({ expires_at: '2026-07-11T11:59:59.999Z' }, now)).toBe('expired')
  })

  it('resolves admin identities from ADMIN_EMAILS case-insensitively with whitespace trimmed', () => {
    const configured = ' Owner@Example.com , ops.admin@example.com , '
    expect(getAdminEmails(configured)).toEqual(new Set(['owner@example.com', 'ops.admin@example.com']))
    expect(isAdminEmail('OWNER@example.com', configured)).toBe(true)
    expect(isAdminEmail('  ops.admin@EXAMPLE.com  ', configured)).toBe(true)
    expect(isAdminEmail('member@example.com', configured)).toBe(false)
    expect(isAdminEmail('', configured)).toBe(false)
    expect(isAdminEmail('   ', configured)).toBe(false)
    expect(isAdminEmail(undefined, configured)).toBe(false)
  })

  it('falls back to a non-empty normalized default admin set when ADMIN_EMAILS is unset', () => {
    const defaults = getAdminEmails(undefined)
    expect(defaults.size).toBeGreaterThan(0)
    for (const email of defaults) {
      expect(email).toBe(email.trim().toLowerCase())
      expect(isAdminEmail(email.toUpperCase())).toBe(true)
    }
    expect(isAdminEmail('random-user@example.com')).toBe(false)
  })
})
