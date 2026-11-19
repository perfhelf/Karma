import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildObjectKey,
  canDeleteObjectKey,
  deleteObject,
  deleteObjects,
  detectUploadMimeType,
  isKarmaKey,
  isMatchingUploadMimeType,
  isOtherUsersNamespacedKey,
  isUserNamespacedKey,
  userObjectPrefix,
} from '../functions/_lib/r2'

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'

function toArrayBuffer(bytes: number[]): ArrayBuffer {
  return new Uint8Array(bytes).buffer
}

function asciiBuffer(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer
}

afterEach(() => {
  vi.useRealTimers()
})

describe('R2 key validation and ownership', () => {
  it('validates karma/ prefix and rejects traversal or control characters', () => {
    expect(isKarmaKey('karma/file.png')).toBe(true)
    expect(isKarmaKey(`karma/${USER_A}/2026/07/file.pdf`)).toBe(true)
    expect(isKarmaKey('')).toBe(false)
    expect(isKarmaKey('karma/')).toBe(false)
    expect(isKarmaKey('blog/cover.png')).toBe(false)
    expect(isKarmaKey('karma/../secret.png')).toBe(false)
    expect(isKarmaKey(`karma/${USER_A}/../${USER_B}/file.png`)).toBe(false)
    expect(isKarmaKey('karma/file\0.png')).toBe(false)
  })

  it('detects other users UUID namespaces case-insensitively', () => {
    expect(isOtherUsersNamespacedKey(`karma/${USER_B}/2026/07/file.png`, USER_A)).toBe(true)
    expect(isOtherUsersNamespacedKey(`karma/${USER_B.toUpperCase()}/file.png`, USER_A)).toBe(true)
    expect(isOtherUsersNamespacedKey(`karma/${USER_A}/2026/07/file.png`, USER_A)).toBe(false)
    expect(isOtherUsersNamespacedKey(`karma/${USER_A.toUpperCase()}/file.png`, USER_A)).toBe(false)
    expect(isOtherUsersNamespacedKey('karma/legacy/file.png', USER_A)).toBe(false)
  })

  it('binds new object keys to the authenticated user and strips unsafe extensions', () => {
    const fixedDate = new Date('2026-07-11T00:00:00Z')
    const key = buildObjectKey(USER_A, '发票 1.pdf', fixedDate, '12345678-1234-1234-1234-123456789abc')
    expect(key.startsWith(userObjectPrefix(USER_A))).toBe(true)
    expect(isUserNamespacedKey(key, USER_A)).toBe(true)
    expect(isUserNamespacedKey(key, USER_B)).toBe(false)
    expect(key).not.toContain('发票')
    expect(key.endsWith('.pdf')).toBe(true)

    const htmlKey = buildObjectKey(USER_A, 'evil.html', fixedDate, '12345678-1234-1234-1234-123456789abc')
    expect(htmlKey.endsWith('.html')).toBe(false)

    const svgKey = buildObjectKey(USER_A, 'xss.svg', fixedDate, '12345678-1234-1234-1234-123456789abc')
    expect(svgKey.endsWith('.svg')).toBe(false)

    const mimeOverridden = buildObjectKey(
      USER_A,
      'payload.html',
      fixedDate,
      '12345678-1234-1234-1234-123456789abc',
      'image/png',
    )
    expect(mimeOverridden.endsWith('.png')).toBe(true)
    expect(mimeOverridden).not.toContain('.html')
  })

  it('enforces canDeleteObjectKey against non-karma keys and cross-user UUID namespaces', () => {
    expect(canDeleteObjectKey(`karma/${USER_A}/file.pdf`, USER_A, false)).toBe(true)
    expect(canDeleteObjectKey(`karma/${USER_B}/file.pdf`, USER_A, false)).toBe(false)
    expect(canDeleteObjectKey(`karma/${USER_B}/file.pdf`, USER_A, true)).toBe(false)
    expect(canDeleteObjectKey('other-site/logo.png', USER_A, true)).toBe(false)
    expect(canDeleteObjectKey('karma/../secret.pdf', USER_A, true)).toBe(false)
    expect(canDeleteObjectKey('karma/legacy/file.pdf', USER_A, false)).toBe(false)
    expect(canDeleteObjectKey('karma/legacy/file.pdf', USER_A, true)).toBe(true)
  })

  it('refuses direct deleteObject for non-karma keys', async () => {
    const deleteSpy = vi.fn(async () => undefined)
    const bucket = { delete: deleteSpy } as unknown as R2Bucket
    await expect(deleteObject({ IMG_BUCKET: bucket }, 'other/file.png')).rejects.toThrow(
      'Refusing to delete non-Karma R2 object key',
    )
    expect(deleteSpy).not.toHaveBeenCalled()
  })
})

describe('R2 upload magic byte detection', () => {
  it('detects JPEG, PNG, GIF, WEBP, PDF, HEIC and HEIF signatures', () => {
    expect(detectUploadMimeType(toArrayBuffer([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(detectUploadMimeType(toArrayBuffer([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png')
    expect(detectUploadMimeType(asciiBuffer('GIF89a...'))).toBe('image/gif')
    expect(detectUploadMimeType(asciiBuffer('RIFF1234WEBPdata'))).toBe('image/webp')
    expect(detectUploadMimeType(asciiBuffer('%PDF-1.7\n'))).toBe('application/pdf')
    expect(detectUploadMimeType(asciiBuffer('\0\0\0\x18ftypheic'))).toBe('image/heic')
    expect(detectUploadMimeType(asciiBuffer('\0\0\0\x18ftypmif1'))).toBe('image/heif')
  })

  it('rejects HTML, SVG, and arbitrary unknown payloads', () => {
    expect(detectUploadMimeType(asciiBuffer('<html><body>xss</body></html>'))).toBeNull()
    expect(detectUploadMimeType(asciiBuffer('<svg onload="alert(1)"></svg>'))).toBeNull()
    expect(detectUploadMimeType(toArrayBuffer([0x00, 0x01, 0x02]))).toBeNull()
  })

  it('matches declared and detected upload MIME types including HEIC/HEIF equivalence', () => {
    expect(isMatchingUploadMimeType('image/png', 'image/png')).toBe(true)
    expect(isMatchingUploadMimeType('image/heic', 'image/heif')).toBe(true)
    expect(isMatchingUploadMimeType('image/heif', 'image/heic')).toBe(true)
    expect(isMatchingUploadMimeType('image/png', 'image/jpeg')).toBe(false)
    expect(isMatchingUploadMimeType('image/png', null)).toBe(false)
  })
})

describe('R2 deleteObjects batching and confirmation', () => {
  it('retries and confirms deletion with lightweight single head check per attempt', async () => {
    let headCalls = 0
    const bucket = {
      delete: vi.fn(async () => undefined),
      head: vi.fn(async () => (++headCalls < 2 ? { key: `karma/${USER_A}/file.png` } : null)),
    } as unknown as R2Bucket

    vi.useFakeTimers()
    const pending = deleteObjects({ IMG_BUCKET: bucket }, [`karma/${USER_A}/file.png`])
    await vi.runAllTimersAsync()
    const result = await pending

    expect(result).toEqual({ deleted: 1, failed: [] })
    expect(headCalls).toBe(2)
  })

  it('reports storage cleanup pending when an object still exists after all retries', async () => {
    const head = vi.fn(async () => ({ key: `karma/${USER_A}/file.png` }))
    const bucket = {
      delete: vi.fn(async () => undefined),
      head,
    } as unknown as R2Bucket

    vi.useFakeTimers()
    const pending = deleteObjects({ IMG_BUCKET: bucket }, [`karma/${USER_A}/file.png`])
    await vi.runAllTimersAsync()
    const result = await pending

    expect(result).toEqual({ deleted: 0, failed: [`karma/${USER_A}/file.png`] })
    expect(head).toHaveBeenCalledTimes(3)
  })

  it('uses bulk chunked deletion without per-key head calls when deleting more than 10 keys', async () => {
    const deleteCalls: string[][] = []
    const headSpy = vi.fn(async () => null)
    const bucket = {
      delete: vi.fn(async (keys: string | string[]) => {
        deleteCalls.push(Array.isArray(keys) ? keys : [keys])
      }),
      head: headSpy,
    } as unknown as R2Bucket

    const keys = [
      ...Array.from({ length: 105 }, (_, index) => `karma/${USER_A}/file-${index}.png`),
      'other-bucket/should-be-ignored.png',
    ]

    const result = await deleteObjects({ IMG_BUCKET: bucket }, keys)
    expect(result).toEqual({ deleted: 105, failed: [] })
    expect(deleteCalls).toHaveLength(2)
    expect(deleteCalls[0]).toHaveLength(100)
    expect(deleteCalls[1]).toHaveLength(5)
    expect(headSpy).not.toHaveBeenCalled()
  })

  it('retries failed bulk chunks and records unrecoverable chunks as failed', async () => {
    let attempts = 0
    const bucket = {
      delete: vi.fn(async (keys: string | string[]) => {
        const list = Array.isArray(keys) ? keys : [keys]
        if (list.length === 5) {
          attempts += 1
          throw new Error('R2 temporary outage')
        }
      }),
      head: vi.fn(async () => null),
    } as unknown as R2Bucket

    const keys = Array.from({ length: 105 }, (_, index) => `karma/${USER_A}/bulk-${index}.png`)
    vi.useFakeTimers()
    const pending = deleteObjects({ IMG_BUCKET: bucket }, keys)
    await vi.runAllTimersAsync()
    const result = await pending

    expect(attempts).toBe(2)
    expect(result.deleted).toBe(100)
    expect(result.failed).toHaveLength(5)
    expect(result.failed[0]).toBe(`karma/${USER_A}/bulk-100.png`)
  })
})
