import type { SupabaseClient } from '@supabase/supabase-js'
import type { AttachmentRecord, Env } from './types'
import { deleteObjects, headObject, isKarmaKey, isOtherUsersNamespacedKey, isUserNamespacedKey } from './r2'

const PAGE_SIZE = 500

export class CleanupError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, message: string, status: number) {
    super(message)
    this.name = 'CleanupError'
    this.code = code
    this.status = status
  }
}

export function attachmentKeys(
  rows: Array<{ attachments?: AttachmentRecord[] | null }>,
  targetUserId?: string,
) {
  const result = new Set<string>()
  for (const row of rows) {
    if (!Array.isArray(row.attachments)) continue
    for (const attachment of row.attachments) {
      const key = attachment?.key
      if (typeof key !== 'string' || !isKarmaKey(key)) continue
      if (targetUserId && isOtherUsersNamespacedKey(key, targetUserId)) continue
      result.add(key)
    }
  }
  return [...result]
}

async function collectUserAttachmentKeys(supabase: SupabaseClient, userId: string, ledgerId?: string) {
  const keys = new Set<string>()
  let lastId: string | null = null

  while (true) {
    let query = supabase
      .from('transactions')
      .select('id, attachments')
      .eq('user_id', userId)
      .not('attachments', 'is', null)
      .neq('attachments', '[]')
      .order('id', { ascending: true })
      .limit(PAGE_SIZE)

    if (ledgerId) query = query.eq('ledger_id', ledgerId)
    if (lastId !== null) query = query.gt('id', lastId)

    const { data, error } = await query
    if (error) throw error

    const rows = (data || []) as Array<{ id: string; attachments?: AttachmentRecord[] | null }>
    for (const key of attachmentKeys(rows, userId)) {
      keys.add(key)
    }
    if (rows.length < PAGE_SIZE) break
    lastId = rows[rows.length - 1]!.id
  }

  return [...keys]
}

export async function resolveDeletableAttachmentKeys(
  env: Env,
  supabase: SupabaseClient,
  targetUserId: string,
  candidateKeys: string[],
) {
  const deletable: string[] = []
  const deferred: string[] = []
  const unique = [...new Set(candidateKeys)]

  for (const key of unique) {
    if (!isKarmaKey(key)) continue
    if (isUserNamespacedKey(key, targetUserId)) {
      deletable.push(key)
      continue
    }
    if (isOtherUsersNamespacedKey(key, targetUserId)) {
      continue
    }

    // Legacy karma/<file> key without userId subdirectory:
    // verify R2 ownerId metadata and confirm no remaining transaction references it.
    try {
      const metadata = await headObject(env, key)
      if (!metadata) continue
      const ownerId = metadata.customMetadata?.ownerId
      if (ownerId && ownerId !== targetUserId) continue
    } catch (error) {
      console.error('Failed to verify R2 metadata for legacy attachment; deferring cleanup:', key, error)
      deferred.push(key)
      continue
    }

    const { data: refs, error: refError } = await supabase
      .from('transactions')
      .select('id')
      .contains('attachments', [{ key }])
      .limit(1)

    if (refError) {
      console.error('Failed to verify DB references for legacy attachment; deferring cleanup:', key, refError)
      deferred.push(key)
      continue
    }
    if (refs && refs.length > 0) continue

    deletable.push(key)
  }

  return { deletable, deferred }
}

export async function cleanupStorage(env: Env, keys: string[], deleter = deleteObjects) {
  const safeKeys = [...new Set(keys.filter(key => isKarmaKey(key)))]
  if (!safeKeys.length) return { deleted: 0, failed: [] as string[] }
  try { return await deleter(env, safeKeys) }
  catch (error) {
    console.error('R2 cleanup deferred after database deletion:', error)
    return { deleted: 0, failed: safeKeys }
  }
}

async function cleanupOwnedStorage(env: Env, supabase: SupabaseClient, userId: string, candidateKeys: string[]) {
  if (!candidateKeys.length) return { deleted: 0, failed: [] as string[] }
  const { deletable, deferred } = await resolveDeletableAttachmentKeys(env, supabase, userId, candidateKeys)
  const storage = await cleanupStorage(env, deletable)
  return {
    deleted: storage.deleted,
    failed: [...new Set([...storage.failed, ...deferred])],
  }
}

function migrationError(error: { message?: string; code?: string }) {
  return error.code === 'PGRST202' || error.message?.includes('Could not find the function')
}

function notFoundRpcError(error: { message?: string }) {
  return Boolean(error.message?.toLowerCase().includes('not found'))
}

export async function cleanupTransaction(env: Env, supabase: SupabaseClient, userId: string, transactionId: string) {
  const { data: transaction, error: fetchError } = await supabase
    .from('transactions')
    .select('attachments')
    .eq('id', transactionId)
    .eq('user_id', userId)
    .maybeSingle()
  if (fetchError) throw fetchError
  if (!transaction) throw new CleanupError('not_found', 'Transaction not found', 404)

  const { error, count } = await supabase
    .from('transactions')
    .delete({ count: 'exact' })
    .eq('id', transactionId)
    .eq('user_id', userId)
  if (error) throw error
  if (!count) throw new CleanupError('not_found', 'Transaction not found', 404)

  return cleanupOwnedStorage(env, supabase, userId, attachmentKeys([transaction], userId))
}

export async function cleanupLedger(env: Env, supabase: SupabaseClient, userId: string, ledgerId: string) {
  const keys = await collectUserAttachmentKeys(supabase, userId, ledgerId)
  const { error } = await supabase.rpc('karma_delete_ledger', {
    target_user_id: userId,
    target_ledger_id: ledgerId,
  })
  if (error) {
    if (migrationError(error)) {
      throw new CleanupError('migration_required', 'Database hardening migration 07 must be applied before cleanup', 503)
    }
    if (notFoundRpcError(error)) {
      throw new CleanupError('not_found', 'Ledger not found', 404)
    }
    throw error
  }
  return cleanupOwnedStorage(env, supabase, userId, keys)
}

export async function cleanupAccount(env: Env, supabase: SupabaseClient, userId: string, revokeAccess = true) {
  const keys = await collectUserAttachmentKeys(supabase, userId)
  const { error } = await supabase.rpc('karma_cleanup_user_data', {
    target_user_id: userId,
    revoke_access: revokeAccess,
  })
  if (error) {
    if (migrationError(error)) {
      throw new CleanupError('migration_required', 'Database hardening migration 07 must be applied before cleanup', 503)
    }
    throw error
  }
  return cleanupOwnedStorage(env, supabase, userId, keys)
}
