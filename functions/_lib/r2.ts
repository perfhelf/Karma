import type { Env } from './types'

export interface R2ObjectSummary { key: string; uploaded?: Date }
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
export const ALLOWED_UPLOAD_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'])

export function userObjectPrefix(userId: string) { return `karma/${userId}/` }
export function isUserNamespacedKey(key: string, userId: string) { return key.startsWith(userObjectPrefix(userId)) }
export function canDeleteObjectKey(key: string, userId: string, legacyOwnershipConfirmed = false) {
  return key.startsWith('karma/') && (isUserNamespacedKey(key, userId) || legacyOwnershipConfirmed)
}

export function buildObjectKey(userId: string, fileName: string, now = new Date(), random = crypto.randomUUID()) {
  const safeName = fileName.normalize('NFKC').replace(/[^a-zA-Z0-9._-]/g, '').slice(-120) || 'attachment'
  const month = String(now.getUTCMonth() + 1).padStart(2, '0')
  return `${userObjectPrefix(userId)}${now.getUTCFullYear()}/${month}/${now.getTime()}-${random.slice(0, 12)}-${safeName}`
}

export async function putObject(env: Env, key: string, value: ArrayBuffer, contentType?: string, ownerId?: string) {
  const bucket = getBucket(env)
  await bucket.put(key, value, {
    httpMetadata: contentType ? { contentType } : undefined,
    customMetadata: ownerId ? { ownerId } : undefined,
  })
}

export async function deleteObject(env: Env, key: string) { await getBucket(env).delete(key) }

const sleep = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds))

async function deleteAndConfirm(bucket: R2Bucket, key: string, attempts = 3) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await bucket.delete(key)
      await sleep(250 * (attempt + 1))
      if (!await bucket.head(key)) {
        // A just-finished upload can briefly race a delete. Require stable absence
        // before reporting success so a late object commit becomes cleanup-pending.
        await sleep(3_000)
        if (!await bucket.head(key)) return true
      }
    } catch (error) {
      if (attempt === attempts - 1) throw error
    }
  }
  return false
}

export async function deleteObjects(env: Env, keys: string[]) {
  const bucket = getBucket(env)
  const unique = [...new Set(keys.filter(Boolean))]
  const failed: string[] = []
  for (let i = 0; i < unique.length; i += 100) {
    const batch = unique.slice(i, i + 100)
    const results = await Promise.allSettled(batch.map(key => deleteAndConfirm(bucket, key)))
    results.forEach((result, index) => {
      if (result.status === 'rejected' || !result.value) failed.push(batch[index]!)
    })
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
