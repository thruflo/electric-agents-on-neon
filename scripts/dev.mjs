// Dev up: seal endpoint + cloudflared quick tunnel + local agents-server.
// Writes TUNNEL_URL to .env. Requires DS_URL + DURABLE_STREAMS_TOKEN in .env (pnpm ds:token, pnpm fn:urls).
// The console UI (packages/agents-server-ui/dist, build with `pnpm ui:build`) is served by the
// agents-server at /__agent_ui/; it resolves the dist dir from its cwd, so run this from the repo root.
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ENV_PATH, upsertEnv } from './env-file.mjs';
import { startSealServer } from './seal-server.mjs';

process.loadEnvFile(ENV_PATH);
const AGENTS_PORT = Number(process.env.AGENTS_PORT ?? 4437);
const SEAL_PORT = Number(process.env.SEAL_PORT ?? 4438);
const children = [];
// Repo root: the agents-server serves the UI from `<cwd>/packages/agents-server-ui/dist`.
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function run(name, cmd, args, env) {
  const child = spawn(cmd, args, { env: env ?? process.env, cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = (buf) => process.stdout.write(buf.toString().replace(/^(?=.)/gm, `[${name}] `));
  child.stdout.on('data', log);
  child.stderr.on('data', log);
  child.on('exit', (code) => console.log(`[${name}] exited ${code}`));
  children.push(child);
  return child;
}

// 1. Seal endpoint: seals the console UI's Realtime queries with NEON_REALTIME_SECRET.
startSealServer({ port: SEAL_PORT });

// 2. Quick tunnel to the agents-server, so Neon Functions can call it back.
// DEV_NO_TUNNEL=1: skip it (console UI / local-only work; Functions can't call back, .env untouched).
const NO_TUNNEL = process.env.DEV_NO_TUNNEL === '1';
const tunnelUrl = NO_TUNNEL ? `http://localhost:${AGENTS_PORT}` : await new Promise((resolve, reject) => {
  const t = run('tunnel', 'cloudflared', ['tunnel', '--no-autoupdate', '--protocol', 'http2',
    // Below Node's 5 s server keepAliveTimeout: otherwise cloudflared reuses a socket the agents-server just closed
    // -> EOF -> 502 to the Function (seen as `heartbeat rejected (502)` / HANDLER_FAILED mid-debate).
    '--proxy-keepalive-timeout', '4s',
    '--url', `http://localhost:${AGENTS_PORT}`]);
  const onData = (buf) => {
    const m = buf.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m) resolve(m[0]);
  };
  t.stderr.on('data', onData);
  t.stdout.on('data', onData);
  t.on('exit', () => reject(new Error('cloudflared exited before printing a URL')));
});
if (NO_TUNNEL) console.log(`[tunnel] skipped (DEV_NO_TUNNEL=1); base URL ${tunnelUrl}`);
else {
  upsertEnv({ TUNNEL_URL: tunnelUrl });
  console.log(`[tunnel] TUNNEL_URL=${tunnelUrl} (written to .env)`);
}

// 3. agents-server (published npm bin). No ELECTRIC_URL: we run without Electric.
const { ELECTRIC_URL, ELECTRIC_AGENTS_ELECTRIC_URL, ...rest } = process.env;
// Run the bin via its realpath: its `import.meta.url === argv[1]` main guard never fires through
// pnpm's symlinked node_modules/.bin shim (it exits 0 silently).
const serverBin = realpathSync(fileURLToPath(new URL('../node_modules/@electric-ax/agents-server/dist/entrypoint.js', import.meta.url)));
run('agents-server', process.execPath, [serverBin], {
  ...rest,
  ELECTRIC_AGENTS_PORT: String(AGENTS_PORT),
  ELECTRIC_AGENTS_DATABASE_URL: process.env.DATABASE_URL_UNPOOLED, // uses LISTEN
  // The DS Function serves streams (and `__ds/subscriptions` control routes) under /v1/stream;
  // agents-server appends stream paths to this base.
  ELECTRIC_AGENTS_DURABLE_STREAMS_URL: `${process.env.DS_URL}/v1/stream`,
  ELECTRIC_AGENTS_DURABLE_STREAMS_BEARER: process.env.DURABLE_STREAMS_TOKEN,
  ELECTRIC_AGENTS_BASE_URL: tunnelUrl,
});

const stop = () => {
  for (const c of children) c.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
