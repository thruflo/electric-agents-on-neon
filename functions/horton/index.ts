// Placeholder handler for the `horton` Function. Step 3 replaces this with the agents runtime webhook handler.
export default {
  async fetch(request: Request): Promise<Response> {
    return Response.json({ ok: true, fn: "horton", method: request.method, path: new URL(request.url).pathname });
  },
};
