// Tiny helper: upsert KEY=VALUE lines in the repo-root .env (keeps all other lines).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ENV_PATH = fileURLToPath(new URL('../.env', import.meta.url));

export function upsertEnv(values) {
  let text = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8') : '';
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${value}`;
    const re = new RegExp(`^${key}=.*$`, 'm');
    text = re.test(text) ? text.replace(re, line) : `${text.replace(/\n?$/, '\n')}${line}\n`;
    process.env[key] = value;
  }
  writeFileSync(ENV_PATH, text, { mode: 0o600 });
}

/** The direct (unpooled) DB URL for scripts, with sslmode=verify-full (pg warns that `require` means verify-full). */
export const directDbUrl = (env = process.env) => {
  const url = new URL(env.DATABASE_URL_UNPOOLED);
  url.searchParams.set('sslmode', 'verify-full');
  return url.href;
};
