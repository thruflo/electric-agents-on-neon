// `walkthrough` Neon Function: the agents-walkthrough entities (manager, judge, assistant) served by the
// published agents-runtime webhook handler. agents-server (local, via the tunnel) POSTs wakes to
// `<fn-url>/electric-agents`; the handler acks immediately and runs the wake in the background, so the
// invocation is kept alive with waitUntil(runtime.waitForSettled()). The handler calls agents-server back
// at TUNNEL_URL (claim, heartbeat, done, spawn, send, JWKS for webhook signatures).
// Types are registered from the laptop (`pnpm register`), never from here.
import { createRuntimeHandler } from '@electric-ax/agents-runtime';
import { waitUntil } from '@neon/functions';
import { registry } from '../../examples/agents-walkthrough/src/entities.js';

const baseUrl = process.env.TUNNEL_URL;

const runtime = baseUrl
  ? createRuntimeHandler({
      baseUrl,
      registry,
      // Release the wake soon after the handler settles (default 20 s) so the Function can idle.
      idleTimeout: 2_000,
    })
  : undefined;

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && (pathname === '/' || pathname === '/health')) {
      return Response.json({ ok: !!runtime, fn: 'walkthrough', baseUrl, types: runtime?.typeNames ?? [] });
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
