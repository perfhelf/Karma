import { supabase } from './supabase'

export class ApiError extends Error {
  code: string
  status: number
  constructor(message: string, code = 'api_error', status = 500) {
    super(message)
    this.code = code
    this.status = status
  }
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) throw new ApiError('登录已过期，请重新登录', 'unauthorized', 401)

  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${session.access_token}`)
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')

  const response = await fetch(path, { ...init, headers })
  const body = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) throw new ApiError(String(body.error || `Request failed (${response.status})`), String(body.code || 'api_error'), response.status)
  return body as T
}
