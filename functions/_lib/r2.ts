import type { Env } from './types'

export interface R2ObjectSummary {
  key: string
  uploaded?: Date
}

export async function putObject(env: Env, key: string, value: ArrayBuffer, contentType?: string) {
  const bucket = getBucket(env)
  await bucket.put(key, value, {
    httpMetadata: contentType ? { contentType } : undefined,
  })
}

export async function deleteObject(env: Env, key: string) {
  const bucket = getBucket(env)
  await bucket.delete(key)
}

export async function deleteObjects(env: Env, keys: string[]) {
  const bucket = getBucket(env)
  const chunkSize = 1000

  for (let i = 0; i < keys.length; i += chunkSize) {
    await Promise.all(keys.slice(i, i + chunkSize).map(key => bucket.delete(key)))
  }
}

export async function listObjects(env: Env, prefix: string) {
  const bucket = getBucket(env)
  const objects: R2ObjectSummary[] = []
  let cursor: string | undefined

  do {
    const page = await bucket.list({ prefix, cursor })
    objects.push(...page.objects.map(object => ({
      key: object.key,
      uploaded: object.uploaded,
    })))
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)

  return objects
}

export function publicUrl(env: Env, key: string) {
  const domain = env.R2_PUBLIC_DOMAIN || 'img.xuebz.com'
  return `https://${domain}/${key}`
}

function getBucket(env: Env) {
  if (!env.IMG_BUCKET) {
    throw new Error('R2 bucket binding IMG_BUCKET is not configured')
  }
  return env.IMG_BUCKET
}
