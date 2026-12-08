// `agents` Neon Function: the Electric Agents agents-server (npm @electric-ax/agents-server, patched to export
// ElectricAgentsServer from `./entrypoint`) running in the Function instead of on a laptop behind a tunnel.
// Self-contained: all config from process.env (defaults below), no network at import time. The server starts lazily,
// once per isolate, on the first request (migrations, wake registry / cron / manifest rehydrate, scheduler, tag outbox
// drainer, PG LISTEN); then every request goes to its fetch-style handleRequest(). It still needs a node:http
// listener to consider itself started, so it binds a throwaway 127.0.0.1:0 that nothing calls.
//
// Env (Neon injects DATABASE_URL, DATABASE_URL_UNPOOLED, NEON_BRANCH_ID, NEON_FUNCTION_HOST_SUFFIX):
//   ELECTRIC_AGENTS_WEBHOOK_SIGNING_PRIVATE_KEY  required. Ed25519 PEM (`\n`-escaped) or JWK. Must be fixed: handlers
//                                     verify wake signatures against $base/__ds/jwks.json, and isolates must agree.
//   DURABLE_STREAMS_TOKEN             bearer for the DS Function (at functionBaseUrl('durablestreams') + /v1/stream).
//   AGENTS_TOKEN                      required, see "Auth".
//   DATABASE_URL                      the pool (queries, transactions, migrations): Neon's PgBouncer (transaction mode),
//                                     so connections a frozen/evicted isolate leaves behind are PgBouncer client
//                                     connections, not Postgres backends. `prepare=false` (no named prepared statements),
//                                     idle_timeout=20 s, max 5 per isolate (upstream default 100), agents-fn-pool.
//   DATABASE_URL_UNPOOLED             direct, only for the two session-bound connections per isolate: the leader lock
//                                     (pg_try_advisory_lock; agents-fn-lock) and the scheduler's LISTEN (patch:
//                                     ELECTRIC_AGENTS_LISTEN_DATABASE_URL; agents-fn-listen). Both set
//                                     idle_session_timeout=90s and ping every 20 s, so Postgres reaps them ~90 s after
//                                     their isolate freezes or dies (a frozen process can't close its own sockets).
// This Function's own stable URL (stored in DS subscriptions, handed to handlers) is functionBaseUrl('agents'). Claim
// write tokens are HMAC-signed with HMAC(signing key, 'claim-tokens'), valid on any isolate for 1 h (see patch).
//
// Isolates: Neon routes roughly one concurrent request per isolate, so a busy run boots many isolates, each with
// its own agents-server. One of them is the leader (PG advisory lock on a dedicated session): it alone rehydrates
// cron schedules and runs the scheduler, tag outbox drainer and bridge managers. Followers only serve HTTP. An isolate
// tries the lock when it starts and, as a follower, again at the start of each keepwarm hold (the cron lands on some
// isolate every minute), and promotes itself if the leader is gone (its lock session has idle_session_timeout 90 s and
// pings every 20 s, so a frozen or evicted leader frees the lock). A leader that loses its lock session demotes and
// never promotes again. Keepwarm: `GET /_fn/keepwarm/<key>` (cron, every minute) holds its response open 55 s, so an
// isolate (scheduler / drainer / LISTEN) stays up between requests (waitUntil from a trigger invocation failed with
// `acquire_busy_lock returned 403`).
//
// Auth (step 5c; the Function URL is public). AGENTS_TOKEN (required; unset -> every gated request gets 503) is a
// shared secret. Every request needs `x-agents-token: $AGENTS_TOKEN` (handler Functions: their Authorization header
// already carries claim/write tokens) or `Authorization: Bearer $AGENTS_TOKEN` (CLI via ELECTRIC_AGENTS_SERVER_HEADERS,
// register, the `pnpm dev` console proxy; stripped before agents-server sees it), except:
//   /_fn/health (minimal; 503 if misconfigured or the last start failed), /_fn/logs (own bearer),
//   /_fn/keepwarm/<keepwarmKey> (cron can't send headers, so the secret is in the path: sha256('keepwarm\0' + token),
//   see neon.ts; any other /_fn/keepwarm* gets 204 at once, without starting a server),
//   GET /__ds/jwks.json (public key), POST /_electric/subscription-webhooks/* (DS can't add headers; agents-server
//   verifies DS's Webhook-Signature against the DS JWKS).
// agents-server's dev-principal fallback is OFF. Its authenticateRequest hook gives admitted requests that carry no
// Electric-Principal (DS webhooks, handler stream reads and wake callbacks) `system:dev-local`, as before; a token
// holder's Electric-Principal header (CLI `user:<id>`, handlers' entity principal) is used as sent.
//   AGENTS_REQUEST_GRACE_MS           default 5000: waitUntil after each request, for work agents-server does after
//                                     responding (wake evaluation and delivery after a stream append).
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { functionBaseUrl } from '@neon/env';
import { waitUntil } from '@neon/functions';
import type { ElectricAgentsServer } from '@electric-ax/agents-server/entrypoint';
import pg from 'pg';
import { embeddedMigrations } from './migrations.js';

const env = process.env;
const instanceId = randomUUID().slice(0, 8);
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const KEEPWARM_HOLD_MS = 55_000;
const DIRECT_IDLE = '90s'; // idle_session_timeout of the two direct sessions (pinged every 20 s)
const LEADER_KEY = 'electric-agents-leader:default';

let server: ElectricAgentsServer | undefined;
let starting: Promise<ElectricAgentsServer> | undefined;
let role: 'leader' | 'follower' | 'demoted' = 'follower';
let lockClient: pg.Client | undefined;

const FOLLOWER_RUNTIME_OPTIONS = {
  rehydrateOnStart: false,
  startScheduler: false,
  startTagStreamOutboxDrainer: false,
  startEntityBridgeManager: false,
  startPgSyncBridgeManager: false,
};

/** `url` with `params` set (existing values kept unless `override`). */
function withParams(url: string, params: Record<string, string>, override = false): string {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) if (override || !u.searchParams.has(k)) u.searchParams.set(k, v);
  return u.toString();
}

async function tryLeaderLock(): Promise<boolean> {
  const c = new pg.Client({ connectionString: env.DATABASE_URL_UNPOOLED, application_name: 'agents-fn-lock' });
  try {
    await c.connect();
    await c.query(`select set_config('idle_session_timeout', $1, false)`, [DIRECT_IDLE]);
    const { rows } = await c.query('select pg_try_advisory_lock(hashtext($1)) as ok', [LEADER_KEY]);
    if (!rows[0]?.ok) {
      await c.end();
      return false;
    }
    lockClient = c;
    // Losing the lock session in any way (error, end, failed ping) = stepping down: a follower may already hold it.
    c.on('error', (err) => void demote(`leader lock session lost: ${err.message}`));
    const ping = setInterval(() => void c.query('select 1').catch((err) => demote(`leader lock ping failed: ${err.message}`)), 20_000);
    c.on('end', () => {
      clearInterval(ping);
      void demote('leader lock session ended');
    });
    return true;
  } catch (err) {
    await c.end().catch(() => {});
    console.error(`[agents-fn ${instanceId}] leader lock attempt failed`, err);
    return false;
  }
}

// The server's standalone runtime: the pieces a follower didn't start.
type StandaloneRuntime = {
  runtime: { rehydrateCronSchedules(): Promise<void> };
  scheduler: { start(): Promise<void>; stop(): Promise<void> };
  tagStreamOutboxDrainer: { start(): void; stop(): Promise<void> };
  entityBridgeManager?: { start(): Promise<void>; stop(): Promise<void> };
  pgSyncBridgeManager?: { start?(): Promise<void>; stop?(): Promise<void> };
};
const standalone = () => (server as unknown as { standaloneRuntime?: StandaloneRuntime } | undefined)?.standaloneRuntime;
let promoted = false; // follower that started the leader-only loops itself (server.stop() won't stop those)

/** Follower: take the lock if it's free and start the leader-only loops. */
async function promote() {
  if (role !== 'follower' || !server || !(await tryLeaderLock())) return;
  const rt = standalone()!;
  const t0 = Date.now();
  role = 'leader';
  promoted = true;
  await rt.runtime.rehydrateCronSchedules();
  await rt.entityBridgeManager?.start();
  await rt.pgSyncBridgeManager?.start?.();
  rt.tagStreamOutboxDrainer.start();
  await rt.scheduler.start();
  console.log(`[agents-fn ${instanceId}] promoted to leader in ${Date.now() - t0} ms`);
}

async function stopLoops() {
  const rt = standalone();
  if (rt) await Promise.allSettled([rt.scheduler.stop(), rt.tagStreamOutboxDrainer.stop(), rt.entityBridgeManager?.stop(), rt.pgSyncBridgeManager?.stop?.()]);
}

async function demote(reason: string) {
  if (role !== 'leader') return;
  console.error(`[agents-fn ${instanceId}] ${reason}; stopping leader loops`);
  role = 'demoted'; // never re-promote this isolate
  // Release the lock if the session is in fact still up (e.g. only a ping timed out), so a follower can promote.
  void lockClient?.end().catch(() => {});
  lockClient = undefined;
  await stopLoops();
}

// Function logs only show invocations, not stdout. Keep the last lines of this isolate's stdout/stderr (agents-server
// logs JSON lines there) for `GET /_fn/logs` (bearer DURABLE_STREAMS_TOKEN). Best-effort: each call reads whichever
// isolate it lands on (see x-agents-instance).
const logRing: string[] = [];
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream) as (...a: unknown[]) => boolean;
  stream.write = ((chunk: unknown, ...rest: unknown[]) => {
    for (const line of String(chunk).split('\n')) if (line) logRing.push(`${new Date().toISOString()} ${line}`);
    if (logRing.length > 2000) logRing.splice(0, logRing.length - 2000);
    return write(chunk, ...rest);
  }) as typeof stream.write;
}

// ---- Auth gate (see header). -------------------------------------------------------------------------------------
const sha = (v: string) => createHash('sha256').update(v).digest();
const TOKEN_HASH = env.AGENTS_TOKEN ? sha(env.AGENTS_TOKEN) : undefined;
const tokenOk = (v: string | null | undefined) => !!TOKEN_HASH && !!v && timingSafeEqual(sha(v), TOKEN_HASH);
// Cron path secret (neon.ts computes the same): /_fn/keepwarm/<KEEPWARM_KEY>.
const KEEPWARM_KEY = env.AGENTS_TOKEN ? createHash('sha256').update(`keepwarm\0${env.AGENTS_TOKEN}`).digest('hex').slice(0, 32) : undefined;
const keepwarmOk = (pathname: string) => !!KEEPWARM_KEY && tokenEq(pathname.slice('/_fn/keepwarm/'.length), KEEPWARM_KEY);
const tokenEq = (a: string, b: string) => timingSafeEqual(sha(a), sha(b));
const isExempt = (method: string, pathname: string) =>
  (method === 'GET' && pathname === '/__ds/jwks.json') ||
  (method === 'POST' && pathname.startsWith('/_electric/subscription-webhooks/'));
// Requests that passed the gate (the authenticateRequest hook only grants a principal to these).
const admitted = new WeakSet<Request>();
const SYSTEM_PRINCIPAL = { kind: 'system', id: 'dev-local', key: 'system:dev-local', url: '/principal/system%3Adev-local' };
const authenticateRequest = (request: Request) =>
  admitted.has(request) && !request.headers.has('electric-principal') ? SYSTEM_PRINCIPAL : null;

const unauthorized = () =>
  Response.json({ error: { code: 'UNAUTHORIZED', message: 'missing or invalid agents token' } }, {
    status: 401,
    headers: { 'www-authenticate': 'Bearer realm="agents"', 'x-agents-instance': instanceId },
  });

/** The request to hand to agents-server, or a 401/503 response. */
function gate(request: Request, pathname: string): Request | Response {
  if (!TOKEN_HASH) return new Response('AGENTS_TOKEN is not configured', { status: 503 });
  const auth = request.headers.get('authorization');
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
  const viaBearer = tokenOk(bearer);
  if (!viaBearer && !tokenOk(request.headers.get('x-agents-token')) && !isExempt(request.method, pathname)) return unauthorized();
  let r = request;
  if (viaBearer || request.headers.has('x-agents-token')) {
    const headers = new Headers(request.headers);
    headers.delete('x-agents-token');
    if (viaBearer) headers.delete('authorization'); // otherwise agents-server reads it as a write token
    r = new Request(request, { headers, ...(request.body ? { duplex: 'half' } : {}) } as RequestInit);
  }
  admitted.add(r);
  return r;
}

function logsResponse(request: Request): Response {
  const token = env.DURABLE_STREAMS_TOKEN;
  if (!token || !tokenEq(request.headers.get('authorization') ?? '', `Bearer ${token}`)) return new Response('Unauthorized', { status: 401 });
  return new Response(logRing.join('\n').replace(/npg_[A-Za-z0-9]+/g, 'npg_***') + '\n', {
    headers: { 'content-type': 'text/plain', 'x-agents-instance': instanceId },
  });
}

// The bundle carries no package dirs: write the migrations where agents-server looks relative to cwd
// (`<cwd>/packages/agents-server/drizzle`) and run from there.
function prepareFilesystem() {
  const root = join(tmpdir(), 'agents-server');
  for (const [rel, text] of Object.entries(embeddedMigrations)) {
    const file = join(root, 'packages', 'agents-server', 'drizzle', rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  process.chdir(root);
}

async function start(): Promise<ElectricAgentsServer> {
  const t0 = Date.now();
  const signingKey = env.ELECTRIC_AGENTS_WEBHOOK_SIGNING_PRIVATE_KEY?.trim();
  if (!signingKey) throw new Error('ELECTRIC_AGENTS_WEBHOOK_SIGNING_PRIVATE_KEY is required');
  if (!env.DATABASE_URL || !env.DATABASE_URL_UNPOOLED) throw new Error('DATABASE_URL and DATABASE_URL_UNPOOLED are required');
  // Read by agents-server at module load or per call (some are patch knobs), so set before importing it.
  env.ELECTRIC_AGENTS_LOG_FILE = 'false';
  env.ELECTRIC_AGENTS_PG_POOL_MAX = '5';
  env.ELECTRIC_AGENTS_CLAIM_TOKEN_SECRET = createHmac('sha256', signingKey).update('claim-tokens').digest('base64url');
  env.ELECTRIC_AGENTS_LISTEN_DATABASE_URL = withParams(env.DATABASE_URL_UNPOOLED, {
    application_name: 'agents-fn-listen',
    options: `-c idle_session_timeout=${DIRECT_IDLE}`, // Neon's proxy passes `options` through
  }, true);
  prepareFilesystem();
  role = (await tryLeaderLock()) ? 'leader' : 'follower';
  const { ElectricAgentsServer, resolveElectricAgentsEntrypointOptions } = await import(
    '@electric-ax/agents-server/entrypoint'
  );
  const options = resolveElectricAgentsEntrypointOptions({
    ELECTRIC_AGENTS_DATABASE_URL: withParams(env.DATABASE_URL, { idle_timeout: '20', prepare: 'false', application_name: 'agents-fn-pool' }),
    ELECTRIC_AGENTS_DURABLE_STREAMS_URL: `${functionBaseUrl('durablestreams')}/v1/stream`,
    ELECTRIC_AGENTS_DURABLE_STREAMS_BEARER: env.DURABLE_STREAMS_TOKEN,
    ELECTRIC_AGENTS_BASE_URL: functionBaseUrl('agents'),
    ELECTRIC_AGENTS_WEBHOOK_SIGNING_PRIVATE_KEY: signingKey,
    ELECTRIC_AGENTS_HOST: '127.0.0.1',
  });
  const s = new ElectricAgentsServer({
    ...options,
    port: 0, // throwaway local listener (the env mapping rejects 0)
    allowDevPrincipalFallback: false, // never: the URL is public (see "Auth" in the header)
    authenticateRequest: authenticateRequest as never,
    standaloneRuntimeOptions: role === 'leader' ? {} : FOLLOWER_RUNTIME_OPTIONS,
  });
  await s.start();
  console.log(`[agents-fn ${instanceId}] agents-server started as ${role} in ${Date.now() - t0} ms, base ${s.publicUrl}`);
  return s;
}

function ensureStarted(): Promise<ElectricAgentsServer> {
  starting ??= start().then(
    (s) => {
      lastStartError = undefined;
      return (server = s);
    },
    (err) => {
      lastStartError = String(err?.message ?? err);
      starting = undefined; // retry on the next request
      throw err;
    },
  );
  return starting;
}

// SIGINT on shutdown, then 5 s to exit: stop the loops, close the pool + LISTEN connection (server.stop) and the lock
// session (in parallel); after 3.5 s force-close whatever is left (postgres.js end({ timeout: 0 })).
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, () => {
    const pool = () => (server as unknown as { pgClient?: { end(o?: { timeout?: number }): Promise<void> } } | undefined)?.pgClient;
    void Promise.race([
      Promise.allSettled([(promoted ? stopLoops() : Promise.resolve()).then(() => server?.stop()), lockClient?.end()]),
      sleep(3_500),
    ])
      .then(() => Promise.race([Promise.allSettled([pool()?.end({ timeout: 0 })]), sleep(1_000)]))
      .finally(() => process.exit(0));
  });
}

// Public, so minimal. `ok`: configured and the last start (if any) didn't fail; the server itself starts on the first
// API request, so `started` is false on a fresh isolate. The start error only goes to token holders.
let lastStartError: string | undefined;
const configured = () => !!TOKEN_HASH && !!env.ELECTRIC_AGENTS_WEBHOOK_SIGNING_PRIVATE_KEY && !!env.DATABASE_URL_UNPOOLED;
const health = () => ({ ok: configured() && !lastStartError, instanceId, role, started: !!server });

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/_fn/health') {
      const full = tokenOk(request.headers.get('x-agents-token')) || tokenOk(request.headers.get('authorization')?.slice(7));
      const body = full ? { ...health(), lastStartError } : health();
      return Response.json(body, { status: body.ok ? 200 : 503, headers: { 'x-agents-instance': instanceId } });
    }
    if (pathname === '/_fn/logs') return logsResponse(request);
    if (pathname.startsWith('/_fn/keepwarm') && !keepwarmOk(pathname)) return new Response(null, { status: 204 });
    const isKeepwarm = pathname.startsWith('/_fn/keepwarm/');
    const gated = isKeepwarm ? request : gate(request, pathname);
    if (gated instanceof Response) return gated;
    // Keep the isolate up for agents-server's post-response work (wake evaluation/delivery after an append). Registered
    // synchronously, before any await: called after `await handleRequest()` (as before 5c) it sometimes came after the
    // platform had ended the invocation -> `waitUntil: acquire_busy_lock returned 403`.
    // Reads (GET/HEAD) have no post-response work, and their clients often leave early (long-polls, CLI exit), which also
    // ended the invocation first -> the same 403. So only writes get the grace.
    let release!: () => void;
    const handled = new Promise<void>((r) => (release = r));
    if (!isKeepwarm && request.method !== 'GET' && request.method !== 'HEAD') {
      try {
        waitUntil(handled.then(() => sleep(num(env.AGENTS_REQUEST_GRACE_MS, 5_000))));
      } catch {}
    }
    try {
      const wasStarted = !!server;
      const s = await ensureStarted();
      if (isKeepwarm) {
        // A follower retries the lock here (a fresh isolate just tried it in start()), so a lost leader is replaced
        // within about a minute.
        if (wasStarted) void promote().catch((err) => console.error(`[agents-fn ${instanceId}] promote failed`, err));
        await sleep(KEEPWARM_HOLD_MS);
        return new Response(null, { status: 204 });
      }
      const response = await s.handleRequest(gated);
      try {
        response.headers.set('x-agents-instance', instanceId);
      } catch {} // immutable headers (proxied responses)
      return response;
    } catch (err) {
      console.error(`[agents-fn ${instanceId}]`, err);
      return Response.json({ error: { code: 'AGENTS_FN_ERROR', message: String(err) } }, { status: 500 });
    } finally {
      release();
    }
  },
};
