const ALLOWED_ORIGIN = 'https://karma.xuebz.com'

export function corsHeaders(request: Request, methods = 'GET, POST, PUT, DELETE, PATCH, OPTIONS') {
  const origin = request.headers.get('Origin')
  const allowOrigin = origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : ALLOWED_ORIGIN

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Cron-Secret',
    'Vary': 'Origin',
  }
}

export function jsonResponse(request: Request, body: unknown, status = 200, methods?: string) {
  return Response.json(body, {
    status,
    headers: corsHeaders(request, methods),
  })
}

export function emptyOptionsResponse(request: Request, methods?: string) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(request, methods),
  })
}

export function methodNotAllowed(request: Request, methods: string) {
  return jsonResponse(request, { error: 'Method not allowed' }, 405, methods)
}

export function getBearerToken(request: Request) {
  const authHeader = request.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return null
  return authHeader.replace('Bearer ', '').replace(/[\n\r\t"'\s]/g, '')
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
