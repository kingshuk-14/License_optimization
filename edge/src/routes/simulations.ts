// ============================================================================
// Engine E — Dual Simulation API  (/api/simulations/**)
//   Manual Simulator: sandbox scenarios + toggleable granular actions with live recompute
//   AI Simulator:     strategy-profile solver, clone-to-manual handoff
//   Comparison:       Baseline vs Manual vs AI + PFCG / SU10 remediation runbook export
// ============================================================================
import { Hono } from 'hono'
import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../types'
import { all, first, run } from '../lib/sql'
import { assertSnapshot, loadModel } from '../repo/snapshotRepo'
import { LicenseModel, round, rowsTier } from '../../../shared/engine'
import { simulate } from '../../../shared/simulate'
import { runAiOptimizer } from '../../../shared/ai'
import type { ActionType, SimActionInput, SimImpact, StrategyProfile } from '../../../shared/types'
import { TIER_LABEL } from '../../../shared/types'

const s = new Hono<AppEnv>()
const ACTION_TYPES: ActionType[] = ['REMOVE_AUTH_FROM_ROLE', 'REASSIGN_USER_COHORT', 'LOCK_DORMANT_USER', 'ISOLATE_TECHNICAL_USER', 'BATCH_CHATTY_INTERFACE']
const PROFILES: StrategyProfile[] = ['CONSERVATIVE', 'BALANCED', 'AGGRESSIVE']

async function readySnapshot(c: Context<AppEnv>, id: number) {
  const snap = await assertSnapshot(c.env.DB, c.get('principal').tid, id)
  if (!snap) throw new HTTPException(404, { message: 'Snapshot not found' })
  if (snap.status !== 'READY') throw new HTTPException(409, { message: `Snapshot is ${snap.status}` })
  return snap
}
async function scenarioOf(c: Context<AppEnv>, id: number) {
  const sc = await first<any>(c.env.DB, 'SELECT * FROM simulation_scenarios WHERE scenario_id = ? AND tenant_id = ?', id, c.get('principal').tid)
  if (!sc) throw new HTTPException(404, { message: 'Scenario not found' })
  return sc
}
async function actionsOf(db: D1Database, scenarioId: number): Promise<(SimActionInput & { id: number })[]> {
  const rows = await all<any>(db, 'SELECT * FROM simulation_actions WHERE scenario_id = ? ORDER BY seq, action_id', scenarioId)
  return rows.map(r => ({ id: r.action_id, actionType: r.action_type, params: JSON.parse(r.params_json), enabled: r.is_enabled === 1, priority: r.seq, explanation: r.explanation, confidence: r.confidence_score, title: r.title }))
}

/** Re-runs the scenario through the simulation kernel and persists results on scenario + actions. */
async function recompute(c: Context<AppEnv>, sc: any): Promise<{ impact: SimImpact; actions: any[] }> {
  const model = await loadModel(c.env.DB, sc.snapshot_id)
  const lm = new LicenseModel(model)
  const acts = await actionsOf(c.env.DB, sc.scenario_id)
  const { impact } = simulate(lm, acts)
  const stmts: D1PreparedStatement[] = acts.map((a, i) => {
    const r = impact.actions[i]
    return c.env.DB.prepare('UPDATE simulation_actions SET fue_saved = ?, da_units_saved = ?, affected_user_count = ?, zero_disruption_verified = ?, disruption_notes = ? WHERE action_id = ?')
      .bind(r.fueSaved, r.daUnitsSaved, r.affectedUserIds.length, r.zeroDisruptionVerified ? 1 : 0, r.disruptionNotes, a.id)
  })
  stmts.push(c.env.DB.prepare(`UPDATE simulation_scenarios SET baseline_total_fue = ?, simulated_total_fue = ?, fue_saved = ?, baseline_da_units = ?, simulated_da_units = ?, da_units_saved = ?, disruption_risk_count = ?, updated_at = datetime('now') WHERE scenario_id = ?`)
    .bind(impact.baselineFue, impact.simulatedFue, impact.fueSaved, impact.baselineDa, impact.simulatedDa, impact.daSaved, impact.disruptionRiskCount, sc.scenario_id))
  await c.env.DB.batch(stmts)
  const users = new Map(model.users.map(u => [u.id, u.userName]))
  return {
    impact,
    actions: acts.map((a, i) => ({ ...a, result: { ...impact.actions[i], affectedUsers: impact.actions[i].affectedUserIds.length, disruptedUsers: impact.actions[i].disruptedUserIds.map(id => users.get(id) ?? String(id)) } }))
  }
}

function validateAction(b: any): SimActionInput {
  if (!ACTION_TYPES.includes(b.actionType)) throw new HTTPException(400, { message: `actionType must be one of ${ACTION_TYPES.join(', ')}` })
  const p = b.params ?? {}
  switch (b.actionType as ActionType) {
    case 'REMOVE_AUTH_FROM_ROLE': if (!p.roleName || !(Array.isArray(p.rows) || Array.isArray(p.rowIds))) throw new HTTPException(400, { message: 'params.roleName and params.rows[] required' }); break
    case 'REASSIGN_USER_COHORT': if (!p.fromRole || !Array.isArray(p.userIds)) throw new HTTPException(400, { message: 'params.fromRole, params.toRole and params.userIds[] required' }); break
    case 'LOCK_DORMANT_USER': if (!Array.isArray(p.userIds) || !p.userIds.length) throw new HTTPException(400, { message: 'params.userIds[] required' }); break
    case 'ISOLATE_TECHNICAL_USER': if (!p.interfaceId) throw new HTTPException(400, { message: 'params.interfaceId required' }); break
    case 'BATCH_CHATTY_INTERFACE': if (!p.interfaceId || p.compressionPct == null) throw new HTTPException(400, { message: 'params.interfaceId and params.compressionPct required' }); break
  }
  return { actionType: b.actionType, params: p, enabled: b.enabled !== false, title: b.title ?? defaultTitle(b.actionType, p), explanation: b.explanation ?? null, confidence: b.confidence ?? null }
}
function defaultTitle(t: ActionType, p: any): string {
  switch (t) {
    case 'REMOVE_AUTH_FROM_ROLE': return `Remove ${(p.rows ?? p.rowIds).length} auth row(s) from ${p.roleName}`
    case 'REASSIGN_USER_COHORT': return `Reassign ${p.userIds.length} user(s) ${p.fromRole} → ${p.toRole || '(remove)'}`
    case 'LOCK_DORMANT_USER': return `Lock ${p.userIds.length} dormant account(s)`
    case 'ISOLATE_TECHNICAL_USER': return p.newOrigin ? `Reclassify interface #${p.interfaceId} as ${p.newOrigin}` : `Isolate shared technical user #${p.interfaceId}`
    case 'BATCH_CHATTY_INTERFACE': return `Batch interface #${p.interfaceId} (${p.compressionPct}% compression)`
  }
}
async function insertActions(db: D1Database, scenarioId: number, acts: SimActionInput[], startSeq = 1) {
  if (!acts.length) return
  await db.batch(acts.map((a, i) => db.prepare('INSERT INTO simulation_actions (scenario_id, seq, action_type, title, params_json, is_enabled, explanation, confidence_score) VALUES (?,?,?,?,?,?,?,?)')
    .bind(scenarioId, startSeq + i, a.actionType, a.title ?? defaultTitle(a.actionType, a.params), JSON.stringify(a.params), a.enabled === false ? 0 : 1, a.explanation ?? null, a.confidence ?? null)))
}

// ---------------------------------------------------------------------------
// Workbench data (powers the Manual Simulator UI)
// ---------------------------------------------------------------------------
s.get('/workbench/:snapshotId', async c => {
  const snap = await readySnapshot(c, Number(c.req.param('snapshotId')))
  const model = await loadModel(c.env.DB, snap.snapshot_id)
  const lm = new LicenseModel(model)
  const proposals = lm.trimProposals(model.roleRows)
  const members = new Map<string, number>()
  for (const u of model.users) for (const r of new Set([...u.roles, ...lm.expandRoles(u.roles)])) members.set(r, (members.get(r) ?? 0) + 1)
  const roles = [...model.roles.values()].map(r => ({
    roleName: r.roleName, description: r.description, module: r.module, isComposite: r.isComposite, children: r.children, tier: r.tier, members: members.get(r.roleName) ?? 0,
    promotingRows: r.isComposite ? [] : (model.roleRows.get(r.roleName) ?? []).filter(x => x.promoting).map(x => {
      const p = proposals.find(pp => pp.rowId === x.id)
      return { rowId: x.id, authObject: x.authObject, authField: x.authField, valLow: x.valLow, valHigh: x.valHigh, tier: x.tier, unused: !!p, suggestedKeep: p?.replaceValues ?? null }
    })
  })).sort((a, b) => a.module.localeCompare(b.module) || a.roleName.localeCompare(b.roleName))
  // cohorts: users grouped by (role that drives the ceiling, active tier) where active < assigned
  const cohorts = new Map<string, { fromRole: string; activeTier: string; userIds: number[] }>()
  for (const u of model.users) {
    if (u.dormant || u.cohort === 'RIGHT_SIZED') continue
    const driver = u.roles.find(r => model.roles.get(r)?.tier === u.assignedTier && !r.includes('ESS'))
    if (!driver) continue
    const k = driver + '|' + u.activeTier
    const g = cohorts.get(k) ?? { fromRole: driver, activeTier: u.activeTier, userIds: [] }
    g.userIds.push(u.id); cohorts.set(k, g)
  }
  const dormant = model.users.filter(u => u.dormant).map(u => ({ id: u.id, userName: u.userName, fullName: u.fullName, department: u.department, lastLogon: u.lastLogon, assignedTier: u.assignedTier, assignedWeight: u.assignedWeight, sids: u.sids }))
    .sort((a, b) => (a.lastLogon ?? '').localeCompare(b.lastLogon ?? ''))
  const interfaces = model.interfaces.map(i => {
    const rows = model.daAgg.filter(r => r.interfaceId === i.id)
    const billable = rows.filter(r => !r.excludedReason)
    const docs = billable.reduce((x, r) => x + r.docs, 0), days = billable.reduce((x, r) => x + r.days, 0)
    return { ...i, netUnits: round(rows.reduce((x, r) => x + r.weightedUnits, 0), 2), grossUnits: round(rows.reduce((x, r) => x + r.grossUnits, 0), 2), billableDocs: docs, docsPerDay: days ? round(docs / days, 1) : 0, maxCompressionPct: docs ? Math.floor((1 - days / docs) * 100) : 0 }
  })
  return c.json({
    roles, dormant, interfaces,
    cohorts: [...cohorts.values()].filter(g => g.userIds.length > 0).map(g => ({ ...g, label: `${g.fromRole} · ${TIER_LABEL[g.activeTier as keyof typeof TIER_LABEL]}-only usage`, users: g.userIds.length, module: model.roles.get(g.fromRole)?.module }))
      .sort((a, b) => b.users - a.users)
  })
})

/** Stateless what-if: evaluate an action list without persisting (live preview). */
s.post('/preview/:snapshotId', async c => {
  const snap = await readySnapshot(c, Number(c.req.param('snapshotId')))
  const b = await c.req.json<{ actions: any[] }>()
  const acts = (b.actions ?? []).map(validateAction)
  const lm = new LicenseModel(await loadModel(c.env.DB, snap.snapshot_id))
  return c.json(simulate(lm, acts).impact)
})

// ---------------------------------------------------------------------------
// Scenario CRUD
// ---------------------------------------------------------------------------
s.get('/scenarios', async c => {
  const p = c.get('principal')
  const snapshotId = c.req.query('snapshotId')
  const rows = snapshotId
    ? await all(c.env.DB, `SELECT sc.*, (SELECT COUNT(*) FROM simulation_actions a WHERE a.scenario_id = sc.scenario_id) action_count FROM simulation_scenarios sc WHERE tenant_id = ? AND snapshot_id = ? ORDER BY scenario_id DESC`, p.tid, Number(snapshotId))
    : await all(c.env.DB, `SELECT sc.*, (SELECT COUNT(*) FROM simulation_actions a WHERE a.scenario_id = sc.scenario_id) action_count FROM simulation_scenarios sc WHERE tenant_id = ? ORDER BY scenario_id DESC`, p.tid)
  return c.json(rows)
})

s.post('/scenarios', async c => {
  const p = c.get('principal')
  const b = await c.req.json<{ snapshotId: number; scenarioName?: string }>()
  await readySnapshot(c, Number(b.snapshotId))
  const sc = await c.env.DB.prepare(`INSERT INTO simulation_scenarios (tenant_id, snapshot_id, scenario_name, simulation_mode) VALUES (?,?,?, 'MANUAL') RETURNING *`)
    .bind(p.tid, Number(b.snapshotId), b.scenarioName || `Manual Sandbox ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`).first<any>()
  const r = await recompute(c, sc)
  return c.json({ scenario: await scenarioOf(c, sc.scenario_id), ...r }, 201)
})

s.get('/scenarios/:id', async c => {
  const sc = await scenarioOf(c, Number(c.req.param('id')))
  const r = await recompute(c, sc)
  return c.json({ scenario: await scenarioOf(c, sc.scenario_id), ...r })
})

s.patch('/scenarios/:id', async c => {
  const sc = await scenarioOf(c, Number(c.req.param('id')))
  const b = await c.req.json<{ scenarioName?: string }>()
  if (b.scenarioName) await run(c.env.DB, 'UPDATE simulation_scenarios SET scenario_name = ? WHERE scenario_id = ?', b.scenarioName, sc.scenario_id)
  return c.json(await scenarioOf(c, sc.scenario_id))
})

s.delete('/scenarios/:id', async c => {
  const sc = await scenarioOf(c, Number(c.req.param('id')))
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM simulation_actions WHERE scenario_id = ?').bind(sc.scenario_id),
    c.env.DB.prepare('DELETE FROM simulation_scenarios WHERE scenario_id = ?').bind(sc.scenario_id)
  ])
  return c.json({ deleted: sc.scenario_id })
})

// ---------------------------------------------------------------------------
// Manual Simulator — granular actions
// ---------------------------------------------------------------------------
s.post('/scenarios/:id/actions', async c => {
  const sc = await scenarioOf(c, Number(c.req.param('id')))
  const b = await c.req.json<any>()
  const list = Array.isArray(b) ? b : [b]
  const acts = list.map(validateAction)
  const mx = await first<{ m: number }>(c.env.DB, 'SELECT COALESCE(MAX(seq), 0) m FROM simulation_actions WHERE scenario_id = ?', sc.scenario_id)
  await insertActions(c.env.DB, sc.scenario_id, acts, (mx?.m ?? 0) + 1)
  return c.json({ scenario: await scenarioOf(c, sc.scenario_id), ...(await recompute(c, sc)) }, 201)
})

s.patch('/scenarios/:id/actions/:actionId', async c => {
  const sc = await scenarioOf(c, Number(c.req.param('id')))
  const aid = Number(c.req.param('actionId'))
  const b = await c.req.json<{ enabled?: boolean; params?: any; title?: string }>()
  const a = await first<any>(c.env.DB, 'SELECT * FROM simulation_actions WHERE action_id = ? AND scenario_id = ?', aid, sc.scenario_id)
  if (!a) throw new HTTPException(404, { message: 'Action not found' })
  if (b.params) validateAction({ actionType: a.action_type, params: b.params })
  await run(c.env.DB, 'UPDATE simulation_actions SET is_enabled = ?, params_json = ?, title = ? WHERE action_id = ?',
    b.enabled === undefined ? a.is_enabled : (b.enabled ? 1 : 0), b.params ? JSON.stringify(b.params) : a.params_json, b.title ?? (b.params ? defaultTitle(a.action_type, b.params) : a.title), aid)
  return c.json({ scenario: await scenarioOf(c, sc.scenario_id), ...(await recompute(c, sc)) })
})

s.delete('/scenarios/:id/actions/:actionId', async c => {
  const sc = await scenarioOf(c, Number(c.req.param('id')))
  await run(c.env.DB, 'DELETE FROM simulation_actions WHERE action_id = ? AND scenario_id = ?', Number(c.req.param('actionId')), sc.scenario_id)
  return c.json({ scenario: await scenarioOf(c, sc.scenario_id), ...(await recompute(c, sc)) })
})

// ---------------------------------------------------------------------------
// AI Simulator
// ---------------------------------------------------------------------------
s.post('/ai/run', async c => {
  const p = c.get('principal')
  const b = await c.req.json<{ snapshotId: number; profile: StrategyProfile; targetFueReduction?: number | null; scenarioName?: string }>()
  if (!PROFILES.includes(b.profile)) throw new HTTPException(400, { message: `profile must be one of ${PROFILES.join(', ')}` })
  const snap = await readySnapshot(c, Number(b.snapshotId))
  const lm = new LicenseModel(await loadModel(c.env.DB, snap.snapshot_id))
  const target = b.targetFueReduction && b.targetFueReduction > 0 ? Number(b.targetFueReduction) : null
  const plan = runAiOptimizer(lm, b.profile, target, snap.extraction_date)
  const sc = await c.env.DB.prepare(`INSERT INTO simulation_scenarios (tenant_id, snapshot_id, scenario_name, simulation_mode, ai_strategy_profile, target_fue_reduction, summary) VALUES (?,?,?, 'AI_AUTO', ?, ?, ?) RETURNING *`)
    .bind(p.tid, snap.snapshot_id, b.scenarioName || `AI ${b.profile} plan${target ? ` (target ${target} FUE)` : ''}`, b.profile, target, plan.summary).first<any>()
  await insertActions(c.env.DB, sc.scenario_id, plan.actions)
  const r = await recompute(c, sc)
  return c.json({ scenario: await scenarioOf(c, sc.scenario_id), summary: plan.summary, candidatesConsidered: plan.candidatesConsidered, ...r }, 201)
})

/** "Clone AI Plan to Manual Sandbox" — copies all actions into a new editable MANUAL scenario. */
s.post('/scenarios/:id/clone', async c => {
  const p = c.get('principal')
  const src = await scenarioOf(c, Number(c.req.param('id')))
  const b = await c.req.json<{ scenarioName?: string }>().catch(() => ({} as any))
  const acts = await actionsOf(c.env.DB, src.scenario_id)
  const sc = await c.env.DB.prepare(`INSERT INTO simulation_scenarios (tenant_id, snapshot_id, scenario_name, simulation_mode, cloned_from_id, summary) VALUES (?,?,?, 'MANUAL', ?, ?) RETURNING *`)
    .bind(p.tid, src.snapshot_id, b?.scenarioName || `Manual fine-tune of "${src.scenario_name}"`, src.scenario_id, src.summary ? `Cloned from ${src.scenario_name}: ${src.summary}` : null).first<any>()
  await insertActions(c.env.DB, sc.scenario_id, acts)
  return c.json({ scenario: await scenarioOf(c, sc.scenario_id), ...(await recompute(c, sc)) }, 201)
})

// ---------------------------------------------------------------------------
// Scenario comparison — Baseline vs Manual vs AI
// ---------------------------------------------------------------------------
s.get('/compare', async c => {
  const ids = (c.req.query('ids') ?? '').split(',').map(Number).filter(Boolean).slice(0, 4)
  if (!ids.length) throw new HTTPException(400, { message: 'ids query parameter required (comma separated scenario ids)' })
  const scs = await Promise.all(ids.map(id => scenarioOf(c, id)))
  const snapshotId = scs[0].snapshot_id
  if (scs.some(x => x.snapshot_id !== snapshotId)) throw new HTTPException(400, { message: 'All scenarios must belong to the same snapshot' })
  const snap = await readySnapshot(c, snapshotId)
  const model = await loadModel(c.env.DB, snapshotId)
  const lm = new LicenseModel(model)
  const results = await Promise.all(scs.map(async sc => {
    const acts = await actionsOf(c.env.DB, sc.scenario_id)
    const { impact } = simulate(lm, acts)
    const byType: Record<string, { count: number; fue: number; da: number }> = {}
    acts.forEach((a, i) => {
      if (a.enabled === false) return
      const t = byType[a.actionType] ?? { count: 0, fue: 0, da: 0 }
      t.count++; t.fue = round(t.fue + impact.actions[i].fueSaved, 3); t.da = round(t.da + impact.actions[i].daUnitsSaved, 2)
      byType[a.actionType] = t
    })
    return { scenarioId: sc.scenario_id, name: sc.scenario_name, mode: sc.simulation_mode, profile: sc.ai_strategy_profile, actionCount: acts.filter(a => a.enabled !== false).length,
      simulatedFue: impact.simulatedFue, fueSaved: impact.fueSaved, simulatedDa: impact.simulatedDa, daSaved: impact.daSaved, disruptionRiskCount: impact.disruptionRiskCount,
      tiers: impact.tierSimulated, daByType: impact.daByTypeSimulated, byActionType: byType }
  }))
  const base = simulate(lm, [])
  return c.json({
    snapshot: { id: snapshotId, name: snap.snapshot_name, contractedFue: snap.contracted_fue, contractedDigitalDocs: snap.contracted_digital_docs },
    baseline: { name: 'Baseline', simulatedFue: base.impact.baselineFue, activeFue: base.impact.baselineActiveFue, simulatedDa: base.impact.baselineDa, tiers: base.impact.tierBaseline, daByType: base.impact.daByTypeBaseline },
    scenarios: results
  })
})

// ---------------------------------------------------------------------------
// PFCG / SU10 remediation runbook export (Markdown or CSV)
// ---------------------------------------------------------------------------
s.get('/scenarios/:id/runbook', async c => {
  const sc = await scenarioOf(c, Number(c.req.param('id')))
  const format = c.req.query('format') === 'csv' ? 'csv' : 'md'
  const model = await loadModel(c.env.DB, sc.snapshot_id)
  const lm = new LicenseModel(model)
  const acts = (await actionsOf(c.env.DB, sc.scenario_id)).filter(a => a.enabled !== false)
  const { impact } = simulate(lm, acts)
  const users = new Map(model.users.map(u => [u.id, u]))
  const ifaces = new Map(model.interfaces.map(i => [i.id, i]))
  const allRows = new Map<number, any>()
  for (const rr of model.roleRows.values()) for (const r of rr) allRows.set(r.id, r)
  const csv: string[][] = [['Step', 'Transaction', 'Action', 'Object', 'Detail', 'FUE Saved', 'DA Units Saved', 'Zero-Disruption', 'Notes']]
  const md: string[] = []
  md.push(`# SAP License Remediation Runbook — ${sc.scenario_name}`, '')
  md.push(`- **Mode:** ${sc.simulation_mode}${sc.ai_strategy_profile ? ` (${sc.ai_strategy_profile})` : ''}`)
  md.push(`- **Baseline FUE:** ${impact.baselineFue} → **Simulated FUE:** ${impact.simulatedFue} (**−${impact.fueSaved} FUE**)`)
  md.push(`- **Digital Access units:** ${impact.baselineDa} → ${impact.simulatedDa} (**−${impact.daSaved}**)`)
  md.push(`- **Disruption risk count:** ${impact.disruptionRiskCount}`, `- **Generated:** ${new Date().toISOString()}`, '')
  md.push('> Execute in DEV → QAS → PRD via transport. Re-run the snapshot extraction after go-live to verify realised savings.', '')
  acts.forEach((a, i) => {
    const r = impact.actions[i]
    const step = i + 1
    const p = a.params
    md.push(`## Step ${step}: ${a.title ?? a.actionType}`, '')
    if (a.explanation) md.push(`_${a.explanation}_`, '')
    md.push(`- Savings: **${r.fueSaved} FUE**, **${r.daUnitsSaved} DA units** · Zero-Disruption: **${r.zeroDisruptionVerified ? 'PASSED' : 'FAILED'}** — ${r.disruptionNotes}`, '')
    switch (a.actionType) {
      case 'REMOVE_AUTH_FROM_ROLE': {
        md.push(`**PFCG** → role \`${p.roleName}\` → *Change Authorization Data* (expert mode "Read old status and merge with new data"):`, '')
        md.push('| Object | Field | Current value | New value |', '|---|---|---|---|')
        for (const row of p.rows ?? (p.rowIds ?? []).map((id: number) => ({ rowId: id, keepValues: [] }))) {
          const orig = allRows.get(row.rowId) ?? row
          const cur = `${orig.valLow ?? orig.val_low ?? ''}${(orig.valHigh ?? '') ? '–' + orig.valHigh : ''}`
          const nv = row.keepValues?.length ? row.keepValues.join(', ') : '(deactivate field value)'
          md.push(`| ${orig.authObject} | ${orig.authField} | ${cur} | ${nv} |`)
          csv.push([String(step), 'PFCG', 'REMOVE_AUTH_FROM_ROLE', p.roleName, `${orig.authObject}-${orig.authField} ${cur} -> ${nv}`, String(r.fueSaved), String(r.daUnitsSaved), r.zeroDisruptionVerified ? 'PASSED' : 'FAILED', r.disruptionNotes])
        }
        md.push('', 'Generate profile, transport role, then run **PFUD** (user master comparison).', '')
        break
      }
      case 'REASSIGN_USER_COHORT': {
        const names = (p.userIds as number[]).map(id => users.get(id)?.userName ?? String(id))
        md.push(`**SU10** (mass maintenance) → Roles tab: remove \`${p.fromRole}\`${p.toRole ? `, add \`${p.toRole}\`` : ''} for ${names.length} users:`, '', '```', names.join('\n'), '```', '')
        for (const n of names) csv.push([String(step), 'SU10', 'REASSIGN_USER_COHORT', n, `${p.fromRole} -> ${p.toRole || '(remove)'}`, String(round(r.fueSaved / Math.max(1, names.length), 4)), '0', r.zeroDisruptionVerified ? 'PASSED' : 'FAILED', ''])
        break
      }
      case 'LOCK_DORMANT_USER': {
        const names = (p.userIds as number[]).map(id => users.get(id)?.userName ?? String(id))
        md.push(`**SU10** → select users → *Lock* (UFLAG 64) and set *Valid through* (GLTGB) = today. Accounts (${names.length}):`, '', '```', names.join('\n'), '```', '')
        for (const n of names) { const u = model.users.find(x => x.userName === n); csv.push([String(step), 'SU10', 'LOCK_DORMANT_USER', n, `Last logon ${u?.lastLogon ?? 'never'}; tier ${u?.assignedTier}`, String(u?.assignedWeight ?? 0), '0', r.zeroDisruptionVerified ? 'PASSED' : 'FAILED', '']) }
        break
      }
      case 'ISOLATE_TECHNICAL_USER': {
        const i = ifaces.get(p.interfaceId)
        md.push(p.newOrigin
          ? `**SU01** → user \`${i?.userName}\`: update interface registry origin to **${p.newOrigin}**; attach SAP Passport evidence (SM59 / ST05 traces) for audit.`
          : `**SU01** → create dedicated communication users per origin system (e.g. \`${i?.userName}_ARIBA\`, \`${i?.userName}_3P\`), **SM59** → repoint RFC destinations, ensure SAP Passport (DSR) headers are forwarded by licensed SAP apps, then lock \`${i?.userName}\`.`, '')
        csv.push([String(step), p.newOrigin ? 'SU01' : 'SU01/SM59', 'ISOLATE_TECHNICAL_USER', i?.userName ?? '', p.newOrigin ? `Reclassify ${i?.origin} -> ${p.newOrigin}` : `Split shared user (${i?.passportTrafficPct}% passport traffic)`, '0', String(r.daUnitsSaved), r.zeroDisruptionVerified ? 'PASSED' : 'FAILED', r.disruptionNotes])
        break
      }
      case 'BATCH_CHATTY_INTERFACE': {
        const i = ifaces.get(p.interfaceId)
        md.push(`**Integration change** for ${i?.partnerSystem} (\`${i?.userName}\`): switch from per-transaction posting to periodic collective documents (target compression ${p.compressionPct}%). Adjust middleware iFlow / IDoc packet size (WE20 → "Collect IDocs") and schedule **RBDAPP01** batch posting.`, '')
        csv.push([String(step), 'WE20/RBDAPP01', 'BATCH_CHATTY_INTERFACE', i?.userName ?? '', `${p.compressionPct}% compression`, '0', String(r.daUnitsSaved), r.zeroDisruptionVerified ? 'PASSED' : 'FAILED', r.disruptionNotes])
        break
      }
    }
  })
  const fname = `runbook_${sc.scenario_name.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 60)}`
  if (format === 'csv') {
    const body = csv.map(r => r.map(v => /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v).join(',')).join('\n')
    return new Response(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${fname}.csv"` } })
  }
  return new Response(md.join('\n'), { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="${fname}.md"` } })
})

export { rowsTier }
export default s
