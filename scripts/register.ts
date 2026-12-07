// `pnpm register`: point the walkthrough Function at the current tunnel and register its entity types
// with the local agents-server. Run after `pnpm dev` is up (every restart: the quick-tunnel URL changes).
//  1. If the deployed Function's TUNNEL_URL differs from .env, `neon functions deploy walkthrough` with
//     --env TUNNEL_URL=… and wait until /health reports it (warm instances keep serving the old one briefly).
//  2. registerTypes() against http://localhost:4437 with serve endpoint = <WALKTHROUGH_URL>/electric-agents
//     (upserts entity_types incl. the CLI spawn grant).
// Flags: --force-deploy, --skip-deploy.
import { execFileSync } from 'node:child_process';
import { createRuntimeHandler } from '@electric-ax/agents-runtime';
import { registry } from '../examples/agents-walkthrough/src/entities.js';

const AGENTS_URL = process.env.ELECTRIC_AGENTS_URL ?? 'http://localhost:4437';
const { TUNNEL_URL, WALKTHROUGH_URL } = process.env;
if (!TUNNEL_URL || !WALKTHROUGH_URL) throw new Error('TUNNEL_URL and WALKTHROUGH_URL must be set in .env (pnpm dev, pnpm fn:urls)');

const args = new Set(process.argv.slice(2));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function deployedBaseUrl(): Promise<string | undefined> {
  try {
    const res = await fetch(`${WALKTHROUGH_URL}/health`, { signal: AbortSignal.timeout(15_000) });
    return ((await res.json()) as { baseUrl?: string }).baseUrl;
  } catch {
    return undefined;
  }
}

if (!args.has('--skip-deploy')) {
  if (args.has('--force-deploy') || (await deployedBaseUrl()) !== TUNNEL_URL) {
    console.log(`[register] deploying walkthrough with TUNNEL_URL=${TUNNEL_URL}`);
    execFileSync(
      'neon',
      ['functions', 'deploy', 'walkthrough', '--src', 'functions/walkthrough/index.ts', '--env', `TUNNEL_URL=${TUNNEL_URL}`],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
    // Require a few consecutive fresh answers: old warm instances may still answer for a while.
    let fresh = 0;
    for (let i = 0; i < 90 && fresh < 3; i++) {
      fresh = (await deployedBaseUrl()) === TUNNEL_URL ? fresh + 1 : 0;
      if (fresh < 3) await sleep(2_000);
    }
    if (fresh < 3) throw new Error('walkthrough Function did not pick up the new TUNNEL_URL');
  }
  console.log('[register] walkthrough Function is on the current tunnel');
}

const runtime = createRuntimeHandler({
  baseUrl: AGENTS_URL,
  serveEndpoint: `${WALKTHROUGH_URL}/electric-agents`,
  registry,
});
await runtime.registerTypes();
console.log(`[register] registered ${runtime.typeNames.join(', ')} -> ${WALKTHROUGH_URL}/electric-agents`);
