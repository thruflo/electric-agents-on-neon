<img src="packages/agents-server-ui/src/assets/neon-factory.svg" />

# Electric Agents on Neon
> an unofficial proof of concept!

Now that Neon [has Realtime](https://neon.com/docs/realtime/overview) and [Durable Streams](https://neon.com/docs/compute/functions/durable-streams), you can run the [Electric Agents](https://electric.ax/agents/) serverless agents runtime on Neon. The agent handlers run as Neon Functions, streams run on the Neon Durable Streams Function template and the console reads live data through Neon Realtime.

<img src="screenshot.png" />

## Prerequisites

You need Node 24, `pnpm`, the Neon CLI (logged in) and a Neon project on PG18 in a region that supports Functions and Realtime.

## Setup

Set up Realtime, a private `durable-streams` bucket and the AI Gateway before the first deploy, as per the `neon.ts` config. Then, once:

```sh
pnpm i
neon link --project-id <id> --branch main --no-env-pull
cp .env.example .env    # then fill the "From Neon" block:
                        #   neon env pull -s postgres -s realtime -s object-storage -s ai-gateway
                        #   plus NEON_PROJECT_ID, NEON_BRANCH_ID (`neon branches get main`)
pnpm bootstrap          # secrets, deploy, Function URLs, DS schema, entity types
```

`pnpm bootstrap` is idempotent: it skips the steps that are already done, so re-running it takes about a second.
`--deploy` redeploys the Functions (after changing their code) and `--force` re-runs every step. (`pnpm setup` is a pnpm
built-in, hence the name.) The steps are also scripts of their own:

```sh
pnpm ds:token           # DURABLE_STREAMS_TOKEN, DURABLE_STREAMS_KEYRING, agents signing key, AGENTS_TOKEN -> .env (needed by deploy)
pnpm neon:deploy        # all Functions; always --no-env-pull so .env isn't clobbered
pnpm fn:urls            # DS_URL, WALKTHROUGH_URL, HORTON_URL, AGENTS_URL -> .env
pnpm ds:migrate         # durable_streams schema + keyring
pnpm register           # register the handler entity types with the agents Function (re-run when types change)
pnpm ds:smoke           # optional, ~3 s: DS health, text round trip, JSON reads carry `headers.offset` (the patch)
```

Every script reads and writes the single `.env` file. Don't commit it. It holds `AGENTS_TOKEN`, the bearer for the
`agents` Function (see Gotchas).

Upgrading from a build without auth: `pnpm bootstrap` generates `AGENTS_TOKEN` and redeploys.
`pnpm bootstrap --deploy` forces a redeploy.

## Every run

```sh
pnpm dev                # console on http://127.0.0.1:4438/ (local only) against AGENTS_URL; opens the browser (--no-open or NO_OPEN=1 to skip)
```

A Vite dev server for the console (with HMR), ready in about a second; the first page load takes 2-3 s. It checks the
`agents` Function and prints its status and the console URL. One local port serves the console, the `/seal` endpoint
that signs its Realtime queries, and a streaming proxy to the `agents` Function that adds `AGENTS_TOKEN` (`CONSOLE_PORT`
to change it). Everything else (agents-server, the handlers, Durable Streams) runs on Neon.
In the console, "New session" chats with Horton. Ctrl-C stops `pnpm dev`.

## Verify

```sh
pnpm smoke:horton        # ~20 s: chat + worker delegation. Ends "SMOKE OK: /horton/…"
pnpm smoke:walkthrough   # ~1-1.5 min: manager -> judge -> 2 assistants -> verdict. Ends "SMOKE OK: …"
```

Both first check the auth gate (no token, a wrong token, a bare `Electric-Principal` -> 401), then wait for each
stage in turn and fail naming the stage, with every entity's runs, wakes, state and last events. `smoke:horton`
asserts Horton answers 391, spawned a `/worker/` child whose own bash returned `hello-from-worker`, and relays it.
`smoke:walkthrough` asserts the judge, exactly 2 assistants under it, both arguments and rebuttals in its state, its
verdict, 2 completed runs each for judge and manager, and a relay that mentions the verdict. `SMOKE_TIMEOUT` (s) is
per stage for horton (120) and in total for the walkthrough (360). The smokes only need the deployed Functions. With `pnpm dev` running, their entities show up live in the console.

## Gotchas

- Auth is a shared secret, `AGENTS_TOKEN` (`pnpm ds:token` generates it). The `agents` Function URL is public, so it
  answers 401 unless a request carries `Authorization: Bearer $AGENTS_TOKEN` (CLI, smokes, `pnpm register`, the
  `pnpm dev` proxy) or `x-agents-token` (the handler Functions). The exceptions are `/_fn/health`, DS-signed subscription
  webhooks and the public JWKS. For the CLI, set
  `ELECTRIC_AGENTS_SERVER_HEADERS='{"authorization":"Bearer <AGENTS_TOKEN>"}'`, as the smokes do. The browser never
  sees the token: `pnpm dev` reverse-proxies the console's agents-server calls and adds it server-side. Anyone with the
  token is fully trusted (the `Electric-Principal` header is taken as sent), and the local seal endpoint is
  unauthenticated. Proof of concept only. Per-user auth would be Neon Auth JWTs verified in the Function.
- Horton and its worker run bash unrestricted on the (public) `horton` Function, which holds `AGENTS_TOKEN`. Its
  wakes are signature-checked, so only token holders can reach that shell. But a prompt that reaches Horton can use the
  token: `fetch_url` to the agents origin (the fetch wrapper adds it), and maybe `/proc/<pid>/environ` (deleting it
  from `process.env` doesn't scrub that). Treat anyone who can talk to Horton as holding the token.
- Neon routes about one request per isolate, so a busy run boots many agents-server isolates, each with a few PG
  connections. Every live wake also uses a Functions concurrency slot (default 100 per account).
- An entity can stall if its isolate is frozen before it delivers a wake. Spawn a new one.
- Don't run a local agents-server against the same database: it would be a second scheduler with a different signing key.
- Function logs only show invocations. For agents-server logs, run
  `curl -H "Authorization: Bearer $DURABLE_STREAMS_TOKEN" "$AGENTS_URL/_fn/logs" | tail -200`. Best-effort: each call
  reads the last 2000 lines of whichever isolate it lands on. The handler Functions' own output isn't captured.

## Layout

- `neon.ts`: the Neon config (DS Function + maintenance trigger, bucket, Realtime, AI Gateway, Functions).
- `functions/durablestreams`: the `durable-streams` template, plus subscriptions (`DURABLE_STREAMS_KEYRING`) and a
  30 s webhook timeout. `@neon/durable-streams` is patched via `patches/`.
- `functions/agents`: agents-server (npm `@electric-ax/agents-server`, patched) as a Function; own esbuild step
  (`scripts/build-fn.ts`, embeds the migrations). See the header of `functions/agents/index.ts` for env.
- `functions/walkthrough`, `functions/horton`: the handler Functions, both served by `functions/shared/serve.ts`.
  The walkthrough entities are from electric's `examples/agents-walkthrough` (3f9809fb0), on the published
  `@electric-ax/agents-runtime`. Change from upstream: the judge and manager also read batched child wakes
  (`wake_batch` payload), and the judge returns instead of calling `ctx.sleep()` after a child wake, so a second child
  wake that lands during the handler isn't acked unhandled. Horton is bundled by `scripts/build-fn.ts`. `functions/shared/agents-token.ts` adds `x-agents-token` to their calls to the `agents` Function. It also drops the
  token from `process.env`, so child processes don't inherit it, but that isn't isolation (see Gotchas).
- `packages/agents-server-ui`: the "Neon Agents" console, vendored from electric `main`. Its collections are on Neon
  Realtime with queries sealed by `scripts/seal-server.mjs`. `pnpm dev` serves it; its agents-server is the page origin (the proxy).
- `scripts/`: `bootstrap.mjs` (setup), `dev.mjs` (console), the smokes and helpers.
- `patches/`: pnpm patches.
  - `@neon/durable-streams` adds the per-item `headers.offset` to JSON reads, which agents-runtime relies on.
    Without it, child-finished wakes get read as the old inbox message.
  - `@electric-ax/agents-runtime` wraps child subqueries in `include()` for TanStack DB 1.0 (console timelines).
    It falls back to the old behaviour on 0.6, which is what the Functions run.
  - `@electric-ax/agents-server` makes it embeddable in the `agents` Function and safe across isolates: exports
    `ElectricAgentsServer` from `./entrypoint` (and never runs its `main()`), JSON logs on stdout, `standaloneRuntimeOptions` pass-through (leader/follower), HMAC-signed claim write tokens (valid on any
    isolate, expire after 1 h; `ELECTRIC_AGENTS_CLAIM_TOKEN_SECRET` required), a per-source wake-registry refresh from PG before wake evaluation, and LISTEN on its
    own direct connection (`ELECTRIC_AGENTS_LISTEN_DATABASE_URL`), so the pool can use the PgBouncer `DATABASE_URL`.
    A DS wake also starts at the stream's first unacked frame rather than its tail, so a wake that covers several
    frames (e.g. two children finishing together) treats all of them as fresh input; with the tail only the last one
    counted and the rest were acked unhandled.
