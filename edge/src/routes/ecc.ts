// ============================================================================
// ECC → S/4HANA / RISE assessment data (/api/ecc/**) — v1.7
//   GET /{snapshotId}   users with FUE tiers, every SAP account with its USR06 licence type,
//                       technical users, Digital Access per document type, ECC entitlements.
// The assessment itself (AS-IS, TO-BE, delta, cost) is computed by shared/ecc.ts in the
// client (React app, MCP server), so parameters can change without a round trip.
// ============================================================================
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../types'
import { all, bool, jsonArr } from '../lib/sql'
import { assertSnapshot } from '../repo/snapshotRepo'
import { DA_DOC_LABEL, DA_DOC_TYPES, type DaDocType } from '../../../shared/types'

const r = new Hono<AppEnv>()

r.get('/:snapshotId', async c => {
  const id = Number(c.req.param('snapshotId'))
  const s = await assertSnapshot(c.env.DB, c.get('principal').tid, id)
  if (!s) throw new HTTPException(404, { message: 'Snapshot not found' })
  if (s.status !== 'READY') throw new HTTPException(409, { message: `Snapshot is ${s.status}` })
  const db = c.env.DB
  const [users, accounts, ifaces, da] = await Promise.all([
    all<any>(db, `SELECT consolidated_user_id, user_name, full_name, department, sap_module_primary, mapped_sids, last_logon_date, assigned_fue_tier, active_usage_fue_tier, trimmed_fue_tier, is_dormant, execution_count_12m
      FROM sap_consolidated_users WHERE snapshot_id = ? ORDER BY consolidated_user_id`, id),
    all<any>(db, 'SELECT consolidated_user_id, user_name, sap_sid, user_type, lic_type, account_status, last_logon_date FROM ecc_user_accounts WHERE snapshot_id = ? ORDER BY account_id', id),
    all<any>(db, 'SELECT interface_id, tech_user_name, user_type, sap_sid, partner_system_name, origin_category, is_billable_da FROM sap_interface_registry WHERE snapshot_id = ? ORDER BY interface_id', id),
    all<any>(db, `SELECT doc_type, COUNT(*) docs, SUM(raw_unit_count * weight_multiplier) gross, SUM(weighted_da_units) net FROM digital_access_consumption WHERE snapshot_id = ? GROUP BY doc_type`, id),
  ])
  const stats = s.stats_json ? JSON.parse(s.stats_json) : {}
  const round = (n: number) => Math.round((n ?? 0) * 100) / 100
  return c.json({
    snapshot: { snapshotId: id, name: s.snapshot_name, extractionDate: s.extraction_date, windowMonths: s.usage_window_months, rulesetVersion: s.ruleset_version, sids: stats.sids ?? [],
      contractName: s.contract_name, contractedFue: s.contracted_fue },
    weights: { DEVELOPER: s.developer_weight, ADVANCED: s.advanced_weight, CORE: s.core_weight, SELF_SERVICE: s.self_service_weight },
    users: users.map(u => ({ id: u.consolidated_user_id, userName: u.user_name, fullName: u.full_name, department: u.department, module: u.sap_module_primary, sids: jsonArr(u.mapped_sids),
      lastLogon: u.last_logon_date, assignedTier: u.assigned_fue_tier, activeTier: u.active_usage_fue_tier, trimmedTier: u.trimmed_fue_tier, dormant: bool(u.is_dormant), executionCount: u.execution_count_12m })),
    accounts: accounts.map(a => ({ userId: a.consolidated_user_id, userName: a.user_name, sid: a.sap_sid, userType: a.user_type, licType: a.lic_type ?? '', status: a.account_status, lastLogon: a.last_logon_date })),
    interfaces: ifaces.map(i => ({ id: i.interface_id, userName: i.tech_user_name, userType: i.user_type, sid: i.sap_sid, partnerSystem: i.partner_system_name, origin: i.origin_category, isBillable: bool(i.is_billable_da) })),
    digitalAccess: DA_DOC_TYPES.map(t => { const x = da.find(d => d.doc_type === t); return x ? { docType: t, label: DA_DOC_LABEL[t as DaDocType], docs: x.docs, grossUnits: round(x.gross), netUnits: round(x.net) } : null }).filter(Boolean),
    entitlements: stats.eccEntitlements ?? [],
  })
})

export default r
