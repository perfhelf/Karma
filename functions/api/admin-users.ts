import type { Env } from '../_lib/types'
import { emptyOptionsResponse, errorMessage, jsonResponse, methodNotAllowed, readJsonBody } from '../_lib/http'
import { deleteObjects } from '../_lib/r2'
import { requireAdmin } from '../_lib/supabase'

interface AdminBody {
  email?: string
  password?: string
  userId?: string
  action?: string
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const methods = 'GET, POST, PUT, DELETE, PATCH, OPTIONS'

  if (request.method === 'OPTIONS') return emptyOptionsResponse(request, methods)

  try {
    const admin = await requireAdmin(request, env)
    if ('error' in admin) {
      return jsonResponse(request, { error: admin.error }, admin.error === 'Admin access required' ? 403 : 401, methods)
    }

    const supabase = admin.supabase

    if (request.method === 'GET') {
      const allUsers: unknown[] = []
      let page = 1
      const perPage = 1000
      let hasMore = true

      while (hasMore) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage })
        if (error) throw error

        if (data.users.length > 0) {
          allUsers.push(...data.users)
          hasMore = data.users.length === perPage
          page += 1
        } else {
          hasMore = false
        }
      }

      return jsonResponse(request, { users: allUsers }, 200, methods)
    }

    if (!['POST', 'PUT', 'DELETE', 'PATCH'].includes(request.method)) {
      return methodNotAllowed(request, methods)
    }

    const body = await readJsonBody<AdminBody>(request)

    if (request.method === 'POST') {
      if (!body.email || !body.password) {
        return jsonResponse(request, { error: 'Email and password required' }, 400, methods)
      }

      const { data, error } = await supabase.auth.admin.createUser({
        email: body.email,
        password: body.password,
        email_confirm: true,
      })

      if (error) throw error
      return jsonResponse(request, { user: data.user }, 201, methods)
    }

    if (request.method === 'PUT') {
      if (!body.userId) {
        return jsonResponse(request, { error: 'User ID required' }, 400, methods)
      }

      const updateData: Record<string, string> = {}
      if (body.email) updateData.email = body.email
      if (body.password) updateData.password = body.password

      const { data, error } = await supabase.auth.admin.updateUserById(body.userId, updateData)
      if (error) throw error
      return jsonResponse(request, { user: data.user }, 200, methods)
    }

    if (request.method === 'DELETE') {
      if (!body.userId) {
        return jsonResponse(request, { error: 'User ID required' }, 400, methods)
      }

      await cleanupUserData(env, supabase, body.userId)

      const { error } = await supabase.auth.admin.deleteUser(body.userId)
      if (error) throw error

      return jsonResponse(request, { success: true }, 200, methods)
    }

    if (request.method === 'PATCH') {
      if (!body.userId || body.action !== 'revoke') {
        return jsonResponse(request, { error: 'User ID and action required' }, 400, methods)
      }

      await cleanupUserData(env, supabase, body.userId)

      return jsonResponse(request, { success: true }, 200, methods)
    }

    return methodNotAllowed(request, methods)
  } catch (error) {
    console.error('Admin API error:', error)
    return jsonResponse(request, { error: errorMessage(error) }, 500, methods)
  }
}

async function cleanupUserData(env: Env, supabase: any, userId: string) {
  await supabase.from('karma_authorized_users').delete().eq('user_id', userId)

  const { data: transactions } = await supabase
    .from('transactions')
    .select('attachments')
    .eq('user_id', userId)

  const keysToDelete: string[] = []

  for (const transaction of transactions || []) {
    if (!Array.isArray(transaction.attachments)) continue

    for (const attachment of transaction.attachments) {
      if (attachment?.key) keysToDelete.push(attachment.key)
    }
  }

  if (keysToDelete.length > 0) {
    console.log(`Deleting ${keysToDelete.length} attachments from R2 for user ${userId}`)
    try {
      await deleteObjects(env, keysToDelete)
    } catch (error) {
      console.error('R2 delete failed for user cleanup', error)
    }
  }

  await supabase.from('transactions').delete().eq('user_id', userId)
  await supabase.from('categories').delete().eq('user_id', userId)
  await supabase.from('ledgers').delete().eq('user_id', userId)
  await supabase.from('user_settings').delete().eq('user_id', userId)
  await supabase.from('profiles').delete().eq('id', userId)
}
