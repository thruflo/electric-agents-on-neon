// Debug helper: serve a Function's fetch handler locally on node:http (e.g. to see runtime logs).
// Usage: TUNNEL_URL=http://localhost:4437 tsx --env-file=.env scripts/fn-local.ts walkthrough 4441
//        then: WALKTHROUGH_URL=http://localhost:4441 pnpm register --skip-deploy
import { createServer } from 'node:http';

const [slug = 'walkthrough', port = '4441'] = process.argv.slice(2);
const { default: fn } = (await import(`../functions/${slug}/index.ts`)) as {
  default: { fetch(r: Request): Promise<Response> };
};

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (process.env.DEBUG_WEBHOOK && req.method === 'POST') {
    try {
      const n = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      console.log(`[fn-local] webhook ${n.streamPath} streams=${JSON.stringify(n.streams)} triggeredBy=${JSON.stringify(n.triggeredBy)}`);
    } catch {}
  }
  const request = new Request(`http://localhost:${port}${req.url}`, {
    method: req.method,
    headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])),
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
  });
  const response = await fn.fetch(request);
  const headers: Record<string, string> = {};
  response.headers.forEach((v, k) => (headers[k] = v));
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(Number(port), () => console.log(`[fn-local] ${slug} on http://localhost:${port}`));
