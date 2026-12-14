#!/usr/bin/env -S npx tsx
// ============================================================================
// RISE & S/4HANA License Optimization Suite — MCP server (v1.5)
//
// Exposes the suite's findings, drill-downs, simulations, runbooks and client reports as
// Model Context Protocol tools, resources and prompts, so that Claude (Desktop, Code, API
// MCP connector) and SAP-side agents (Joule / SAP BTP AI agents, or any MCP client) can use them.
//
// Transports
//   stdio (default):        npx tsx mcp/src/server.ts
//   Streamable HTTP:        npx tsx mcp/src/server.ts --http   (POST/GET/DELETE /mcp, bearer token required)
//
// The server is a thin, authenticated client of the suite REST API (SUITE_API_URL), so it works
// against both the edge (Hono/D1) and the enterprise (Spring Boot/PostgreSQL) backends, and every
// call is tenant-scoped by the service account it signs in with.
// ============================================================================
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import * as PDFLib from 'pdf-lib'
import { SuiteClient, SuiteError } from './suiteClient.js'
import { NARRATIVE_JSON_SCHEMA, REPORT_VERSION, buildReportFacts, collectReportSources, resolveNarrative, type ReportFacts } from '../../shared/report.js'
import { renderReportPdf } from '../../shared/reportPdf.js'
import { assessEcc, eccSummary, eccUsersCsv, ECC_MODULE_VERSION, type EccData, type EccParams } from '../../shared/ecc.js'
import { renderEccPdf } from '../../shared/eccPdf.js'

export const SERVER_NAME = 'rise-license-suite'
export const SERVER_VERSION = '1.7.0'

export interface ServerOptions {
  reportDir: string            // where generated PDFs are written
  uploadDir?: string           // only files below this folder may be read by upload_sap_extracts(path=...)
  allowWrites: boolean         // false = read-only tools only (no scenarios, uploads or demo seeding)
}

export function optionsFromEnv(env: NodeJS.ProcessEnv = process.env): ServerOptions {
  return {
    reportDir: resolve(env.MCP_REPORT_DIR ?? './mcp-reports'),
    uploadDir: env.MCP_UPLOAD_DIR ? resolve(env.MCP_UPLOAD_DIR) : undefined,
    allowWrites: String(env.MCP_READ_ONLY ?? 'false').toLowerCase() !== 'true',
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
type Content = { type: 'text'; text: string } | { type: 'resource'; resource: { uri: string; mimeType: string; blob: string } } | { type: 'resource_link'; uri: string; name: string; mimeType?: string; description?: string }
const json = (data: unknown, note?: string) => ({ content: [...(note ? [{ type: 'text' as const, text: note }] : []), { type: 'text' as const, text: JSON.stringify(data, null, 1) }] })
const fail = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: e instanceof SuiteError ? e.message : `Error: ${(e as Error)?.message ?? String(e)}` }] })
function wrap<A>(fn: (a: A) => Promise<{ content: Content[]; isError?: boolean }>) {
  return async (a: A) => { try { return await fn(a) } catch (e) { return fail(e) } }
}
const qs = (o: Record<string, unknown>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v)); const s = p.toString(); return s ? `?${s}` : '' }
/** Scenario payloads carry user-id lists that can be thousands long; keep counts only. */
function slimScenario(d: any) {
  return {
    scenario: d.scenario, summary: d.summary, impact: d.impact && { ...d.impact, actions: undefined },
    actions: (d.actions ?? []).map((a: any) => ({ id: a.id, actionType: a.actionType, title: a.title, enabled: a.enabled, confidence: a.confidence, explanation: a.explanation,
      params: a.params?.userIds ? { ...a.params, userIds: undefined, userCount: a.params.userIds.length } : a.params,
      result: a.result && { fueSaved: a.result.fueSaved, daUnitsSaved: a.result.daUnitsSaved, affectedUsers: a.result.affectedUsers ?? a.result.affectedUserIds?.length, zeroDisruptionVerified: a.result.zeroDisruptionVerified, disruptionNotes: a.result.disruptionNotes, disruptedUsers: a.result.disruptedUsers } }))
  }
}
const snapshotArg = z.number().int().positive().optional().describe('Snapshot id. Defaults to the latest READY snapshot.')
const actionSchema = z.object({
  actionType: z.enum(['REMOVE_AUTH_FROM_ROLE', 'REASSIGN_USER_COHORT', 'LOCK_DORMANT_USER', 'ISOLATE_TECHNICAL_USER', 'BATCH_CHATTY_INTERFACE']),
  params: z.record(z.any()).describe('REMOVE_AUTH_FROM_ROLE {roleName, rows:[{rowId, keepValues[]}]} · REASSIGN_USER_COHORT {fromRole, toRole, userIds[]} · LOCK_DORMANT_USER {userIds[]} · ISOLATE_TECHNICAL_USER {interfaceId, newOrigin?} · BATCH_CHATTY_INTERFACE {interfaceId, compressionPct}'),
  enabled: z.boolean().optional(), title: z.string().optional(),
})
const narrativeSchema = z.object({
  executiveSummary: z.string(),
  keyFindings: z.array(z.object({ title: z.string(), detail: z.string() })),
  recommendations: z.array(z.object({ title: z.string(), detail: z.string(), priority: z.enum(['HIGH', 'MEDIUM', 'LOW']), estimatedFueSaving: z.number(), estimatedDaSaving: z.number() })),
  roadmap: z.array(z.object({ phase: z.string(), timeframe: z.string(), actions: z.array(z.string()) })),
  risks: z.array(z.string()), nextSteps: z.array(z.string()),
})

// ---------------------------------------------------------------------------
// server factory
// ---------------------------------------------------------------------------
export function createMcpServer(suite: SuiteClient, opt: ServerOptions): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, {
    instructions: 'Tools for SAP licence optimisation under RISE with SAP / S/4HANA: Full Usage Equivalents (FUE) for named users and SAP Digital Access for indirect documents. ' +
      'Start with list_snapshots and get_licence_overview. Drill down with list_roles, get_role, list_users, get_user, list_da_interfaces and list_da_documents. ' +
      'Quantify savings with run_ai_optimization or preview_actions, compare plans with compare_scenarios, and export the PFCG/SU10 runbook with get_runbook. ' +
      'For a client-ready PDF, call get_report_facts, write the narrative from those facts only, then call generate_client_report with that narrative. ' +
      'For an SAP ECC landscape moving to S/4HANA or RISE with SAP, call get_ecc_transition_assessment (AS-IS ECC named-user licences, engines, indirect use; TO-BE FUE scenarios and delta) and generate_ecc_transition_report for the PDF. ' +
      'Figures are estimates from SAP extracts, not an SAP licence audit; the built-in tier ruleset may overstate tiers (see get_ruleset).',
  })
  const RO = { readOnlyHint: true, openWorldHint: false } as const
  const WR = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const

  // ---- discovery & analytics -------------------------------------------------------------
  server.registerTool('list_snapshots', { title: 'List landscape snapshots', description: 'Lists analysed SAP landscape snapshots (extract date, status, contract, user counts).', inputSchema: {}, annotations: RO },
    wrap(async () => json((await suite.get<any[]>('/api/snapshots')).map(s => ({ id: s.snapshot_id, name: s.snapshot_name, status: s.status, extractionDate: s.extraction_date, windowMonths: s.usage_window_months, source: s.source_type,
      rulesetVersion: s.ruleset_version, contract: s.contract_name, contractedFue: s.contracted_fue, contractedDigitalDocs: s.contracted_digital_docs, users: s.stats?.consolidatedUsers, sids: s.stats?.sids, createdAt: s.created_at })))))

  server.registerTool('get_licence_overview', { title: 'Licence position and findings', annotations: RO,
    description: 'FUE position (contracted vs assigned vs needed by usage, per tier), the assigned-to-needed waterfall, cohorts, top modules/departments/roles by unused FUE, Digital Access gross vs billable units, top interfaces, deterministic findings and method caveats.',
    inputSchema: { snapshotId: snapshotArg } },
    wrap(async ({ snapshotId }: { snapshotId?: number }) => {
      const id = await suite.resolveSnapshot(snapshotId)
      const f = buildReportFacts(await collectReportSources(p => suite.get(p), id, []))
      const { scenarios, focusScenarioId, ...rest } = f
      return json(rest)
    }))

  server.registerTool('list_roles', { title: 'Roles with FUE impact', annotations: RO, description: 'Roles with members, assigned vs used FUE, over-licensed and dormant members, sorted by FUE gap.',
    inputSchema: { snapshotId: snapshotArg, module: z.string().optional(), tier: z.enum(['DEVELOPER', 'ADVANCED', 'CORE', 'SELF_SERVICE', 'NONE']).optional(), department: z.string().optional(), q: z.string().optional().describe('Search in role name/description'), limit: z.number().int().min(1).max(200).default(25) } },
    wrap(async (a: any) => {
      const id = await suite.resolveSnapshot(a.snapshotId)
      const rows = await suite.get<any[]>(`/api/analytics/drilldown/${id}/roles${qs({ module: a.module, tier: a.tier, department: a.department, q: a.q })}`)
      return json({ snapshotId: id, total: rows.length, roles: rows.sort((x, y) => (y.bloat ?? 0) - (x.bloat ?? 0)).slice(0, a.limit ?? 25) })
    }))

  server.registerTool('get_role', { title: 'Role detail', annotations: RO, description: 'AGR_1251 authorization rows of a role with tier classification, values members actually used, usage-proven trim proposals and members.',
    inputSchema: { snapshotId: snapshotArg, roleName: z.string(), memberLimit: z.number().int().min(0).max(500).default(50) } },
    wrap(async (a: any) => {
      const id = await suite.resolveSnapshot(a.snapshotId)
      const d = await suite.get<any>(`/api/analytics/drilldown/${id}/roles/${encodeURIComponent(a.roleName)}`)
      return json({ ...d, memberCount: d.members?.length ?? 0, members: (d.members ?? []).slice(0, a.memberLimit ?? 50) })
    }))

  server.registerTool('list_users', { title: 'Consolidated users', annotations: RO, description: 'Paginated consolidated users (across SIDs) with assigned/used/trimmed tier and FUE, cohort and savings. Filter by module, department, role, cohort, tier, dormancy or executed T-code.',
    inputSchema: { snapshotId: snapshotArg, module: z.string().optional(), department: z.string().optional(), role: z.string().optional(), cohort: z.enum(['DORMANT', 'RIGHT_SIZED', 'ADVANCED_ONLY', 'CORE_ONLY', 'SELF_SERVICE_ONLY']).optional(),
      assignedTier: z.string().optional(), activeTier: z.string().optional(), dormant: z.boolean().optional(), tcode: z.string().optional(), q: z.string().optional(),
      page: z.number().int().min(0).default(0), size: z.number().int().min(1).max(100).default(25), sort: z.string().optional(), dir: z.enum(['asc', 'desc']).optional() } },
    wrap(async (a: any) => {
      const id = await suite.resolveSnapshot(a.snapshotId)
      return json(await suite.get(`/api/analytics/drilldown/${id}/users${qs({ ...a, snapshotId: undefined })}`))
    }))

  server.registerTool('get_user', { title: 'User detail', annotations: RO, description: 'One consolidated user: roles, promoting authorizations that set the tier, executed T-codes/services in the window and the check surface.',
    inputSchema: { snapshotId: snapshotArg, userId: z.number().int() } },
    wrap(async (a: any) => json(await suite.get(`/api/analytics/drilldown/${await suite.resolveSnapshot(a.snapshotId)}/users/${a.userId}`))))

  server.registerTool('list_da_interfaces', { title: 'Digital Access by interface', annotations: RO, description: 'Technical users / partner systems with origin category, SAP Passport share, documents per day, gross vs billable Digital Access units.',
    inputSchema: { snapshotId: snapshotArg, docType: z.enum(['SALES', 'INVOICE', 'PURCHASE', 'SERVICE_MAINT', 'MANUFACTURING', 'QM', 'TIME', 'FINANCIAL', 'MATERIAL']).optional() } },
    wrap(async (a: any) => json(await suite.get(`/api/analytics/drilldown/${await suite.resolveSnapshot(a.snapshotId)}/da/interfaces${qs({ docType: a.docType })}`))))

  server.registerTool('list_da_documents', { title: 'Digital Access documents', annotations: RO, description: 'Paginated SAP documents with weighting, exclusion reason (follow-on, SAP Passport, batch, non-create) and the deduplication audit trail.',
    inputSchema: { snapshotId: snapshotArg, docType: z.string().optional(), interfaceId: z.number().int().optional(), excluded: z.string().optional().describe('NET, ANY or an exclusion reason'), month: z.string().optional().describe('YYYY-MM'),
      page: z.number().int().min(0).default(0), size: z.number().int().min(1).max(100).default(25) } },
    wrap(async (a: any) => json(await suite.get(`/api/analytics/drilldown/${await suite.resolveSnapshot(a.snapshotId)}/da/documents${qs({ ...a, snapshotId: undefined })}`))))

  server.registerTool('get_ruleset', { title: 'FUE classification ruleset', annotations: RO, description: 'Authorization-object rules that map AGR_1251 values to FUE tiers, with the known caveat of the built-in ruleset.',
    inputSchema: { tier: z.enum(['DEVELOPER', 'ADVANCED', 'CORE', 'SELF_SERVICE']).optional(), authObject: z.string().optional(), limit: z.number().int().min(1).max(500).default(100) } },
    wrap(async (a: any) => {
      const r = await suite.get<{ version: string; rules: any[] }>('/api/ruleset')
      const rules = r.rules.filter(x => (!a.tier || x.fue_tier === a.tier) && (!a.authObject || String(x.auth_object).toUpperCase() === String(a.authObject).toUpperCase()))
      const { ruleCaveats } = await import('../../shared/report.js')
      return json({ version: r.version, total: rules.length, caveats: ruleCaveats(r.version), rules: rules.slice(0, a.limit ?? 100) })
    }))

  // ---- simulation --------------------------------------------------------------------------
  server.registerTool('list_scenarios', { title: 'Simulation scenarios', annotations: RO, description: 'Manual and AI scenarios of a snapshot with FUE and Digital Access savings and disruption risk.', inputSchema: { snapshotId: snapshotArg } },
    wrap(async (a: any) => json(await suite.get(`/api/simulations/scenarios${qs({ snapshotId: await suite.resolveSnapshot(a.snapshotId) })}`))))

  server.registerTool('get_scenario', { title: 'Scenario detail', annotations: RO, description: 'A scenario with its actions, per-action savings and Zero-Disruption verdicts (user lists reduced to counts).', inputSchema: { scenarioId: z.number().int() } },
    wrap(async (a: any) => json(slimScenario(await suite.get(`/api/simulations/scenarios/${a.scenarioId}`)))))

  server.registerTool('compare_scenarios', { title: 'Compare scenarios', annotations: RO, description: 'Baseline vs up to 4 scenarios of the same snapshot: FUE and DA totals, per tier, per document type and per action type.',
    inputSchema: { scenarioIds: z.array(z.number().int()).min(1).max(4) } },
    wrap(async (a: any) => json(await suite.get(`/api/simulations/compare${qs({ ids: a.scenarioIds.join(',') })}`))))

  server.registerTool('get_runbook', { title: 'Remediation runbook', annotations: RO, description: 'PFCG / SU10 / SM59 / WE20 runbook of a scenario as Markdown or CSV.',
    inputSchema: { scenarioId: z.number().int(), format: z.enum(['md', 'csv']).default('md') } },
    wrap(async (a: any) => ({ content: [{ type: 'text' as const, text: await suite.text(`/api/simulations/scenarios/${a.scenarioId}/runbook${qs({ format: a.format })}`) }] })))

  server.registerTool('preview_actions', { title: 'What-if preview', annotations: RO, description: 'Evaluates a list of remediation actions without saving them; returns FUE/DA impact and the Zero-Disruption check per action.',
    inputSchema: { snapshotId: snapshotArg, actions: z.array(actionSchema).min(1).max(200) } },
    wrap(async (a: any) => { const r = await suite.post(`/api/simulations/preview/${await suite.resolveSnapshot(a.snapshotId)}`, { actions: a.actions }); return json({ ...r, actions: r.actions?.map((x: any) => ({ ...x, affectedUserIds: undefined, affectedUsers: x.affectedUserIds?.length })) }) }))

  if (opt.allowWrites) {
    server.registerTool('run_ai_optimization', { title: 'Run AI optimiser', annotations: WR,
      description: 'Runs the explainable optimiser (CONSERVATIVE, BALANCED or AGGRESSIVE, optional FUE reduction target) and saves the plan as a new scenario.',
      inputSchema: { snapshotId: snapshotArg, profile: z.enum(['CONSERVATIVE', 'BALANCED', 'AGGRESSIVE']), targetFueReduction: z.number().positive().optional(), scenarioName: z.string().max(120).optional() } },
      wrap(async (a: any) => json(slimScenario(await suite.post('/api/simulations/ai/run', { snapshotId: await suite.resolveSnapshot(a.snapshotId), profile: a.profile, targetFueReduction: a.targetFueReduction ?? null, scenarioName: a.scenarioName })))))

    server.registerTool('create_manual_scenario', { title: 'Create manual scenario', annotations: WR, description: 'Creates a manual sandbox scenario, optionally with actions, and returns its live impact.',
      inputSchema: { snapshotId: snapshotArg, scenarioName: z.string().max(120).optional(), actions: z.array(actionSchema).max(200).optional() } },
      wrap(async (a: any) => {
        let d = await suite.post('/api/simulations/scenarios', { snapshotId: await suite.resolveSnapshot(a.snapshotId), scenarioName: a.scenarioName })
        if (a.actions?.length) d = await suite.post(`/api/simulations/scenarios/${d.scenario.scenario_id}/actions`, a.actions)
        return json(slimScenario(d))
      }))

    server.registerTool('upload_sap_extracts', { title: 'Upload SAP extracts', annotations: WR,
      description: 'Creates a new snapshot from SAP table extracts (USR02 required; AGR_USERS, AGR_1251, SUSG/ST03N, USOBT_C, VBAK, BKPF, CDHDR, ... as CSV/TSV/XML/ZIP or /SAM4U/BEXDUSE). Give each file as base64 content, or as a path inside MCP_UPLOAD_DIR.',
      inputSchema: { files: z.array(z.object({ name: z.string().describe('File name, e.g. PRD_USR02.csv (the SID prefix is detected)'), contentBase64: z.string().optional(), path: z.string().optional() })).min(1).max(100),
        snapshotName: z.string().max(120).optional(), extractionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), windowMonths: z.number().int().min(1).max(24).optional(), contractId: z.number().int().optional() } },
      wrap(async (a: any) => {
        const form = new FormData()
        for (const f of a.files) {
          let bytes: Uint8Array
          if (f.contentBase64) bytes = Uint8Array.from(Buffer.from(f.contentBase64, 'base64'))
          else if (f.path) {
            if (!opt.uploadDir) throw new Error('Reading files by path is disabled. Set MCP_UPLOAD_DIR or send contentBase64.')
            const p = resolve(opt.uploadDir, f.path)
            if (p !== opt.uploadDir && !p.startsWith(opt.uploadDir + sep)) throw new Error(`Path ${f.path} is outside MCP_UPLOAD_DIR`)
            bytes = new Uint8Array(await readFile(p))
          } else throw new Error(`File ${f.name}: give contentBase64 or path`)
          form.append('files', new Blob([bytes as BlobPart]), basename(f.name))
        }
        if (a.snapshotName) form.set('snapshotName', a.snapshotName)
        if (a.extractionDate) form.set('extractionDate', a.extractionDate)
        if (a.windowMonths) form.set('windowMonths', String(a.windowMonths))
        if (a.contractId) form.set('contractId', String(a.contractId))
        return json(await suite.upload(form))
      }))

    server.registerTool('load_demo_landscape', { title: 'Load demo landscape', annotations: WR, description: 'Seeds the deterministic Enterprise Demo Landscape (1,200 users, 3 SIDs) as a new snapshot, for evaluation.', inputSchema: {} },
      wrap(async () => json(await suite.post('/api/snapshots/demo'))))
  }

  // ---- client report -----------------------------------------------------------------------
  const reportArgs = {
    snapshotId: snapshotArg,
    scenarioIds: z.array(z.number().int()).max(6).optional().describe('Scenarios to include as optimisation scope (defaults to the newest scenario of each AI profile).'),
    focusScenarioId: z.number().int().optional().describe('Scenario to present as the recommended plan.'),
    clientName: z.string().max(120).optional(), preparedBy: z.string().max(160).optional(), title: z.string().max(160).optional(),
    pricePerFuePerYear: z.number().positive().optional().describe('Optional price per FUE per year, used only for an indicative value.'), currency: z.string().max(3).optional(),
  }
  const factsFor = async (a: any): Promise<ReportFacts> => {
    const id = await suite.resolveSnapshot(a.snapshotId)
    let ids: number[] = a.scenarioIds ?? []
    if (!a.scenarioIds) {
      const list = await suite.get<any[]>(`/api/simulations/scenarios${qs({ snapshotId: id })}`)
      ids = ['CONSERVATIVE', 'BALANCED', 'AGGRESSIVE'].map(p => list.find(x => x.simulation_mode === 'AI_AUTO' && x.ai_strategy_profile === p)?.scenario_id).filter(Boolean)
    }
    return buildReportFacts(await collectReportSources(p => suite.get(p), id, ids), {
      clientName: a.clientName, preparedBy: a.preparedBy, title: a.title, focusScenarioId: a.focusScenarioId ?? null, pricePerFuePerYear: a.pricePerFuePerYear ?? null, currency: a.currency,
    })
  }

  server.registerTool('get_report_facts', { title: 'Client report facts', annotations: RO,
    description: 'All figures of the client report (licence position, gap by module/role, Digital Access, scenarios, findings, caveats) plus the JSON schema the narrative must follow. Write the narrative only from these facts, then pass it to generate_client_report.',
    inputSchema: reportArgs },
    wrap(async (a: any) => json({ facts: await factsFor(a), narrativeSchema: NARRATIVE_JSON_SCHEMA },
      'Use only figures from "facts" in the narrative (rounding is fine). Reflect the caveats in "risks". Then call generate_client_report with the same arguments plus narrative.')))

  server.registerTool('generate_client_report', { title: 'Generate client report (PDF)', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Builds the client-ready PDF report of all findings and the optimisation scope. Narrative: the one you pass in "narrative" (e.g. written by you from get_report_facts), else the suite server\'s AI writer (Claude, if ANTHROPIC_API_KEY is set there), else the rule-based writer. Every number in a narrative is checked against the source data. Returns the PDF (embedded) and its saved path.',
    inputSchema: { ...reportArgs, narrative: narrativeSchema.optional(), narrativeMode: z.enum(['auto', 'server_ai', 'rule_based']).default('auto').describe('Ignored when narrative is given.'), includeAppendix: z.boolean().default(true) } },
    wrap(async (a: any) => {
      const facts = await factsFor(a)
      let nr
      if (a.narrative) nr = resolveNarrative(facts, { narrative: a.narrative, provider: 'mcp-client', model: 'provided by the MCP client' })
      else if (a.narrativeMode === 'rule_based') nr = resolveNarrative(facts, { reason: 'Rule-based narrative requested' })
      else {
        const r = await suite.post<any>('/api/reports/narrative', { facts }).catch((e: Error) => ({ narrative: null, reason: e.message }))
        nr = resolveNarrative(facts, r.narrative ? { narrative: r.narrative, provider: r.provider, model: r.model } : { reason: r.reason })
      }
      const pdf = await renderReportPdf(PDFLib, facts, nr, { includeAppendix: a.includeAppendix !== false })
      await mkdir(opt.reportDir, { recursive: true })
      const name = `${(facts.meta.clientName.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'Client').slice(0, 40)}_SAP_Licence_Report_${facts.meta.generatedAt.slice(0, 19).replace(/[:T]/g, '-')}.pdf`
      const file = join(opt.reportDir, name)
      await writeFile(file, pdf)
      const uri = `rise://reports/${encodeURIComponent(name)}`
      const focus = facts.scenarios.find(s => s.scenarioId === facts.focusScenarioId)
      const summary = {
        file, uri, bytes: pdf.length, reportVersion: REPORT_VERSION, narrativeSource: nr.source, narrativeModel: nr.model ?? null, narrativeNote: nr.reason ?? null,
        numberWarnings: nr.warnings, snapshotId: facts.meta.snapshotId, clientName: facts.meta.clientName,
        headline: { contractedFue: facts.licence.contractedFue, assignedFue: facts.licence.assignedFue, neededFue: facts.licence.activeFue, recommendedPlan: focus ? { name: focus.name, fueSaved: focus.fueSaved, daSaved: focus.daSaved, disruptionRisks: focus.disruptionRiskCount } : null },
      }
      return { content: [
        { type: 'text' as const, text: JSON.stringify(summary, null, 1) },
        { type: 'resource' as const, resource: { uri, mimeType: 'application/pdf', blob: Buffer.from(pdf).toString('base64') } },
      ] }
    }))

  // ---- ECC → S/4HANA / RISE (v1.7) ---------------------------------------------------------------
  const tierEnum = z.enum(['DEVELOPER', 'ADVANCED', 'CORE', 'SELF_SERVICE', 'NONE'])
  const eccTypeEnum = z.enum(['DEVELOPER', 'PROFESSIONAL', 'LIMITED', 'EMPLOYEE', 'TEST', 'NOT_COUNTED', 'UNCLASSIFIED'])
  const eccArgs = {
    snapshotId: snapshotArg,
    target: z.enum(['RISE', 'S4HANA_ONPREM']).default('RISE').describe('TO-BE model: RISE with SAP (subscription) or S/4HANA on-premise (FUE licences + maintenance).'),
    basis: z.enum(['LIKE_FOR_LIKE', 'AUTHORIZATION', 'RIGHT_SIZED']).default('RIGHT_SIZED').describe('Scenario the recommended FUE quantity is based on.'),
    bufferPct: z.number().min(0).max(100).default(10).describe('Growth / safety buffer added to the recommended FUE quantity.'),
    unclassifiedAs: eccTypeEnum.optional().describe('ECC type used for dialog users without a USR06 licence type (SAP measurement default: PROFESSIONAL).'),
    codeMap: z.record(eccTypeEnum).optional().describe('USR06 LIC_TYPE code → ECC type overrides, e.g. {"CB":"PROFESSIONAL","52":"NOT_COUNTED"}.'),
    conversionMap: z.object({ DEVELOPER: tierEnum, PROFESSIONAL: tierEnum, LIMITED: tierEnum, EMPLOYEE: tierEnum }).partial().optional().describe('ECC type → FUE category for the like-for-like scenario (default Developer→Developer, Professional→Advanced, Limited→Core, Employee→Self-Service).'),
    countInactiveInAsIs: z.boolean().optional().describe('Count locked / expired accounts in the AS-IS ECC total (default true).'),
    prices: z.object({ currency: z.string().default('EUR'), eccUserPrice: z.record(z.number()).default({}), eccMaintenancePct: z.number().default(22), s4FuePrice: z.number().default(0),
      s4MaintenancePct: z.number().default(22), conversionCreditPct: z.number().default(0), riseFuePerYear: z.number().default(0), daUnitPerYear: z.number().default(0) }).optional()
      .describe('Optional prices for an indicative cost view (your contract or list prices; the suite ships none).'),
  }
  const eccFor = async (a: any) => {
    const id = await suite.resolveSnapshot(a.snapshotId)
    const data = await suite.get<EccData>(`/api/ecc/${id}`)
    const params: Partial<EccParams> = { target: a.target, basis: a.basis, bufferPct: a.bufferPct, unclassifiedAs: a.unclassifiedAs, codeMap: a.codeMap, conversionMap: a.conversionMap, countInactiveInAsIs: a.countInactiveInAsIs, prices: a.prices ?? null }
    for (const k of Object.keys(params) as (keyof EccParams)[]) if (params[k] === undefined) delete params[k]
    return assessEcc(data, params)
  }

  server.registerTool('get_ecc_transition_assessment', { title: 'ECC licence AS-IS and S/4HANA / RISE TO-BE', annotations: RO,
    description: 'For an SAP ECC landscape: AS-IS named users per ECC licence type (Developer, Professional, Limited Professional, Employee; USR06 consolidated per person), entitlements vs use (shelfware, over use), classification check against actual use, technical users and Digital Access volume, engines; ' +
      'TO-BE FUE for RISE with SAP or S/4HANA on-premise in three scenarios (like-for-like, roles as-is, right-sized), the recommended FUE quantity with buffer, ECC-type-to-FUE matrix, delta and an optional cost view. Per-user rows are summarised; set includeUsers for the CSV.',
    inputSchema: { ...eccArgs, includeUsers: z.boolean().default(false).describe('Append the per-user mapping as CSV.') } },
    wrap(async (a: any) => {
      const r = await eccFor(a)
      const out: any = json(eccSummary(r), `ECC → ${r.toBe.targetLabel}: recommended ${r.toBe.recommended.contractFue} FUE (${r.toBe.recommended.label}, +${r.toBe.recommended.bufferPct}% buffer) vs ${r.delta.likeForLikeFue} FUE like-for-like. Estimates from SAP extracts, not an SAP measurement.`)
      if (a.includeUsers) out.content.push({ type: 'text' as const, text: eccUsersCsv(r) })
      return out
    }))

  server.registerTool('generate_ecc_transition_report', { title: 'ECC → S/4HANA / RISE report (PDF)', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Renders the ECC licence assessment and S/4HANA / RISE projection as a client-ready PDF (summary findings, AS-IS, TO-BE scenarios, recommended FUE, matrix, Digital Access, engines, optional cost view, method). Returns the PDF (embedded) and its saved path.',
    inputSchema: { ...eccArgs, clientName: z.string().optional(), preparedBy: z.string().optional(), includeUserAppendix: z.boolean().default(true) } },
    wrap(async (a: any) => {
      const r = await eccFor(a)
      const generatedAt = new Date().toISOString()
      const pdf = await renderEccPdf(PDFLib, r, { clientName: a.clientName, preparedBy: a.preparedBy, generatedAt, includeUserAppendix: a.includeUserAppendix !== false })
      await mkdir(opt.reportDir, { recursive: true })
      const name = `${((a.clientName ?? 'Client').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'Client').slice(0, 40)}_ECC_to_${r.toBe.target === 'RISE' ? 'RISE' : 'S4HANA'}_${generatedAt.slice(0, 19).replace(/[:T]/g, '-')}.pdf`
      const file = join(opt.reportDir, name)
      await writeFile(file, pdf)
      const uri = `rise://reports/${encodeURIComponent(name)}`
      return { content: [
        { type: 'text' as const, text: JSON.stringify({ file, uri, bytes: pdf.length, moduleVersion: ECC_MODULE_VERSION, snapshotId: r.snapshot.snapshotId, target: r.toBe.target,
          headline: { eccNamedUsers: r.delta.eccNamedUsers, likeForLikeFue: r.delta.likeForLikeFue, rightSizedFue: r.delta.rightSizedFue, recommendedFue: r.delta.recommendedFue, savingVsLikeForLikePct: r.delta.savingVsLikeForLikePct } }, null, 1) },
        { type: 'resource' as const, resource: { uri, mimeType: 'application/pdf', blob: Buffer.from(pdf).toString('base64') } },
      ] }
    }))

  // ---- resources ---------------------------------------------------------------------------
  server.registerResource('snapshots', 'rise://snapshots', { title: 'Snapshots', description: 'Analysed SAP landscape snapshots', mimeType: 'application/json' },
    async uri => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(await suite.get('/api/snapshots')) }] }))
  server.registerResource('snapshot-overview', new ResourceTemplate('rise://snapshots/{snapshotId}/overview', { list: undefined }),
    { title: 'Snapshot overview', description: 'KPIs, tiers, waterfall, modules and Digital Access of a snapshot', mimeType: 'application/json' },
    async (uri, { snapshotId }) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(await suite.get(`/api/analytics/${Number(snapshotId)}/overview`)) }] }))
  server.registerResource('ruleset', 'rise://ruleset', { title: 'FUE ruleset', description: 'Authorization-object to FUE tier rules', mimeType: 'application/json' },
    async uri => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(await suite.get('/api/ruleset')) }] }))
  server.registerResource('report', new ResourceTemplate('rise://reports/{file}', {
    list: async () => {
      const files = await readdir(opt.reportDir).catch(() => [] as string[])
      return { resources: files.filter(f => f.endsWith('.pdf')).sort().reverse().slice(0, 50).map(f => ({ uri: `rise://reports/${encodeURIComponent(f)}`, name: f, mimeType: 'application/pdf' })) }
    } }), { title: 'Generated client reports', description: 'PDF reports created by generate_client_report', mimeType: 'application/pdf' },
    async (uri, { file }) => {
      const name = basename(decodeURIComponent(String(file)))
      if (!name.endsWith('.pdf')) throw new Error('Only generated PDF reports can be read')
      return { contents: [{ uri: uri.href, mimeType: 'application/pdf', blob: (await readFile(join(opt.reportDir, name))).toString('base64') }] }
    })

  // ---- prompts -----------------------------------------------------------------------------
  server.registerPrompt('client_report', { title: 'Write a client licence report', description: 'Guides the model to build a client-ready PDF report from the suite data.',
    argsSchema: { clientName: z.string().optional(), snapshotId: z.string().optional() } },
    ({ clientName, snapshotId }) => ({ messages: [{ role: 'user', content: { type: 'text', text:
      `Create a client-ready SAP licence optimisation report${clientName ? ` for ${clientName}` : ''}${snapshotId ? ` from snapshot ${snapshotId}` : ''}.\n` +
      '1. Call list_scenarios. If there is no AI scenario, call run_ai_optimization with profile BALANCED (and CONSERVATIVE for comparison).\n' +
      '2. Call get_report_facts with those scenario ids.\n' +
      '3. Write the narrative strictly from the facts (executiveSummary, keyFindings, recommendations, roadmap, risks, nextSteps), following narrativeSchema. Do not introduce figures that are not in the facts and reflect the caveats in risks.\n' +
      '4. Call generate_client_report with the same arguments and your narrative. Report the file path and any numberWarnings.' } }] }))

  server.registerPrompt('licence_review', { title: 'Review licence position', description: 'Explains where the FUE and Digital Access exposure comes from and which levers apply.', argsSchema: { snapshotId: z.string().optional() } },
    ({ snapshotId }) => ({ messages: [{ role: 'user', content: { type: 'text', text:
      `Review the SAP licence position${snapshotId ? ` of snapshot ${snapshotId}` : ''}: call get_licence_overview, then list_roles and list_da_interfaces for the largest gaps. ` +
      'Explain the contract position, the main drivers of unused FUE and billable Digital Access, and the levers (lock dormant users, trim unused authorizations, reassign cohorts, isolate technical users, batch interfaces). Mention the ruleset caveat.' } }] }))

  return server
}

// ---------------------------------------------------------------------------
// transports
// ---------------------------------------------------------------------------
function tokenOk(header: string | undefined, expected: string): boolean {
  const got = /^Bearer\s+(.+)$/i.exec(header ?? '')?.[1] ?? ''
  const a = Buffer.from(got), b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function startHttp(suite: SuiteClient, opt: ServerOptions, env: NodeJS.ProcessEnv = process.env) {
  const port = Number(env.MCP_PORT ?? 8765), host = env.MCP_HOST ?? '127.0.0.1'
  const token = env.MCP_AUTH_TOKEN ?? ''
  if (token.length < 24) throw new Error('HTTP mode needs MCP_AUTH_TOKEN (at least 24 characters). Clients send it as "Authorization: Bearer <token>".')
  const origins = (env.MCP_ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean)
  const http = createHttpServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'UP', server: SERVER_NAME, version: SERVER_VERSION })); return }
    if (url.pathname !== '/mcp') { res.writeHead(404).end(); return }
    // DNS-rebinding protection: browsers send Origin; only allow listed origins.
    const origin = req.headers.origin
    if (origin && !origins.includes(origin)) { res.writeHead(403, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'Origin not allowed' })); return }
    if (!tokenOk(req.headers.authorization, token)) { res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': 'Bearer' }); res.end(JSON.stringify({ error: 'Unauthorized' })); return }
    // Stateless Streamable HTTP: one server + transport per request.
    const server = createMcpServer(suite, opt)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => { transport.close(); server.close() })
    try {
      await server.connect(transport)
      let body: unknown
      if (req.method === 'POST') {
        const chunks: Buffer[] = []; let size = 0
        for await (const c of req) { size += (c as Buffer).length; if (size > 60 * 1024 * 1024) { res.writeHead(413).end(); return } chunks.push(c as Buffer) }
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')
      }
      await transport.handleRequest(req, res, body)
    } catch (e) {
      if (!res.headersSent) { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: (e as Error).message }, id: null })) }
    }
  })
  http.listen(port, host, () => console.error(`[${SERVER_NAME}] MCP Streamable HTTP on http://${host}:${port}/mcp -> suite ${suite.baseUrl}`))
  return http
}

async function main() {
  const suite = SuiteClient.fromEnv()
  const opt = optionsFromEnv()
  if (process.argv.includes('--http') || process.env.MCP_TRANSPORT === 'http') { startHttp(suite, opt); return }
  const server = createMcpServer(suite, opt)
  await server.connect(new StdioServerTransport())
  console.error(`[${SERVER_NAME}] MCP stdio server ready -> suite ${suite.baseUrl}`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  main().catch(e => { console.error(e); process.exit(1) })
}
