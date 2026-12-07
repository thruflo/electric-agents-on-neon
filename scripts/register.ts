// `pnpm register`: point the handler Functions (walkthrough, horton) at the current tunnel and register their
// entity types with the local agents-server. Run after `pnpm dev` is up (every restart: the quick-tunnel URL
// changes). Per Function, in parallel:
//  1. If the deployed Function's TUNNEL_URL (GET /health) differs from .env, `neon functions deploy <slug>`
//     with --env TUNNEL_URL=… and wait until /health reports it (warm instances keep serving the old one briefly).
//     walkthrough: neon's own esbuild step. horton: prebuilt by scripts/build-fn.ts, deployed with --no-bundle.
//  2. registerTypes() against http://localhost:4437 with serve endpoint = <FN_URL>/electric-agents
//     (upserts entity_types incl. the CLI spawn grant). Idempotent.
// Flags: --force-deploy, --skip-deploy, --only=walkthrough|horton.
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { createRuntimeHandler, type EntityRegistry } from '@electric-ax/agents-runtime';
import { registry as walkthroughRegistry } from '../examples/agents-walkthrough/src/entities.js';
import { createHortonRegistry } from '../functions/horton/agents.js';
import { buildFunction } from './build-fn.ts';

const AGENTS_URL = process.env.ELECTRIC_AGENTS_URL ?? 'http://localhost:4437';
const { TUNNEL_URL } = process.env;
if (!TUNNEL_URL) throw new Error('TUNNEL_URL must be set in .env (pnpm dev)');

const args = process.argv.slice(2);
const flag = (f: string) => args.includes(f);
const only = args.find((a) => a.startsWith('--only='))?.slice('--only='.length);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const run = promisify(execFile);

interface Target {
  slug: string;
  url: string | undefined;
  registry: () => EntityRegistry;
  deployArgs: () => Promise<string[]>;
}

const targets: Target[] = [
  {
    slug: 'walkthrough',
    url: process.env.WALKTHROUGH_URL,
    registry: () => walkthroughRegistry,
    deployArgs: async () => ['--src', 'functions/walkthrough/index.ts'],
  },
  {
    slug: 'horton',
    url: process.env.HORTON_URL,
    registry: () => createHortonRegistry(process.cwd()),
    deployArgs: async () => {
      const files = await buildFunction('horton');
      mkdirSync('.build/horton', { recursive: true });
      for (const [name, bytes] of Object.entries(files)) writeFileSync(`.build/horton/${name}`, bytes);
      return ['--src', '.build/horton', '--no-bundle'];
    },
  },
].filter((t) => !only || t.slug === only);

async function deployedBaseUrl(url: string): Promise<string | undefined> {
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(15_000) });
    return ((await res.json()) as { baseUrl?: string }).baseUrl;
  } catch {
    return undefined;
  }
}

async function ensureDeployed({ slug, url, deployArgs }: Target & { url: string }) {
  if (!flag('--force-deploy') && (await deployedBaseUrl(url)) === TUNNEL_URL) {
    console.log(`[register] ${slug}: Function already on the current tunnel`);
    return;
  }
  console.log(`[register] ${slug}: deploying with TUNNEL_URL=${TUNNEL_URL}`);
  await run('neon', ['functions', 'deploy', slug, ...(await deployArgs()), '--env', `TUNNEL_URL=${TUNNEL_URL}`], {
    maxBuffer: 16 * 1024 * 1024,
  });
  // Require a few consecutive fresh answers: old warm instances may still answer for a while.
  let fresh = 0;
  for (let i = 0; i < 90 && fresh < 3; i++) {
    fresh = (await deployedBaseUrl(url)) === TUNNEL_URL ? fresh + 1 : 0;
    if (fresh < 3) await sleep(2_000);
  }
  if (fresh < 3) throw new Error(`${slug} Function did not pick up the new TUNNEL_URL`);
  console.log(`[register] ${slug}: Function is on the current tunnel`);
}

async function register(target: Target) {
  const { slug, url } = target;
  if (!url) throw new Error(`${slug.toUpperCase()}_URL must be set in .env (pnpm fn:urls)`);
  if (!flag('--skip-deploy')) await ensureDeployed({ ...target, url });
  const runtime = createRuntimeHandler({ baseUrl: AGENTS_URL, serveEndpoint: `${url}/electric-agents`, registry: target.registry() });
  await runtime.registerTypes();
  console.log(`[register] ${slug}: registered ${runtime.typeNames.join(', ')} -> ${url}/electric-agents`);
}

const results = await Promise.allSettled(targets.map(register));
const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
for (const f of failed) console.error(`[register] FAILED: ${f.reason instanceof Error ? f.reason.message : f.reason}`);
process.exit(failed.length ? 1 : 0);
