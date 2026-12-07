// Trivial local handler: registers entity type `echo` with agents-server and replies to every
// inbox message with "echo: <text>" (no LLM). Webhook served on :4440, called by the local agents-server.
import { createServer } from 'node:http';
import { createEntityRegistry, createRuntimeHandler } from '@electric-ax/agents-runtime';

const PORT = Number(process.env.HANDLER_PORT ?? 4440);
const AGENTS_URL = process.env.ELECTRIC_AGENTS_URL ?? 'http://localhost:4437';
const SERVE_URL = `http://localhost:${PORT}`;

const registry = createEntityRegistry();
registry.define('echo', {
  description: 'Echoes inbox messages back (no LLM)',
  // Without a grant agents-server rejects CLI spawns ("Principal is not allowed to spawn echo").
  permissionGrants: [{ subject_kind: 'principal_kind', subject_value: 'user', permission: 'spawn' }],
  async handler(ctx) {
    const wake = ctx.wake;
    if (wake.type !== 'inbox') return;
    const p = wake.message.payload;
    const text = typeof p === 'string' ? p : (p?.text ?? JSON.stringify(p));
    console.log(`[echo] ${ctx.entityUrl} <- ${text}`);
    ctx.replyText(`echo: ${text}`);
  },
});

const runtime = createRuntimeHandler({
  baseUrl: AGENTS_URL,
  serveEndpoint: `${SERVE_URL}/electric-agents`,
  registry,
});

createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/electric-agents') {
    res.writeHead(404).end();
    return;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const request = new Request(`${SERVE_URL}${req.url}`, {
    method: 'POST',
    headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])),
    body: Buffer.concat(chunks),
  });
  const response = await runtime.handleWebhookRequest(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, async () => {
  console.log(`[echo] webhook ${SERVE_URL}/electric-agents -> ${AGENTS_URL}`);
  await runtime.registerTypes();
  console.log(`[echo] registered types: ${runtime.typeNames.join(', ')}`);
});
