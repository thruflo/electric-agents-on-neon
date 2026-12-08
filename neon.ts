import { createHash } from "node:crypto";
import { defineConfig } from "@neon/config/v1";

// Neon Agents POC. Deploy with `pnpm neon:deploy` (= `neon deploy --env .env`).
export default defineConfig({
  auth: false,
  aiGateway: true,
  preview: { realtime: true },
  buckets: { "durable-streams": { access: "private" } },
  functions: {
    // Durable Streams server, from `neon functions new durable-streams`. Changes: subscriptions enabled (agents-server
    // needs them), keyed by DURABLE_STREAMS_KEYRING, and a 30 s webhook timeout.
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
    // agents-server (Electric Agents control plane) as a Function, started lazily per isolate. See functions/agents.
    // DATABASE_URL_UNPOOLED, NEON_BRANCH_ID and NEON_FUNCTION_HOST_SUFFIX are injected by Neon; its own URL and the
    // DS URL are functionBaseUrl('agents' | 'durablestreams'). Custom bundler (scripts/build-fn.ts): embeds the Drizzle
    // migrations, stubs the (native, unused) embedded DS server.
    agents: {
      name: "Electric Agents server",
      source: "./functions/agents/index.ts",
      bundler: async () => (await import("./scripts/build-fn.ts")).buildFunction("agents"),
      env: {
        DURABLE_STREAMS_TOKEN: process.env.DURABLE_STREAMS_TOKEN!,
        ELECTRIC_AGENTS_WEBHOOK_SIGNING_PRIVATE_KEY: process.env.ELECTRIC_AGENTS_WEBHOOK_SIGNING_PRIVATE_KEY!,
        // Required: without it the Function refuses every request (fails closed). See functions/agents/index.ts "Auth".
        AGENTS_TOKEN: process.env.AGENTS_TOKEN!,
      },
    },
    // Agent handler Functions (functions/shared/serve.ts). They call the agents Function back at functionBaseUrl('agents').
    // Types are registered once after deploy (`pnpm register`).
    walkthrough: {
      name: "Walkthrough agents",
      source: "./functions/walkthrough/index.ts",
      env: { AGENTS_TOKEN: process.env.AGENTS_TOKEN! }, // sent as x-agents-token (functions/shared/agents-token.ts)
    },
    // Horton + worker. Custom bundler (scripts/build-fn.ts): neon's esbuild step can't handle jsdom's
    // load-time file reads or a createRequire'd dep in agents-runtime.
    horton: {
      name: "Horton + worker",
      source: "./functions/horton/index.ts",
      bundler: async () => (await import("./scripts/build-fn.ts")).buildFunction("horton"),
      env: { AGENTS_TOKEN: process.env.AGENTS_TOKEN! }, // removed from process.env before tools run
    },
  },
  triggers: {
    "durable-streams-maintenance": {
      type: "schedule",
      function: "durablestreams",
      cron: "* * * * *",
      functionPath: "/_maintenance",
    },
    // Keeps one agents isolate alive (the request holds its response open ~55 s), so agents-server's scheduler,
    // tag outbox drainer and LISTEN keep running between requests, and the first real request isn't a cold start.
    "agents-keepwarm": {
      type: "schedule",
      function: "agents",
      cron: "* * * * *",
      // The secret is in the path (a cron can't send headers); functions/agents/index.ts checks the same derivation.
      functionPath: `/_fn/keepwarm/${createHash("sha256").update(`keepwarm\0${process.env.AGENTS_TOKEN ?? ""}`).digest("hex").slice(0, 32)}`,
    },
  },
});
