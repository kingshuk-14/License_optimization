// ============================================================================
// Engine E (part 1) — Simulation kernel shared by the Manual Simulator and AI Simulator.
// Applies an ordered list of actions to a sandbox copy of the snapshot, recomputes
// user-level cross-role FUE ceilings + Digital Access totals and runs the
// Zero-Disruption Check for every action.
// ============================================================================
import { LicenseModel, buildRowIdx, displayObjects, isAuthorized, round, rowsTier } from './engine'
import { originExclusion } from './da'
import {
  AuthRow, ConsolidatedUser, DA_DOC_TYPES, InterfaceUser, OriginCategory, SimActionInput, SimActionResult, SimImpact,
  TIER_PRIORITY, Tier, tierWeight, LICENSE_TIERS
} from './types'

interface DaAggPlus { interfaceId: number | null; docType: string; structural: boolean; reason: string | null; passport: boolean; docs: number; units: number; days: number }

export class SimulationState {
  roleRows: Map<string, AuthRow[]>
  userRoles: Map<number, string[]>
  locked = new Set<number>()
  originOverride = new Map<number, OriginCategory>()
  isolated = new Set<number>()
  batching = new Map<number, number>()  // interfaceId -> compression fraction 0..1
  userTier = new Map<number, Tier>()

  constructor(public m: LicenseModel) {
    this.roleRows = new Map(m.snap.roleRows)
    this.userRoles = new Map(m.snap.users.map(u => [u.id, [...u.roles]]))
    for (const u of m.snap.users) this.userTier.set(u.id, u.assignedTier)
  }

  /** single role -> users holding it (directly or via composite) */
  membersOfSingleRole(role: string): ConsolidatedUser[] {
    return this.m.snap.users.filter(u => !this.locked.has(u.id) && this.m.expandRoles(this.userRoles.get(u.id) ?? []).includes(role))
  }
  membersOfRole(role: string): ConsolidatedUser[] {
    return this.m.snap.users.filter(u => !this.locked.has(u.id) && ((this.userRoles.get(u.id) ?? []).includes(role) || this.m.expandRoles(this.userRoles.get(u.id) ?? []).includes(role)))
  }

  totalFue(): number {
    const w = this.m.snap.weights
    let t = 0
    for (const u of this.m.snap.users) if (!this.locked.has(u.id)) t += tierWeight(this.userTier.get(u.id) ?? 'NONE', w)
    return t
  }

  tierBreakdown(): Record<string, { users: number; fue: number }> {
    const w = this.m.snap.weights
    const out: Record<string, { users: number; fue: number }> = {}
    for (const t of LICENSE_TIERS) out[t] = { users: 0, fue: 0 }
    for (const u of this.m.snap.users) {
      if (this.locked.has(u.id)) continue
      const t = this.userTier.get(u.id) ?? 'NONE'
      if (t === 'NONE') continue
      out[t].users++; out[t].fue += tierWeight(t, w)
    }
    for (const t of LICENSE_TIERS) out[t].fue = round(out[t].fue, 3)
    return out
  }

  daAgg(): DaAggPlus[] {
    return this.m.snap.daAgg.map(r => ({
      interfaceId: r.interfaceId, docType: r.docType,
      structural: r.excludedReason === 'DOWNSTREAM_FOLLOW_ON' || r.excludedReason === 'NON_CREATE_OPERATION',
      reason: r.excludedReason, passport: r.passport, docs: r.docs, units: r.grossUnits, days: r.days
    }))
  }

  ifaceOrigin(i: InterfaceUser): OriginCategory {
    const o = this.originOverride.get(i.id) ?? i.origin
    if (o === 'MIXED' && this.isolated.has(i.id)) return 'NON_SAP_3RD_PARTY' // split: passport traffic attributable now
    return o
  }

  daByType(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const t of DA_DOC_TYPES) out[t] = 0
    const ifaces = new Map(this.m.snap.interfaces.map(i => [i.id, i]))
    for (const r of this.daAgg()) {
      if (r.structural) continue
      const iface = r.interfaceId != null ? ifaces.get(r.interfaceId) : undefined
      const reason = iface ? originExclusion(this.ifaceOrigin(iface), r.passport) : r.reason
      if (reason) continue
      const comp = iface ? (this.batching.get(iface.id) ?? 0) : 0
      out[r.docType] += r.units * (1 - comp)
    }
    for (const t of DA_DOC_TYPES) out[t] = round(out[t], 2)
    return out
  }

  totalDa(): number { return round(Object.values(this.daByType()).reduce((a, b) => a + b, 0), 2) }

  recomputeUsers(users: ConsolidatedUser[]) {
    for (const u of users) this.userTier.set(u.id, rowsTier(this.m.effectiveRows(this.userRoles.get(u.id) ?? [], this.roleRows)))
  }

  /** Captures the authorization footprint of users for the Zero-Disruption Check. */
  footprint(users: ConsolidatedUser[]): Map<number, { auth: Set<string>; display: Set<string> }> {
    const out = new Map<number, { auth: Set<string>; display: Set<string> }>()
    for (const u of users) {
      const idx = buildRowIdx(this.m.effectiveRows(this.userRoles.get(u.id) ?? [], this.roleRows))
      const auth = new Set<string>()
      for (const e of u.exec) if (e.count > 0 && isAuthorized(idx, this.m.entryReq(e.entry, e.entryType))) auth.add(e.entry)
      out.set(u.id, { auth, display: displayObjects(idx) })
    }
    return out
  }

  verify(users: ConsolidatedUser[], before: Map<number, { auth: Set<string>; display: Set<string> }>): { disrupted: number[]; notes: string[] } {
    const after = this.footprint(users)
    const disrupted: number[] = []
    const notes: string[] = []
    for (const u of users) {
      const b = before.get(u.id)!, a = after.get(u.id)!
      const lostT = [...b.auth].filter(x => !a.auth.has(x))
      const lostD = [...b.display].filter(x => !a.display.has(x))
      if (lostT.length || lostD.length) {
        disrupted.push(u.id)
        if (notes.length < 8) notes.push(`${u.userName}: ${lostT.length ? 'loses ' + lostT.slice(0, 4).join(', ') : ''}${lostT.length && lostD.length ? '; ' : ''}${lostD.length ? 'loses ACTVT 03 on ' + lostD.slice(0, 3).join(', ') : ''}`)
      }
    }
    return { disrupted, notes }
  }
}

function userById(m: LicenseModel) { return new Map(m.snap.users.map(u => [u.id, u])) }

/** Applies one action to the state; returns affected/disrupted users. */
export function applyAction(st: SimulationState, a: SimActionInput): { affected: number[]; disrupted: number[]; notes: string; verified: boolean } {
  const m = st.m
  const byId = userById(m)
  const p = a.params ?? {}
  switch (a.actionType) {
    case 'REMOVE_AUTH_FROM_ROLE': {
      const role: string = p.roleName
      const changes: { rowId: number; keepValues?: string[] }[] = p.rows ?? (p.rowIds ?? []).map((id: number) => ({ rowId: id, keepValues: p.keepDisplay ? ['03'] : [] }))
      const users = st.membersOfSingleRole(role)
      const before = st.footprint(users)
      const rows = st.roleRows.get(role) ?? []
      const next: AuthRow[] = []
      for (const r of rows) {
        const ch = changes.find(c => c.rowId === r.id)
        if (!ch) { next.push(r); continue }
        for (const v of ch.keepValues ?? []) next.push(m.makeRow(r, v, ''))
      }
      st.roleRows.set(role, next)
      st.recomputeUsers(users)
      const v = st.verify(users, before)
      return { affected: users.map(u => u.id), disrupted: v.disrupted, notes: v.notes.join(' • ') || 'All 12-month executed T-Codes and ACTVT 03 display access remain authorized.', verified: v.disrupted.length === 0 }
    }
    case 'REASSIGN_USER_COHORT': {
      const from: string = p.fromRole, to: string = p.toRole
      const ids: number[] = (p.userIds ?? []).filter((id: number) => !st.locked.has(id))
      const users = ids.map(id => byId.get(id)!).filter(Boolean)
      const before = st.footprint(users)
      for (const u of users) {
        const rs = (st.userRoles.get(u.id) ?? []).filter(r => r !== from)
        if (to && !rs.includes(to)) rs.push(to)
        st.userRoles.set(u.id, rs)
      }
      st.recomputeUsers(users)
      const v = st.verify(users, before)
      return { affected: ids, disrupted: v.disrupted, notes: v.notes.join(' • ') || `All ${users.length} users keep every executed T-Code after moving ${from} → ${to || '(removed)'}.`, verified: v.disrupted.length === 0 }
    }
    case 'LOCK_DORMANT_USER': {
      const ids: number[] = p.userIds ?? []
      const active = ids.filter(id => (byId.get(id)?.executionCount ?? 0) > 0)
      for (const id of ids) st.locked.add(id)
      return {
        affected: ids, disrupted: active,
        notes: active.length ? `${active.length} selected user(s) executed transactions in the last 12 months: ${active.slice(0, 5).map(i => byId.get(i)?.userName).join(', ')}` : `All ${ids.length} accounts have zero dialog executions in the 12-month window (SU10 lock + validity end-date).`,
        verified: active.length === 0
      }
    }
    case 'ISOLATE_TECHNICAL_USER': {
      const id: number = p.interfaceId
      const iface = m.snap.interfaces.find(i => i.id === id)
      if (!iface) return { affected: [], disrupted: [], notes: 'Unknown interface', verified: false }
      if (p.newOrigin && p.newOrigin !== iface.origin) st.originOverride.set(id, p.newOrigin)
      else st.isolated.add(id)
      const risky = p.newOrigin === 'INTERNAL_BATCH' || (p.newOrigin === 'LICENSED_SAP_APP' && !iface.hasSapPassport)
      return {
        affected: [], disrupted: [],
        notes: risky ? `Reclassifying ${iface.userName} as ${p.newOrigin} is not evidenced by SAP Passport headers — audit risk.` : `Split ${iface.userName} into dedicated per-origin communication users; SAP Passport traffic (${iface.passportTrafficPct}%) becomes attributable.`,
        verified: !risky
      }
    }
    case 'BATCH_CHATTY_INTERFACE': {
      const id: number = p.interfaceId
      const want = Math.max(0, Math.min(100, Number(p.compressionPct ?? 0))) / 100
      const agg = st.daAgg().filter(r => r.interfaceId === id && !r.structural)
      const docs = agg.reduce((s, r) => s + r.docs, 0), days = agg.reduce((s, r) => s + r.days, 0)
      const maxComp = docs > 0 ? Math.max(0, 1 - days / docs) : 0
      st.batching.set(id, Math.min(want, 1))
      const ok = want <= maxComp + 1e-9
      return {
        affected: [], disrupted: [],
        notes: ok ? `Compression ${Math.round(want * 100)}% ≤ feasible ${Math.round(maxComp * 100)}% (min. one consolidated document per active day & type).` : `Requested ${Math.round(want * 100)}% exceeds feasible ${Math.round(maxComp * 100)}% daily consolidation — business disruption risk.`,
        verified: ok
      }
    }
  }
}

export function simulate(m: LicenseModel, actions: SimActionInput[]): { impact: SimImpact; state: SimulationState } {
  const st = new SimulationState(m)
  const baselineFue = round(st.totalFue(), 3)
  const baselineDa = st.totalDa()
  const tierBaseline = st.tierBreakdown()
  const daByTypeBaseline = st.daByType()
  const results: SimActionResult[] = []
  const disruptedAll = new Set<number>()
  let prevFue = baselineFue, prevDa = baselineDa
  actions.forEach((a, index) => {
    if (a.enabled === false) {
      results.push({ index, actionType: a.actionType, fueSaved: 0, daUnitsSaved: 0, affectedUserIds: [], disruptedUserIds: [], zeroDisruptionVerified: true, disruptionNotes: 'Disabled' })
      return
    }
    const r = applyAction(st, a)
    const fue = round(st.totalFue(), 3), da = st.totalDa()
    for (const d of r.disrupted) disruptedAll.add(d)
    results.push({
      index, actionType: a.actionType, fueSaved: round(prevFue - fue, 3), daUnitsSaved: round(prevDa - da, 2),
      affectedUserIds: r.affected, disruptedUserIds: r.disrupted, zeroDisruptionVerified: r.verified && r.disrupted.length === 0, disruptionNotes: r.notes
    })
    prevFue = fue; prevDa = da
  })
  const simulatedFue = round(st.totalFue(), 3)
  const simulatedDa = st.totalDa()
  const baselineActiveFue = round(m.snap.users.reduce((s, u) => s + u.activeWeight, 0), 3)
  return {
    state: st,
    impact: {
      baselineFue, simulatedFue, fueSaved: round(baselineFue - simulatedFue, 3), baselineActiveFue,
      baselineDa, simulatedDa, daSaved: round(baselineDa - simulatedDa, 2),
      disruptionRiskCount: disruptedAll.size + results.filter(r => !r.zeroDisruptionVerified && r.disruptedUserIds.length === 0 && r.disruptionNotes !== 'Disabled').length,
      tierBaseline, tierSimulated: st.tierBreakdown(), daByTypeBaseline, daByTypeSimulated: st.daByType(), actions: results
    }
  }
}

export { TIER_PRIORITY }
