# Neon Agents (POC)

Electric Agents on Neon: agent handlers run as Neon Functions, streams run on the Neon Durable Streams
Function, and only the agents-server (scheduler) runs locally behind a cloudflared quick tunnel.
Plan: `docs/PLAN.md`; progress: `STATUS.md`.

## Layout
- `neon.ts`: Neon config (DS Function + maintenance trigger, bucket `durable-streams`, Realtime, AI Gateway,
  Functions `walkthrough` and `horton`).
- `functions/durablestreams`: the `durable-streams` template, unmodified.
- `functions/walkthrough`, `functions/horton`: agent handler Functions.
- `examples/agents-walkthrough`: copied from electric `main`, on published `@electric-ax/agents-runtime`.
- `packages/agents-server-ui`: the "Neon Agents" console, vendored from electric `main`, its collections on Neon
  Realtime (sealed queries from `scripts/seal-server.mjs`), TanStack DB 1.0 rc. Served at `/__agent_ui/`.
- `patches/`: pnpm patches (see `STATUS.md` "Patches / deviations").
- `scripts/`: DS token/migrate/smoke, Function URL lookup, dev up.

## Setup
Requires Node 24, pnpm, the Neon CLI (dir is `neon link`ed), cloudflared. Fill `.env` (see `.env.example`), then:

```sh
pnpm i
pnpm ds:token       # DURABLE_STREAMS_TOKEN -> .env
pnpm neon:deploy    # neon deploy --env .env
pnpm fn:urls        # DS_URL, WALKTHROUGH_URL, HORTON_URL -> .env
pnpm ds:migrate     # once: durable_streams schema
pnpm ds:smoke       # curl create/append/read against the deployed DS Function
pnpm ui:build       # console UI -> packages/agents-server-ui/dist
pnpm dev            # seal endpoint + tunnel (TUNNEL_URL -> .env) + agents-server on :4437
pnpm register       # after every `pnpm dev`: redeploy walkthrough + horton Functions with TUNNEL_URL, register their types
pnpm smoke:walkthrough  # CLI debate demo end to end on the walkthrough Function (~3-4 min)
pnpm smoke:horton   # Horton chat + worker delegation on the horton Function (~40 s)
```

## Demo
After `pnpm dev` + `pnpm register`, open http://localhost:4437/__agent_ui/ and run `pnpm smoke:walkthrough`: the
manager, judge and assistants appear in the console with their runs streaming live. "New session" chats with
Horton. Spawn fresh entities after each `pnpm dev` restart (the tunnel URL changes).
