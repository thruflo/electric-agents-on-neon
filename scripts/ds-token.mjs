// Generate the POC's secrets into .env, each only if missing or empty (`.env.example` ships empty `KEY=` lines):
//   DURABLE_STREAMS_TOKEN    bearer for the DS Function
//   DURABLE_STREAMS_KEYRING  DS subscription wrapping key, JSON (then: pnpm ds:migrate)
//   ELECTRIC_AGENTS_WEBHOOK_SIGNING_PRIVATE_KEY  agents-server's Ed25519 wake-signing key, PEM with `\n` escapes.
//                            Never rotated here: handlers verify wake signatures against its JWKS.
//   AGENTS_TOKEN             bearer for the agents Function's human/CLI/console routes
// To rotate one (except the signing key), empty its value and re-run.
// Any generated value needs a redeploy (`pnpm bootstrap` does it).
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ENV_PATH, upsertEnv } from './env-file.mjs';

const GENERATORS = {
  DURABLE_STREAMS_TOKEN: () => randomBytes(32).toString('hex'),
  DURABLE_STREAMS_KEYRING: () => JSON.stringify({ currentKeyId: 'k1', keys: { k1: randomBytes(32).toString('base64') } }),
  ELECTRIC_AGENTS_WEBHOOK_SIGNING_PRIVATE_KEY: () =>
    generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString().trim().replace(/\n/g, '\\n'),
  AGENTS_TOKEN: () => randomBytes(32).toString('hex'),
};

const text = readFileSync(ENV_PATH, 'utf8');
const updates = Object.fromEntries(
  Object.entries(GENERATORS)
    .filter(([k]) => !new RegExp(`^${k}=.+$`, 'm').test(text))
    .map(([k, gen]) => [k, gen()]),
);
if (Object.keys(updates).length) {
  upsertEnv(updates);
  console.log(`written to .env: ${Object.keys(updates).join(', ')} (then: pnpm bootstrap, which migrates DS and redeploys)`);
} else console.log('secrets already set in .env');
