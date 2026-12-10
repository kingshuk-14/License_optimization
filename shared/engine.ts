// ============================================================================
// Engine B — Direct User FUE Engine (Assigned Ceiling vs. 12-Month Active Usage)
// + authorization evaluator used by the Zero-Disruption Check and simulators.
// ============================================================================
import {
  AuthCheck, AuthRow, Cohort, ConsolidatedUser, ExecEntry, Rule, SnapshotModel, Tier,
  TIER_PRIORITY, maxTier, tierWeight
} from './types'
import { VSet, contains, intersects, toSet } from './valueset'

const setCache = new WeakMap<AuthRow, VSet>()
export function rowSet(r: AuthRow): VSet {
  let s = setCache.get(r)
  if (!s) { s = toSet(r.valLow, r.valHigh); setCache.set(r, s) }
  return s
}

// ---------------------------------------------------------------------------
// Rule index — classifies AGR_1251 rows (wildcards & ranges) and concrete values
// ---------------------------------------------------------------------------
export class RuleIndex {
  private idx = new Map<string, { set: VSet; tier: Tier }[]>()
  constructor(rules: Rule[]) {
    for (const r of rules) {
      const k = key(r.authObject, r.authField)
      let arr = this.idx.get(k)
      if (!arr) { arr = []; this.idx.set(k, arr) }
      arr.push({ set: toSet(r.valLow, r.valHigh), tier: r.tier })
    }
  }
  /** Highest tier of any rule whose value set intersects the row's value set. */
  classify(obj: string, field: string, low: string, high: string): Tier {
    const rs = this.idx.get(key(obj, field))
    if (!rs) return 'NONE'
    const s = toSet(low, high)
    let t: Tier = 'NONE'
    for (const r of rs) if (TIER_PRIORITY[r.tier] > TIER_PRIORITY[t] && intersects(s, r.set)) t = r.tier
    return t
  }
  /** Highest tier of any rule containing the concrete value. */
  valueTier(obj: string, field: string, v: string): Tier {
    const rs = this.idx.get(key(obj, field))
    if (!rs) return 'NONE'
    let t: Tier = 'NONE'
    for (const r of rs) if (TIER_PRIORITY[r.tier] > TIER_PRIORITY[t] && contains(r.set, v)) t = r.tier
    return t
  }
}

export function key(obj: string, field: string) { return `${obj.toUpperCase()}|${field.toUpperCase()}` }

export function startAuthCheck(entryType: string, entry: string): AuthCheck | null {
  switch (entryType) {
    case 'TCODE': return { authObject: 'S_TCODE', authField: 'TCD', value: entry }
    case 'FIORI_ODATA': return { authObject: 'S_SERVICE', authField: 'SRV_NAME', value: entry }
    case 'RFC': return { authObject: 'S_RFC', authField: 'RFC_NAME', value: entry }
    // REPORT / WEBDYNPRO (SAM4U BEXDUSE types RE / HT-WDYA): no universal start object — classified via USOBT_C only
    default: return null
  }
}

export interface EntryReq { entry: string; entryType: string; reqs: AuthCheck[]; tier: Tier }

// ---------------------------------------------------------------------------
// Row index for a user's effective (flattened) authorizations
// ---------------------------------------------------------------------------
export type RowIdx = Map<string, AuthRow[]>
export function buildRowIdx(rows: AuthRow[]): RowIdx {
  const m: RowIdx = new Map()
  for (const r of rows) {
    const k = key(r.authObject, r.authField)
    let a = m.get(k)
    if (!a) { a = []; m.set(k, a) }
    a.push(r)
  }
  return m
}
export function coveringRows(idx: RowIdx, c: AuthCheck): AuthRow[] {
  const a = idx.get(key(c.authObject, c.authField))
  if (!a) return []
  return a.filter(r => contains(rowSet(r), c.value))
}
export function isAuthorized(idx: RowIdx, req: EntryReq): boolean {
  for (const c of req.reqs) if (coveringRows(idx, c).length === 0) return false
  return true
}
export function displayObjects(idx: RowIdx): Set<string> {
  const out = new Set<string>()
  for (const [k, rows] of idx) {
    if (!k.endsWith('|ACTVT')) continue
    if (rows.some(r => contains(rowSet(r), '03'))) out.add(k.split('|')[0])
  }
  return out
}
export function rowsTier(rows: AuthRow[]): Tier {
  let t: Tier = 'NONE'
  for (const r of rows) if (TIER_PRIORITY[r.tier] > TIER_PRIORITY[t]) t = r.tier
  return t
}

export interface UserEval {
  tier: Tier
  authorized: Set<string>       // executed entries currently authorized
  unauthorized: string[]        // executed entries NOT authorized (pre-existing gaps)
  display: Set<string>
  activeTier: Tier
}

export interface TrimProposal {
  roleName: string
  rowId: number
  authObject: string
  authField: string
  valLow: string
  valHigh: string
  tierBefore: Tier
  tierAfter: Tier
  kind: 'REMOVE' | 'NARROW'
  usedValues: string[]
  replaceValues: string[]
}

// ---------------------------------------------------------------------------
// License model — loads a snapshot and evaluates users
// ---------------------------------------------------------------------------
export class LicenseModel {
  readonly ruleIdx: RuleIndex
  private reqCache = new Map<string, EntryReq>()
  private nextSyntheticId = -1

  constructor(public snap: SnapshotModel) {
    this.ruleIdx = new RuleIndex(snap.rules)
  }

  newRowId() { return this.nextSyntheticId-- }

  entryReq(entry: string, entryType: string): EntryReq {
    const k = entryType + ':' + entry
    let r = this.reqCache.get(k)
    if (r) return r
    const reqs: AuthCheck[] = []
    const sa = startAuthCheck(entryType, entry)
    if (sa) reqs.push(sa)
    for (const c of this.snap.checks.get(entry.toUpperCase()) ?? []) {
      if (!reqs.some(x => x.authObject === c.authObject && x.authField === c.authField && x.value === c.value)) reqs.push(c)
    }
    let tier: Tier = 'NONE'
    for (const c of reqs) tier = maxTier(tier, this.ruleIdx.valueTier(c.authObject, c.authField, c.value))
    r = { entry, entryType, reqs, tier }
    this.reqCache.set(k, r)
    return r
  }

  /** Expand top-level roles (composites -> single roles) into the set of single roles. */
  expandRoles(roles: string[]): string[] {
    const out = new Set<string>()
    const walk = (r: string, depth: number) => {
      const def = this.snap.roles.get(r)
      if (def?.isComposite && depth < 5) { for (const c of def.children) walk(c, depth + 1) }
      else out.add(r)
    }
    for (const r of roles) walk(r, 0)
    return [...out]
  }

  effectiveRows(roles: string[], roleRows: Map<string, AuthRow[]>): AuthRow[] {
    const out: AuthRow[] = []
    for (const s of this.expandRoles(roles)) {
      const rr = roleRows.get(s)
      if (rr) out.push(...rr)
    }
    return out
  }

  roleTier(role: string, roleRows: Map<string, AuthRow[]>): Tier {
    return rowsTier(this.effectiveRows([role], roleRows))
  }

  evalUser(u: ConsolidatedUser, roles: string[], roleRows: Map<string, AuthRow[]>): UserEval {
    const rows = this.effectiveRows(roles, roleRows)
    const idx = buildRowIdx(rows)
    const tier = rowsTier(rows)
    const authorized = new Set<string>()
    const unauthorized: string[] = []
    let active: Tier = 'NONE'
    for (const e of u.exec) {
      if (e.count <= 0) continue
      const req = this.entryReq(e.entry, e.entryType)
      if (isAuthorized(idx, req)) { authorized.add(e.entry); active = maxTier(active, req.tier) }
      else unauthorized.push(e.entry)
    }
    if (TIER_PRIORITY[active] > TIER_PRIORITY[tier]) active = tier
    return { tier, authorized, unauthorized, display: displayObjects(idx), activeTier: active }
  }

  /** Per-row used concrete values across all role members (12-month footprint). */
  rowUsage(roleRows: Map<string, AuthRow[]>, userRoles?: Map<number, string[]>): Map<AuthRow, Set<string>> {
    const usage = new Map<AuthRow, Set<string>>()
    for (const u of this.snap.users) {
      if (u.executionCount <= 0) continue
      const rows = this.effectiveRows(userRoles?.get(u.id) ?? u.roles, roleRows)
      const idx = buildRowIdx(rows)
      for (const e of u.exec) {
        if (e.count <= 0) continue
        const req = this.entryReq(e.entry, e.entryType)
        const covering = req.reqs.map(c => ({ c, rows: coveringRows(idx, c) }))
        if (covering.some(x => x.rows.length === 0)) continue // not authorized -> does not use rows
        for (const { c, rows: cr } of covering) for (const r of cr) {
          let s = usage.get(r)
          if (!s) { s = new Set(); usage.set(r, s) }
          s.add(c.value.toUpperCase())
        }
      }
    }
    return usage
  }

  /** Dead / over-broad promoting authorizations per single role (usage-proven trim proposals). */
  trimProposals(roleRows: Map<string, AuthRow[]>, userRoles?: Map<number, string[]>): TrimProposal[] {
    const usage = this.rowUsage(roleRows, userRoles)
    const out: TrimProposal[] = []
    for (const [roleName, rows] of roleRows) {
      for (const r of rows) {
        if (TIER_PRIORITY[r.tier] < TIER_PRIORITY.CORE) continue
        const used = [...(usage.get(r) ?? [])].sort()
        const isActvt = r.authField.toUpperCase() === 'ACTVT'
        const keep = new Set(used)
        if (isActvt && contains(rowSet(r), '03')) keep.add('03')
        const replaceValues = [...keep].sort()
        let tierAfter: Tier = 'NONE'
        for (const v of replaceValues) tierAfter = maxTier(tierAfter, this.ruleIdx.valueTier(r.authObject, r.authField, v))
        if (TIER_PRIORITY[tierAfter] >= TIER_PRIORITY[r.tier]) continue
        out.push({
          roleName, rowId: r.id, authObject: r.authObject, authField: r.authField, valLow: r.valLow, valHigh: r.valHigh,
          tierBefore: r.tier, tierAfter, kind: replaceValues.length === 0 ? 'REMOVE' : 'NARROW', usedValues: used, replaceValues
        })
      }
    }
    return out
  }

  /** Applies trim proposals to a copy of role rows. */
  applyTrims(roleRows: Map<string, AuthRow[]>, proposals: TrimProposal[]): Map<string, AuthRow[]> {
    const byRole = new Map<string, Map<number, TrimProposal>>()
    for (const p of proposals) {
      let m = byRole.get(p.roleName)
      if (!m) { m = new Map(); byRole.set(p.roleName, m) }
      m.set(p.rowId, p)
    }
    const out = new Map(roleRows)
    for (const [role, m] of byRole) {
      const rows = roleRows.get(role) ?? []
      const next: AuthRow[] = []
      for (const r of rows) {
        const p = m.get(r.id)
        if (!p) { next.push(r); continue }
        for (const v of p.replaceValues) next.push(this.makeRow(r, v, ''))
      }
      out.set(role, next)
    }
    return out
  }

  makeRow(base: AuthRow, low: string, high: string): AuthRow {
    const tier = this.ruleIdx.classify(base.authObject, base.authField, low, high)
    return { ...base, id: this.newRowId(), valLow: low, valHigh: high, tier, promoting: TIER_PRIORITY[tier] >= TIER_PRIORITY.CORE }
  }

  /** Full baseline computation: assigned ceiling, active footprint, trimmed ceiling, cohorts. */
  computeAll(): BaselineResult {
    const roleRows = this.snap.roleRows
    const w = this.snap.weights
    const proposals = this.trimProposals(roleRows)
    const trimmedRows = this.applyTrims(roleRows, proposals)
    const perUser = new Map<number, { trimmedTier: Tier; trimmedWeight: number; unauthorized: string[] }>()
    for (const u of this.snap.users) {
      const ev = this.evalUser(u, u.roles, roleRows)
      u.assignedTier = ev.tier
      u.assignedWeight = tierWeight(ev.tier, w)
      u.dormant = u.executionCount <= 0
      u.activeTier = u.dormant ? 'NONE' : ev.activeTier
      u.activeWeight = tierWeight(u.activeTier, w)
      const trimmedTier = u.dormant ? u.assignedTier : rowsTier(this.effectiveRows(u.roles, trimmedRows))
      // trimmed ceiling can never fall below the proven active footprint
      const tt = TIER_PRIORITY[trimmedTier] < TIER_PRIORITY[u.activeTier] ? u.activeTier : trimmedTier
      perUser.set(u.id, { trimmedTier: tt, trimmedWeight: tierWeight(tt, w), unauthorized: ev.unauthorized })
      u.cohort = cohortOf(u)
    }
    const roleTiers = new Map<string, Tier>()
    for (const r of this.snap.roles.keys()) roleTiers.set(r, this.roleTier(r, roleRows))
    return { perUser, proposals, roleTiers }
  }
}

export interface BaselineResult {
  perUser: Map<number, { trimmedTier: Tier; trimmedWeight: number; unauthorized: string[] }>
  proposals: TrimProposal[]
  roleTiers: Map<string, Tier>
}

export function cohortOf(u: { dormant: boolean; assignedTier: Tier; activeTier: Tier }): Cohort {
  if (u.dormant) return 'DORMANT'
  if (u.activeTier === u.assignedTier || TIER_PRIORITY[u.activeTier] >= TIER_PRIORITY[u.assignedTier]) return 'RIGHT_SIZED'
  switch (u.activeTier) {
    case 'ADVANCED': return 'ADVANCED_ONLY'
    case 'CORE': return 'CORE_ONLY'
    default: return 'SELF_SERVICE_ONLY'
  }
}

export const COHORT_LABEL: Record<Cohort, string> = {
  DORMANT: 'Dormant (0 executions)', RIGHT_SIZED: 'Right-Sized', ADVANCED_ONLY: 'Advanced-Only Usage',
  CORE_ONLY: 'Core-Only Usage', SELF_SERVICE_ONLY: 'Self-Service-Only Usage'
}

export function mergeExec(entries: ExecEntry[]): ExecEntry[] {
  const m = new Map<string, ExecEntry>()
  for (const e of entries) {
    const k = e.entryType + ':' + e.entry.toUpperCase()
    const p = m.get(k)
    if (!p) m.set(k, { ...e, entry: e.entry.toUpperCase(), sids: [...e.sids] })
    else {
      p.count += e.count
      if (e.lastUsed > p.lastUsed) p.lastUsed = e.lastUsed
      for (const s of e.sids) if (!p.sids.includes(s)) p.sids.push(s)
    }
  }
  return [...m.values()]
}

export function round(n: number, d = 2) { const f = Math.pow(10, d); return Math.round(n * f) / f }
