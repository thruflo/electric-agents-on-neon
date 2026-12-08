// Handler Functions -> agents Function auth (step 5c). The agents Function requires `x-agents-token: $AGENTS_TOKEN` on
// everything a handler calls (claim/heartbeat/done callbacks, stream reads and writes, spawn/send, observations).
// agents-runtime has no header option for webhook-mode wakes, and its `Authorization` header already carries the
// claim/write tokens, so wrap the global fetch (which agents-runtime calls at request time) and add the header to
// requests for the agents base URL only. The token is then removed from process.env, so tools that spawn child
// processes (Horton's worker runs bash) don't inherit it.
export function installAgentsToken(baseUrl: string | undefined): void {
  const token = process.env.AGENTS_TOKEN;
  delete process.env.AGENTS_TOKEN;
  if (!baseUrl || !token) {
    if (baseUrl) console.error('[agents-token] AGENTS_TOKEN is not set: calls to the agents Function will get 401');
    return;
  }
  const origin = new URL(baseUrl).origin;
  const inner = globalThis.fetch.bind(globalThis);
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(origin + '/') && url !== origin) return inner(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('x-agents-token', token);
    return inner(input, { ...init, headers });
  }) as typeof fetch;
}
