import { createRealtimeClient, pgTypeOids } from '@neon/realtime/client'
import type { RealtimeClient, SealedLiveQuery } from '@neon/realtime/client'

// Neon Realtime wiring for the app collections (replaces the Electric shape proxy).
//
// The local seal endpoint (scripts/seal-server.mjs, started by `pnpm dev` on :4438) maps a
// collection name to a fixed SQL template and returns `{query, url}`. Seals expire after 60 s;
// collections renew them through `refreshQuery`, which calls the same endpoint again.

export type SealCollection =
  | `entities`
  | `entity_types`
  | `runners`
  | `users`
  | `entity_effective_permissions`
  | `runner_runtime_diagnostics`

type SealResponse = { query: SealedLiveQuery<unknown>; url: string }

const SEAL_URL: string =
  (import.meta.env.VITE_NEON_AGENTS_SEAL_URL as string | undefined) ??
  `${window.location.protocol}//${window.location.hostname}:4438/seal`

// One multiplexed WebSocket per Realtime endpoint (in practice exactly one).
const clients = new Map<string, RealtimeClient>()

function getClient(url: string): RealtimeClient {
  const existing = clients.get(url)
  if (existing) return existing
  const client = createRealtimeClient({
    url,
    // Keep the Electric shape value types the UI's zod schemas expect: timestamps stay
    // PostgreSQL text and int8 becomes a number (Electric's `parser.int8: Number`).
    parsers: {
      [pgTypeOids.int8]: (value: string) => Number(value),
      [pgTypeOids.date]: (value: string) => value,
      [pgTypeOids.timestamp]: (value: string) => value,
      [pgTypeOids.timestamptz]: (value: string) => value,
    },
  })
  clients.set(url, client)
  return client
}

async function requestSeal(
  collection: SealCollection,
  params?: Record<string, string>
): Promise<SealResponse> {
  const res = await fetch(SEAL_URL, {
    method: `POST`,
    headers: { 'content-type': `application/json` },
    body: JSON.stringify({ collection, params }),
    cache: `no-store`,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => ``)
    throw new Error(`Seal ${collection} failed (${res.status}): ${detail}`)
  }
  return (await res.json()) as SealResponse
}

/**
 * Seal the query for `collection` and return the shared Realtime client plus a renewal callback
 * for `realtimeCollectionOptions({ client, query, refreshQuery })`.
 */
export async function sealCollectionQuery<Row>(
  collection: SealCollection,
  params?: Record<string, string>
): Promise<{
  client: RealtimeClient
  query: SealedLiveQuery<Row>
  refreshQuery: () => Promise<SealedLiveQuery<Row>>
}> {
  const { query, url } = await requestSeal(collection, params)
  return {
    client: getClient(url),
    query: query as SealedLiveQuery<Row>,
    refreshQuery: async () =>
      (await requestSeal(collection, params)).query as SealedLiveQuery<Row>,
  }
}
