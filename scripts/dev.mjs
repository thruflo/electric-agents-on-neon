// `pnpm dev`: the console (packages/agents-server-ui) on a Vite dev server, against the deployed `agents` Function.
// Nothing else runs locally: agents-server, the handlers and Durable Streams are all Neon Functions (one-off:
// `pnpm bootstrap`).
//
// One local port (CONSOLE_PORT, default 4438), bound to 127.0.0.1:
//   /__agent_ui/*    the console (Vite with HMR, using the UI's own vite.config.ts)
//   /seal            the Realtime seal endpoint (scripts/seal-server.mjs, signs with NEON_REALTIME_SECRET)
//   everything else  Vite `server.proxy` to AGENTS_URL, adding `Authorization: Bearer $AGENTS_TOKEN` here, so the token
//                    never reaches the browser. Streamed (long-polls, SSE). The console's agents-server is the page
//                    origin and its seal URL is `/seal`: both are constants in the UI, so it is same-origin (no CORS).
// Before the bearer is added or /seal signs anything, any Host other than localhost|127.0.0.1:PORT (DNS rebinding)
// and any Origin other than the page's own (CSRF: Vite's `cors` option only shapes response headers, it doesn't stop
// forwarding) get 403. .env is read by this process only: Vite exposes just `VITE_*` vars to client code, and the UI
// uses none.
// It also checks `$AGENTS_URL/_fn/health`, prints a status line and opens the browser (skip: --no-open or NO_OPEN=1).
// Never start a local agents-server against the same database: it would be a second scheduler with another signing key.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ENV_PATH } from './env-file.mjs';
import { createSealHandler } from './seal-server.mjs';

const t0 = Date.now();
const fail = (msg) => {
  console.error(`[dev] ${msg}`);
  process.exit(1);
};

if (!existsSync(ENV_PATH)) fail('no .env: copy .env.example, fill the "From Neon" block, then run `pnpm bootstrap` (README)');
process.loadEnvFile(ENV_PATH);
const missing = ['AGENTS_URL', 'AGENTS_TOKEN', 'NEON_REALTIME_URL', 'NEON_REALTIME_SECRET', 'DATABASE_URL'].filter((k) => !process.env[k]);
if (missing.length) fail(`.env is missing ${missing.join(', ')}: run \`pnpm bootstrap\` (README "Setup")`);
const AGENTS_URL = process.env.AGENTS_URL.replace(/\/$/, '');
const AUTH = `Bearer ${process.env.AGENTS_TOKEN}`;
const PORT = Number(process.env.CONSOLE_PORT ?? 4438);
const OPEN = !process.argv.includes('--no-open') && !process.env.NO_OPEN;
const BASE = '/__agent_ui/'; // the UI's vite `base`

// Warm the agents Function while Vite starts.
const health = checkAgents();

// Vite is a dependency of the UI package (not of the root): resolve it from there.
const UI_DIR = fileURLToPath(new URL('../packages/agents-server-ui/', import.meta.url));
const vite = await import(pathToFileURL(createRequire(join(UI_DIR, 'package.json')).resolve('vite')).href);

const LOCAL_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const handleSeal = createSealHandler(process.env);
const neonLocal = {
  name: 'neon-agents-local',
  enforce: 'pre',
  configureServer(server) {
    // Runs ahead of the proxy and the console (only Vite's own Host check, which this repeats, comes first).
    server.middlewares.use((req, res, next) => {
      const host = req.headers.host ?? '';
      const origin = req.headers.origin;
      if (LOCAL_HOSTS.has(host) && (origin === undefined || origin === `http://${host}`)) return next();
      res.writeHead(403, { 'content-type': 'text/plain' });
      res.end('forbidden: local console only (Host/Origin must be this page: localhost or 127.0.0.1 on this port)');
    });
    server.middlewares.use((req, res, next) => handleSeal(req, res).then((handled) => handled || next(), next));
  },
};

const STRIP_REQ = ['cookie', 'origin', 'referer', 'x-agents-token'];
const server = await vite.createServer({
  configFile: join(UI_DIR, 'vite.config.ts'),
  root: UI_DIR,
  clearScreen: false,
  plugins: [neonLocal],
  server: {
    host: '127.0.0.1',
    port: PORT,
    strictPort: true,
    cors: false, // same origin only (Vite's default would echo any localhost Origin, also on /seal)
    open: OPEN ? BASE : false,
    proxy: {
      // Everything but `/` (Vite redirects it to BASE), the console and /seal: agents-server routes are dynamic
      // (`/_electric/...`, `/<type>/<id>/...`).
      '^/(?!$|__agent_ui|seal(?:$|\\?))': {
        target: AGENTS_URL,
        changeOrigin: true,
        headers: { authorization: AUTH },
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq) => STRIP_REQ.forEach((h) => proxyReq.removeHeader(h)));
          proxy.on('proxyRes', (res) => {
            for (const k of Object.keys(res.headers)) if (k.startsWith('access-control-')) delete res.headers[k];
          });
        },
      },
    },
  },
});

try {
  await server.listen();
} catch (err) {
  fail(/already in use/.test(err.message) ? `port ${PORT} is in use (another \`pnpm dev\`?). Stop it or set CONSOLE_PORT.` : err.message);
}
const url = `http://127.0.0.1:${PORT}${BASE}`; // the address bound (`localhost` may resolve to ::1 first)
console.log(`[dev] ${await health}`);
console.log(`[dev] console: ${url}  (seal: http://127.0.0.1:${PORT}/seal; ready in ${((Date.now() - t0) / 1000).toFixed(1)} s; Ctrl-C to stop)`);

let stopping = false;
const stop = () => {
  if (stopping) process.exit(0);
  stopping = true;
  setTimeout(() => process.exit(0), 1000).unref();
  server.close().finally(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

async function checkAgents() {
  const start = Date.now();
  try {
    const res = await fetch(`${AGENTS_URL}/_fn/health`, { signal: AbortSignal.timeout(20_000) });
    const ms = Date.now() - start;
    const h = await res.json().catch(() => ({}));
    if (!res.ok || h.ok !== true) return `agents Function: NOT healthy (HTTP ${res.status}, ok: ${h.ok}) at ${AGENTS_URL} (deployed? \`pnpm neon:deploy\`, \`pnpm fn:urls\`)`;
    const r = await fetch(`${AGENTS_URL}/_electric/entity-types`, { headers: { authorization: AUTH }, signal: AbortSignal.timeout(20_000) });
    if (r.status === 401) return `agents Function: up, but it answers 401 to AGENTS_TOKEN: token mismatch: redeploy (\`pnpm bootstrap --deploy\`) or fix .env`;
    if (!r.ok) return `agents Function: up, but entity-types answers HTTP ${r.status} at ${AGENTS_URL}`;
    const types = new Set((await r.json()).map((t) => t.name));
    const unregistered = ['horton', 'worker', 'manager', 'judge', 'assistant'].filter((n) => !types.has(n));
    return `agents Function: ok (${ms} ms) ${AGENTS_URL}` +
      (unregistered.length ? `\n[dev] WARNING: entity types not registered: ${unregistered.join(', ')} (run \`pnpm register\`)` : '');
  } catch (err) {
    return `agents Function: NOT reachable at ${AGENTS_URL} (${err.cause?.code ?? err.name}: ${err.message}). ` +
      'Check `pnpm fn:urls` / `pnpm neon:deploy`; the console will show the server as offline.';
  }
}
