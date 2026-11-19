import type { Env } from '../_lib/types'
import { apiError } from '../_lib/http'

export const onRequest: PagesFunction<Env> = async ({ request }) => {
  return apiError(request, 'not_found', 'API route not found', 404)
}
