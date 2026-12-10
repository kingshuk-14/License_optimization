import type { Principal } from './lib/auth'

export type Bindings = {
  DB: D1Database
  JWT_SECRET?: string
  // v1.5 client report AI narrative (optional; without a key the deterministic writer is used)
  ANTHROPIC_API_KEY?: string
  ANTHROPIC_BASE_URL?: string
  REPORT_AI_MODEL?: string
  REPORT_AI_EFFORT?: string
  REPORT_AI_ENABLED?: string
}

export type AppEnv = {
  Bindings: Bindings
  Variables: { principal: Principal }
}
