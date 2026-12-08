<img src="packages/agents-server-ui/src/assets/neon-factory.svg" />

# Electric Agents on Neon
> an unofficial proof of concept!

Now that Neon [has Realtime](https://neon.com/docs/realtime/overview) and [Durable Streams](https://neon.com/docs/compute/functions/durable-streams), you can run the [Electric Agents](https://electric.ax/agents/) serverless agents runtime on Neon. The agent handlers run as Neon Functions, streams run on the Neon Durable Streams Function template and the console reads live data through Neon Realtime.

## Durable runtime for serverless agents on Neon

Electric Agents brings durable, composable, serverless agents to Neon Functions. Every agent sleeps when idle, wakes on demand and survives restarts. You define entity types — like assistant or researcher — then spawn agents on demand. Each agents is backed by its own durable stream: an append-only log that serves as the agent's memory, its inbox, and a complete audit trail of everything it did.

Your agent doesn't need to stay alive. It needs its state to survive. The stream is the source of truth. When a handler crashes or the process restarts, nothing is lost. The stream replays and the agent picks up exactly where it left off — no checkpointing, no snapshots, no coordination.

Entities sleep between invocations — no long-running processes, no idle VMs. When a message arrives, the handler wakes, replays from the stream, and continues.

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

## Run

Run a Vite dev server for the console:

```sh
pnpm dev
```



## Verify

```sh
pnpm smoke:horton        # ~20 s: chat + worker delegation. Ends "SMOKE OK: /horton/…"
pnpm smoke:walkthrough   # ~1-1.5 min: manager -> judge -> 2 assistants -> verdict. Ends "SMOKE OK: …"
```
