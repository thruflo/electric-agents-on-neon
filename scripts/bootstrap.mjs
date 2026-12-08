// `pnpm bootstrap`: one-off setup after the manual Neon steps (README "Setup"). Idempotent: skips what's done.
//   ds:token -> neon:deploy -> fn:urls -> ds:migrate -> register   (after `pnpm i`)
// Skips: ds:token generates only missing keys; deploy runs if keys were generated, a Function URL is missing or the
// agents Function isn't healthy; fn:urls if a URL is missing or after a deploy; ds:migrate if durable_streams is
// already initialised; register if all entity types point at the current Function URLs.
// Flags: --force (run every step), --deploy (redeploy the Functions, e.g. after changing their code).
// (Named `bootstrap` because `pnpm setup` is a pnpm built-in that edits your shell profile.)
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import pg from 'pg';
import { ENV_PATH, directDbUrl } from './env-file.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const FORCE = args.includes('--force');
const t0 = Date.now();
const log = (msg) => console.log(`[bootstrap] ${msg}`);
const fail = (msg) => {
  console.error(`[bootstrap] ${msg}`);
  process.exit(1);
};
const run = (label, cmd, cmdArgs) => {
  log(`${label} ...`);
  const r = spawnSync(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) fail(`${label} failed (exit ${r.status}); fix it and re-run \`pnpm bootstrap\``);
};
// Non-empty .env values (re-read after each step: the scripts upsert into it).
const readEnv = () => Object.fromEntries(Object.entries(parseEnv(readFileSync(ENV_PATH, 'utf8'))).filter(([, v]) => v !== ''));

// 0. Manual prerequisites (README "Setup").
if (!existsSync(ENV_PATH)) fail('no .env: `cp .env.example .env` and fill the "From Neon" block (README "Setup")');
const NEON_VARS = ['NEON_PROJECT_ID', 'NEON_BRANCH_ID', 'DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'NEON_REALTIME_URL',
  'NEON_REALTIME_SECRET', 'NEON_AI_GATEWAY_BASE_URL', 'NEON_AI_GATEWAY_TOKEN', 'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY', 'AWS_ENDPOINT_URL_S3', 'AWS_REGION'];
const missingNeon = NEON_VARS.filter((k) => !readEnv()[k]);
if (missingNeon.length) {
  fail(`.env is missing ${missingNeon.join(', ')}: \`neon env pull -s postgres -s realtime -s object-storage -s ai-gateway\` and the IDs (README "Setup")`);
}
try {
  execFileSync('neon', ['--version'], { stdio: 'ignore' });
} catch {
  fail('the Neon CLI (`neon`) is not on PATH (README "Prerequisites")');
}
if (!existsSync(join(ROOT, '.neon'))) fail('this directory is not linked: `neon link --project-id <id> --branch main --no-env-pull`');

// 1. Generated secrets (only missing ones).
const before = JSON.stringify(readEnv());
run('ds:token', 'node', ['scripts/ds-token.mjs']);
const generated = JSON.stringify(readEnv()) !== before;

// 2. Deploy + 3. URLs.
const URL_VARS = ['DS_URL', 'WALKTHROUGH_URL', 'HORTON_URL', 'AGENTS_URL'];
// Why the agents Function isn't healthy (null: healthy). 503 / ok:false: misconfigured or start failing; `locked`: 5c stub.
const unhealthy = async (url) => {
  try {
    const res = await fetch(`${url}/_fn/health`, { signal: AbortSignal.timeout(20_000) });
    const body = await res.json().catch(() => ({}));
    return res.ok && body.ok === true && !body.locked ? null : `HTTP ${res.status}, ok: ${body.ok}${body.locked ? ', locked' : ''}`;
  } catch (err) {
    return `unreachable: ${err.cause?.code ?? err.name}`;
  }
};
// A pre-5c build answers API calls without the token: redeploy it (the current one returns 401).
const unauthenticated = async (url) => {
  try {
    return (await fetch(`${url}/_electric/entity-types`, { signal: AbortSignal.timeout(20_000) })).ok;
  } catch {
    return false;
  }
};
let env = readEnv();
const urlsMissing = URL_VARS.some((k) => !env[k]);
const forced = FORCE ? 'forced' : args.includes('--deploy') ? '--deploy' : generated ? 'new secrets'
  : urlsMissing ? 'Function URLs missing' : null;
const sick = forced ? null : await unhealthy(env.AGENTS_URL);
const deployReason = forced ?? (sick ? `agents Function not healthy (${sick})`
  : (await unauthenticated(env.AGENTS_URL)) ? 'agents Function has no auth (pre-5c build)' : null);
if (deployReason) run(`neon:deploy (${deployReason}; takes a few minutes)`, 'pnpm', ['--silent', 'neon:deploy']);
else log('neon:deploy: skipped (Functions deployed and healthy; `pnpm bootstrap --deploy` or `pnpm neon:deploy` to redeploy)');
if (deployReason || urlsMissing) run('fn:urls', 'node', ['scripts/fn-urls.mjs']);
else log('fn:urls: skipped (all URLs in .env)');
env = readEnv();

// 4. Durable Streams schema + subscription signing key.
async function dsInitialised() {
  const client = new pg.Client({ connectionString: directDbUrl(env) });
  try {
    await client.connect();
    const { rows } = await client.query(`SELECT (SELECT count(*) FROM durable_streams.installation)::int AS i,
      (SELECT count(*) FROM durable_streams.webhook_signing_keys)::int AS k`);
    return rows[0].i > 0 && rows[0].k > 0;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}
if (FORCE || !(await dsInitialised())) run('ds:migrate', 'node', ['--env-file=.env', 'scripts/ds-migrate.mjs']);
else log('ds:migrate: skipped (durable_streams already initialised)');

// 5. Entity types on the agents Function.
async function typesRegistered() {
  const want = { assistant: env.WALKTHROUGH_URL, judge: env.WALKTHROUGH_URL, manager: env.WALKTHROUGH_URL,
    horton: env.HORTON_URL, worker: env.HORTON_URL };
  try {
    const res = await fetch(`${env.AGENTS_URL}/_electric/entity-types`, {
      headers: { authorization: `Bearer ${env.AGENTS_TOKEN}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 401) fail('agents Function answers 401 to AGENTS_TOKEN: token mismatch: redeploy (`pnpm bootstrap --deploy`) or fix .env');
    if (!res.ok) return log(`entity-types: HTTP ${res.status}`), false;
    const have = new Map((await res.json()).map((t) => [t.name, t.serve_endpoint]));
    return Object.entries(want).every(([name, fn]) => have.get(name) === `${fn}/electric-agents`);
  } catch {
    return false;
  }
}
if (FORCE || !(await typesRegistered())) run('register', 'pnpm', ['--silent', 'register']);
else log('register: skipped (entity types registered; re-run `pnpm register` when they change)');

log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s. Next: \`pnpm dev\` (console), \`pnpm smoke:horton\` (verify).`);
