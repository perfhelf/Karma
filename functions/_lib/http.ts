const ALLOWED_ORIGINS = new Set([
  'https://karma.xuebz.com',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
])

export function corsHeaders(request: Request, methods = 'GET, POST, PUT, DELETE, PATCH, OPTIONS') {
  const origin = request.headers.get('Origin')
  const allowOrigin = origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://karma.xuebz.com'

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Cron-Secret',
    'Vary': 'Origin',
    'Cache-Control': 'no-store',
  }
}

export function jsonResponse(request: Request, body: unknown, status = 200, methods?: string) {
  return Response.json(body, { status, headers: corsHeaders(request, methods) })
}

export function apiSuccess(request: Request, body: Record<string, unknown> = {}, status = 200, methods?: string) {
  return jsonResponse(request, { ok: true, ...body }, status, methods)
}

export function apiError(request: Request, code: string, message: string, status: number, methods?: string) {
  return jsonResponse(request, { ok: false, code, error: message }, status, methods)
}

export function emptyOptionsResponse(request: Request, methods?: string) {
  return new Response(null, { status: 204, headers: corsHeaders(request, methods) })
}

export function methodNotAllowed(request: Request, methods: string) {
  return apiError(request, 'method_not_allowed', 'Method not allowed', 405, methods)
}

export function getBearerToken(request: Request) {
  const authHeader = request.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return null
  return authHeader.slice(7).trim()
}

export async function readJsonBody<T>(request: Request): Promise<T> {
  try {
    return await request.json() as T
  } catch {
    return {} as T
  }
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export function requireCronSecret(request: Request, secret: string | undefined) {
  if (!secret) return { ok: false as const, status: 503, code: 'cron_not_configured', error: 'Cron secret is not configured' }
  if (request.headers.get('x-cron-secret') !== secret) {
    return { ok: false as const, status: 401, code: 'unauthorized', error: 'Unauthorized' }
  }
  return { ok: true as const }
}
