import { describe, expect, it, vi } from 'vitest'
import { cleanupStorage } from '../functions/_lib/cleanup'

describe('database-first storage cleanup result', () => {
  it('turns an R2 infrastructure exception into pending keys', async () => {
    const deleter = vi.fn().mockRejectedValue(new Error('missing binding'))
    const result = await cleanupStorage({} as any, ['karma/u/a', 'karma/u/b'], deleter)
    expect(result).toEqual({ deleted: 0, failed: ['karma/u/a', 'karma/u/b'] })
  })
})
