import { describe, expect, it } from 'vitest'
import type { SealCollection } from './realtime'

// Exhaustive at typecheck time: adding a SealCollection without listing it here fails tsc.
const SEAL_COLLECTIONS: Record<SealCollection, true> = {
  entities: true,
  entity_types: true,
  runners: true,
  users: true,
  entity_effective_permissions: true,
}

describe(`seal allowlist`, () => {
  it(`scripts/seal-server.mjs has a query for every SealCollection, and no others`, async () => {
    const url = new URL(`../../../../scripts/seal-server.mjs`, import.meta.url)
    const { SEAL_QUERIES } = (await import(/* @vite-ignore */ url.href)) as {
      SEAL_QUERIES: Record<string, { sql: string }>
    }
    expect(Object.keys(SEAL_QUERIES).sort()).toEqual(
      Object.keys(SEAL_COLLECTIONS).sort()
    )
  })
})
