// ============================================================================
// /api/contracts & /api/snapshots — contract master data, Engine A ingestion
// (multi-file CSV/TSV/XML/ZIP upload) and the one-click Enterprise Demo seeder.
// ============================================================================
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { zipSync, strToU8 } from 'fflate'
import type { AppEnv } from '../types'
import { requireRole } from '../lib/auth'
import { all, first, insertMany, run } from '../lib/sql'
import { buildDefaultRuleset, RULESET_VERSION } from '../../../shared/catalog'
import { DEMO_EXTRACTION_DATE, generateDemoLandscape, tableToCsv } from '../../../shared/demo'
import { ingestTables, minusMonths } from '../../../shared/ingest'
import { parseUploads } from '../../../shared/parsers'
import { DEFAULT_WEIGHTS, TIER_PRIORITY } from '../../../shared/types'
import type { Tables } from '../../../shared/demo'
import { evictModel, loadRules, persistIngest, weightsOf } from '../repo/snapshotRepo'
import type { Tables as T2 } from '../../../shared/demo'

const r = new Hono<AppEnv>()

// ---------------------------------------------------------------------------
// FUE classification ruleset (versioned)
// ---------------------------------------------------------------------------
export async function ensureRuleset(db: D1Database) {
  const n = await first<{ n: number }>(db, 'SELECT COUNT(*) n FROM fue_classification_ruleset WHERE ruleset_version = ?', RULESET_VERSION)
  if ((n?.n ?? 0) > 0) return
  const w: Record<string, number> = { DEVELOPER: 2.0, ADVANCED: 1.0, CORE: 0.2, SELF_SERVICE: 1 / 30 }
  await insertMany(db, 'fue_classification_ruleset', ['ruleset_version', 'auth_object', 'auth_field', 'val_low', 'val_high', 'fue_tier', 'tier_priority', 'fue_weight', 'description'],
    buildDefaultRuleset().map(x => [RULESET_VERSION, x.authObject, x.authField, x.valLow, x.valHigh, x.tier, TIER_PRIORITY[x.tier], w[x.tier], x.description]))
}

r.get('/ruleset', async c => {
  await ensureRuleset(c.env.DB)
  const rows = await all(c.env.DB, 'SELECT rule_id, ruleset_version, auth_object, auth_field, val_low, val_high, fue_tier, tier_priority, fue_weight, description FROM fue_classification_ruleset WHERE ruleset_version = ? ORDER BY tier_priority DESC, auth_object, auth_field, val_low', RULESET_VERSION)
  return c.json({ version: RULESET_VERSION, rules: rows })
})

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------
r.get('/contracts', async c => {
  const p = c.get('principal')
  return c.json(await all(c.env.DB, 'SELECT * FROM landscape_contracts WHERE tenant_id = ? ORDER BY contract_id DESC', p.tid))
})

r.post('/contracts', requireRole('ADMIN', 'ANALYST'), async c => {
  const p = c.get('principal')
  const b = await c.req.json<any>()
  const row = await c.env.DB.prepare(`INSERT INTO landscape_contracts (tenant_id, contract_name, contracted_fue, developer_weight, advanced_weight, core_weight, self_service_weight,
      planned_developer_fue, planned_advanced_fue, planned_core_fue, planned_self_service_fue, contracted_digital_docs, contract_start_date, contract_end_date)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`).bind(p.tid, b.contractName ?? 'RISE with SAP Contract', Number(b.contractedFue ?? 0), Number(b.developerWeight ?? 2.0), Number(b.advancedWeight ?? 1.0),
    Number(b.coreWeight ?? 0.2), Number(b.selfServiceWeight ?? 1 / 30), Number(b.plannedDeveloperFue ?? 0), Number(b.plannedAdvancedFue ?? 0), Number(b.plannedCoreFue ?? 0), Number(b.plannedSelfServiceFue ?? 0),
    Number(b.contractedDigitalDocs ?? 0), b.contractStartDate ?? '2025-12-01', b.contractEndDate ?? '2030-11-30').first()
  return c.json(row, 201)
})

r.put('/contracts/:id', requireRole('ADMIN', 'ANALYST'), async c => {
  const p = c.get('principal')
  const id = Number(c.req.param('id'))
  const b = await c.req.json<any>()
  const cur = await first<any>(c.env.DB, 'SELECT * FROM landscape_contracts WHERE contract_id = ? AND tenant_id = ?', id, p.tid)
  if (!cur) throw new HTTPException(404, { message: 'Contract not found' })
  const v = (k: string, col: string) => b[k] ?? cur[col]
  await run(c.env.DB, `UPDATE landscape_contracts SET contract_name=?, contracted_fue=?, contracted_digital_docs=?, planned_developer_fue=?, planned_advanced_fue=?, planned_core_fue=?, planned_self_service_fue=?, contract_start_date=?, contract_end_date=? WHERE contract_id=?`,
    v('contractName', 'contract_name'), Number(v('contractedFue', 'contracted_fue')), Number(v('contractedDigitalDocs', 'contracted_digital_docs')), Number(v('plannedDeveloperFue', 'planned_developer_fue')),
    Number(v('plannedAdvancedFue', 'planned_advanced_fue')), Number(v('plannedCoreFue', 'planned_core_fue')), Number(v('plannedSelfServiceFue', 'planned_self_service_fue')),
    v('contractStartDate', 'contract_start_date'), v('contractEndDate', 'contract_end_date'), id)
  return c.json(await first(c.env.DB, 'SELECT * FROM landscape_contracts WHERE contract_id = ?', id))
})

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------
r.get('/snapshots', async c => {
  const p = c.get('principal')
  const rows = await all<any>(c.env.DB, `SELECT s.snapshot_id, s.snapshot_name, s.extraction_date, s.usage_window_months, s.status, s.source_type, s.ruleset_version, s.stats_json, s.error_message, s.created_at,
      c.contract_id, c.contract_name, c.contracted_fue, c.contracted_digital_docs FROM sap_snapshots s JOIN landscape_contracts c ON c.contract_id = s.contract_id WHERE s.tenant_id = ? ORDER BY s.snapshot_id DESC`, p.tid)
  return c.json(rows.map(x => ({ ...x, stats: x.stats_json ? JSON.parse(x.stats_json) : null, stats_json: undefined })))
})

r.delete('/snapshots/:id', requireRole('ADMIN', 'ANALYST'), async c => {
  const p = c.get('principal')
  const id = Number(c.req.param('id'))
  const s = await first(c.env.DB, 'SELECT 1 FROM sap_snapshots WHERE snapshot_id = ? AND tenant_id = ?', id, p.tid)
  if (!s) throw new HTTPException(404, { message: 'Snapshot not found' })
  const tables = ['simulation_actions', 'simulation_scenarios', 'digital_access_consumption', 'sap_interface_registry', 'user_execution_logs', 'sap_auth_check_defaults', 'user_role_assignments', 'role_authorizations', 'sap_excluded_accounts', 'ecc_user_accounts', 'sap_consolidated_users', 'sap_roles']
  const stmts = tables.map(t => t === 'simulation_actions'
    ? c.env.DB.prepare('DELETE FROM simulation_actions WHERE scenario_id IN (SELECT scenario_id FROM simulation_scenarios WHERE snapshot_id = ?)').bind(id)
    : c.env.DB.prepare(`DELETE FROM ${t} WHERE snapshot_id = ?`).bind(id))
  stmts.push(c.env.DB.prepare('DELETE FROM sap_snapshots WHERE snapshot_id = ?').bind(id))
  await c.env.DB.batch(stmts)
  evictModel(id)
  return c.json({ deleted: id })
})

async function getOrCreateContract(db: D1Database, tenantId: number, contractId: number | null, demo?: { fue: number; docs: number }) {
  if (contractId) {
    const ct = await first<any>(db, 'SELECT * FROM landscape_contracts WHERE contract_id = ? AND tenant_id = ?', contractId, tenantId)
    if (!ct) throw new HTTPException(404, { message: 'Contract not found' })
    return ct
  }
  const name = demo ? 'RISE with SAP – Demo Enterprise (5-year)' : 'RISE with SAP Contract'
  const existing = await first<any>(db, 'SELECT * FROM landscape_contracts WHERE tenant_id = ? AND contract_name = ? ORDER BY contract_id DESC LIMIT 1', tenantId, name)
  if (existing) return existing
  // v1.5: weights are written explicitly. The D1 column DEFAULT is still 0.0333 (SQLite cannot alter it),
  // so relying on it gave new contracts the rounded Self-Service weight instead of 1/30.
  return db.prepare(`INSERT INTO landscape_contracts (tenant_id, contract_name, contracted_fue, developer_weight, advanced_weight, core_weight, self_service_weight, planned_developer_fue, planned_advanced_fue, planned_core_fue, planned_self_service_fue, contracted_digital_docs, contract_start_date, contract_end_date)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`).bind(tenantId, name, demo?.fue ?? 0, DEFAULT_WEIGHTS.DEVELOPER, DEFAULT_WEIGHTS.ADVANCED, DEFAULT_WEIGHTS.CORE, DEFAULT_WEIGHTS.SELF_SERVICE, demo ? 80 : 0, demo ? 860 : 0, demo ? 40 : 0, demo ? 20 : 0, demo?.docs ?? 0, '2025-12-01', '2030-11-30').first<any>()
}

async function runIngestion(db: D1Database, tenantId: number, contract: any, name: string, extractionDate: string, windowMonths: number, tables: T2, source: 'UPLOAD' | 'DEMO', extraStats: Record<string, any> = {}) {
  await ensureRuleset(db)
  const snap = await db.prepare(`INSERT INTO sap_snapshots (tenant_id, contract_id, snapshot_name, extraction_date, usage_window_months, status, source_type, ruleset_version) VALUES (?,?,?,?,?, 'PROCESSING', ?, ?) RETURNING snapshot_id`)
    .bind(tenantId, contract.contract_id, name, extractionDate, windowMonths, source, RULESET_VERSION).first<{ snapshot_id: number }>()
  const sid = snap!.snapshot_id
  try {
    const rules = await loadRules(db, RULESET_VERSION)
    const res = ingestTables(tables as Tables, { extractionDate, windowMonths, weights: weightsOf(contract), rules })
    if (res.model.users.length === 0 && res.model.interfaces.length === 0) throw new Error('No dialog or technical users found — upload at least USR02 (and AGR_USERS/AGR_1251/SUSG for FUE analysis).')
    await persistIngest(db, sid, tenantId, res)
    const stats = { ...res.stats, ...extraStats }
    await run(db, `UPDATE sap_snapshots SET status = 'READY', stats_json = ? WHERE snapshot_id = ?`, JSON.stringify(stats), sid)
    return { snapshotId: sid, status: 'READY', stats }
  } catch (e: any) {
    await run(db, `UPDATE sap_snapshots SET status = 'FAILED', error_message = ? WHERE snapshot_id = ?`, String(e?.message ?? e).slice(0, 1000), sid)
    throw new HTTPException(422, { message: `Ingestion failed: ${e?.message ?? e}` })
  }
}

/** One-click "Seed Enterprise Demo Landscape" (1,200 users, 3 SIDs, 45 roles, 14 interfaces, ~34k DA documents). */
r.post('/snapshots/demo', requireRole('ADMIN', 'ANALYST'), async c => {
  const p = c.get('principal')
  const demo = generateDemoLandscape()
  const contract = await getOrCreateContract(c.env.DB, p.tid, null, { fue: demo.contractedFue, docs: demo.contractedDocs })
  const res = await runIngestion(c.env.DB, p.tid, contract, `Enterprise Demo Landscape (${DEMO_EXTRACTION_DATE})`, DEMO_EXTRACTION_DATE, 12, demo.tables, 'DEMO')
  return c.json(res, 201)
})

/** Downloadable demo extract pack — the same SAP tables as CSV files in a ZIP (to exercise the uploader). */
r.get('/snapshots/demo/extract-pack', async c => {
  const demo = generateDemoLandscape()
  const files: Record<string, Uint8Array> = {}
  const bySid = new Set(['USR02', 'USR06', 'AGR_USERS', 'SUSG'])
  for (const [t, rows] of Object.entries(demo.tables)) {
    if (!rows.length) continue
    if (bySid.has(t)) {
      const groups = new Map<string, any[]>()
      for (const row of rows) { const s = row.SID; const { SID, ...rest } = row; (groups.get(s) ?? groups.set(s, []).get(s)!).push(rest) }
      for (const [s, g] of groups) files[`${s}__${t}.csv`] = strToU8(tableToCsv(g))
    } else files[`${t}.csv`] = strToU8(tableToCsv(rows))
  }
  const zip = zipSync(files, { level: 6 })
  return new Response(zip, { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="demo_enterprise_sap_extracts.zip"' } })
})

/** Zero-footprint upload of SAP table extracts (multipart: files[], snapshotName, contractId?, extractionDate, windowMonths). */
r.post('/snapshots/upload', requireRole('ADMIN', 'ANALYST'), async c => {
  const p = c.get('principal')
  const form = await c.req.formData()
  const files: { name: string; data: Uint8Array }[] = []
  for (const [k, v] of form.entries()) {
    if (typeof v === 'string') continue
    const f = v as unknown as File
    if (k === 'files' || k === 'file' || k.startsWith('files')) files.push({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })
  }
  if (!files.length) throw new HTTPException(400, { message: 'No files uploaded' })
  const parsed = parseUploads(files)
  if (!parsed.tables.USR02?.length) throw new HTTPException(422, { message: `USR02 extract missing. Recognised: ${parsed.report.map(x => `${x.fileName}→${x.table ?? '?'}`).join(', ')}` })
  const extractionDate = String(form.get('extractionDate') || new Date().toISOString().slice(0, 10))
  const windowMonths = Math.max(1, Math.min(24, parseInt(String(form.get('windowMonths') || '12'), 10) || 12))
  const contractId = form.get('contractId') ? Number(form.get('contractId')) : null
  const contract = await getOrCreateContract(c.env.DB, p.tid, contractId)
  const name = String(form.get('snapshotName') || `Upload ${extractionDate}`)
  const res = await runIngestion(c.env.DB, p.tid, contract, name, extractionDate, windowMonths, parsed.tables as T2, 'UPLOAD', { files: parsed.report, windowStart: minusMonths(extractionDate, windowMonths) })
  return c.json(res, 201)
})

export default r
