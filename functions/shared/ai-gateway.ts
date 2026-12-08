// Neon AI Gateway for the handler Functions' models (walkthrough model.ts, horton agents.ts).
import { getModels } from '@mariozechner/pi-ai';

/**
 * With NEON_AI_GATEWAY_BASE_URL set (Functions get it via `aiGateway: true`), point every pi-ai Anthropic model at
 * `$NEON_AI_GATEWAY_BASE_URL/anthropic`. pi-ai's `getModel(s)` return its registry objects by reference, so this
 * redirects all calls (agent loops, title generation, fetch_url summaries) with no patch. The gateway takes its
 * token as `x-api-key`, i.e. pi-ai's ANTHROPIC_API_KEY. Idempotent.
 */
export function useAiGateway(): void {
  const gateway = process.env.NEON_AI_GATEWAY_BASE_URL;
  if (!gateway) return;
  if (process.env.NEON_AI_GATEWAY_TOKEN) process.env.ANTHROPIC_API_KEY = process.env.NEON_AI_GATEWAY_TOKEN;
  const baseUrl = `${gateway.replace(/\/$/, '')}/anthropic`;
  for (const model of getModels('anthropic')) model.baseUrl = baseUrl;
}
