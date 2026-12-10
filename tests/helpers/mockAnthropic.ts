// Minimal stand-in for the Claude Messages API, used by tests and local smoke runs
// (point ANTHROPIC_BASE_URL at it). It records each request and answers with a canned narrative.
import { createServer, type Server } from 'node:http'

export interface MockCall { path: string; headers: Record<string, string | string[] | undefined>; body: any }
export interface MockAnthropic { url: string; calls: MockCall[]; close: () => Promise<void>; respondWith: (fn: (body: any) => { status?: number; json: any }) => void }

export function messageWithText(text: string, model = 'claude-opus-5-5', stop_reason = 'end_turn') {
  return { id: 'msg_mock', type: 'message', role: 'assistant', model, stop_reason, stop_sequence: null, content: [{ type: 'text', text }], usage: { input_tokens: 1234, output_tokens: 567 } }
}

export async function startMockAnthropic(port = 0, narrative?: unknown, host = '127.0.0.1'): Promise<MockAnthropic> {
  const calls: MockCall[] = []
  let responder = (body: any) => ({ status: 200, json: messageWithText(JSON.stringify(narrative ?? defaultNarrative()), body?.model) })
  const server: Server = createServer((req, res) => {
    let raw = ''
    req.on('data', c => (raw += c))
    req.on('end', () => {
      let body: any = null
      try { body = JSON.parse(raw) } catch { /* ignore */ }
      calls.push({ path: req.url ?? '', headers: req.headers, body })
      const out = responder(body)
      res.writeHead(out.status ?? 200, { 'content-type': 'application/json', 'request-id': 'req_mock' })
      res.end(JSON.stringify(out.json))
    })
  })
  await new Promise<void>(r => server.listen(port, host, () => r()))
  const addr = server.address() as { port: number }
  return {
    url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${addr.port}`, calls,
    respondWith: fn => { responder = fn as any },
    close: () => new Promise(r => server.close(() => r())),
  }
}

export function defaultNarrative() {
  return {
    executiveSummary: 'Users are assigned 1,080.4 FUE against 1,000 contracted. Actual use needs 347.8 FUE.\n\nThe recommended plan removes 332.3 FUE with zero disruption.',
    keyFindings: [{ title: 'Assigned FUE exceeds the contract', detail: 'Assigned FUE is 1,080.36 against 1,000 contracted (108%).' }, { title: 'Dormant accounts', detail: '143 users were dormant.' }],
    recommendations: [{ title: 'Lock dormant accounts', detail: 'Lock the 143 dormant users after confirmation.', priority: 'HIGH', estimatedFueSaving: 0, estimatedDaSaving: 0 }],
    roadmap: [{ phase: 'Quick wins', timeframe: '0-30 days', actions: ['Lock dormant accounts.'] }],
    risks: ['The ruleset may overstate tiers; validate with SAP.'],
    nextSteps: ['Review the report with the licence owner.'],
  }
}

// `npx tsx tests/helpers/mockAnthropic.ts 4010` runs it standalone for manual smoke tests.
if (import.meta.url === `file://${process.argv[1]}`) {
  const m = await startMockAnthropic(Number(process.argv[2] ?? 4010), undefined, process.env.MOCK_HOST ?? '127.0.0.1')
  console.log('mock Claude API on', m.url)
}
