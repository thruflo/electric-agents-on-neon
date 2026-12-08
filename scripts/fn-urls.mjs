// Look up deployed Function URLs and write them to .env:
// DS_URL (durablestreams), WALKTHROUGH_URL, HORTON_URL, AGENTS_URL. Run after `pnpm neon:deploy`.
import { execFileSync } from 'node:child_process';
import { upsertEnv } from './env-file.mjs';

const vars = { durablestreams: 'DS_URL', walkthrough: 'WALKTHROUGH_URL', horton: 'HORTON_URL', agents: 'AGENTS_URL' };
const values = {};
for (const [slug, key] of Object.entries(vars)) {
  const out = execFileSync('neon', ['functions', 'get', slug, '--output', 'json'], { encoding: 'utf8' });
  const url = JSON.parse(out).invocation_url;
  if (!url) throw new Error(`No invocation_url for ${slug}`);
  values[key] = url.replace(/\/$/, '');
}
upsertEnv(values);
for (const [k, v] of Object.entries(values)) console.log(`${k}=${v}`);
