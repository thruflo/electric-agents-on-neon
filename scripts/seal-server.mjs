// Local seal endpoint for the console UI (replaces the agents-server Electric shape proxy).
//
// POST /seal {collection, params?: {runnerId}} -> {query: SealedLiveQuery, url: NEON_REALTIME_URL}
//
// The UI never sends SQL: each collection maps to a fixed, byte-stable SQL template from the
// allowlist below, so a renewal (`refreshQuery`) seals the same fingerprint. Seals expire after
// 60 s (hard-coded in @neon/realtime), the UI renews them. Localhost POC: no auth, so every query is
// scoped to the tenant only (the agents-server's `permissionBypass` shape). Column lists mirror the
// published agents-server Electric proxy (`electric-proxy-router`), plus
// `entity_types.externally_writable_collections` which the vendored UI reads.
import { createRealtime, rawSql } from '@neon/realtime/server';

export const SEAL_QUERIES = {
  entities: {
    sql: `SELECT url, type, status, dispatch_policy, tags, COALESCE(spawn_args, '{}'::jsonb) AS spawn_args, sandbox, parent, created_by, type_revision, inbox_schemas, state_schemas, created_at, updated_at FROM entities WHERE tenant_id = $1`,
  },
  entity_types: {
    sql: `SELECT name, description, creation_schema, inbox_schemas, state_schemas, slash_commands, serve_endpoint, default_dispatch_policy, externally_writable_collections, revision, created_at, updated_at FROM entity_types WHERE tenant_id = $1`,
  },
  runners: {
    sql: `SELECT id, owner_principal, label, kind, admin_status, wake_stream, sandbox_profiles, created_at, updated_at FROM runners WHERE tenant_id = $1`,
  },
  users: {
    sql: `SELECT id, display_name, email, avatar_url, created_at, updated_at FROM users WHERE tenant_id = $1`,
  },
  entity_effective_permissions: {
    sql: `SELECT id, entity_url, source_entity_url, source_grant_id, permission, subject_kind, subject_value, expires_at, created_at FROM entity_effective_permissions WHERE tenant_id = $1`,
  },
};

/** Database name embedded in every capability: the DATABASE_URL path. */
export function realtimeDbName(env = process.env) {
  if (!env.DATABASE_URL) throw new Error('set DATABASE_URL to derive the Realtime database name');
  return decodeURIComponent(new URL(env.DATABASE_URL).pathname.replace(/^\//, ''));
}

export function createSealer(env = process.env) {
  if (!env.NEON_REALTIME_SECRET) throw new Error('NEON_REALTIME_SECRET is not set');
  const realtime = createRealtime({
    secret: env.NEON_REALTIME_SECRET,
    db: realtimeDbName(env),
    debugMode: true, // localhost only: full DB diagnostics in subscription errors
  });
  const tenantId = 'default'; // agents-server's tenant (the Function doesn't set one)

  return async function seal(collection, params = {}) {
    const def = Object.hasOwn(SEAL_QUERIES, collection) ? SEAL_QUERIES[collection] : undefined;
    if (!def) throw Object.assign(new Error(`unknown collection: ${collection}`), { status: 400 });
    const values = [tenantId];
    for (const name of def.params ?? []) {
      const v = params?.[name];
      if (typeof v !== 'string' || v.length === 0) {
        throw Object.assign(new Error(`missing string param: ${name}`), { status: 400 });
      }
      values.push(v);
    }
    return realtime.seal({ query: rawSql(def.sql, values) });
  };
}

/**
 * Request handler for `POST /seal`. Returns false for any other path, so it can be mounted as middleware (scripts/dev.mjs
 * mounts it on the Vite dev server). Same origin only: no CORS headers (a sealed query is a Realtime read capability).
 */
export function createSealHandler(env = process.env) {
  const seal = createSealer(env);
  const realtimeUrl = env.NEON_REALTIME_URL;
  if (!realtimeUrl) throw new Error('NEON_REALTIME_URL is not set');
  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  return async function handleSeal(req, res) {
    if (new URL(req.url, 'http://x').pathname !== '/seal') return false;
    if (req.method !== 'POST') {
      send(res, 405, { error: 'POST /seal' });
    } else {
      try {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const { collection, params } = JSON.parse(raw || '{}');
        const query = await seal(collection, params);
        send(res, 200, { query, url: realtimeUrl });
      } catch (err) {
        send(res, err.status ?? 500, { error: String(err.message ?? err) });
      }
    }
    return true;
  };
}
