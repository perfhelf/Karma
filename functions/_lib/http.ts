const PRODUCTION_ORIGINS = new Set([
  'https://karma.xuebz.com',
])

const LOCAL_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
])

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface CloudflareSubtleCrypto extends SubtleCrypto {
  timingSafeEqual?: (a: ArrayBufferView | ArrayBuffer, b: ArrayBufferView | ArrayBuffer) => boolean
}

export class InvalidJsonBodyError extends Error {
  readonly code = 'invalid_json'
  readonly status = 400
  constructor(message = 'Request body must be a valid JSON object') {
    super(message)
    this.name = 'InvalidJsonBodyError'
  }
}

function isLocalRequest(request: Request) {
  try {
    const { hostname } = new URL(request.url)
    return hostname === 'localhost' || hostname === '127.0.0.1'
  } catch {
    return false
  }
}

function isAllowedOrigin(request: Request, origin: string | null) {
  if (!origin) return false
  if (PRODUCTION_ORIGINS.has(origin)) return true
  if (isLocalRequest(request) && LOCAL_ORIGINS.has(origin)) return true
  return false
}

export function corsHeaders(request: Request, methods = 'GET, POST, PUT, DELETE, PATCH, OPTIONS') {
  const origin = request.headers.get('Origin')
  const allowOrigin = origin && isAllowedOrigin(request, origin) ? origin : 'https://karma.xuebz.com'

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Cron-Secret',
    'Vary': 'Origin',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }
}

export function jsonResponse(
  request: Request,
  body: unknown,
  status = 200,
  methods?: string,
  extraHeaders?: Record<string, string>,
) {
  return Response.json(body, {
    status,
    headers: {
      ...corsHeaders(request, methods),
      ...extraHeaders,
    },
  })
}

export function apiSuccess(
  request: Request,
  body: Record<string, unknown> = {},
  status = 200,
  methods?: string,
  extraHeaders?: Record<string, string>,
) {
  return jsonResponse(request, { ok: true, ...body }, status, methods, extraHeaders)
}

export function apiError(
  request: Request,
  code: string,
  message: string,
  status: number,
  methods?: string,
  extraHeaders?: Record<string, string>,
) {
  return jsonResponse(request, { ok: false, code, error: message }, status, methods, extraHeaders)
}

export function emptyOptionsResponse(request: Request, methods?: string) {
  return new Response(null, { status: 204, headers: corsHeaders(request, methods) })
}

export function methodNotAllowed(request: Request, methods: string) {
  return apiError(request, 'method_not_allowed', 'Method not allowed', 405, methods, { Allow: methods })
}

export function getBearerToken(request: Request) {
  const authHeader = request.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return null
  return authHeader.slice(7).trim()
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export async function readJsonBody<T>(request: Request): Promise<T> {
  let parsed: unknown
  try {
    parsed = await request.json()
  } catch {
    throw new InvalidJsonBodyError('Invalid JSON request body')
  }
  if (!isPlainObject(parsed)) {
    throw new InvalidJsonBodyError('Request body must be a JSON object')
  }
  return parsed as T
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function timingSafeStringEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder()
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ])
  const subtle = crypto.subtle as CloudflareSubtleCrypto
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(digestA, digestB)
  }
  const bytesA = new Uint8Array(digestA)
  const bytesB = new Uint8Array(digestB)
  if (bytesA.length !== bytesB.length) return false
  let diff = 0
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i]! ^ bytesB[i]!
  }
  return diff === 0
}

export async function requireCronSecret(request: Request, secret: string | undefined) {
  const expected = (secret || '').trim()
  if (!expected) {
    return { ok: false as const, status: 503, code: 'cron_not_configured', error: 'Cron secret is not configured' }
  }
  const provided = (request.headers.get('x-cron-secret') || '').trim()
  if (!provided || !(await timingSafeStringEqual(provided, expected))) {
    return { ok: false as const, status: 401, code: 'unauthorized', error: 'Unauthorized' }
  }
  return { ok: true as const }
}
