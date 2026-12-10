// ============================================================================
// Engine E (part 2) — AI Optimization Simulator
// Deterministic, explainable solver over the snapshot's real usage footprint
// (USOBT_C/TSTCA check surfaces × SUSG/ST03N executions) and Digital Access logs.
// Every generated action is replayed through the simulation kernel so savings are
// exact and every action carries a Zero-Disruption verdict.
// ============================================================================
import { LicenseModel, TrimProposal, round, rowsTier, buildRowIdx, isAuthorized } from './engine'
import { SimulationState, simulate } from './simulate'
import { SimActionInput, StrategyProfile, TIER_LABEL, TIER_PRIORITY, Tier, SimImpact } from './types'

export interface AiPlan { profile: StrategyProfile; targetFue: number | null; actions: SimActionInput[]; impact: SimImpact; summary: string; candidatesConsidered: number }

const PROFILE_RULES: Record<StrategyProfile, {
  dormantMinDays: number; trimMinActiveMembers: number; allowReassign: boolean; allowRoleRemoval: boolean
  reassignMinCohort: number; isolateMixed: boolean; batchShare: number; minConfidence: number
}> = {
  CONSERVATIVE: { dormantMinDays: 180, trimMinActiveMembers: 5, allowReassign: false, allowRoleRemoval: false, reassignMinCohort: 99999, isolateMixed: false, batchShare: 0, minConfidence: 0.9 },
  BALANCED: { dormantMinDays: 90, trimMinActiveMembers: 2, allowReassign: true, allowRoleRemoval: false, reassignMinCohort: 3, isolateMixed: true, batchShare: 0.5, minConfidence: 0.75 },
  AGGRESSIVE: { dormantMinDays: 0, trimMinActiveMembers: 0, allowReassign: true, allowRoleRemoval: true, reassignMinCohort: 1, isolateMixed: true, batchShare: 0.9, minConfidence: 0.5 },
}

function daysBetween(a: string | null, b: string): number {
  if (!a) return 99999
  return Math.floor((Date.parse(b) - Date.parse(a)) / 86400000)
}

export function runAiOptimizer(m: LicenseModel, profile: StrategyProfile, targetFue: number | null, asOf: string): AiPlan {
  const R = PROFILE_RULES[profile]
  const candidates: (SimActionInput & { estSaving: number; group: number })[] = []

  // ---- 1. Dormant accounts ------------------------------------------------------------
  const dormant = m.snap.users.filter(u => u.dormant && daysBetween(u.lastLogon, asOf) >= R.dormantMinDays && u.assignedWeight > 0)
  if (dormant.length) {
    const fue = dormant.reduce((s, u) => s + u.assignedWeight, 0)
    candidates.push({
      actionType: 'LOCK_DORMANT_USER', group: 1, estSaving: fue,
      title: `Lock ${dormant.length} dormant dialog accounts`,
      params: { userIds: dormant.map(u => u.id) },
      confidence: 0.97,
      explanation: `${dormant.length} consolidated users recorded zero dialog executions in SUSG/ST03N across all SIDs during the 12-month window${R.dormantMinDays ? ` and have not logged on for ≥ ${R.dormantMinDays} days` : ''}. Locking them (SU10: UFLAG=64 + GLTGB end-date) releases ${round(fue, 2)} assigned FUE with no operational impact.`
    })
  }

  // ---- 2. Usage-proven authorization trims (per single role) --------------------------
  const st0 = new SimulationState(m)
  const proposals = m.trimProposals(m.snap.roleRows)
  const byRole = new Map<string, TrimProposal[]>()
  for (const p of proposals) { const a = byRole.get(p.roleName) ?? []; a.push(p); byRole.set(p.roleName, a) }
  for (const [role, ps] of byRole) {
    const members = st0.membersOfSingleRole(role)
    const activeMembers = members.filter(u => u.executionCount > 0).length
    if (activeMembers < R.trimMinActiveMembers) continue
    const conf = Math.min(0.98, 0.7 + Math.min(activeMembers, 30) / 100 + (ps.every(p => p.replaceValues.includes('03') || p.kind === 'REMOVE') ? 0.05 : 0))
    if (conf < R.minConfidence) continue
    const before = rowsTier(m.snap.roleRows.get(role) ?? [])
    const desc = ps.slice(0, 4).map(p => `${p.authObject}-${p.authField} ${p.valLow}${p.valHigh ? '–' + p.valHigh : ''} → ${p.replaceValues.length ? p.replaceValues.join(',') : 'removed'}`).join('; ')
    candidates.push({
      actionType: 'REMOVE_AUTH_FROM_ROLE', group: 2, estSaving: 0,
      title: `Trim ${ps.length} unused promoting auth${ps.length > 1 ? 's' : ''} in ${role}`,
      params: { roleName: role, rows: ps.map(p => ({ rowId: p.rowId, keepValues: p.replaceValues, authObject: p.authObject, authField: p.authField, valLow: p.valLow, valHigh: p.valHigh })) },
      confidence: round(conf, 2),
      explanation: `None of the ${members.length} holders of ${role} (${activeMembers} active) executed a T-Code/OData service/RFC whose USOBT_C check surface needs these ${TIER_LABEL[before]}-tier values in 12 months. Narrowing to the proven values (${desc}${ps.length > 4 ? '; …' : ''}) keeps ACTVT 03 display intact.`
    })
  }

  // ---- 3. Cohort reassignments to lower-FUE roles (evaluated on the trimmed landscape) --
  if (R.allowReassign) {
    const trimmed = m.applyTrims(m.snap.roleRows, proposals)
    const roleTier = new Map<string, Tier>()
    for (const r of m.snap.roles.keys()) roleTier.set(r, rowsTier(m.effectiveRows([r], trimmed)))
    const roleList = [...m.snap.roles.values()]
    const groups = new Map<string, { from: string; to: string; users: number[]; saving: number }>()
    for (const u of m.snap.users) {
      if (u.dormant || u.roles.length === 0) continue
      const curRows = m.effectiveRows(u.roles, trimmed)
      const curTier = rowsTier(curRows)
      if (TIER_PRIORITY[curTier] <= TIER_PRIORITY[u.activeTier]) continue
      const idx0 = buildRowIdx(curRows)
      const needed = u.exec.filter(e => e.count > 0 && isAuthorized(idx0, m.entryReq(e.entry, e.entryType)))
      let best: { from: string; to: string; tier: Tier } | null = null
      for (const from of u.roles) {
        if (roleTier.get(from) !== curTier) continue
        const fromModule = m.snap.roles.get(from)?.module
        const options = roleList.filter(r => r.module === fromModule && r.roleName !== from && !u.roles.includes(r.roleName) && TIER_PRIORITY[roleTier.get(r.roleName) ?? 'NONE'] < TIER_PRIORITY[curTier]).map(r => r.roleName)
        if (R.allowRoleRemoval) options.push('')
        for (const to of options) {
          const nr = u.roles.filter(r => r !== from).concat(to ? [to] : [])
          const rows = m.effectiveRows(nr, trimmed)
          const t = rowsTier(rows)
          if (TIER_PRIORITY[t] >= TIER_PRIORITY[curTier]) continue
          const idx = buildRowIdx(rows)
          if (!needed.every(e => isAuthorized(idx, m.entryReq(e.entry, e.entryType)))) continue
          if (!best || TIER_PRIORITY[t] < TIER_PRIORITY[best.tier] || (TIER_PRIORITY[t] === TIER_PRIORITY[best.tier] && best.to === '' && to !== '')) best = { from, to, tier: t }
        }
      }
      if (best) {
        const k = best.from + '>' + best.to
        const g = groups.get(k) ?? { from: best.from, to: best.to, users: [], saving: 0 }
        g.users.push(u.id)
        groups.set(k, g)
      }
    }
    for (const g of groups.values()) {
      if (g.users.length < R.reassignMinCohort) continue
      const conf = Math.min(0.95, 0.65 + Math.min(g.users.length, 25) / 100)
      if (conf < R.minConfidence) continue
      candidates.push({
        actionType: 'REASSIGN_USER_COHORT', group: 3, estSaving: 0,
        title: g.to ? `Move ${g.users.length} users ${g.from} → ${g.to}` : `Remove unused role ${g.from} from ${g.users.length} users`,
        params: { fromRole: g.from, toRole: g.to, userIds: g.users },
        confidence: round(conf, 2),
        explanation: g.to
          ? `${g.users.length} users hold ${g.from} but their entire 12-month execution footprint is covered by ${g.to} (${TIER_LABEL[roleTier.get(g.to) ?? 'NONE']} tier). Replacing the role lowers each user's cross-role FUE ceiling while every executed T-Code remains authorized.`
          : `${g.users.length} users never exercised anything exclusive to ${g.from}; their other roles cover all executions. Removing the assignment lowers their FUE ceiling.`
      })
    }
  }

  // ---- 4. Digital Access: isolate MIXED shared technical users --------------------------
  if (R.isolateMixed) {
    for (const i of m.snap.interfaces) {
      if (i.origin !== 'MIXED' || !i.hasSapPassport) continue
      candidates.push({
        actionType: 'ISOLATE_TECHNICAL_USER', group: 4, estSaving: 0,
        title: `Isolate shared technical user ${i.userName}`,
        params: { interfaceId: i.id },
        confidence: 0.86,
        explanation: `${i.userName} is shared by ${i.partnerSystem}. ${i.passportTrafficPct}% of its document creations carry SAP Passport headers from licensed SAP applications, but SAP cannot attribute shared-user traffic. Splitting into dedicated per-origin communication users makes that traffic exempt.`
      })
    }
  }

  // ---- 5. Digital Access: batch chatty 3rd-party interfaces -----------------------------
  if (R.batchShare > 0) {
    const agg = st0.daAgg()
    for (const i of m.snap.interfaces) {
      if (i.origin !== 'NON_SAP_3RD_PARTY' && i.origin !== 'UNATTENDED_RPA') continue
      const rows = agg.filter(r => r.interfaceId === i.id && !r.structural && !r.reason)
      const docs = rows.reduce((s, r) => s + r.docs, 0), days = rows.reduce((s, r) => s + r.days, 0)
      if (docs < 500 || days === 0 || docs / days < 4) continue
      const feasible = 1 - days / docs
      const pct = Math.floor(feasible * R.batchShare * 100)
      if (pct < 10) continue
      candidates.push({
        actionType: 'BATCH_CHATTY_INTERFACE', group: 5, estSaving: 0,
        title: `Batch ${i.partnerSystem} postings (${pct}% compression)`,
        params: { interfaceId: i.id, compressionPct: pct },
        confidence: profile === 'AGGRESSIVE' ? 0.62 : 0.8,
        explanation: `${i.partnerSystem} (${i.userName}) creates ${round(docs / days, 1)} documents per active day. Consolidating into periodic collective documents (e.g. daily summary orders / collective invoices) can compress up to ${Math.round(feasible * 100)}%; this plan applies ${pct}%.`
      })
    }
  }

  // ---- 6. Exact savings via simulation replay, then target-driven selection -----------
  const ordered = candidates.sort((a, b) => a.group - b.group)
  const full = simulate(m, ordered)
  ordered.forEach((c, i) => { c.estSaving = full.impact.actions[i].fueSaved; (c as any).daSaving = full.impact.actions[i].daUnitsSaved })
  let selected = ordered.filter((_, i) => full.impact.actions[i].zeroDisruptionVerified && (ordered[i].estSaving > 0.0001 || (ordered[i] as any).daSaving > 0.0001))
  if (targetFue && targetFue > 0) {
    const fueActs = [...selected].filter(a => a.estSaving > 0).sort((a, b) => (b.confidence! * 10 + b.estSaving / 50) - (a.confidence! * 10 + a.estSaving / 50))
    const keep = new Set<SimActionInput>()
    let acc = 0
    for (const a of fueActs) { if (acc >= targetFue) break; keep.add(a); acc += a.estSaving }
    selected = selected.filter(a => keep.has(a) || a.estSaving <= 0)
  }
  const finalActions: SimActionInput[] = selected.map((a, i) => ({
    actionType: a.actionType, params: a.params, title: a.title, explanation: a.explanation, confidence: a.confidence, priority: i + 1, enabled: true
  }))
  const final = simulate(m, finalActions)
  const reached = targetFue ? (final.impact.fueSaved >= targetFue ? ' — target reached' : ` — target of ${targetFue} FUE not fully reachable without disruption`) : ''
  return {
    profile, targetFue, actions: finalActions, impact: final.impact, candidatesConsidered: candidates.length,
    summary: `${profile} plan: ${finalActions.length} zero-disruption actions save ${final.impact.fueSaved} FUE (${round(final.impact.baselineFue ? final.impact.fueSaved / final.impact.baselineFue * 100 : 0, 1)}%) and ${final.impact.daSaved} Digital Access units${reached}.`
  }
}
