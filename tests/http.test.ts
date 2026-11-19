import { describe, expect, it } from 'vitest'
import {
  InvalidJsonBodyError,
  corsHeaders,
  getBearerToken,
  isValidUuid,
  methodNotAllowed,
  readJsonBody,
  requireCronSecret,
} from '../functions/_lib/http'
import { onRequest as onNotFoundRequest } from '../functions/api/[[path]]'
import type { Env } from '../functions/_lib/types'

describe('requireCronSecret', () => {
  it('returns 503 when CRON_SECRET is missing or whitespace-only', async () => {
    const req = new Request('https://karma.xuebz.com/api/cron/update-exchange-rates')
    expect(await requireCronSecret(req, undefined)).toEqual({
      ok: false,
      status: 503,
      code: 'cron_not_configured',
      error: 'Cron secret is not configured',
    })
    expect(await requireCronSecret(req, '   ')).toEqual({
      ok: false,
      status: 503,
      code: 'cron_not_configured',
      error: 'Cron secret is not configured',
    })
  })

  it('verifies matching secrets with trimming and rejects missing or mismatched headers', async () => {
    const okReq = new Request('https://karma.xuebz.com/api/cron/update-exchange-rates', {
      headers: { 'x-cron-secret': '  super-secret-token  ' },
    })
    expect(await requireCronSecret(okReq, ' super-secret-token\n')).toEqual({ ok: true })

    const wrongReq = new Request('https://karma.xuebz.com/api/cron/update-exchange-rates', {
      headers: { 'x-cron-secret': 'wrong-token' },
    })
    expect(await requireCronSecret(wrongReq, 'super-secret-token')).toEqual({
      ok: false,
      status: 401,
      code: 'unauthorized',
      error: 'Unauthorized',
    })

    const missingReq = new Request('https://karma.xuebz.com/api/cron/update-exchange-rates')
    expect(await requireCronSecret(missingReq, 'super-secret-token')).toEqual({
      ok: false,
      status: 401,
      code: 'unauthorized',
      error: 'Unauthorized',
    })
  })
})

describe('readJsonBody', () => {
  it('accepts plain JSON objects', async () => {
    const req = new Request('https://karma.xuebz.com/api/cleanup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'account' }),
    })
    expect(await readJsonBody<{ action: string }>(req)).toEqual({ action: 'account' })
  })

  it('rejects null, arrays, primitives, and malformed JSON with InvalidJsonBodyError', async () => {
    for (const raw of ['null', '[1,2,3]', '"hello"', '42', 'true', '{malformed']) {
      const req = new Request('https://karma.xuebz.com/api/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: raw,
      })
      await expect(readJsonBody(req)).rejects.toThrow(InvalidJsonBodyError)
    }
  })
})

describe('CORS, security headers, 405 Allow, and API 404 fallback', () => {
  it('allows localhost origins only for localhost requests and locks production requests to production origin', () => {
    const localReq = new Request('http://localhost:8788/api/session', {
      headers: { Origin: 'http://localhost:5173' },
    })
    expect(corsHeaders(localReq)['Access-Control-Allow-Origin']).toBe('http://localhost:5173')
    expect(corsHeaders(localReq)['X-Content-Type-Options']).toBe('nosniff')

    const loopbackReq = new Request('http://127.0.0.1:8788/api/session', {
      headers: { Origin: 'http://127.0.0.1:5173' },
    })
    expect(corsHeaders(loopbackReq)['Access-Control-Allow-Origin']).toBe('http://127.0.0.1:5173')

    const prodWithLocalOrigin = new Request('https://karma.xuebz.com/api/session', {
      headers: { Origin: 'http://localhost:5173' },
    })
    expect(corsHeaders(prodWithLocalOrigin)['Access-Control-Allow-Origin']).toBe('https://karma.xuebz.com')

    const prodWithEvilOrigin = new Request('https://karma.xuebz.com/api/session', {
      headers: { Origin: 'https://evil.example' },
    })
    expect(corsHeaders(prodWithEvilOrigin)['Access-Control-Allow-Origin']).toBe('https://karma.xuebz.com')
  })

  it('returns 405 with Allow and X-Content-Type-Options: nosniff headers', async () => {
    const req = new Request('https://karma.xuebz.com/api/cleanup', { method: 'GET' })
    const res = methodNotAllowed(req, 'POST, OPTIONS')
    expect(res.status).toBe(405)
    expect(res.headers.get('Allow')).toBe('POST, OPTIONS')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(await res.json()).toEqual({
      ok: false,
      code: 'method_not_allowed',
      error: 'Method not allowed',
    })
  })

  it('validates UUIDs and extracts Bearer tokens cleanly', () => {
    expect(isValidUuid('11111111-1111-4111-8111-111111111111')).toBe(true)
    expect(isValidUuid('not-a-uuid')).toBe(false)
    expect(isValidUuid(null)).toBe(false)

    const withBearer = new Request('https://karma.xuebz.com/api/session', {
      headers: { Authorization: 'Bearer   tok_123  ' },
    })
    expect(getBearerToken(withBearer)).toBe('tok_123')

    const withoutBearer = new Request('https://karma.xuebz.com/api/session', {
      headers: { Authorization: 'Basic abc' },
    })
    expect(getBearerToken(withoutBearer)).toBeNull()
  })

  it('returns unified 404 JSON structure from api/[[path]].ts', async () => {
    const request = new Request('https://karma.xuebz.com/api/does-not-exist')
    const response = await onNotFoundRequest({ request, env: {} as Env } as Parameters<typeof onNotFoundRequest>[0])
    expect(response.status).toBe(404)
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://karma.xuebz.com')
    expect(await response.json()).toEqual({
      ok: false,
      code: 'not_found',
      error: 'API route not found',
    })
  })
})
