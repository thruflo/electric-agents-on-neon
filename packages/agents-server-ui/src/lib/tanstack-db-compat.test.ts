import { describe, expect, it } from 'vitest'
import { createTransaction } from '@tanstack/db'
import './tanstack-db-compat'

// The published agents-runtime (built against TanStack DB 0.6) awaits `tx.isPersisted.promise`;
// the bundle runs it on 1.0, which only has `tx.when('settled')`. Guards a silent break on a bump.
describe(`tanstack-db-compat`, () => {
  it(`restores isPersisted.promise on 1.0 transactions`, async () => {
    const ok = createTransaction({ mutationFn: async () => {} })
    ok.mutate(() => {})
    await expect(ok.isPersisted.promise).resolves.toBe(ok)
  })
})
