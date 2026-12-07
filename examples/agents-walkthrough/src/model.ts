// Model selection for the walkthrough agents: claude-sonnet-4-6 with `high` reasoning (adaptive thinking).
// With NEON_AI_GATEWAY_BASE_URL set (Neon Functions get it via `aiGateway: true`), use pi-ai's own model
// definition pointed at the gateway's Anthropic Messages endpoint. The gateway accepts its token as
// `x-api-key`, so pi-ai's default ANTHROPIC_API_KEY lookup works: set it from NEON_AI_GATEWAY_TOKEN.
import { getModel } from '@mariozechner/pi-ai'
import type { AgentModel } from '@electric-ax/agents-runtime'

const MODEL_ID = `claude-sonnet-4-6`

export const REASONING = `high` as const

export function walkthroughModel(): AgentModel {
  const gateway = process.env.NEON_AI_GATEWAY_BASE_URL
  if (!gateway) return MODEL_ID

  if (process.env.NEON_AI_GATEWAY_TOKEN) {
    process.env.ANTHROPIC_API_KEY = process.env.NEON_AI_GATEWAY_TOKEN
  }
  return {
    ...getModel(`anthropic`, MODEL_ID),
    baseUrl: `${gateway.replace(/\/$/, ``)}/anthropic`,
  }
}
