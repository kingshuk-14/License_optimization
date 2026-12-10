// ============================================================================
// Client Report — AI narrative via the Claude API (v1.5)
// Server-side only (edge worker, Node). The API key never reaches the browser.
// ============================================================================
import Anthropic from '@anthropic-ai/sdk'
import { DEFAULT_REPORT_MODEL, NARRATIVE_JSON_SCHEMA, NARRATIVE_SYSTEM_PROMPT, buildNarrativeUserMessage, validateNarrative } from './report'
import type { ReportFacts, ReportNarrative } from './report'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export interface AiConfig { apiKey?: string; baseURL?: string; model?: string; effort?: string; enabled?: string | boolean; timeoutMs?: number }
export interface AiStatus { aiAvailable: boolean; provider: 'anthropic'; model: string; effort: Effort; reason?: string }

const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
export function aiStatus(cfg: AiConfig): AiStatus {
  const model = (cfg.model || DEFAULT_REPORT_MODEL).trim()
  const effort = (EFFORTS.includes(cfg.effort as Effort) ? cfg.effort : 'high') as Effort
  if (cfg.enabled === false || String(cfg.enabled).toLowerCase() === 'false') return { aiAvailable: false, provider: 'anthropic', model, effort, reason: 'AI narrative disabled by REPORT_AI_ENABLED=false' }
  if (!cfg.apiKey) return { aiAvailable: false, provider: 'anthropic', model, effort, reason: 'ANTHROPIC_API_KEY is not set on the server' }
  return { aiAvailable: true, provider: 'anthropic', model, effort }
}

/** Facts sanity check before spending tokens (the endpoint accepts facts from the browser). */
export function assertFacts(f: any): asserts f is ReportFacts {
  if (!f || typeof f !== 'object' || !f.meta || !f.licence || !f.digitalAccess || !Array.isArray(f.findings)) throw new Error('facts must be a ReportFacts object (meta, licence, digitalAccess, findings)')
}

export interface AiNarrative { narrative: ReportNarrative; provider: 'anthropic'; model: string; usage?: { inputTokens: number; outputTokens: number } }

export async function generateNarrativeWithClaude(cfg: AiConfig, facts: ReportFacts): Promise<AiNarrative> {
  const st = aiStatus(cfg)
  if (!st.aiAvailable) throw new Error(st.reason)
  const client = new Anthropic({ apiKey: cfg.apiKey, ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}), timeout: cfg.timeoutMs ?? 180_000, maxRetries: 2 })
  const res = await client.beta.messages.create({
    model: st.model,
    max_tokens: 16000,
    // Server-side refusal fallback: if the model declines, the API re-runs the request on a fallback model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: st.effort, format: { type: 'json_schema', schema: NARRATIVE_JSON_SCHEMA as unknown as Record<string, unknown> } },
    system: NARRATIVE_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: buildNarrativeUserMessage(facts) }],
  })
  if (res.stop_reason === 'refusal') throw new Error('The model declined to write the narrative')
  if (res.stop_reason === 'max_tokens') throw new Error('The narrative was cut off (max_tokens)')
  const text = res.content.filter(b => b.type === 'text').map(b => (b as { text: string }).text).join('')
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('The model did not return valid JSON') }
  return { narrative: validateNarrative(parsed), provider: 'anthropic', model: res.model ?? st.model, usage: { inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 } }
}
