// Generate DURABLE_STREAMS_TOKEN into .env if missing (pass --rotate to replace it).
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
