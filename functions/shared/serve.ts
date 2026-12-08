// The handler Functions' fetch handler (walkthrough, horton): agents-server (the `agents` Function) POSTs wakes to
// `<fn-url>/electric-agents`; the agents-runtime webhook handler acks at once and runs the wake in the background, so
// the invocation is kept alive with waitUntil(runtime.waitForSettled()). The handler calls agents-server back at
// functionBaseUrl('agents') (claim, heartbeat, done, spawn, send, JWKS for wake signatures) with x-agents-token.
// Types are registered once after deploy (`pnpm register`), never from here.
import { createRuntimeHandler } from '@electric-ax/agents-runtime';
import { functionBaseUrl } from '@neon/env';
import { waitUntil } from '@neon/functions';
import { installAgentsToken } from './agents-token.js';

type RuntimeOptions = Omit<Parameters<typeof createRuntimeHandler>[0], 'baseUrl'>;

export function serveRuntime(options: RuntimeOptions): { fetch(request: Request): Promise<Response> } {
  const baseUrl = functionBaseUrl('agents');
  installAgentsToken(baseUrl); // adds x-agents-token to calls to the agents Function (its auth gate)
  // idleTimeout: release the wake soon after the handler settles (default 20 s) so the Function can idle.
  const runtime = createRuntimeHandler({ idleTimeout: 2_000, ...options, baseUrl });
  return {
    async fetch(request) {
      if (request.method !== 'POST' || new URL(request.url).pathname !== '/electric-agents') {
        return new Response('Not found', { status: 404 });
      }
      const response = await runtime.handleWebhookRequest(request);
      waitUntil(runtime.waitForSettled());
      return response;
    },
  };
}
