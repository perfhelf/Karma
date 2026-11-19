export interface AuthorizationRecord { expires_at?: string | null }
export const ADMIN_EMAIL = 'perfhelf@gmail.com'

export function getAdminEmails(adminEmailsEnv?: string): Set<string> {
  const configured = (adminEmailsEnv || '')
    .split(',')
    .map(email => email.trim().toLowerCase())
    .filter(Boolean)
  return new Set(configured.length > 0 ? configured : [ADMIN_EMAIL])
}

export function isAdminEmail(email: string | undefined, adminEmailsEnv?: string) {
  if (!email) return false
  const normalized = email.trim().toLowerCase()
  if (!normalized) return false
  return getAdminEmails(adminEmailsEnv).has(normalized)
}

export function authorizationStatus(record: AuthorizationRecord | null, now = new Date()): 'active' | 'expired' | 'missing' {
  if (!record) return 'missing'
  if (record.expires_at === null || record.expires_at === undefined) return 'active'
  if (typeof record.expires_at !== 'string' || !record.expires_at.trim()) return 'expired'
  const expiresAtMs = new Date(record.expires_at).getTime()
  if (!Number.isFinite(expiresAtMs)) return 'expired'
  return expiresAtMs > now.getTime() ? 'active' : 'expired'
}
