# Electric Agents - Walkthrough Example

This example contains reference code for the [Electric Agents Walkthrough guide](https://electric.ax/docs/agents/walkthrough).

## How to run

You'll want to [run the agents runtime server](https://electric.ax/docs/agents/walkthrough#getting-started) and then install and run this web app:

```sh
pnpm install
pnpm dev
```

The source code is in the various `src/index.ts` files (`src/index0.ts`, `src/index1.ts`, ..., `src/index5.ts`). These show the progression through the walkthrough steps.

The default index.ts is index5.ts &mdash; the last "hybrid control flow" section of the guide &mdash; split into `entities.ts` (the registry, shared with the `walkthrough` Neon Function), `model.ts` (AI Gateway model) and `index.ts` (local Hono server).

## More information

See the guide and [the screencast video]() for more information. And the [serverless agents post](https://electric.ax/blog/2026/06/04/serverless-agents) for more context.
