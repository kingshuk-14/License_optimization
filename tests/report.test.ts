// v1.5 client report: facts, findings, narrative guard, PDF rendering, Claude call contract.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as PDFLib from 'pdf-lib'
import { buildReportFacts, checkNarrative, deterministicNarrative, numbersIn, pickFocusScenario, resolveNarrative, validateNarrative, collectReportSources,
  NARRATIVE_JSON_SCHEMA, NARRATIVE_SYSTEM_PROMPT, DEFAULT_REPORT_MODEL, ruleCaveats, BUILT_IN_RULESET_VERSION, PREVIOUS_RULESET_VERSION, LEGACY_RULESET_VERSION } from '../shared/report'
import { renderReportPdf } from '../shared/reportPdf'
import { aiStatus, generateNarrativeWithClaude } from '../shared/reportAi'
import { RULESET_VERSION } from '../shared/catalog'
import { defaultNarrative, messageWithText, startMockAnthropic } from './helpers/mockAnthropic'

const fx = JSON.parse(readFileSync(new URL('./fixtures/report-sources.json', import.meta.url), 'utf8'))
const sources = { overview: fx.overview, roles: fx.roles, interfaces: fx.interfaces, scenarios: [fx.scenarios['1'], fx.scenarios['2']] }
const facts = buildReportFacts(sources, { clientName: 'Demo Enterprise AG', generatedAt: '2026-12-10T08:00:00.000Z', pricePerFuePerYear: 1500 })

test('report facts reproduce the dashboard figures', () => {
  assert.equal(facts.licence.contractedFue, 1000)
  assert.equal(facts.licence.assignedFue, fx.overview.kpis.assignedFue)
  assert.equal(facts.licence.activeFue, fx.overview.kpis.activeFue)
  assert.equal(facts.licence.optimizationPotentialFue, Math.round((fx.overview.kpis.assignedFue - fx.overview.kpis.activeFue) * 100) / 100)
  assert.equal(facts.digitalAccess.netUnits, Math.round(fx.overview.kpis.daNet * 10) / 10)
  assert.equal(facts.tiers.length, 4)
  assert.equal(facts.scenarios.length, 2)
  assert.ok(facts.roles.length > 0 && facts.roles[0].bloatFue >= facts.roles[facts.roles.length - 1].bloatFue, 'roles sorted by gap')
  assert.ok(facts.findings.some(f => f.id === 'F-CONTRACT' && f.severity === 'HIGH'), 'over-assignment finding')
  assert.ok(facts.findings.some(f => f.id === 'F-PLAN'))
  // indicative value only because a price was given
  assert.ok(Math.abs(facts.scenarios[0].indicativeAnnualValue! - facts.scenarios[0].fueSaved * 1500) < 1500 * 0.01)
  // facts sent to the LLM contain no user ids / names
  assert.ok(!JSON.stringify(facts).includes('affectedUserIds'))
})

test('recommended plan = largest zero-disruption FUE saving unless chosen', () => {
  const best = [...facts.scenarios].filter(s => s.disruptionRiskCount === 0).sort((a, b) => b.fueSaved - a.fueSaved)[0]
  assert.equal(facts.focusScenarioId, best.scenarioId)
  const other = facts.scenarios.find(s => s.scenarioId !== best.scenarioId)!
  assert.equal(pickFocusScenario(facts.scenarios, other.scenarioId), other.scenarioId)
  assert.equal(pickFocusScenario([], 5), null)
})

test('ruleset caveats: current SDG-aligned ruleset vs the earlier over-tiering ruleset', () => {
  assert.equal(RULESET_VERSION, BUILT_IN_RULESET_VERSION)
  assert.match(ruleCaveats(RULESET_VERSION)[0], /Service Description Guide v11/)
  assert.match(ruleCaveats(RULESET_VERSION)[0], /await contract review/)
  assert.match(ruleCaveats(LEGACY_RULESET_VERSION)[0], /63 of its 189 rules/)
  assert.match(ruleCaveats(LEGACY_RULESET_VERSION)[0], new RegExp(`corrected ruleset ${RULESET_VERSION.replace(/\./g, '\\.')} was released`))
  assert.doesNotMatch(ruleCaveats('CUSTOMER-2027.1')[0], /63/)
  assert.doesNotMatch(ruleCaveats(RULESET_VERSION)[0], /review \(for example warehouse/)
  assert.equal(PREVIOUS_RULESET_VERSION, 'RLS-SDG2024-2026.3')
  assert.match(ruleCaveats(PREVIOUS_RULESET_VERSION)[0], new RegExp(`before ruleset ${RULESET_VERSION.replace(/\./g, '\\.')} was released`))
  // the fixture snapshot was classified with the earlier ruleset
  assert.equal(facts.meta.rulesetVersion, LEGACY_RULESET_VERSION)
  assert.match(facts.caveats[0], /overstated/)
})

test('deterministic narrative is valid and every figure traces back to the facts', () => {
  const n = deterministicNarrative(facts)
  assert.doesNotThrow(() => validateNarrative(n))
  assert.deepEqual(checkNarrative(facts, n), [])
  assert.ok(n.recommendations.some(r => /Validate tier classification/.test(r.title)))
})

test('number guard flags invented figures and tolerates rounding', () => {
  const n = deterministicNarrative(facts)
  const ok = { ...n, executiveSummary: `Assigned FUE is ${Math.round(facts.licence.assignedFue)} against ${facts.licence.contractedFue}.` }
  assert.deepEqual(checkNarrative(facts, ok), [])
  const bad = { ...n, executiveSummary: 'Licence savings of 4,321,987 EUR and 777.7 FUE are guaranteed.' }
  const w = checkNarrative(facts, bad)
  assert.equal(w.length, 1)
  assert.match(w[0], /4,321,987/); assert.match(w[0], /777\.70/)
  assert.deepEqual(numbersIn('S4_DEV and Z_ESS_01 have 1,080.36 FUE and 12%'), [1080.36, 12])
})

test('validateNarrative rejects malformed model output', () => {
  assert.throws(() => validateNarrative({}), /executiveSummary/)
  assert.throws(() => validateNarrative({ ...defaultNarrative(), keyFindings: [] }), /keyFindings is empty/)
  const r = resolveNarrative(facts, { narrative: { executiveSummary: 'x' }, provider: 'anthropic', model: 'm' })
  assert.equal(r.source, 'fallback'); assert.match(r.reason!, /rejected/)
})

test('PDF renders all sections, survives Unicode, and is a valid document', async () => {
  const n = { ...deterministicNarrative(facts), executiveSummary: 'Résumé − 1,080 → 348 FUE ≥ “quotes” ✓ 日本 €' }
  const pdf = await renderReportPdf(PDFLib, facts, { narrative: n, source: 'ai', provider: 'anthropic', model: DEFAULT_REPORT_MODEL, warnings: [] })
  assert.equal(Buffer.from(pdf.slice(0, 5)).toString(), '%PDF-')
  const doc = await PDFLib.PDFDocument.load(pdf)
  assert.ok(doc.getPageCount() >= 7 && doc.getPageCount() <= 16, `pages: ${doc.getPageCount()}`)
  assert.match(doc.getTitle() ?? '', /Demo Enterprise AG/)
  const noScen = buildReportFacts({ ...sources, scenarios: [] }, { generatedAt: '2026-12-10T08:00:00.000Z' })
  const pdf2 = await renderReportPdf(PDFLib, noScen, resolveNarrative(noScen, null), { includeAppendix: false })
  assert.ok((await PDFLib.PDFDocument.load(pdf2)).getPageCount() >= 5)
})

test('collector fetches the documented endpoints and rejects foreign scenarios', async () => {
  const seen: string[] = []
  const get = async (p: string) => { seen.push(p); if (p.includes('/overview')) return fx.overview; if (p.endsWith('/roles')) return fx.roles; if (p.endsWith('/da/interfaces')) return fx.interfaces; return fx.scenarios[p.split('/').pop()!] }
  const s = await collectReportSources(get, 1, [1, 2, 2])
  assert.equal(s.scenarios.length, 2)
  assert.deepEqual(seen.slice(0, 3), ['/api/analytics/1/overview', '/api/analytics/drilldown/1/roles', '/api/analytics/drilldown/1/da/interfaces'])
  await assert.rejects(collectReportSources(get, 9, [1]), /belongs to snapshot 1/)
})

test('Claude narrative: request contract (model, structured output, refusal fallback) and response handling', async () => {
  assert.equal(aiStatus({}).aiAvailable, false)
  assert.equal(aiStatus({ apiKey: 'k', enabled: 'false' }).aiAvailable, false)
  assert.equal(aiStatus({ apiKey: 'k' }).model, 'claude-opus-5-5')
  const mock = await startMockAnthropic()
  try {
    const out = await generateNarrativeWithClaude({ apiKey: 'sk-test', baseURL: mock.url }, facts)
    assert.equal(out.model, 'claude-opus-5-5')
    assert.equal(out.narrative.keyFindings.length, 2)
    const call = mock.calls[0]
    assert.equal(call.path, '/v1/messages')
    assert.equal(call.body.model, 'claude-opus-5-5')
    assert.equal(call.body.fallbacks, 'default')
    assert.match(String(call.headers['anthropic-beta']), /server-side-fallback-2026-07-01/)
    assert.equal(call.body.output_config.format.type, 'json_schema')
    assert.deepEqual(call.body.output_config.format.schema, JSON.parse(JSON.stringify(NARRATIVE_JSON_SCHEMA)))
    assert.equal(call.body.output_config.effort, 'high')
    assert.equal(call.body.system, NARRATIVE_SYSTEM_PROMPT)
    assert.match(call.body.messages[0].content, /<facts>/)
    assert.equal(call.body.thinking, undefined, 'Opus 5.5 rejects disabled thinking; we leave it at the default')
    assert.equal(call.body.temperature, undefined)
    // configurable model
    await generateNarrativeWithClaude({ apiKey: 'sk-test', baseURL: mock.url, model: 'claude-sonnet-5-5', effort: 'medium' }, facts)
    assert.equal(mock.calls[1].body.model, 'claude-sonnet-5-5'); assert.equal(mock.calls[1].body.output_config.effort, 'medium')
    // refusal and broken JSON surface as errors (the UI then falls back to the rule-based writer)
    mock.respondWith(() => ({ json: messageWithText('', 'claude-opus-5-5', 'refusal') }))
    await assert.rejects(generateNarrativeWithClaude({ apiKey: 'sk-test', baseURL: mock.url }, facts), /declined/)
    mock.respondWith(() => ({ json: messageWithText('not json') }))
    await assert.rejects(generateNarrativeWithClaude({ apiKey: 'sk-test', baseURL: mock.url }, facts), /valid JSON/)
  } finally { await mock.close() }
})

test('Java backend uses the same prompt and schema (generated resource is up to date)', () => {
  const res = JSON.parse(readFileSync(new URL('../backend/src/main/resources/report/narrative-prompt.json', import.meta.url), 'utf8'))
  assert.equal(res.system, NARRATIVE_SYSTEM_PROMPT)
  assert.deepEqual(res.schema, JSON.parse(JSON.stringify(NARRATIVE_JSON_SCHEMA)))
  assert.equal(res.defaultModel, DEFAULT_REPORT_MODEL)
  assert.equal(res.userTemplate.replace('{{FACTS}}', 'X'), 'Write the report narrative for these facts.\n\n<facts>\nX\n</facts>')
})
