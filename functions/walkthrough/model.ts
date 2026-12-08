// Model selection for the walkthrough agents: claude-sonnet-4-6 with `high` reasoning (adaptive thinking). pi-ai's own
// model object, pointed at the AI Gateway when NEON_AI_GATEWAY_BASE_URL is set (Neon Functions get it via
// `aiGateway: true`; see useAiGateway).
import { getModel } from '@mariozechner/pi-ai'
import type { AgentModel } from '@electric-ax/agents-runtime'
import { useAiGateway } from '../shared/ai-gateway.js'

const MODEL_ID = `claude-sonnet-4-6`

export const REASONING = `high` as const

export function walkthroughModel(): AgentModel {
  useAiGateway()
  return getModel(`anthropic`, MODEL_ID)
}
