import type { Env } from './types'

export interface R2ObjectSummary { key: string; uploaded?: Date }
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
export const MAX_MULTIPART_BYTES = 11 * 1024 * 1024

export const MIME_TO_EXTENSION: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
}

export const ALLOWED_UPLOAD_TYPES = new Set(Object.keys(MIME_TO_EXTENSION))
const ALLOWED_EXTENSIONS = new Set(Object.values(MIME_TO_EXTENSION))
const USER_NAMESPACE_RE = /^karma\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//i
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heif'])
const DELETE_BATCH_SIZE = 100
const CONFIRM_MAX_KEYS = 10

export function userObjectPrefix(userId: string) { return `karma/${userId}/` }

export function isKarmaKey(key: string) {
  return typeof key === 'string'
    && key.startsWith('karma/')
    && key.length > 'karma/'.length
    && !key.includes('..')
    && !key.includes('\0')
}

export function extractKeyNamespaceUserId(key: string): string | null {
  const match = USER_NAMESPACE_RE.exec(key)
  return match ? match[1]!.toLowerCase() : null
}

export function isUserNamespacedKey(key: string, userId: string) {
  return isKarmaKey(key) && key.startsWith(userObjectPrefix(userId))
}

export function isOtherUsersNamespacedKey(key: string, userId: string) {
  const namespaceUserId = extractKeyNamespaceUserId(key)
  return namespaceUserId !== null && namespaceUserId !== userId.toLowerCase()
}

export function canDeleteObjectKey(key: string, userId: string, legacyOwnershipConfirmed = false) {
  if (!isKarmaKey(key)) return false
  if (isUserNamespacedKey(key, userId)) return true
  if (isOtherUsersNamespacedKey(key, userId)) return false
  return legacyOwnershipConfirmed
}

function asciiSlice(bytes: Uint8Array, start: number, end: number) {
  let result = ''
  for (let i = start; i < end && i < bytes.length; i += 1) {
    result += String.fromCharCode(bytes[i]!)
  }
  return result
}

export function detectUploadMimeType(buffer: ArrayBuffer): string | null {
  const bytes = new Uint8Array(buffer)
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return 'image/png'
  }
  if (bytes.length >= 6) {
    const gifHeader = asciiSlice(bytes, 0, 6)
    if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') return 'image/gif'
  }
  if (bytes.length >= 12 && asciiSlice(bytes, 0, 4) === 'RIFF' && asciiSlice(bytes, 8, 12) === 'WEBP') {
    return 'image/webp'
  }
  if (bytes.length >= 5 && asciiSlice(bytes, 0, 5) === '%PDF-') {
    return 'application/pdf'
  }
  if (bytes.length >= 12 && asciiSlice(bytes, 4, 8) === 'ftyp') {
    const brand = asciiSlice(bytes, 8, 12).toLowerCase()
    if (HEIF_BRANDS.has(brand)) {
      return brand.startsWith('heic') || brand.startsWith('heix') || brand.startsWith('hevc') || brand.startsWith('hevx')
        ? 'image/heic'
        : 'image/heif'
    }
  }
  return null
}

export function isMatchingUploadMimeType(declaredType: string, detectedType: string | null) {
  if (!detectedType) return false
  if (declaredType === detectedType) return true
  if (
    (declaredType === 'image/heic' || declaredType === 'image/heif')
    && (detectedType === 'image/heic' || detectedType === 'image/heif')
  ) {
    return true
  }
  return false
}

export function buildObjectKey(
  userId: string,
  fileName: string,
  now = new Date(),
  random = crypto.randomUUID(),
  contentType?: string,
) {
  const normalized = fileName.normalize('NFKC')
  const lastDot = normalized.lastIndexOf('.')
  const rawBase = lastDot > 0 ? normalized.slice(0, lastDot) : normalized
  const rawExt = lastDot > 0 ? normalized.slice(lastDot).toLowerCase() : ''
  const safeBase = rawBase.replace(/[^a-zA-Z0-9_-]/g, '').slice(-80) || 'attachment'
  const mappedExt = contentType ? MIME_TO_EXTENSION[contentType] : undefined
  const ext = mappedExt || (ALLOWED_EXTENSIONS.has(rawExt) ? rawExt : '')
  const month = String(now.getUTCMonth() + 1).padStart(2, '0')
  return `${userObjectPrefix(userId)}${now.getUTCFullYear()}/${month}/${now.getTime()}-${random.slice(0, 12)}-${safeBase}${ext}`
}

export async function headObject(env: Env, key: string) {
  return getBucket(env).head(key)
}

export async function putObject(env: Env, key: string, value: ArrayBuffer, contentType?: string, ownerId?: string) {
  const bucket = getBucket(env)
  await bucket.put(key, value, {
    httpMetadata: contentType ? { contentType } : undefined,
    customMetadata: ownerId ? { ownerId } : undefined,
  })
}

export async function deleteObject(env: Env, key: string) {
  if (!isKarmaKey(key)) throw new Error('Refusing to delete non-Karma R2 object key')
  await getBucket(env).delete(key)
}

const sleep = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds))

export async function deleteAndConfirm(bucket: R2Bucket, key: string, attempts = 3) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await bucket.delete(key)
      await sleep(50 * (attempt + 1))
      if (!await bucket.head(key)) return true
    } catch (error) {
      if (attempt === attempts - 1) throw error
      await sleep(50 * (attempt + 1))
    }
  }
  return false
}

async function deleteSmallBatchWithConfirm(bucket: R2Bucket, batch: string[], attempts = 3) {
  let remaining = [...batch]
  for (let attempt = 0; attempt < attempts && remaining.length > 0; attempt += 1) {
    try {
      await bucket.delete(remaining)
    } catch {
      if (attempt === attempts - 1) return remaining
      await sleep(50 * (attempt + 1))
      continue
    }

    await sleep(50 * (attempt + 1))
    const checks = await Promise.allSettled(remaining.map(key => bucket.head(key)))
    const nextRemaining: string[] = []
    checks.forEach((check, index) => {
      const key = remaining[index]!
      if (check.status === 'rejected' || check.value !== null) {
        nextRemaining.push(key)
      }
    })
    remaining = nextRemaining
  }
  return remaining
}

async function deleteBulkChunk(bucket: R2Bucket, chunk: string[], attempts = 2) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await bucket.delete(chunk)
      return [] as string[]
    } catch {
      if (attempt === attempts - 1) return chunk
      await sleep(100 * (attempt + 1))
    }
  }
  return chunk
}

export async function deleteObjects(env: Env, keys: string[]) {
  const bucket = getBucket(env)
  const unique = [...new Set(keys.filter(key => isKarmaKey(key)))]
  if (!unique.length) return { deleted: 0, failed: [] as string[] }

  const failed: string[] = []
  if (unique.length <= CONFIRM_MAX_KEYS) {
    const remaining = await deleteSmallBatchWithConfirm(bucket, unique)
    failed.push(...remaining)
  } else {
    for (let i = 0; i < unique.length; i += DELETE_BATCH_SIZE) {
      const chunk = unique.slice(i, i + DELETE_BATCH_SIZE)
      const chunkFailed = await deleteBulkChunk(bucket, chunk)
      failed.push(...chunkFailed)
    }
  }
  return { deleted: unique.length - failed.length, failed }
}

export async function listObjects(env: Env, prefix: string) {
  const bucket = getBucket(env)
  const objects: R2ObjectSummary[] = []
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix, cursor })
    objects.push(...page.objects.map(object => ({ key: object.key, uploaded: object.uploaded })))
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return objects
}

export function publicUrl(env: Env, key: string) {
  const domain = (env.R2_PUBLIC_DOMAIN || 'img.xuebz.com').replace(/^https?:\/\//, '').replace(/\/$/, '')
  return `https://${domain}/${key}`
}

function getBucket(env: Env) {
  if (!env.IMG_BUCKET) throw new Error('R2 bucket binding IMG_BUCKET is not configured')
  return env.IMG_BUCKET
}
