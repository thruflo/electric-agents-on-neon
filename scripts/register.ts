// `pnpm register`: register the handler Functions' entity types (walkthrough, horton) with agents-server, i.e. the
// `agents` Function at AGENTS_URL. One-off after `pnpm neon:deploy` + `pnpm fn:urls`; re-run only when entity types
// change. Upserts entity_types (serve endpoint `<FN_URL>/electric-agents`, CLI spawn grant). Idempotent. The Functions
// find the agents Function themselves (functionBaseUrl('agents')), so nothing is redeployed here.
import { createRuntimeHandler, type EntityRegistry } from '@electric-ax/agents-runtime';
import { registry as walkthroughRegistry } from '../functions/walkthrough/entities.js';
import { createHortonRegistry } from '../functions/horton/agents.js';
import { installAgentsToken } from '../functions/shared/agents-token.js';

const AGENTS_URL = process.env.AGENTS_URL;
if (!AGENTS_URL) throw new Error('AGENTS_URL must be set in .env (pnpm fn:urls)');
if (!process.env.AGENTS_TOKEN) throw new Error('AGENTS_TOKEN must be set in .env (pnpm ds:token)');
installAgentsToken(AGENTS_URL); // the agents Function's auth gate (x-agents-token)

const targets: Array<{ slug: string; url: string | undefined; registry: () => EntityRegistry }> = [
  { slug: 'walkthrough', url: process.env.WALKTHROUGH_URL, registry: () => walkthroughRegistry },
  { slug: 'horton', url: process.env.HORTON_URL, registry: () => createHortonRegistry(process.cwd()) },
];

async function register({ slug, url, registry }: (typeof targets)[number]) {
  if (!url) throw new Error(`${slug.toUpperCase()}_URL must be set in .env (pnpm fn:urls)`);
  const runtime = createRuntimeHandler({ baseUrl: AGENTS_URL!, serveEndpoint: `${url}/electric-agents`, registry: registry() });
  await runtime.registerTypes();
  console.log(`[register] ${slug}: registered ${runtime.typeNames.join(', ')} -> ${url}/electric-agents (at ${AGENTS_URL})`);
}

const results = await Promise.allSettled(targets.map(register));
const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
for (const f of failed) console.error(`[register] FAILED: ${f.reason instanceof Error ? f.reason.message : f.reason}`);
process.exit(failed.length ? 1 : 0);
