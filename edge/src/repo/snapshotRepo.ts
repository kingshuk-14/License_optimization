// ============================================================================
// Snapshot repository — persists Engine A output into D1 (batched multi-row
// inserts) and rehydrates the in-memory SnapshotModel used by Engines B–E.
// ============================================================================
import type { IngestResult } from '../../../shared/ingest'
import type { AuthRow, ConsolidatedUser, DaAggRow, InterfaceUser, RoleDef, Rule, SnapshotModel, Tier, TierWeights } from '../../../shared/types'
import { TIER_PRIORITY, tierWeight } from '../../../shared/types'
import { mergeExec } from '../../../shared/engine'
import { all, first, insertMany, jsonArr, bool } from '../lib/sql'

export async function persistIngest(db: D1Database, snapshotId: number, tenantId: number, r: IngestResult) {
  const m = r.model
  const trimmed = (m as any).trimmed as Map<number, { trimmedTier: Tier; trimmedWeight: number }>
  await insertMany(db, 'sap_roles', ['snapshot_id', 'role_name', 'description', 'sap_module', 'is_composite', 'child_roles', 'role_fue_tier'],
    [...m.roles.values()].map(x => [snapshotId, x.roleName, x.description, x.module, x.isComposite, JSON.stringify(x.children), x.tier]))
  await insertMany(db, 'sap_consolidated_users', ['snapshot_id', 'consolidated_user_id', 'tenant_id', 'user_name', 'full_name', 'email', 'department', 'sap_module_primary', 'mapped_sids', 'last_logon_date',
    'assigned_fue_tier', 'assigned_fue_weight', 'active_usage_fue_tier', 'active_usage_fue_weight', 'trimmed_fue_tier', 'trimmed_fue_weight', 'is_dormant', 'execution_count_12m', 'behavioral_cohort'],
    m.users.map(u => {
      const t = trimmed.get(u.id)!
      return [snapshotId, u.id, tenantId, u.userName, u.fullName, u.email, u.department, u.modulePrimary, JSON.stringify(u.sids), u.lastLogon,
        u.assignedTier, u.assignedWeight, u.activeTier, u.activeWeight, t.trimmedTier, t.trimmedWeight, u.dormant, u.executionCount, u.cohort]
    }))
  await insertMany(db, 'sap_excluded_accounts', ['snapshot_id', 'user_name', 'sap_sid', 'user_type', 'exclusion_reason', 'last_logon_date'],
    r.excluded.map(e => [snapshotId, e.userName, e.sid, e.userType, e.reason, e.lastLogon]))
  await insertMany(db, 'ecc_user_accounts', ['snapshot_id', 'consolidated_user_id', 'user_name', 'sap_sid', 'user_type', 'lic_type', 'account_status', 'last_logon_date'],
    (r.eccAccounts ?? []).map(a => [snapshotId, a.userId, a.userName, a.sid, a.userType, a.licType, a.status, a.lastLogon]))
  const rows: AuthRow[] = []
  for (const rr of m.roleRows.values()) rows.push(...rr)
  rows.push(...r.compositeRows)
  await insertMany(db, 'role_authorizations', ['snapshot_id', 'row_key', 'role_name', 'is_composite', 'source_single_role', 'auth_object', 'auth_field', 'val_low', 'val_high', 'classified_tier', 'is_promoting_auth'],
    rows.map(x => [snapshotId, x.id, x.roleName, x.isComposite, x.sourceSingleRole, x.authObject, x.authField, x.valLow, x.valHigh, x.tier, x.promoting]))
  await insertMany(db, 'user_role_assignments', ['snapshot_id', 'consolidated_user_id', 'sap_sid', 'role_name', 'valid_from', 'valid_to'],
    r.assignments.map(a => [snapshotId, a.userId, a.sid, a.roleName, a.validFrom, a.validTo]))
  await insertMany(db, 'sap_auth_check_defaults', ['snapshot_id', 'entry_type', 'entry_id', 'auth_object', 'auth_field', 'required_val'],
    r.checkRows.map(c => [snapshotId, c.entryType, c.entryId, c.authObject, c.authField, c.value]))
  await insertMany(db, 'user_execution_logs', ['snapshot_id', 'consolidated_user_id', 'sap_sid', 'tcode_or_service', 'entry_type', 'execution_count', 'last_used_date'],
    r.execRows.map(e => [snapshotId, e.userId, e.sid, e.entry, e.entryType, e.count, e.lastUsed]))
  await insertMany(db, 'sap_interface_registry', ['snapshot_id', 'interface_id', 'tech_user_name', 'user_type', 'sap_sid', 'partner_system_name', 'origin_category', 'has_sap_passport', 'passport_traffic_pct', 'is_billable_da'],
    m.interfaces.map(i => [snapshotId, i.id, i.userName, i.userType, i.sid, i.partnerSystem, i.origin, i.hasSapPassport, i.passportTrafficPct, i.isBillable]))
  await insertMany(db, 'digital_access_consumption', ['snapshot_id', 'interface_id', 'doc_type', 'sap_doc_number', 'sap_sid', 'created_date', 'created_by', 'operation', 'source_table', 'preceding_doc',
    'raw_unit_count', 'weight_multiplier', 'is_downstream_auto', 'has_sap_passport', 'excluded_reason', 'audit_trail'],
    r.daDocs.map(d => [snapshotId, d.interfaceId, d.docType, d.sapDocNumber, d.sid, d.createdDate, d.createdBy, d.operation, d.sourceTable, d.precedingDoc,
      d.rawUnitCount, d.weightMultiplier, d.isDownstreamAuto, d.hasPassport, d.excludedReason, d.auditTrail]), 150)
}

// ---------------------------------------------------------------------------
// Model loading (+ isolate-level LRU cache; snapshots are immutable once READY)
// ---------------------------------------------------------------------------
const cache = new Map<number, { model: SnapshotModel; at: number }>()
const MAX_CACHE = 4

export function evictModel(snapshotId: number) { cache.delete(snapshotId) }

export async function loadRules(db: D1Database, version: string): Promise<Rule[]> {
  const rs = await all<any>(db, 'SELECT rule_id, auth_object, auth_field, val_low, val_high, fue_tier, tier_priority, description FROM fue_classification_ruleset WHERE ruleset_version = ? AND is_active = 1', version)
  return rs.map(r => ({ id: r.rule_id, authObject: r.auth_object, authField: r.auth_field, valLow: r.val_low, valHigh: r.val_high, tier: r.fue_tier, priority: r.tier_priority, description: r.description }))
}

export function weightsOf(contract: any): TierWeights {
  return { DEVELOPER: contract.developer_weight, ADVANCED: contract.advanced_weight, CORE: contract.core_weight, SELF_SERVICE: contract.self_service_weight }
}

export async function loadModel(db: D1Database, snapshotId: number): Promise<SnapshotModel> {
  const hit = cache.get(snapshotId)
  if (hit) { hit.at = Date.now(); return hit.model }
  const snap = await first<any>(db, `SELECT s.*, c.developer_weight, c.advanced_weight, c.core_weight, c.self_service_weight FROM sap_snapshots s JOIN landscape_contracts c ON c.contract_id = s.contract_id WHERE s.snapshot_id = ?`, snapshotId)
  if (!snap) throw new Error('Snapshot not found')
  const weights = weightsOf(snap)
  const [rules, roleRs, rowRs, checkRs, userRs, assignRs, execRs, ifaceRs, daRs] = await Promise.all([
    loadRules(db, snap.ruleset_version),
    all<any>(db, 'SELECT * FROM sap_roles WHERE snapshot_id = ? ORDER BY rowid', snapshotId),
    all<any>(db, 'SELECT * FROM role_authorizations WHERE snapshot_id = ? AND is_composite = 0 ORDER BY row_key', snapshotId),
    all<any>(db, 'SELECT entry_id, auth_object, auth_field, required_val FROM sap_auth_check_defaults WHERE snapshot_id = ? ORDER BY check_id', snapshotId),
    all<any>(db, 'SELECT * FROM sap_consolidated_users WHERE snapshot_id = ? ORDER BY consolidated_user_id', snapshotId),
    all<any>(db, 'SELECT consolidated_user_id, role_name, MIN(assignment_id) first_id FROM user_role_assignments WHERE snapshot_id = ? GROUP BY consolidated_user_id, role_name ORDER BY first_id', snapshotId),
    all<any>(db, 'SELECT consolidated_user_id, sap_sid, tcode_or_service, entry_type, execution_count, last_used_date FROM user_execution_logs WHERE snapshot_id = ? ORDER BY log_id', snapshotId),
    all<any>(db, 'SELECT * FROM sap_interface_registry WHERE snapshot_id = ? ORDER BY interface_id', snapshotId),
    all<any>(db, `SELECT interface_id, doc_type, excluded_reason, has_sap_passport, COUNT(*) docs, SUM(weighted_da_units) wu, SUM(raw_unit_count * weight_multiplier) gu, COUNT(DISTINCT created_date) days
                  FROM digital_access_consumption WHERE snapshot_id = ? GROUP BY interface_id, doc_type, excluded_reason, has_sap_passport`, snapshotId),
  ])
  const roles = new Map<string, RoleDef>()
  for (const r of roleRs) roles.set(r.role_name, { roleName: r.role_name, description: r.description, module: r.sap_module, isComposite: bool(r.is_composite), children: jsonArr(r.child_roles), tier: r.role_fue_tier })
  const roleRows = new Map<string, AuthRow[]>()
  for (const r of rowRs) {
    const a = roleRows.get(r.role_name) ?? []
    a.push({ id: r.row_key, roleName: r.role_name, sourceSingleRole: r.source_single_role, isComposite: false, authObject: r.auth_object, authField: r.auth_field, valLow: r.val_low, valHigh: r.val_high, tier: r.classified_tier, promoting: bool(r.is_promoting_auth) })
    roleRows.set(r.role_name, a)
  }
  const checks = new Map<string, { authObject: string; authField: string; value: string }[]>()
  for (const c of checkRs) { const a = checks.get(c.entry_id) ?? []; a.push({ authObject: c.auth_object, authField: c.auth_field, value: c.required_val }); checks.set(c.entry_id, a) }
  const users = new Map<number, ConsolidatedUser>()
  for (const u of userRs) users.set(u.consolidated_user_id, {
    id: u.consolidated_user_id, userName: u.user_name, fullName: u.full_name, email: u.email, department: u.department, modulePrimary: u.sap_module_primary,
    sids: jsonArr(u.mapped_sids), lastLogon: u.last_logon_date, roles: [], exec: [], executionCount: u.execution_count_12m,
    assignedTier: u.assigned_fue_tier, activeTier: u.active_usage_fue_tier, assignedWeight: u.assigned_fue_weight, activeWeight: u.active_usage_fue_weight,
    dormant: bool(u.is_dormant), cohort: u.behavioral_cohort
  })
  for (const a of assignRs) { const u = users.get(a.consolidated_user_id); if (u && !u.roles.includes(a.role_name)) u.roles.push(a.role_name) }
  for (const e of execRs) { const u = users.get(e.consolidated_user_id); if (u) u.exec.push({ entry: e.tcode_or_service, entryType: e.entry_type, count: e.execution_count, lastUsed: e.last_used_date, sids: [e.sap_sid] }) }
  for (const u of users.values()) u.exec = mergeExec(u.exec)
  const interfaces: InterfaceUser[] = ifaceRs.map(i => ({ id: i.interface_id, userName: i.tech_user_name, userType: i.user_type, sid: i.sap_sid, partnerSystem: i.partner_system_name, origin: i.origin_category, hasSapPassport: bool(i.has_sap_passport), passportTrafficPct: i.passport_traffic_pct, isBillable: bool(i.is_billable_da) }))
  const daAgg: DaAggRow[] = daRs.map(d => ({ interfaceId: d.interface_id, docType: d.doc_type, excludedReason: d.excluded_reason, passport: bool(d.has_sap_passport), docs: d.docs, weightedUnits: d.wu ?? 0, grossUnits: d.gu ?? 0, days: d.days }))
  const model: SnapshotModel = { snapshotId, weights, rules, roles, roleRows, checks, users: [...users.values()], interfaces, daAgg }
  if (cache.size >= MAX_CACHE) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
    if (oldest) cache.delete(oldest[0])
  }
  cache.set(snapshotId, { model, at: Date.now() })
  return model
}

/** Throws unless the snapshot belongs to the tenant and is READY. */
export async function assertSnapshot(db: D1Database, tenantId: number, snapshotId: number) {
  const s = await first<any>(db, `SELECT s.*, c.contract_name, c.contracted_fue, c.contracted_digital_docs, c.developer_weight, c.advanced_weight, c.core_weight, c.self_service_weight,
      c.planned_developer_fue, c.planned_advanced_fue, c.planned_core_fue, c.planned_self_service_fue, c.contract_start_date, c.contract_end_date
    FROM sap_snapshots s JOIN landscape_contracts c ON c.contract_id = s.contract_id WHERE s.snapshot_id = ? AND s.tenant_id = ?`, snapshotId, tenantId)
  return s
}

export { TIER_PRIORITY, tierWeight }
