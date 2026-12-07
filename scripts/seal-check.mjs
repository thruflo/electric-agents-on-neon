// Offline check of the seal endpoint: seals every allowlisted query (local Web Crypto, no network,
// no Neon project needed) and prints the token shape. Never prints the secret or the capability.
// Uses NEON_REALTIME_SECRET from .env (or the environment); run: pnpm seal:check
import { existsSync } from 'node:fs';
import { ENV_PATH } from './env-file.mjs';
import { SEAL_QUERIES, createSealer, realtimeDbName } from './seal-server.mjs';

if (existsSync(ENV_PATH)) process.loadEnvFile(ENV_PATH);
const seal = createSealer(process.env);
console.log(`db=${realtimeDbName()} collections=${Object.keys(SEAL_QUERIES).length}`);
let failures = 0;
for (const name of Object.keys(SEAL_QUERIES)) {
  try {
    const params = { runnerId: 'runner-check' };
    const a = await seal(name, params);
    const b = await seal(name, params);
    const ttl = Math.round((a.expiresAt - Date.now()) / 1000);
    const segments = a.capability.split('.').length;
    const stable = a.queryFingerprint === b.queryFingerprint && a.capability !== b.capability;
    console.log(
      `${name}: keys=${Object.keys(a).sort().join(',')} capability=${segments}-part JWE (${a.capability.length} chars) ` +
        `fingerprint=${a.queryFingerprint.slice(0, 12)}… ttl≈${ttl}s renewal-stable=${stable}`,
    );
    if (!stable) failures++;
  } catch (err) {
    failures++;
    console.log(`${name}: FAILED ${err.message}`);
  }
}
try {
  await seal('wake_registrations');
  failures++;
  console.log('allowlist: FAILED (unknown collection was sealed)');
} catch {
  console.log('allowlist: unknown collection rejected');
}
process.exit(failures ? 1 : 0);
