import type { SupabaseClient } from '@supabase/supabase-js'
import type { AttachmentRecord, Env } from './types'
import { deleteObjects } from './r2'

const PAGE_SIZE = 500

function attachmentKeys(rows: Array<{ attachments?: AttachmentRecord[] | null }>) {
  return rows.flatMap(row => Array.isArray(row.attachments) ? row.attachments : [])
    .map(attachment => attachment?.key)
    .filter((key): key is string => typeof key === 'string' && key.length > 0)
}

async function collectUserAttachmentKeys(supabase: SupabaseClient, userId: string, ledgerId?: string) {
  const keys: string[] = []
  let offset = 0
  while (true) {
    let query = supabase.from('transactions').select('attachments').eq('user_id', userId)
    if (ledgerId) query = query.eq('ledger_id', ledgerId)
    const { data, error } = await query.range(offset, offset + PAGE_SIZE - 1)
    if (error) throw error
    keys.push(...attachmentKeys(data || []))
    if (!data || data.length < PAGE_SIZE) break
    offset += PAGE_SIZE
  }
  return keys
}

export async function cleanupStorage(env: Env, keys: string[], deleter = deleteObjects) {
  if (!keys.length) return { deleted: 0, failed: [] as string[] }
  try { return await deleter(env, keys) }
  catch (error) {
    console.error('R2 cleanup deferred after database deletion:', error)
    return { deleted: 0, failed: [...new Set(keys)] }
  }
}

function migrationError(error: { message?: string; code?: string }) {
  return error.code === 'PGRST202' || error.message?.includes('Could not find the function')
}

export async function cleanupTransaction(env: Env, supabase: SupabaseClient, userId: string, transactionId: string) {
  const { data: transaction, error: fetchError } = await supabase
    .from('transactions')
    .select('attachments')
    .eq('id', transactionId)
    .eq('user_id', userId)
    .maybeSingle()
  if (fetchError) throw fetchError
  if (!transaction) throw new Error('Transaction not found or permission denied')

  const { error, count } = await supabase
    .from('transactions')
    .delete({ count: 'exact' })
    .eq('id', transactionId)
    .eq('user_id', userId)
  if (error) throw error
  if (!count) throw new Error('Transaction was not deleted')

  return cleanupStorage(env, attachmentKeys([transaction]))
}

export async function cleanupLedger(env: Env, supabase: SupabaseClient, userId: string, ledgerId: string) {
  const keys = await collectUserAttachmentKeys(supabase, userId, ledgerId)
  const { error } = await supabase.rpc('karma_delete_ledger', {
    target_user_id: userId,
    target_ledger_id: ledgerId,
  })
  if (error) {
    if (migrationError(error)) throw new Error('migration_required')
    throw error
  }
  return cleanupStorage(env, keys)
}

export async function cleanupAccount(env: Env, supabase: SupabaseClient, userId: string, revokeAccess = true) {
  const keys = await collectUserAttachmentKeys(supabase, userId)
  const { error } = await supabase.rpc('karma_cleanup_user_data', {
    target_user_id: userId,
    revoke_access: revokeAccess,
  })
  if (error) {
    if (migrationError(error)) throw new Error('migration_required')
    throw error
  }
  return cleanupStorage(env, keys)
}
