// Generate DURABLE_STREAMS_TOKEN into .env if missing (pass --rotate to replace it).
// Also generates DURABLE_STREAMS_KEYRING (subscription wrapping key, JSON) if missing; never rotated here.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ENV_PATH, upsertEnv } from './env-file.mjs';

const has = /^DURABLE_STREAMS_TOKEN=.{32,}$/m.test(readFileSync(ENV_PATH, 'utf8'));
if (has && !process.argv.includes('--rotate')) {
  console.log('DURABLE_STREAMS_TOKEN already set in .env');
} else {
  upsertEnv({ DURABLE_STREAMS_TOKEN: randomBytes(32).toString('hex') });
  console.log('DURABLE_STREAMS_TOKEN written to .env (redeploy: pnpm neon:deploy)');
}

if (!/^DURABLE_STREAMS_KEYRING=/m.test(readFileSync(ENV_PATH, 'utf8'))) {
  const keyring = JSON.stringify({ currentKeyId: 'k1', keys: { k1: randomBytes(32).toString('base64') } });
  upsertEnv({ DURABLE_STREAMS_KEYRING: keyring });
  console.log('DURABLE_STREAMS_KEYRING written to .env (then: pnpm ds:migrate && pnpm neon:deploy)');
}
