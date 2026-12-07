// `horton` Neon Function: Horton + worker (published @electric-ax/agents, see ./agents.ts) served by the
// agents-runtime webhook handler. Same wrapper as functions/walkthrough: agents-server (local, via the tunnel)
// POSTs wakes to `<fn-url>/electric-agents`; the handler acks and runs the wake in the background, kept alive
// with waitUntil(runtime.waitForSettled()). Types are registered from the laptop (`pnpm register`).
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntimeHandler } from '@electric-ax/agents-runtime';
import { waitUntil } from '@neon/functions';
import { createHortonRegistry, electricTools, useAiGateway } from './agents.js';

const baseUrl = process.env.TUNNEL_URL;

// Horton's file/bash tools use the runtime's default (unrestricted, child_process) sandbox rooted at cwd.
// Give it a writable scratch dir.
const workingDirectory = process.env.HORTON_WORKDIR ?? join(tmpdir(), 'horton');
mkdirSync(workingDirectory, { recursive: true });
process.chdir(workingDirectory);

useAiGateway();

const runtime = baseUrl
  ? createRuntimeHandler({
      baseUrl,
      registry: createHortonRegistry(workingDirectory),
      createElectricTools: electricTools,
      name: 'horton-fn',
      idleTimeout: 2_000,
    })
  : undefined;

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && (pathname === '/' || pathname === '/health')) {
      return Response.json({ ok: !!runtime, fn: 'horton', baseUrl, types: runtime?.typeNames ?? [] });
    }
    if (request.method !== 'POST' || pathname !== '/electric-agents') {
      return new Response('Not found', { status: 404 });
    }
    if (!runtime) return new Response('TUNNEL_URL not configured', { status: 500 });

    const response = await runtime.handleWebhookRequest(request);
    waitUntil(runtime.waitForSettled());
    return response;
  },
};
