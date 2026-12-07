import { defineConfig } from "@neon/config/v1";

// Neon Agents POC. Deploy with `pnpm neon:deploy` (= `neon deploy --env .env`).
export default defineConfig({
  auth: false,
  aiGateway: true,
  preview: { realtime: true },
  buckets: { "durable-streams": { access: "private" } },
  functions: {
    // Durable Streams server, from `neon functions new durable-streams`. Only change: subscriptions
    // enabled (agents-server needs them), keyed by DURABLE_STREAMS_KEYRING.
    durablestreams: {
      name: "Durable Streams server",
      source: "./functions/durablestreams/index.ts",
      env: {
        DURABLE_STREAMS_TOKEN: process.env.DURABLE_STREAMS_TOKEN!,
        DURABLE_STREAMS_KEYRING: process.env.DURABLE_STREAMS_KEYRING!,
        NEON_REALTIME_URL: process.env.NEON_REALTIME_URL!,
        NEON_REALTIME_SECRET: process.env.NEON_REALTIME_SECRET!,
      },
    },
    // Agent handler Functions. TUNNEL_URL (agents-server's public URL) changes on every `pnpm dev`:
    // `pnpm register` redeploys walkthrough and horton with the current value (neon functions deploy --env).
    walkthrough: {
      name: "Walkthrough agents",
      source: "./functions/walkthrough/index.ts",
      env: { TUNNEL_URL: process.env.TUNNEL_URL! },
    },
    // Horton + worker. Custom bundler (scripts/build-fn.ts): neon's esbuild step can't handle jsdom's
    // load-time file reads or a createRequire'd dep in agents-runtime.
    horton: {
      name: "Horton + worker",
      source: "./functions/horton/index.ts",
      bundler: async () => (await import("./scripts/build-fn.ts")).buildFunction("horton"),
      env: { TUNNEL_URL: process.env.TUNNEL_URL! },
    },
  },
  triggers: {
    "durable-streams-maintenance": {
      type: "schedule",
      function: "durablestreams",
      cron: "* * * * *",
      functionPath: "/_maintenance",
    },
  },
});
