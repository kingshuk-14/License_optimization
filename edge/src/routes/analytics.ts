// ============================================================================
// Engine D — Multi-Level Drill-Down Analytics API  (/api/analytics/**)
//
// Direct FUE path:   Overview -> Module/Department -> Role -> Behavioral Cohort -> User
//                    -> Promoting Auth Objects & 12-month executed T-Codes
// Digital Access:    DA Summary -> 9 Document Categories -> Technical User / Partner
//                    -> Individual SAP documents + deduplication audit trail
// ============================================================================
import { Hono } from 'hono'
import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../types'
import { all, bool, first, jsonArr, pageOf, pageReq } from '../lib/sql'
import { assertSnapshot, loadModel } from '../repo/snapshotRepo'
import { LicenseModel, buildRowIdx, coveringRows, isAuthorized, round, COHORT_LABEL } from '../../../shared/engine'
import { DA_DOC_LABEL, DA_DOC_TYPES, LICENSE_TIERS, TIER_LABEL, TIER_PRIORITY } from '../../../shared/types'

const a = new Hono<AppEnv>()

async function snap(c: Context<AppEnv>) {
  const id = Number(c.req.param('snapshotId'))
  const s = await assertSnapshot(c.env.DB, c.get('principal').tid, id)
  if (!s) throw new HTTPException(404, { message: 'Snapshot not found' })
  if (s.status !== 'READY') throw new HTTPException(409, { message: `Snapshot is ${s.status}` })
  return s
}

// ---------------------------------------------------------------------------
// Level 0 — Contract overview (feeds all 4 dashboard charts)
// ---------------------------------------------------------------------------
a.get('/:snapshotId/overview', async c => {
  const s = await snap(c)
  const db = c.env.DB, id = s.snapshot_id
  const [assignedT, activeT, totals, modules, depts, cohorts, daRows, excluded, ifaces] = await Promise.all([
    all<any>(db, 'SELECT assigned_fue_tier t, COUNT(*) n, SUM(assigned_fue_weight) w FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY assigned_fue_tier', id),
    all<any>(db, 'SELECT active_usage_fue_tier t, COUNT(*) n, SUM(active_usage_fue_weight) w FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY active_usage_fue_tier', id),
    first<any>(db, `SELECT COUNT(*) users, SUM(assigned_fue_weight) assigned, SUM(active_usage_fue_weight) active,
        SUM(CASE WHEN is_dormant = 1 THEN assigned_fue_weight ELSE 0 END) dormant_fue, SUM(is_dormant) dormant_users,
        SUM(CASE WHEN is_dormant = 0 THEN assigned_fue_weight - trimmed_fue_weight ELSE 0 END) unused_auth_fue,
        SUM(CASE WHEN is_dormant = 0 AND assigned_fue_weight > trimmed_fue_weight THEN 1 ELSE 0 END) unused_auth_users,
        SUM(CASE WHEN is_dormant = 0 THEN trimmed_fue_weight - active_usage_fue_weight ELSE 0 END) reassign_fue,
        SUM(CASE WHEN is_dormant = 0 AND trimmed_fue_weight > active_usage_fue_weight THEN 1 ELSE 0 END) reassign_users
      FROM sap_consolidated_users WHERE snapshot_id = ?`, id),
    all<any>(db, `SELECT sap_module_primary module, COUNT(*) users, SUM(assigned_fue_weight) assigned, SUM(active_usage_fue_weight) active, SUM(is_dormant) dormant
      FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY sap_module_primary ORDER BY assigned DESC`, id),
    all<any>(db, `SELECT department, COUNT(*) users, SUM(assigned_fue_weight) assigned, SUM(active_usage_fue_weight) active, SUM(is_dormant) dormant
      FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY department ORDER BY assigned DESC`, id),
    all<any>(db, 'SELECT behavioral_cohort cohort, COUNT(*) users, SUM(assigned_fue_weight) assigned, SUM(active_usage_fue_weight) active FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY behavioral_cohort', id),
    all<any>(db, `SELECT doc_type, COALESCE(excluded_reason, 'NET') reason, COUNT(*) docs, SUM(raw_unit_count * weight_multiplier) gross, SUM(weighted_da_units) net
      FROM digital_access_consumption WHERE snapshot_id = ? GROUP BY doc_type, COALESCE(excluded_reason, 'NET')`, id),
    first<any>(db, 'SELECT COUNT(*) n FROM sap_excluded_accounts WHERE snapshot_id = ?', id),
    all<any>(db, 'SELECT origin_category, COUNT(*) n FROM sap_interface_registry WHERE snapshot_id = ? GROUP BY origin_category', id),
  ])
  const planned: Record<string, number> = { DEVELOPER: s.planned_developer_fue, ADVANCED: s.planned_advanced_fue, CORE: s.planned_core_fue, SELF_SERVICE: s.planned_self_service_fue }
  const tiers = LICENSE_TIERS.map(t => {
    const as = assignedT.find(x => x.t === t), ac = activeT.find(x => x.t === t)
    return { tier: t, label: TIER_LABEL[t], contracted: round(planned[t] ?? 0, 2), assigned: round(as?.w ?? 0, 2), active: round(ac?.w ?? 0, 2), assignedUsers: as?.n ?? 0, activeUsers: ac?.n ?? 0 }
  })
  const T = totals ?? {}
  const assigned = round(T.assigned ?? 0, 2)
  const waterfall = [
    { key: 'BASELINE', label: 'Assigned Baseline FUE', value: assigned, type: 'total', users: T.users ?? 0 },
    { key: 'DORMANT', label: 'Less Dormant Users', value: -round(T.dormant_fue ?? 0, 2), type: 'delta', users: T.dormant_users ?? 0 },
    { key: 'UNUSED_AUTHS', label: 'Less Unused Advanced Auths', value: -round(T.unused_auth_fue ?? 0, 2), type: 'delta', users: T.unused_auth_users ?? 0 },
    { key: 'REASSIGN', label: 'Less Role Reassignments', value: -round(T.reassign_fue ?? 0, 2), type: 'delta', users: T.reassign_users ?? 0 },
    { key: 'NET_ACTIVE', label: 'Net Active FUE', value: round(T.active ?? 0, 2), type: 'total', users: (T.users ?? 0) - (T.dormant_users ?? 0) },
  ]
  let running = 0
  const wf = waterfall.map(w => {
    if (w.type === 'total') { running = w.value; return { ...w, start: 0, end: w.value } }
    const start = running + w.value; const r = { ...w, start: round(start, 2), end: round(running, 2) }; running = start; return r
  })
  const byType = DA_DOC_TYPES.map(t => {
    const rows = daRows.filter(r => r.doc_type === t)
    const sum = (reason: string, f: 'gross' | 'docs' = 'gross') => round(rows.filter(r => r.reason === reason).reduce((x, r) => x + (r[f] ?? 0), 0), 2)
    const gross = round(rows.reduce((x, r) => x + (r.gross ?? 0), 0), 2)
    return {
      docType: t, label: DA_DOC_LABEL[t], multiplier: t === 'FINANCIAL' || t === 'MATERIAL' ? 0.2 : 1.0, docs: rows.reduce((x, r) => x + r.docs, 0), gross,
      nonCreate: sum('NON_CREATE_OPERATION'), followOn: sum('DOWNSTREAM_FOLLOW_ON'), passport: sum('SAP_APP_PASSPORT'), batch: sum('INTERNAL_BATCH'), net: sum('NET')
    }
  })
  const daTot = byType.reduce((acc, r) => ({ gross: acc.gross + r.gross, nonCreate: acc.nonCreate + r.nonCreate, followOn: acc.followOn + r.followOn, passport: acc.passport + r.passport, batch: acc.batch + r.batch, net: acc.net + r.net, docs: acc.docs + r.docs }),
    { gross: 0, nonCreate: 0, followOn: 0, passport: 0, batch: 0, net: 0, docs: 0 })
  for (const k of Object.keys(daTot) as (keyof typeof daTot)[]) daTot[k] = round(daTot[k], 2)
  const contractYears = Math.max(1, (Date.parse(s.contract_end_date) - Date.parse(s.contract_start_date)) / (365.25 * 86400000))
  return c.json({
    snapshot: { id, name: s.snapshot_name, extractionDate: s.extraction_date, windowMonths: s.usage_window_months, rulesetVersion: s.ruleset_version, stats: s.stats_json ? JSON.parse(s.stats_json) : null },
    contract: { id: s.contract_id, name: s.contract_name, contractedFue: s.contracted_fue, contractedDigitalDocs: s.contracted_digital_docs, startDate: s.contract_start_date, endDate: s.contract_end_date, years: round(contractYears, 1),
      weights: { DEVELOPER: s.developer_weight, ADVANCED: s.advanced_weight, CORE: s.core_weight, SELF_SERVICE: s.self_service_weight }, planned },
    kpis: {
      totalUsers: T.users ?? 0, dormantUsers: T.dormant_users ?? 0, excludedAccounts: excluded?.n ?? 0, interfaces: ifaces.reduce((x, r) => x + r.n, 0),
      contractedFue: s.contracted_fue, assignedFue: assigned, activeFue: round(T.active ?? 0, 2), optimizationPotential: round(assigned - (T.active ?? 0), 2),
      fueUtilizationPct: s.contracted_fue ? round(assigned / s.contracted_fue * 100, 1) : null,
      daGross: daTot.gross, daNet: daTot.net, contractedDigitalDocs: s.contracted_digital_docs, daUtilizationPct: s.contracted_digital_docs ? round(daTot.net / s.contracted_digital_docs * 100, 1) : null
    },
    tiers, waterfall: wf,
    modules: modules.map(m => ({ ...m, assigned: round(m.assigned, 2), active: round(m.active, 2), bloat: round(m.assigned - m.active, 2), bloatPct: m.assigned ? round((m.assigned - m.active) / m.assigned * 100, 1) : 0 })),
    departments: depts.map(m => ({ ...m, assigned: round(m.assigned, 2), active: round(m.active, 2), bloat: round(m.assigned - m.active, 2) })),
    cohorts: cohorts.map(x => ({ ...x, label: COHORT_LABEL[x.cohort as keyof typeof COHORT_LABEL] ?? x.cohort, assigned: round(x.assigned, 2), active: round(x.active, 2) })),
    da: { byType, totals: daTot, byOrigin: ifaces }
  })
})

// ---------------------------------------------------------------------------
// Level 1 — Modules / Departments
// ---------------------------------------------------------------------------
a.get('/drilldown/:snapshotId/modules', async c => {
  const s = await snap(c)
  const groupBy = c.req.query('by') === 'department' ? 'department' : 'sap_module_primary'
  const rows = await all<any>(c.env.DB, `SELECT ${groupBy} name, COUNT(*) users, SUM(assigned_fue_weight) assigned, SUM(active_usage_fue_weight) active, SUM(trimmed_fue_weight) trimmed, SUM(is_dormant) dormant,
      SUM(CASE WHEN assigned_fue_tier='DEVELOPER' THEN 1 ELSE 0 END) developer, SUM(CASE WHEN assigned_fue_tier='ADVANCED' THEN 1 ELSE 0 END) advanced,
      SUM(CASE WHEN assigned_fue_tier='CORE' THEN 1 ELSE 0 END) core, SUM(CASE WHEN assigned_fue_tier='SELF_SERVICE' THEN 1 ELSE 0 END) self_service
    FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY ${groupBy} ORDER BY assigned DESC`, s.snapshot_id)
  return c.json(rows.map(r => ({ ...r, assigned: round(r.assigned, 2), active: round(r.active, 2), trimmed: round(r.trimmed, 2), bloat: round(r.assigned - r.active, 2) })))
})

// ---------------------------------------------------------------------------
// Level 2 — Roles (filter: module, tier, department, q)
// ---------------------------------------------------------------------------
a.get('/drilldown/:snapshotId/roles', async c => {
  const s = await snap(c)
  const q = c.req.query()
  const where: string[] = ['r.snapshot_id = ?']; const binds: any[] = [s.snapshot_id]
  if (q.module) { where.push('r.sap_module = ?'); binds.push(q.module) }
  if (q.tier) { where.push('r.role_fue_tier = ?'); binds.push(q.tier) }
  if (q.q) { where.push('(r.role_name LIKE ? OR r.description LIKE ?)'); binds.push(`%${q.q}%`, `%${q.q}%`) }
  const userFilter: string[] = []; const ubinds: any[] = []
  if (q.department) { userFilter.push('u.department = ?'); ubinds.push(q.department) }
  if (q.userModule) { userFilter.push('u.sap_module_primary = ?'); ubinds.push(q.userModule) }
  const uf = userFilter.length ? ' AND ' + userFilter.join(' AND ') : ''
  const rows = await all<any>(c.env.DB, `SELECT r.role_name, r.description, r.sap_module, r.is_composite, r.child_roles, r.role_fue_tier,
      (SELECT COUNT(*) FROM role_authorizations ra WHERE ra.snapshot_id = r.snapshot_id AND ra.role_name = r.role_name) auth_rows,
      (SELECT COUNT(*) FROM role_authorizations ra WHERE ra.snapshot_id = r.snapshot_id AND ra.role_name = r.role_name AND ra.is_promoting_auth = 1) promoting_rows,
      COUNT(DISTINCT u.consolidated_user_id) members, COALESCE(SUM(u.assigned_fue_weight), 0) members_assigned_fue, COALESCE(SUM(u.active_usage_fue_weight), 0) members_active_fue,
      COALESCE(SUM(u.is_dormant), 0) dormant_members,
      COALESCE(SUM(CASE WHEN u.active_usage_fue_tier IN ('CORE','SELF_SERVICE','NONE') AND u.assigned_fue_tier IN ('ADVANCED','DEVELOPER') THEN 1 ELSE 0 END), 0) overlicensed_members
    FROM sap_roles r
    LEFT JOIN (SELECT DISTINCT snapshot_id, consolidated_user_id, role_name FROM user_role_assignments WHERE snapshot_id = ?) a ON a.role_name = r.role_name
    LEFT JOIN sap_consolidated_users u ON u.snapshot_id = r.snapshot_id AND u.consolidated_user_id = a.consolidated_user_id${uf}
    WHERE ${where.join(' AND ')} GROUP BY r.role_name ORDER BY members_assigned_fue DESC, r.role_name`, s.snapshot_id, ...ubinds, ...binds)
  return c.json(rows.map(r => ({ ...r, is_composite: bool(r.is_composite), child_roles: jsonArr(r.child_roles), members_assigned_fue: round(r.members_assigned_fue, 2), members_active_fue: round(r.members_active_fue, 2),
    bloat: round(r.members_assigned_fue - r.members_active_fue, 2) })).filter(r => !(q.department || q.userModule) || r.members > 0))
})

// ---------------------------------------------------------------------------
// Level 2b — Role detail: AGR_1251 rows (incl. flattened composite rows), usage-proven trim proposals, members
// ---------------------------------------------------------------------------
a.get('/drilldown/:snapshotId/roles/:role', async c => {
  const s = await snap(c)
  const role = c.req.param('role')
  const r = await first<any>(c.env.DB, 'SELECT * FROM sap_roles WHERE snapshot_id = ? AND role_name = ?', s.snapshot_id, role)
  if (!r) throw new HTTPException(404, { message: 'Role not found' })
  const [rows, members] = await Promise.all([
    all<any>(c.env.DB, 'SELECT row_key, role_name, is_composite, source_single_role, auth_object, auth_field, val_low, val_high, classified_tier, is_promoting_auth FROM role_authorizations WHERE snapshot_id = ? AND role_name = ? ORDER BY source_single_role, auth_object, auth_field, val_low', s.snapshot_id, role),
    all<any>(c.env.DB, `SELECT DISTINCT u.consolidated_user_id, u.user_name, u.full_name, u.department, u.assigned_fue_tier, u.active_usage_fue_tier, u.assigned_fue_weight, u.active_usage_fue_weight, u.behavioral_cohort, u.is_dormant, u.execution_count_12m
      FROM user_role_assignments a JOIN sap_consolidated_users u ON u.snapshot_id = a.snapshot_id AND u.consolidated_user_id = a.consolidated_user_id WHERE a.snapshot_id = ? AND a.role_name = ? ORDER BY u.user_name`, s.snapshot_id, role)
  ])
  const model = await loadModel(c.env.DB, s.snapshot_id)
  const lm = new LicenseModel(model)
  const singles = new Set(r.is_composite ? jsonArr(r.child_roles) : [role])
  const usage = lm.rowUsage(model.roleRows)
  const usedByKey = new Map<number, string[]>()
  for (const [row, vals] of usage) if (singles.has(row.roleName)) usedByKey.set(row.id, [...vals].sort())
  const proposals = lm.trimProposals(model.roleRows).filter(p => singles.has(p.roleName))
  const cohortCounts: Record<string, number> = {}
  for (const m of members) cohortCounts[m.behavioral_cohort] = (cohortCounts[m.behavioral_cohort] ?? 0) + 1
  return c.json({
    role: { ...r, is_composite: bool(r.is_composite), child_roles: jsonArr(r.child_roles) },
    authorizations: rows.map(x => {
      const key = x.is_composite ? (model.roleRows.get(x.source_single_role)?.find(y => y.authObject === x.auth_object && y.authField === x.auth_field && y.valLow === x.val_low && y.valHigh === x.val_high)?.id ?? -1) : x.row_key
      const used = usedByKey.get(key) ?? []
      const prop = proposals.find(p => p.rowId === key)
      return { ...x, is_composite: bool(x.is_composite), is_promoting_auth: bool(x.is_promoting_auth), single_row_key: key, used_values: used, used_by_members: used.length > 0, trim_proposal: prop ? { kind: prop.kind, replaceValues: prop.replaceValues, tierAfter: prop.tierAfter } : null }
    }),
    members: members.map(m => ({ ...m, is_dormant: bool(m.is_dormant) })),
    cohorts: Object.entries(cohortCounts).map(([cohort, users]) => ({ cohort, label: COHORT_LABEL[cohort as keyof typeof COHORT_LABEL] ?? cohort, users })),
    proposals
  })
})

// ---------------------------------------------------------------------------
// Level 3 — Behavioral cohorts (filter: module, role, department, tier)
// ---------------------------------------------------------------------------
function userWhere(q: Record<string, string>, snapshotId: number) {
  const where: string[] = ['u.snapshot_id = ?']; const binds: any[] = [snapshotId]
  if (q.module) { where.push('u.sap_module_primary = ?'); binds.push(q.module) }
  if (q.department) { where.push('u.department = ?'); binds.push(q.department) }
  if (q.cohort) { where.push('u.behavioral_cohort = ?'); binds.push(q.cohort) }
  if (q.assignedTier) { where.push('u.assigned_fue_tier = ?'); binds.push(q.assignedTier) }
  if (q.activeTier) { where.push('u.active_usage_fue_tier = ?'); binds.push(q.activeTier) }
  if (q.sid) { where.push('u.mapped_sids LIKE ?'); binds.push(`%"${q.sid}"%`) }
  if (q.dormant === 'true') where.push('u.is_dormant = 1')
  if (q.dormant === 'false') where.push('u.is_dormant = 0')
  if (q.role) { where.push('EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.snapshot_id = u.snapshot_id AND a.consolidated_user_id = u.consolidated_user_id AND a.role_name = ?)'); binds.push(q.role) }
  if (q.tcode) { where.push('EXISTS (SELECT 1 FROM user_execution_logs l WHERE l.snapshot_id = u.snapshot_id AND l.consolidated_user_id = u.consolidated_user_id AND l.tcode_or_service = ?)'); binds.push(q.tcode.toUpperCase()) }
  if (q.ids) { const ids = q.ids.split(',').map(Number).filter(Number.isFinite).slice(0, 5000); if (ids.length) where.push(`u.consolidated_user_id IN (${ids.join(',')})`) }
  switch (q.waterfall) {
    case 'DORMANT': where.push('u.is_dormant = 1'); break
    case 'UNUSED_AUTHS': where.push('u.is_dormant = 0 AND u.assigned_fue_weight > u.trimmed_fue_weight'); break
    case 'REASSIGN': where.push('u.is_dormant = 0 AND u.trimmed_fue_weight > u.active_usage_fue_weight'); break
    case 'NET_ACTIVE': where.push('u.is_dormant = 0 AND u.active_usage_fue_weight > 0'); break
  }
  if (q.q) { where.push('(u.user_name LIKE ? OR u.full_name LIKE ? OR u.email LIKE ? OR u.department LIKE ?)'); binds.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`, `%${q.q}%`) }
  return { where: where.join(' AND '), binds }
}

a.get('/drilldown/:snapshotId/cohorts', async c => {
  const s = await snap(c)
  const { where, binds } = userWhere(c.req.query(), s.snapshot_id)
  const rows = await all<any>(c.env.DB, `SELECT u.behavioral_cohort cohort, COUNT(*) users, SUM(u.assigned_fue_weight) assigned, SUM(u.active_usage_fue_weight) active FROM sap_consolidated_users u WHERE ${where} GROUP BY u.behavioral_cohort ORDER BY assigned DESC`, ...binds)
  return c.json(rows.map(r => ({ ...r, label: COHORT_LABEL[r.cohort as keyof typeof COHORT_LABEL] ?? r.cohort, assigned: round(r.assigned, 2), active: round(r.active, 2), savings: round(r.assigned - r.active, 2) })))
})

// ---------------------------------------------------------------------------
// Level 4 — Consolidated users (paginated, searchable, sortable)
// ---------------------------------------------------------------------------
const USER_SORT = ['user_name', 'full_name', 'department', 'sap_module_primary', 'assigned_fue_weight', 'active_usage_fue_weight', 'execution_count_12m', 'last_logon_date', 'behavioral_cohort', 'savings']
a.get('/drilldown/:snapshotId/users', async c => {
  const s = await snap(c)
  const q = c.req.query()
  const p = pageReq(q, USER_SORT, 'savings')
  const { where, binds } = userWhere({ ...q, q: p.q }, s.snapshot_id)
  const order = p.sort === 'savings' ? `(u.assigned_fue_weight - u.active_usage_fue_weight) ${p.dir}, u.user_name` : `u.${p.sort} ${p.dir}, u.user_name`
  const [rows, tot] = await Promise.all([
    all<any>(c.env.DB, `SELECT u.*, (SELECT GROUP_CONCAT(DISTINCT a.role_name) FROM user_role_assignments a WHERE a.snapshot_id = u.snapshot_id AND a.consolidated_user_id = u.consolidated_user_id) roles
      FROM sap_consolidated_users u WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`, ...binds, p.size, p.page * p.size),
    first<any>(c.env.DB, `SELECT COUNT(*) n, SUM(u.assigned_fue_weight) assigned, SUM(u.active_usage_fue_weight) active FROM sap_consolidated_users u WHERE ${where}`, ...binds)
  ])
  const content = rows.map(u => ({
    id: u.consolidated_user_id, userName: u.user_name, fullName: u.full_name, email: u.email, department: u.department, module: u.sap_module_primary, sids: jsonArr(u.mapped_sids),
    lastLogon: u.last_logon_date, assignedTier: u.assigned_fue_tier, assignedWeight: u.assigned_fue_weight, activeTier: u.active_usage_fue_tier, activeWeight: u.active_usage_fue_weight,
    trimmedTier: u.trimmed_fue_tier, trimmedWeight: u.trimmed_fue_weight, dormant: bool(u.is_dormant), executions: u.execution_count_12m, cohort: u.behavioral_cohort,
    savings: round(u.assigned_fue_weight - u.active_usage_fue_weight, 4), roles: (u.roles ?? '').split(',').filter(Boolean)
  }))
  return c.json({ ...pageOf(content, tot?.n ?? 0, p), aggregates: { assigned: round(tot?.assigned ?? 0, 2), active: round(tot?.active ?? 0, 2) } })
})

// ---------------------------------------------------------------------------
// Level 5 — Individual user: roles, promoting auth objects, 12-month executions
// ---------------------------------------------------------------------------
a.get('/drilldown/:snapshotId/users/:userId', async c => {
  const s = await snap(c)
  const uid = Number(c.req.param('userId'))
  const model = await loadModel(c.env.DB, s.snapshot_id)
  const u = model.users.find(x => x.id === uid)
  if (!u) throw new HTTPException(404, { message: 'User not found' })
  const lm = new LicenseModel(model)
  const [assignments, execs, row] = await Promise.all([
    all<any>(c.env.DB, 'SELECT sap_sid, role_name, valid_from, valid_to FROM user_role_assignments WHERE snapshot_id = ? AND consolidated_user_id = ? ORDER BY role_name, sap_sid', s.snapshot_id, uid),
    all<any>(c.env.DB, 'SELECT sap_sid, tcode_or_service, entry_type, execution_count, last_used_date FROM user_execution_logs WHERE snapshot_id = ? AND consolidated_user_id = ? ORDER BY execution_count DESC', s.snapshot_id, uid),
    first<any>(c.env.DB, 'SELECT trimmed_fue_tier, trimmed_fue_weight FROM sap_consolidated_users WHERE snapshot_id = ? AND consolidated_user_id = ?', s.snapshot_id, uid)
  ])
  const rows = lm.effectiveRows(u.roles, model.roleRows)
  const idx = buildRowIdx(rows)
  const used = new Map<number, Set<string>>()
  const executed = u.exec.map(e => {
    const req = lm.entryReq(e.entry, e.entryType)
    const ok = isAuthorized(idx, req)
    if (ok) for (const ch of req.reqs) for (const r of coveringRows(idx, ch)) { const st = used.get(r.id) ?? new Set(); st.add(ch.value); used.set(r.id, st) }
    return { entry: e.entry, entryType: e.entryType, count: e.count, lastUsed: e.lastUsed, sids: e.sids, requiredTier: req.tier, authorized: ok, checks: req.reqs.map(r => `${r.authObject}-${r.authField}=${r.value}`) }
  }).sort((x, y) => y.count - x.count)
  const roleOf = (single: string) => u.roles.find(r => r === single) ?? u.roles.find(r => model.roles.get(r)?.children.includes(single)) ?? single
  const auths = rows.map(r => ({
    viaRole: roleOf(r.roleName), singleRole: r.roleName, authObject: r.authObject, authField: r.authField, valLow: r.valLow, valHigh: r.valHigh, tier: r.tier, promoting: r.promoting,
    usedValues: [...(used.get(r.id) ?? [])].sort(), used: used.has(r.id), drivesCeiling: r.tier === u.assignedTier
  })).sort((x, y) => TIER_PRIORITY[y.tier] - TIER_PRIORITY[x.tier] || x.authObject.localeCompare(y.authObject))
  const roles = u.roles.map(r => {
    const def = model.roles.get(r)
    return { roleName: r, description: def?.description, module: def?.module, isComposite: def?.isComposite ?? false, children: def?.children ?? [], tier: def?.tier ?? 'NONE', sids: assignments.filter(x => x.role_name === r).map(x => x.sap_sid) }
  })
  return c.json({
    user: { id: u.id, userName: u.userName, fullName: u.fullName, email: u.email, department: u.department, module: u.modulePrimary, sids: u.sids, lastLogon: u.lastLogon,
      assignedTier: u.assignedTier, assignedWeight: u.assignedWeight, activeTier: u.activeTier, activeWeight: u.activeWeight, trimmedTier: row?.trimmed_fue_tier, trimmedWeight: row?.trimmed_fue_weight,
      dormant: u.dormant, executions: u.executionCount, cohort: u.cohort, cohortLabel: COHORT_LABEL[u.cohort] },
    roles, assignments, authorizations: auths, promotingAuthorizations: auths.filter(a => a.promoting), executions: executed, executionLogs: execs
  })
})

// ---------------------------------------------------------------------------
// Excluded accounts (locked / expired / reference) — audit evidence
// ---------------------------------------------------------------------------
a.get('/drilldown/:snapshotId/excluded', async c => {
  const s = await snap(c)
  return c.json(await all(c.env.DB, 'SELECT user_name, sap_sid, user_type, exclusion_reason, last_logon_date FROM sap_excluded_accounts WHERE snapshot_id = ? ORDER BY exclusion_reason, user_name', s.snapshot_id))
})

// ---------------------------------------------------------------------------
// Digital Access path
// ---------------------------------------------------------------------------
a.get('/drilldown/:snapshotId/da/interfaces', async c => {
  const s = await snap(c)
  const q = c.req.query()
  const where: string[] = ['d.snapshot_id = ?']; const binds: any[] = [s.snapshot_id]
  if (q.docType) { where.push('d.doc_type = ?'); binds.push(q.docType) }
  const rows = await all<any>(c.env.DB, `SELECT i.interface_id, i.tech_user_name, i.user_type, i.sap_sid, i.partner_system_name, i.origin_category, i.has_sap_passport, i.passport_traffic_pct, i.is_billable_da,
      COUNT(d.da_id) docs, COALESCE(SUM(d.raw_unit_count * d.weight_multiplier), 0) gross, COALESCE(SUM(d.weighted_da_units), 0) net,
      SUM(CASE WHEN d.excluded_reason = 'DOWNSTREAM_FOLLOW_ON' THEN d.raw_unit_count * d.weight_multiplier ELSE 0 END) follow_on,
      SUM(CASE WHEN d.excluded_reason = 'SAP_APP_PASSPORT' THEN d.raw_unit_count * d.weight_multiplier ELSE 0 END) passport,
      SUM(CASE WHEN d.excluded_reason = 'INTERNAL_BATCH' THEN d.raw_unit_count * d.weight_multiplier ELSE 0 END) batch,
      SUM(CASE WHEN d.excluded_reason = 'NON_CREATE_OPERATION' THEN d.raw_unit_count * d.weight_multiplier ELSE 0 END) non_create,
      COUNT(DISTINCT d.created_date) active_days
    FROM sap_interface_registry i LEFT JOIN digital_access_consumption d ON d.snapshot_id = i.snapshot_id AND d.interface_id = i.interface_id AND ${where.slice(1).join(' AND ') || '1=1'}
    WHERE i.snapshot_id = ? GROUP BY i.interface_id ORDER BY net DESC, gross DESC`, ...binds.slice(1), s.snapshot_id)
  return c.json(rows.filter(r => !q.docType || r.docs > 0).map(r => ({ ...r, has_sap_passport: bool(r.has_sap_passport), is_billable_da: bool(r.is_billable_da), gross: round(r.gross, 2), net: round(r.net, 2),
    follow_on: round(r.follow_on ?? 0, 2), passport: round(r.passport ?? 0, 2), batch: round(r.batch ?? 0, 2), non_create: round(r.non_create ?? 0, 2), docs_per_day: r.active_days ? round(r.docs / r.active_days, 1) : 0 })))
})

a.get('/drilldown/:snapshotId/da/monthly', async c => {
  const s = await snap(c)
  const q = c.req.query()
  const where: string[] = ['snapshot_id = ?']; const binds: any[] = [s.snapshot_id]
  if (q.docType) { where.push('doc_type = ?'); binds.push(q.docType) }
  if (q.interfaceId) { where.push('interface_id = ?'); binds.push(Number(q.interfaceId)) }
  const rows = await all<any>(c.env.DB, `SELECT substr(created_date, 1, 7) month, SUM(raw_unit_count * weight_multiplier) gross, SUM(weighted_da_units) net, COUNT(*) docs FROM digital_access_consumption WHERE ${where.join(' AND ')} GROUP BY month ORDER BY month`, ...binds)
  return c.json(rows.map(r => ({ ...r, gross: round(r.gross, 2), net: round(r.net, 2) })))
})

const DOC_SORT = ['created_date', 'sap_doc_number', 'doc_type', 'created_by', 'weighted_da_units', 'raw_unit_count', 'source_table', 'excluded_reason']
a.get('/drilldown/:snapshotId/da/documents', async c => {
  const s = await snap(c)
  const q = c.req.query()
  const p = pageReq(q, DOC_SORT, 'created_date')
  const where: string[] = ['d.snapshot_id = ?']; const binds: any[] = [s.snapshot_id]
  if (q.docType) { where.push('d.doc_type = ?'); binds.push(q.docType) }
  if (q.interfaceId) { where.push('d.interface_id = ?'); binds.push(Number(q.interfaceId)) }
  if (q.excluded === 'NET') where.push('d.excluded_reason IS NULL')
  else if (q.excluded) { where.push('d.excluded_reason = ?'); binds.push(q.excluded) }
  if (q.month) { where.push('substr(d.created_date, 1, 7) = ?'); binds.push(q.month) }
  if (p.q) { where.push('(d.sap_doc_number LIKE ? OR d.created_by LIKE ? OR d.preceding_doc LIKE ? OR d.source_table LIKE ?)'); binds.push(`%${p.q}%`, `%${p.q}%`, `%${p.q}%`, `%${p.q}%`) }
  const w = where.join(' AND ')
  const [rows, tot] = await Promise.all([
    all<any>(c.env.DB, `SELECT d.*, i.partner_system_name, i.origin_category FROM digital_access_consumption d LEFT JOIN sap_interface_registry i ON i.snapshot_id = d.snapshot_id AND i.interface_id = d.interface_id
      WHERE ${w} ORDER BY d.${p.sort} ${p.dir}, d.da_id LIMIT ? OFFSET ?`, ...binds, p.size, p.page * p.size),
    first<any>(c.env.DB, `SELECT COUNT(*) n, SUM(d.raw_unit_count * d.weight_multiplier) gross, SUM(d.weighted_da_units) net FROM digital_access_consumption d WHERE ${w}`, ...binds)
  ])
  return c.json({
    ...pageOf(rows.map(r => ({ ...r, is_downstream_auto: bool(r.is_downstream_auto), has_sap_passport: bool(r.has_sap_passport) })), tot?.n ?? 0, p),
    aggregates: { gross: round(tot?.gross ?? 0, 2), net: round(tot?.net ?? 0, 2) }
  })
})

/** Full deduplication audit trail of one SAP document incl. its VBFA / AWKEY chain. */
a.get('/drilldown/:snapshotId/da/documents/:docNumber', async c => {
  const s = await snap(c)
  const num = c.req.param('docNumber')
  const doc = await first<any>(c.env.DB, `SELECT d.*, i.partner_system_name, i.origin_category, i.tech_user_name FROM digital_access_consumption d LEFT JOIN sap_interface_registry i ON i.snapshot_id = d.snapshot_id AND i.interface_id = d.interface_id WHERE d.snapshot_id = ? AND d.sap_doc_number = ?`, s.snapshot_id, num)
  if (!doc) throw new HTTPException(404, { message: 'Document not found' })
  const chain: any[] = []
  let cur = doc.preceding_doc
  for (let i = 0; cur && i < 6; i++) {
    const p = await first<any>(c.env.DB, 'SELECT sap_doc_number, doc_type, created_date, source_table, excluded_reason, weighted_da_units, preceding_doc FROM digital_access_consumption WHERE snapshot_id = ? AND sap_doc_number = ?', s.snapshot_id, cur)
    if (!p) break
    chain.push(p); cur = p.preceding_doc
  }
  const followers = await all<any>(c.env.DB, 'SELECT sap_doc_number, doc_type, created_date, source_table, excluded_reason, weighted_da_units FROM digital_access_consumption WHERE snapshot_id = ? AND preceding_doc = ?', s.snapshot_id, num)
  return c.json({ document: { ...doc, is_downstream_auto: bool(doc.is_downstream_auto), has_sap_passport: bool(doc.has_sap_passport), audit: (doc.audit_trail ?? '').split(' | ') }, precedingChain: chain, followOnDocuments: followers })
})

export default a
