// Horton + worker from the published `@electric-ax/agents`, wired for Neon: the same entity definitions the
// built-in agents server registers (registerHorton / registerWorker), minus the bits that assume a laptop
// (skills dir next to the package, model catalog probed against api.anthropic.com, 5 min idle timeout).
// Shared by the `horton` Function (serves wakes) and scripts/register.ts (registers the types).
//
// Models: Horton = claude-opus-4-7, worker = claude-sonnet-4-6, both reasoning `high`.
// - Built-ins pick models from a catalog of pi-ai's known models (`resolveBuiltinModelConfig`): they hand
//   the runtime `{ provider: 'anthropic', model: '<id>' }`, which it resolves with pi-ai `getModel`. So we
//   build the catalogs here (Horton: opus default; worker: sonnet only, so the opus model Horton passes on
//   in spawn_worker args falls back to sonnet).
// - AI Gateway: ../shared/ai-gateway.ts (rewrites pi-ai's Anthropic model registry in place).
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
import { streamSimple } from '@mariozechner/pi-ai';
import type { StreamFn } from '@mariozechner/pi-agent-core';
import { useAiGateway } from '../shared/ai-gateway.js';

export const HORTON_MODEL_ID = 'claude-opus-4-7';
export const WORKER_MODEL_ID = 'claude-sonnet-4-6';
export const REASONING = 'high' as const;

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
  useAiGateway();
  const registry = createEntityRegistry();
  registerHorton(registry, {
    workingDirectory,
    streamFn,
    modelCatalog: catalog(HORTON_MODEL_ID, [HORTON_MODEL_ID, WORKER_MODEL_ID]),
  });
  registerWorker(registry, { workingDirectory, streamFn, modelCatalog: catalog(WORKER_MODEL_ID, [WORKER_MODEL_ID]) });
  return registry;
}
