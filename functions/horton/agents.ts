// Horton + worker from the published `@electric-ax/agents`, wired for Neon: the same entity definitions the
// built-in agents server registers (registerHorton / registerWorker), minus the bits that assume a laptop
// (skills dir next to the package, model catalog probed against api.anthropic.com, 5 min idle timeout).
// Shared by the `horton` Function (serves wakes) and scripts/register.ts (registers the types).
//
// Models (docs/PLAN.md): Horton = claude-opus-4-7, worker = claude-sonnet-4-6, both reasoning `high`.
// - Built-ins pick models from a catalog of pi-ai's known models (`resolveBuiltinModelConfig`): they hand
//   the runtime `{ provider: 'anthropic', model: '<id>' }`, which it resolves with pi-ai `getModel`. So we
//   build the catalogs here (Horton: opus default; worker: sonnet only, so the opus model Horton passes on
//   in spawn_worker args falls back to sonnet).
// - AI Gateway: pi-ai's `getModel` returns its registry objects by reference, so pointing every Anthropic
//   model's `baseUrl` at `$NEON_AI_GATEWAY_BASE_URL/anthropic` redirects all calls (agent loop, title
//   generation, fetch_url summaries) with no patch. Auth: ANTHROPIC_API_KEY = gateway token (x-api-key).
// - Reasoning: the built-ins default to `minimal` unless spawned with reasoningEffort, so a `streamFn`
//   (a supported registerHorton/registerWorker option) forces `high` on reasoning models.
import {
  createBuiltinElectricTools,
  listBuiltinModelChoices,
  registerHorton,
  registerWorker,
  type BuiltinModelCatalog,
} from '@electric-ax/agents';
import { createEntityRegistry } from '@electric-ax/agents-runtime';
import { getModels, streamSimple } from '@mariozechner/pi-ai';
import type { StreamFn } from '@mariozechner/pi-agent-core';

export const HORTON_MODEL_ID = 'claude-opus-4-7';
export const WORKER_MODEL_ID = 'claude-sonnet-4-6';
export const REASONING = 'high' as const;

export function useAiGateway(): void {
  const gateway = process.env.NEON_AI_GATEWAY_BASE_URL;
  if (!gateway) return;
  if (process.env.NEON_AI_GATEWAY_TOKEN) process.env.ANTHROPIC_API_KEY = process.env.NEON_AI_GATEWAY_TOKEN;
  const baseUrl = `${gateway.replace(/\/$/, '')}/anthropic`;
  for (const model of getModels('anthropic')) model.baseUrl = baseUrl;
}

function catalog(defaultId: string, ids: string[]): BuiltinModelCatalog {
  const all = listBuiltinModelChoices(['anthropic']);
  const choices = ids.map((id) => {
    const choice = all.find((c) => c.id === id);
    if (!choice) throw new Error(`pi-ai does not know anthropic model ${id}`);
    return choice;
  });
  return { choices, defaultChoice: choices.find((c) => c.id === defaultId)! };
}

const streamFn: StreamFn = (model, context, options) =>
  streamSimple(model, context, { ...options, ...(model.reasoning && { reasoning: REASONING }) });

export const electricTools = createBuiltinElectricTools();

export function createHortonRegistry(workingDirectory: string) {
  const registry = createEntityRegistry();
  registerHorton(registry, {
    workingDirectory,
    streamFn,
    modelCatalog: catalog(HORTON_MODEL_ID, [HORTON_MODEL_ID, WORKER_MODEL_ID]),
  });
  registerWorker(registry, { workingDirectory, streamFn, modelCatalog: catalog(WORKER_MODEL_ID, [WORKER_MODEL_ID]) });
  return registry;
}
