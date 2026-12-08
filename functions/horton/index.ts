// `horton` Neon Function: Horton + worker (published @electric-ax/agents, see ./agents.ts) served by the shared
// agents-runtime webhook handler (../shared/serve.ts).
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveRuntime } from '../shared/serve.js';
import { createHortonRegistry, electricTools } from './agents.js';

// Horton's file/bash tools use the runtime's default (unrestricted, child_process) sandbox rooted at cwd.
// Give it a writable scratch dir.
const workingDirectory = join(tmpdir(), 'horton');
mkdirSync(workingDirectory, { recursive: true });
process.chdir(workingDirectory);

export default serveRuntime({
  registry: createHortonRegistry(workingDirectory),
  createElectricTools: electricTools,
  name: 'horton-fn',
});
