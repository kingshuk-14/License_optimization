// MCP server tests against a fake suite API that serves the recorded demo payloads.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import * as PDFLib from 'pdf-lib'
import { createMcpServer, startHttp } from '../src/server.js'
import { SuiteClient } from '../src/suiteClient.js'

const fx = JSON.parse(readFileSync(new URL('../../tests/fixtures/report-sources.json', import.meta.url), 'utf8'))
// v1.7: GET /api/ecc/1 payload built from the demo landscape (same fields as the edge / Spring endpoints)
import { DEMO_EXTRACTION_DATE, generateDemoLandscape } from '../../shared/demo.js'
import { ingestTables } from '../../shared/ingest.js'
import { DEFAULT_WEIGHTS } from '../../shared/types.js'
import { eccDataFromIngest } from '../../tests/helpers/eccData.js'
const eccData = eccDataFromIngest(ingestTables(generateDemoLandscape().tables, { extractionDate: DEMO_EXTRACTION_DATE, windowMonths: 12, weights: DEFAULT_WEIGHTS }), DEFAULT_WEIGHTS)
let suiteSrv: Server, suiteUrl = ''
const hits: { method: string; path: string; auth?: string }[] = []
let narrativeReply: any = { narrative: null, source: 'unavailable', reason: 'ANTHROPIC_API_KEY is not set on the server' }

before(async () => {
  suiteSrv = createServer((req, res) => {
    let raw = ''
    req.on('data', c => (raw += c))
    req.on('end', () => {
      const u = new URL(req.url!, 'http://x'), p = u.pathname
      hits.push({ method: req.method!, path: p + u.search, auth: req.headers.authorization })
      const send = (code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
      if (p === '/api/auth/login') return JSON.parse(raw).password === 'pw' ? send(200, { token: 'jwt-1' }) : send(401, { error: 'bad' })
      if (req.headers.authorization !== 'Bearer jwt-1') return send(401, { error: 'Unauthorized' })
      if (p === '/api/snapshots') return send(200, fx.snapshots)
      if (p === '/api/analytics/1/overview') return send(200, fx.overview)
      if (p === '/api/analytics/drilldown/1/roles') return send(200, fx.roles)
      if (p === '/api/analytics/drilldown/1/da/interfaces') return send(200, fx.interfaces)
      if (p === '/api/simulations/scenarios' && req.method === 'GET') return send(200, fx.scenarioList)
      const m = /^\/api\/simulations\/scenarios\/(\d+)$/.exec(p); if (m) return fx.scenarios[m[1]] ? send(200, fx.scenarios[m[1]]) : send(404, { error: 'Scenario not found' })
      if (p === '/api/reports/narrative') return send(200, narrativeReply)
      if (p === '/api/snapshots/upload') return send(201, { snapshotId: 9, bytes: raw.length })
      if (p === '/api/ecc/1') return send(200, eccData)
      send(404, { error: 'Not found ' + p })
    })
  })
  await new Promise<void>(r => suiteSrv.listen(0, '127.0.0.1', () => r()))
  suiteUrl = `http://127.0.0.1:${(suiteSrv.address() as any).port}`
})
after(() => new Promise<void>(r => suiteSrv.close(() => r())))

const reportDir = mkdtempSync(join(tmpdir(), 'mcp-reports-'))
const uploadDir = mkdtempSync(join(tmpdir(), 'mcp-uploads-'))
async function connect(allowWrites = true) {
  const suite = new SuiteClient({ baseUrl: suiteUrl, email: 'svc@x', password: 'pw' })
  const server = createMcpServer(suite, { reportDir, uploadDir, allowWrites })
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1' })
  await Promise.all([server.connect(a), client.connect(b)])
  return client
}
const parse = (r: any) => JSON.parse(r.content.find((c: any) => c.type === 'text' && c.text.startsWith('{') || c.text?.startsWith('[')).text)

test('lists tools, resources and prompts; read-only mode hides write tools', async () => {
  const c = await connect()
  const names = (await c.listTools()).tools.map(t => t.name).sort()
  for (const n of ['list_snapshots', 'get_licence_overview', 'list_roles', 'get_role', 'list_users', 'get_user', 'list_da_interfaces', 'list_da_documents', 'get_ruleset', 'list_scenarios', 'get_scenario',
    'compare_scenarios', 'get_runbook', 'preview_actions', 'run_ai_optimization', 'create_manual_scenario', 'upload_sap_extracts', 'load_demo_landscape', 'get_report_facts', 'generate_client_report',
    'get_ecc_transition_assessment', 'generate_ecc_transition_report']) assert.ok(names.includes(n), n)
  assert.equal(names.length, 22)
  assert.ok((await c.listPrompts()).prompts.some(p => p.name === 'client_report'))
  assert.ok((await c.listResources()).resources.some(r => r.uri === 'rise://snapshots'))
  const ro = (await (await connect(false)).listTools()).tools.map(t => t.name)
  assert.ok(!ro.includes('run_ai_optimization') && !ro.includes('upload_sap_extracts') && ro.includes('generate_client_report'))
})

test('get_licence_overview defaults to the latest READY snapshot and logs in with the service account', async () => {
  hits.length = 0
  const c = await connect()
  const r: any = await c.callTool({ name: 'get_licence_overview', arguments: {} })
  assert.ok(!r.isError, JSON.stringify(r))
  const f = parse(r)
  assert.equal(f.licence.assignedFue, fx.overview.kpis.assignedFue)
  assert.ok(f.findings.length > 3)
  assert.equal(hits[0].path, '/api/auth/login')
  assert.ok(hits.slice(1).every(h => h.auth === 'Bearer jwt-1'))
})

test('generate_client_report with a client-written narrative returns an embedded PDF and saves it', async () => {
  const c = await connect()
  const facts = parse(await c.callTool({ name: 'get_report_facts', arguments: { clientName: 'ACME' } })).facts
  assert.deepEqual(facts.scenarios.map((s: any) => s.scenarioId).sort(), [1, 2])
  const narrative = {
    executiveSummary: `ACME is assigned ${facts.licence.assignedFue} FUE against ${facts.licence.contractedFue}.`,
    keyFindings: [{ title: 'Over-assigned', detail: `Needed by usage: ${facts.licence.activeFue} FUE.` }],
    recommendations: [{ title: 'Lock dormant users', detail: 'Lock them.', priority: 'HIGH', estimatedFueSaving: 0, estimatedDaSaving: 0 }],
    roadmap: [{ phase: 'Now', timeframe: '0-30 days', actions: ['Lock.'] }], risks: ['Ruleset may overstate tiers. Invented 9,999 EUR.'], nextSteps: ['Review.'],
  }
  const r: any = await c.callTool({ name: 'generate_client_report', arguments: { clientName: 'ACME', narrative } })
  assert.ok(!r.isError, JSON.stringify(r).slice(0, 400))
  const meta = JSON.parse(r.content[0].text)
  assert.equal(meta.narrativeSource, 'ai'); assert.equal(meta.narrativeModel, 'provided by the MCP client')
  assert.equal(meta.numberWarnings.length, 1); assert.match(meta.numberWarnings[0], /9,999/)
  assert.ok(existsSync(meta.file))
  const res = r.content.find((x: any) => x.type === 'resource')
  assert.equal(res.resource.mimeType, 'application/pdf')
  const doc = await PDFLib.PDFDocument.load(Buffer.from(res.resource.blob, 'base64'))
  assert.ok(doc.getPageCount() >= 7)
  // the saved report is readable as an MCP resource
  const rr: any = await c.readResource({ uri: meta.uri })
  assert.equal(rr.contents[0].mimeType, 'application/pdf')
})

test('generate_client_report falls back to the rule-based writer when the server has no AI key, and uses server AI when it has one', async () => {
  const c = await connect()
  let meta = JSON.parse(((await c.callTool({ name: 'generate_client_report', arguments: { scenarioIds: [2] } })) as any).content[0].text)
  assert.equal(meta.narrativeSource, 'fallback'); assert.match(meta.narrativeNote, /ANTHROPIC_API_KEY/)
  assert.equal(meta.headline.recommendedPlan.name, fx.scenarios['2'].scenario.scenario_name)
  const { defaultNarrative } = await import('../../tests/helpers/mockAnthropic.js')
  narrativeReply = { narrative: defaultNarrative(), source: 'ai', provider: 'anthropic', model: 'claude-opus-5-5' }
  meta = JSON.parse(((await c.callTool({ name: 'generate_client_report', arguments: {} })) as any).content[0].text)
  assert.equal(meta.narrativeSource, 'ai'); assert.equal(meta.narrativeModel, 'claude-opus-5-5')
  narrativeReply = { narrative: null, source: 'unavailable', reason: 'x' }
})

test('upload_sap_extracts accepts base64 and refuses paths outside MCP_UPLOAD_DIR', async () => {
  const c = await connect()
  const ok: any = await c.callTool({ name: 'upload_sap_extracts', arguments: { files: [{ name: 'PRD_USR02.csv', contentBase64: Buffer.from('BNAME;USTYP\nU1;A\n').toString('base64') }], snapshotName: 'x' } })
  assert.ok(!ok.isError); assert.equal(parse(ok).snapshotId, 9)
  const bad: any = await c.callTool({ name: 'upload_sap_extracts', arguments: { files: [{ name: 'passwd', path: '../../etc/passwd' }] } })
  assert.ok(bad.isError); assert.match(bad.content[0].text, /outside MCP_UPLOAD_DIR/)
})

test('Streamable HTTP transport requires the bearer token and rejects foreign origins', async () => {
  const env = { MCP_PORT: '0', MCP_HOST: '127.0.0.1', MCP_AUTH_TOKEN: 'test-token-0123456789abcdef', MCP_ALLOWED_ORIGINS: 'https://joule.example' }
  assert.throws(() => startHttp(new SuiteClient({ baseUrl: suiteUrl }), { reportDir, allowWrites: true }, { ...env, MCP_AUTH_TOKEN: 'short' }), /MCP_AUTH_TOKEN/)
  const http = startHttp(new SuiteClient({ baseUrl: suiteUrl, email: 'svc@x', password: 'pw' }), { reportDir, allowWrites: false }, env)
  await new Promise(r => http.once('listening', r))
  const url = `http://127.0.0.1:${(http.address() as any).port}/mcp`
  try {
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } }
    const hdr = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
    assert.equal((await fetch(url, { method: 'POST', headers: hdr, body: JSON.stringify(init) })).status, 401)
    assert.equal((await fetch(url, { method: 'POST', headers: { ...hdr, authorization: 'Bearer test-token-0123456789abcdef', origin: 'https://evil.example' }, body: JSON.stringify(init) })).status, 403)
    assert.equal((await fetch(url.replace('/mcp', '/healthz'))).status, 200)
    const client = new Client({ name: 'http-test', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: 'Bearer test-token-0123456789abcdef' } } }))
    const tools = (await client.listTools()).tools.map(t => t.name)
    assert.ok(tools.includes('get_licence_overview'))
    const r: any = await client.callTool({ name: 'list_snapshots', arguments: {} })
    assert.equal(parse(r)[0].id, fx.snapshots[0].snapshot_id)
    await client.close()
  } finally { await new Promise<void>(r => http.close(() => r())) }
})

test('v1.7 ECC tools: AS-IS / TO-BE assessment with parameters, and the transition PDF', async () => {
  const c = await connect(false)
  const r: any = await c.callTool({ name: 'get_ecc_transition_assessment', arguments: {} })
  assert.ok(!r.isError, JSON.stringify(r).slice(0, 400))
  assert.match(r.content[0].text, /recommended 609 FUE/)
  const a = parse(r)
  assert.equal(a.users, undefined); assert.equal(a.userCount, 1200)
  assert.equal(a.toBe.target, 'RISE')
  assert.ok(Math.abs(a.toBe.scenarios[1].fue - 686.2) < 1e-3)
  assert.equal(a.asIs.byType.find((b: any) => b.type === 'PROFESSIONAL').overUse, 35)
  const on: any = await c.callTool({ name: 'get_ecc_transition_assessment', arguments: { target: 'S4HANA_ONPREM', basis: 'AUTHORIZATION', bufferPct: 0, includeUsers: true,
    prices: { eccUserPrice: { PROFESSIONAL: 3000 }, s4FuePrice: 3500, conversionCreditPct: 70 } } })
  const b = parse(on)
  assert.equal(b.toBe.recommended.contractFue, 687)
  assert.equal(b.commercial.targetLicenceValue, 687 * 3500)
  assert.equal(on.content.at(-1).text.split('\n').length, 1201, 'per-user CSV appended')
  const pdf: any = await c.callTool({ name: 'generate_ecc_transition_report', arguments: { clientName: 'ACME', target: 'RISE' } })
  assert.ok(!pdf.isError, JSON.stringify(pdf).slice(0, 400))
  const meta = JSON.parse(pdf.content[0].text)
  assert.ok(existsSync(meta.file)); assert.equal(meta.headline.recommendedFue, 609)
  const doc = await PDFLib.PDFDocument.load(Buffer.from(pdf.content.find((x: any) => x.type === 'resource').resource.blob, 'base64'))
  assert.ok(doc.getPageCount() >= 5)
})
