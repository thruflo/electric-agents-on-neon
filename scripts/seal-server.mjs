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
import { createServer } from 'node:http';
import { createRealtime, rawSql } from '@neon/realtime/server';

export const SEAL_QUERIES = {
  entities: {
    sql: `SELECT url, type, status, dispatch_policy, tags, spawn_args, sandbox, parent, created_by, type_revision, inbox_schemas, state_schemas, created_at, updated_at FROM entities WHERE tenant_id = $1`,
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
  runner_runtime_diagnostics: {
    sql: `SELECT runner_id, owner_principal, wake_stream_offset, last_seen_at, liveness_lease_expires_at, diagnostics, updated_at FROM runner_runtime_diagnostics WHERE tenant_id = $1 AND runner_id = $2`,
    params: ['runnerId'],
  },
};

/** Database name embedded in every capability: NEON_REALTIME_DB, else the DATABASE_URL path. */
export function realtimeDbName(env = process.env) {
  if (env.NEON_REALTIME_DB) return env.NEON_REALTIME_DB;
  const url = env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL;
  if (!url) throw new Error('set DATABASE_URL (or NEON_REALTIME_DB) to derive the Realtime database name');
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, '')) || 'neondb';
}

export function createSealer(env = process.env) {
  if (!env.NEON_REALTIME_SECRET) throw new Error('NEON_REALTIME_SECRET is not set');
  const realtime = createRealtime({
    secret: env.NEON_REALTIME_SECRET,
    db: realtimeDbName(env),
    debugMode: true, // localhost only: full DB diagnostics in subscription errors
  });
  const tenantId = env.AGENTS_TENANT_ID ?? 'default';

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

/** Minimal CORS-enabled HTTP server: the UI is served from :4437, this runs on :4438. */
export function startSealServer({ port, env = process.env, log = console.log } = {}) {
  const seal = createSealer(env);
  const realtimeUrl = env.NEON_REALTIME_URL;
  if (!realtimeUrl) throw new Error('NEON_REALTIME_URL is not set');
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
  };
  const send = (res, status, body) => {
    res.writeHead(status, { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const server = createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      return res.end();
    }
    if (req.method !== 'POST' || new URL(req.url, 'http://x').pathname !== '/seal') {
      return send(res, 404, { error: 'POST /seal' });
    }
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const { collection, params } = JSON.parse(raw || '{}');
      const query = await seal(collection, params);
      send(res, 200, { query, url: realtimeUrl });
    } catch (err) {
      send(res, err.status ?? 500, { error: String(err.message ?? err) });
    }
  });
  server.listen(port, () => log(`[seal] http://localhost:${port}/seal`));
  return server;
}
