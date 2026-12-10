// ============================================================================
// Client Report API (/api/reports/**) — v1.5
//   GET  /config      whether the AI narrative is available (no secrets returned)
//   POST /narrative   { facts } -> { narrative | null, source, provider, model, reason }
// Report facts and the PDF are built in the client (React app or MCP server) from the existing
// analytics/simulation endpoints; this route only adds the LLM-written prose.
// ============================================================================
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../types'
import { aiStatus, assertFacts, generateNarrativeWithClaude, type AiConfig } from '../../../shared/reportAi'

const r = new Hono<AppEnv>()
const MAX_BODY = 512 * 1024

const cfgOf = (env: AppEnv['Bindings']): AiConfig => ({
  apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL, model: env.REPORT_AI_MODEL, effort: env.REPORT_AI_EFFORT, enabled: env.REPORT_AI_ENABLED,
})

r.get('/config', c => {
  const s = aiStatus(cfgOf(c.env))
  return c.json({ ...s, fallback: 'deterministic' })
})

r.post('/narrative', async c => {
  const len = Number(c.req.header('content-length') ?? 0)
  if (len > MAX_BODY) throw new HTTPException(413, { message: 'facts payload too large' })
  const raw = await c.req.text()
  if (raw.length > MAX_BODY) throw new HTTPException(413, { message: 'facts payload too large' })
  let body: any
  try { body = JSON.parse(raw) } catch { throw new HTTPException(400, { message: 'invalid JSON' }) }
  try { assertFacts(body?.facts) } catch (e) { throw new HTTPException(400, { message: (e as Error).message }) }
  const cfg = cfgOf(c.env)
  const st = aiStatus(cfg)
  if (!st.aiAvailable) return c.json({ narrative: null, source: 'unavailable', provider: st.provider, model: st.model, reason: st.reason })
  try {
    const out = await generateNarrativeWithClaude(cfg, body.facts)
    return c.json({ narrative: out.narrative, source: 'ai', provider: out.provider, model: out.model, usage: out.usage })
  } catch (e) {
    console.error('report narrative failed', e)
    return c.json({ narrative: null, source: 'error', provider: st.provider, model: st.model, reason: `AI narrative failed: ${String((e as Error)?.message ?? e).slice(0, 300)}` })
  }
})

export default r
