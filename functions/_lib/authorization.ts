export interface AuthorizationRecord { expires_at?: string | null }
export const ADMIN_EMAIL = 'perfhelf@gmail.com'

export function isAdminEmail(email: string | undefined) {
  return !!email && email.trim().toLowerCase() === ADMIN_EMAIL
}

export function authorizationStatus(record: AuthorizationRecord | null, now = new Date()): 'active' | 'expired' | 'missing' {
  if (!record) return 'missing'
  if (!record.expires_at) return 'active'
  return new Date(record.expires_at).getTime() > now.getTime() ? 'active' : 'expired'
}
