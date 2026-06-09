import type { Env } from '../_lib/types'
import { jsonResponse } from '../_lib/http'

export const onRequest: PagesFunction<Env> = async ({ request }) => {
  return jsonResponse(request, { error: 'API endpoint not found' }, 404)
}
