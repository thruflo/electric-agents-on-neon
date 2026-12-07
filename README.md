# Neon Agents (POC)

Electric Agents on Neon. The agent handlers (the walkthrough agents, and Horton with its workers) run as Neon
Functions, and streams run on the Neon Durable Streams Function. The console reads live data through Neon Realtime.
Only agents-server, the scheduler, runs locally. A cloudflared quick tunnel exposes it so the Functions can call back.

## Prerequisites
- Node 24, pnpm, the Neon CLI, cloudflared.
- A Neon project on PG18 in a region that supports Functions and Realtime. Set up Realtime, a private bucket
  `durable-streams` and the AI Gateway before the first deploy. `neon.ts` declares all three, but we only ever
  deployed onto a project that already had them.

## One-time setup
```sh
pnpm i
neon link --project-id <id> --branch main --no-env-pull
cp .env.example .env    # then fill the "From Neon" block:
                        #   neon env pull -s postgres -s realtime -s object-storage -s ai-gateway
                        #   plus NEON_PROJECT_ID, NEON_BRANCH_ID
pnpm ds:token           # DURABLE_STREAMS_TOKEN + DURABLE_STREAMS_KEYRING -> .env (needed by deploy)
pnpm neon:deploy        # all Functions; always --no-env-pull so .env isn't clobbered
pnpm fn:urls            # DS_URL, WALKTHROUGH_URL, HORTON_URL -> .env
pnpm ds:migrate         # durable_streams schema + keyring
pnpm ds:smoke           # expect "hello world" read back from the DS Function
pnpm ui:build           # console -> packages/agents-server-ui/dist
```
Every script reads and writes the single `.env` file. Don't commit it.

## Every run
```sh
mkdir -p logs
pnpm dev > logs/dev.log 2>&1 &     # seal server :4438, tunnel, agents-server :4437. Log contains the PG password.
until grep -q 'TUNNEL_URL=' logs/dev.log && curl -so /dev/null localhost:4437; do sleep 1; done
pnpm register                      # repoints both Functions at the new tunnel (~2 min if it redeploys), registers types
```
Console: http://localhost:4437/__agent_ui/. "New session" chats with Horton.

## Verify
```sh
pnpm smoke:horton        # ~40 s: chat + worker delegation. Ends "SMOKE OK: /horton/…"
pnpm smoke:walkthrough   # ~4 min: manager -> judge -> 2 assistants -> verdict. Ends "SMOKE OK: …"; watch it in the console
```

## Gotchas
- The tunnel URL changes on every `pnpm dev`. Always re-run `pnpm register`, and spawn fresh entities, because old
  ones keep the stale URL and never wake.
- The trycloudflare quick tunnel sometimes returns 429 for a few minutes. For UI-only work use `DEV_NO_TUNNEL=1 pnpm dev`
  (the Functions can't call back in that mode).
- If agents-server loses PG for a while (e.g. a VPN reconnect), debates in flight stall. Spawn new ones.
- Every live wake uses a Functions concurrency slot (default 100 per account).
- Function logs only show invocations. To see a handler's output, serve it locally with `scripts/fn-local.ts`.

## Layout
- `neon.ts`: the Neon config (DS Function + maintenance trigger, bucket, Realtime, AI Gateway, Functions).
- `functions/durablestreams`: the `durable-streams` template, unmodified. It is patched via `patches/`.
- `functions/walkthrough`, `functions/horton`: the handler Functions. Horton is bundled by `scripts/build-fn.ts`.
- `examples/agents-walkthrough`: from electric `main`, on the published `@electric-ax/agents-runtime`.
- `packages/agents-server-ui`: the "Neon Agents" console, vendored from electric `main`. Its collections are on Neon
  Realtime with queries sealed by `scripts/seal-server.mjs`.
- `patches/`: pnpm patches.
  - `@neon/durable-streams` adds the per-item `headers.offset` to JSON reads, which agents-runtime relies on.
    Without it, child-finished wakes get read as the old inbox message.
  - `@electric-ax/agents-runtime` wraps child subqueries in `include()` for TanStack DB 1.0 (console timelines).
    It falls back to the old behaviour on 0.6, which is what the Functions run.
