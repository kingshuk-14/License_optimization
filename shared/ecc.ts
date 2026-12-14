// ============================================================================
// ECC licence AS-IS assessment and S/4HANA / RISE with SAP TO-BE projection (v1.7)
//
// One dependency-free module used by:
//   - the React UI (menu "ECC → S/4HANA / RISE"),
//   - the MCP server (get_ecc_transition_assessment / generate_ecc_transition_report),
//   - the PDF renderer (shared/eccPdf.ts).
//
// Input is the payload of GET /api/ecc/{snapshotId} (identical on the edge and Spring Boot
// backends): consolidated users with their FUE tiers, the USR06 licence type of every SAP
// account per system, technical users, Digital Access totals and optional ECC entitlements
// (ECC_LICENSES extract: purchased named users per type and engines).
//
// AS-IS  : classic ECC named-user licence types (Developer, Professional, Limited Professional,
//          Employee / ESS, test and not-counted types) per consolidated user, entitlement vs
//          use, classification check against what users actually do, indirect use, engines.
// TO-BE  : three FUE projections for S/4HANA (on-premise, FUE licensing) or RISE with SAP:
//          1. like-for-like (ECC type mapped 1:1 to an FUE category),
//          2. authorisation-based (roles migrated as they are),
//          3. right-sized (dormant users removed, roles trimmed to used authorisations),
//          plus the delta to today, a recommended FUE quantity and an optional cost view.
//
// Defaults (code table, ECC → FUE mapping, buffer, prices) are assumptions to be confirmed
// against the customer's contract and USMM price list; every one is a parameter.
// ============================================================================

export const ECC_MODULE_VERSION = '1.7'

export type FueTier = 'DEVELOPER' | 'ADVANCED' | 'CORE' | 'SELF_SERVICE' | 'NONE'
export type EccType = 'DEVELOPER' | 'PROFESSIONAL' | 'LIMITED' | 'EMPLOYEE' | 'TEST' | 'NOT_COUNTED' | 'UNCLASSIFIED'
export type EccTarget = 'S4HANA_ONPREM' | 'RISE'
export type ToBeBasis = 'LIKE_FOR_LIKE' | 'AUTHORIZATION' | 'RIGHT_SIZED'

export const ECC_TYPES: EccType[] = ['DEVELOPER', 'PROFESSIONAL', 'LIMITED', 'EMPLOYEE', 'TEST', 'NOT_COUNTED', 'UNCLASSIFIED']
/** Types that are licensed (count against named-user entitlements). */
export const ECC_LICENSED_TYPES: EccType[] = ['DEVELOPER', 'PROFESSIONAL', 'LIMITED', 'EMPLOYEE']
export const ECC_TYPE_LABEL: Record<EccType, string> = {
  DEVELOPER: 'Developer', PROFESSIONAL: 'Professional', LIMITED: 'Limited Professional', EMPLOYEE: 'Employee (ESS)',
  TEST: 'Test user', NOT_COUNTED: 'Not counted', UNCLASSIFIED: 'Unclassified',
}
/** Value order used to consolidate one person's accounts across systems (highest wins, as in LAW). */
export const ECC_TYPE_RANK: Record<EccType, number> = { DEVELOPER: 5, PROFESSIONAL: 4, LIMITED: 3, EMPLOYEE: 2, UNCLASSIFIED: 1, TEST: 0, NOT_COUNTED: 0 }
export const FUE_TIERS: Exclude<FueTier, 'NONE'>[] = ['DEVELOPER', 'ADVANCED', 'CORE', 'SELF_SERVICE']
export const FUE_LABEL: Record<FueTier, string> = { DEVELOPER: 'Developer', ADVANCED: 'Advanced', CORE: 'Core', SELF_SERVICE: 'Self-Service', NONE: 'No licence' }
const FUE_RANK: Record<FueTier, number> = { DEVELOPER: 4, ADVANCED: 3, CORE: 2, SELF_SERVICE: 1, NONE: 0 }
export const TARGET_LABEL: Record<EccTarget, string> = { S4HANA_ONPREM: 'SAP S/4HANA (on-premise, FUE licensing)', RISE: 'RISE with SAP (S/4HANA Cloud Private Edition)' }
export const BASIS_LABEL: Record<ToBeBasis, string> = {
  LIKE_FOR_LIKE: 'Like-for-like conversion', AUTHORIZATION: 'Authorisation-based (roles as-is)', RIGHT_SIZED: 'Right-sized (clean-up first)',
}

/**
 * Default USR06-LIC_TYPE code table. Codes differ by price list (USMM / table TUTYP), so this is
 * a starting point: unknown codes are listed in the assessment and can be mapped in the UI or
 * through EccParams.codeMap. Descriptive values ("Professional", "ESS" …) are recognised as well.
 */
export const DEFAULT_ECC_CODE_MAP: Record<string, EccType> = {
  CA: 'DEVELOPER', CB: 'PROFESSIONAL', CC: 'LIMITED', CD: 'EMPLOYEE',
  '11': 'TEST', '91': 'TEST',
}
/** Default contract-conversion mapping of ECC named-user types onto FUE categories. */
export const DEFAULT_CONVERSION_MAP: Record<'DEVELOPER' | 'PROFESSIONAL' | 'LIMITED' | 'EMPLOYEE', FueTier> = {
  DEVELOPER: 'DEVELOPER', PROFESSIONAL: 'ADVANCED', LIMITED: 'CORE', EMPLOYEE: 'SELF_SERVICE',
}
export const DEFAULT_ECC_WEIGHTS: Record<Exclude<FueTier, 'NONE'>, number> = { DEVELOPER: 2, ADVANCED: 1, CORE: 0.2, SELF_SERVICE: 1 / 30 }

// ---------------------------------------------------------------------------
// Input: GET /api/ecc/{snapshotId}
// ---------------------------------------------------------------------------
export interface EccUserIn {
  id: number; userName: string; fullName: string; department: string; module: string; sids: string[]; lastLogon: string | null
  assignedTier: FueTier; activeTier: FueTier; trimmedTier: FueTier; dormant: boolean; executionCount: number
}
/** One SAP account (USR02 row) with its USR06 licence code. */
export interface EccAccountIn {
  userId: number | null; userName: string; sid: string; userType: string; licType: string
  /** ACTIVE (part of a consolidated user), TECHNICAL (B/C/S), or the exclusion reason (LOCKED…, EXPIRED…, REFERENCE_USER, NOT_YET_VALID). */
  status: string; lastLogon: string | null
}
export interface EccInterfaceIn { id: number; userName: string; userType: string; sid: string; partnerSystem: string; origin: string; isBillable: boolean }
export interface EccDaIn { docType: string; label: string; docs: number; grossUnits: number; netUnits: number }
/** ECC_LICENSES extract row: purchased named users per type (KIND=USER) or engines (KIND=ENGINE). */
export interface EccEntitlementIn {
  kind: 'USER' | 'ENGINE'; code: string; name: string; metric: string; licensedQty: number | null; measuredQty: number | null
  s4Target: string; status: string; unitPrice: number | null; notes: string
}
export interface EccData {
  snapshot: { snapshotId: number; name: string; extractionDate: string; windowMonths: number; rulesetVersion: string; sids: string[]; contractName?: string; contractedFue?: number }
  weights: Record<Exclude<FueTier, 'NONE'>, number>
  users: EccUserIn[]
  accounts: EccAccountIn[]
  interfaces: EccInterfaceIn[]
  digitalAccess: EccDaIn[]
  entitlements: EccEntitlementIn[]
}

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------
export interface EccPrices {
  currency: string
  /** Licence value per ECC named user (list or contract price), used for the maintenance base and conversion credit. */
  eccUserPrice: Partial<Record<'DEVELOPER' | 'PROFESSIONAL' | 'LIMITED' | 'EMPLOYEE', number>>
  eccMaintenancePct: number
  /** S/4HANA on-premise: licence price per FUE, maintenance %, credit given for the ECC licence value. */
  s4FuePrice: number
  s4MaintenancePct: number
  conversionCreditPct: number
  /** RISE with SAP: subscription per FUE per year, optional price per Digital Access document per year. */
  riseFuePerYear: number
  daUnitPerYear: number
}
export interface EccParams {
  target: EccTarget
  basis: ToBeBasis
  bufferPct: number
  codeMap: Record<string, EccType>
  conversionMap: Record<'DEVELOPER' | 'PROFESSIONAL' | 'LIMITED' | 'EMPLOYEE', FueTier>
  /** How SAP measurement treats dialog users without a licence type (default: Professional). */
  unclassifiedAs: EccType
  /** Count locked / expired accounts in the ECC AS-IS named-user total (USMM does unless they are classified otherwise). */
  countInactiveInAsIs: boolean
  prices: EccPrices | null
}
export const DEFAULT_ECC_PARAMS: EccParams = {
  target: 'RISE', basis: 'RIGHT_SIZED', bufferPct: 10, codeMap: {}, conversionMap: { ...DEFAULT_CONVERSION_MAP },
  unclassifiedAs: 'PROFESSIONAL', countInactiveInAsIs: true, prices: null,
}
export function withDefaults(p: Partial<EccParams> = {}): EccParams {
  return {
    ...DEFAULT_ECC_PARAMS, ...p,
    codeMap: { ...(p.codeMap ?? {}) },
    conversionMap: { ...DEFAULT_CONVERSION_MAP, ...(p.conversionMap ?? {}) },
    bufferPct: Math.max(0, Math.min(100, Number(p.bufferPct ?? DEFAULT_ECC_PARAMS.bufferPct) || 0)),
    prices: p.prices ?? null,
  }
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------
export interface TierCount { users: number; fue: number }
export interface ToBeScenario {
  key: ToBeBasis; label: string; description: string
  byTier: Record<Exclude<FueTier, 'NONE'>, TierCount>
  licensedUsers: number; unlicensedUsers: number; fue: number
  deltaVsLikeForLikeFue: number
}
export interface EccUserRow {
  id: number; userName: string; fullName: string; department: string; sids: string[]; lastLogon: string | null
  eccType: EccType; eccCodes: string[]; unclassified: boolean
  likeForLikeTier: FueTier; assignedTier: FueTier; rightSizedTier: FueTier; activeTier: FueTier; dormant: boolean
  likeForLikeFue: number; rightSizedFue: number
  check: 'MATCH' | 'OVER_CLASSIFIED' | 'UNDER_CLASSIFIED' | 'DORMANT' | 'NOT_LICENSED'
  finding: string
}
export interface EccFinding { id: string; severity: 'HIGH' | 'MEDIUM' | 'LOW'; title: string; detail: string }
export interface EccAssessment {
  version: string
  params: EccParams
  snapshot: EccData['snapshot']
  weights: EccData['weights']
  asIs: {
    byType: { type: EccType; label: string; licensed: number | null; namedUsers: number; activeUsers: number; dormantUsers: number; inactiveAccounts: number; shelfware: number | null; overUse: number | null }[]
    namedUsersTotal: number; licensedTotal: number | null; chargeableUsers: number; unclassifiedUsers: number; inactiveAccounts: number; dormantUsers: number
    bySid: { sid: string; accounts: number; byType: Record<string, number> }[]
    codes: { code: string; type: EccType; source: 'default' | 'custom' | 'text' | 'unknown'; accounts: number }[]
    check: { match: number; overClassified: number; underClassified: number; dormant: number }
    indirect: { technicalUsers: number; billableInterfaces: number; byOrigin: { origin: string; users: number; billable: boolean }[]; daDocs: number; daGrossUnits: number; daNetUnits: number; byDocType: EccDaIn[] }
    engines: { code: string; name: string; metric: string; licensedQty: number | null; measuredQty: number | null; utilisationPct: number | null; s4Target: string; status: string; notes: string }[]
    hasEntitlements: boolean; usr06Coverage: number
  }
  toBe: {
    target: EccTarget; targetLabel: string
    scenarios: ToBeScenario[]
    activeFloorFue: number
    recommended: { basis: ToBeBasis; label: string; fue: number; bufferPct: number; contractFue: number; byTier: Record<Exclude<FueTier, 'NONE'>, number> }
    entitlementFue: number | null
    digitalAccess: { netUnits: number; docs: number; note: string }
    engines: { code: string; name: string; s4Target: string; status: string; action: string }[]
    notes: string[]
  }
  matrix: { eccType: EccType; label: string; counts: Record<FueTier, number>; total: number }[]
  delta: { eccNamedUsers: number; eccLicensed: number | null; likeForLikeFue: number; authorizationFue: number; rightSizedFue: number; recommendedFue: number; savingVsLikeForLikeFue: number; savingVsLikeForLikePct: number; usersRemoved: number }
  commercial: null | {
    currency: string; eccLicenceValue: number; eccAnnualMaintenance: number
    target: EccTarget; targetLicenceValue: number | null; conversionCredit: number | null; oneOffNet: number | null
    targetAnnualCost: number; annualDelta: number; daAnnualCost: number; notes: string[]
  }
  users: EccUserRow[]
  findings: EccFinding[]
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
const r2 = (n: number) => Math.round(n * 100) / 100
const r3 = (n: number) => Math.round(n * 1000) / 1000
const fmt = (n: number, d = 1) => (Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d }) : '–')
const emptyTiers = (): Record<Exclude<FueTier, 'NONE'>, TierCount> => ({ DEVELOPER: { users: 0, fue: 0 }, ADVANCED: { users: 0, fue: 0 }, CORE: { users: 0, fue: 0 }, SELF_SERVICE: { users: 0, fue: 0 } })
const w = (t: FueTier, W: EccData['weights']) => (t === 'NONE' ? 0 : W[t] ?? DEFAULT_ECC_WEIGHTS[t])

/** Resolves a USR06 LIC_TYPE value (code or text) to an ECC licence type. */
export function resolveEccCode(raw: string, custom: Record<string, EccType> = {}): { type: EccType; source: 'default' | 'custom' | 'text' | 'unknown' } {
  const code = (raw ?? '').trim().toUpperCase()
  if (!code) return { type: 'UNCLASSIFIED', source: 'default' }
  if (custom[code]) return { type: custom[code], source: 'custom' }
  if (DEFAULT_ECC_CODE_MAP[code]) return { type: DEFAULT_ECC_CODE_MAP[code], source: 'default' }
  if (/DEVELOP/.test(code)) return { type: 'DEVELOPER', source: 'text' }
  if (/LIMITED/.test(code)) return { type: 'LIMITED', source: 'text' }
  if (/PROFESSIONAL/.test(code)) return { type: 'PROFESSIONAL', source: 'text' }
  if (/ESS|EMPLOYEE|SELF.?SERVICE/.test(code)) return { type: 'EMPLOYEE', source: 'text' }
  if (/TEST/.test(code)) return { type: 'TEST', source: 'text' }
  return { type: 'UNCLASSIFIED', source: 'unknown' }
}

/** ECC type that the user's actual usage would have needed (inverse of the conversion map). */
function neededEccType(tier: FueTier, conv: EccParams['conversionMap']): EccType | null {
  if (tier === 'NONE') return null
  // choose the lowest-ranked ECC type that maps to a tier at least as high as the usage tier
  const cands = (Object.keys(conv) as (keyof typeof conv)[]).filter(k => FUE_RANK[conv[k]] >= FUE_RANK[tier]).sort((a, b) => ECC_TYPE_RANK[a] - ECC_TYPE_RANK[b])
  return cands[0] ?? 'PROFESSIONAL'
}

function mapToTier(t: EccType, p: EccParams): FueTier {
  const eff = t === 'UNCLASSIFIED' ? p.unclassifiedAs : t
  return eff === 'DEVELOPER' || eff === 'PROFESSIONAL' || eff === 'LIMITED' || eff === 'EMPLOYEE' ? p.conversionMap[eff] : 'NONE'
}

// ---------------------------------------------------------------------------
// The assessment
// ---------------------------------------------------------------------------
export function assessEcc(data: EccData, params: Partial<EccParams> = {}): EccAssessment {
  const p = withDefaults(params)
  const W = data.weights
  const codeStats = new Map<string, { type: EccType; source: 'default' | 'custom' | 'text' | 'unknown'; accounts: number }>()
  const codesOf = new Map<number, { sid: string; code: string; type: EccType }[]>()
  const bySid = new Map<string, { accounts: number; byType: Record<string, number> }>()
  let withCode = 0, humanAccounts = 0
  const inactiveByType = new Map<EccType, number>()
  const inactiveNames = new Set<string>()

  for (const a of data.accounts) {
    if (a.status === 'TECHNICAL') continue
    humanAccounts++
    const res = resolveEccCode(a.licType, p.codeMap)
    const key = (a.licType ?? '').trim().toUpperCase() || '(blank)'
    const cs = codeStats.get(key) ?? { type: res.type, source: res.source, accounts: 0 }
    cs.accounts++; codeStats.set(key, cs)
    if ((a.licType ?? '').trim()) withCode++
    const sb = bySid.get(a.sid) ?? { accounts: 0, byType: {} }
    sb.accounts++; sb.byType[res.type] = (sb.byType[res.type] ?? 0) + 1; bySid.set(a.sid, sb)
    if (a.userId != null && a.status === 'ACTIVE') {
      const arr = codesOf.get(a.userId) ?? []
      arr.push({ sid: a.sid, code: (a.licType ?? '').trim().toUpperCase(), type: res.type }); codesOf.set(a.userId, arr)
    } else if (a.status !== 'ACTIVE') {
      // one count per person name across systems (highest type wins)
      const nm = a.userName.toUpperCase()
      if (inactiveNames.has(nm)) continue
      inactiveNames.add(nm)
      const best = data.accounts.filter(x => x.userName.toUpperCase() === nm && x.status !== 'ACTIVE' && x.status !== 'TECHNICAL')
        .map(x => resolveEccCode(x.licType, p.codeMap).type).sort((x, y) => ECC_TYPE_RANK[y] - ECC_TYPE_RANK[x])[0] ?? 'UNCLASSIFIED'
      const eff = best === 'UNCLASSIFIED' ? p.unclassifiedAs : best
      inactiveByType.set(eff, (inactiveByType.get(eff) ?? 0) + 1)
    }
  }

  // ---- per consolidated user
  const rows: EccUserRow[] = []
  for (const u of data.users) {
    const codes = codesOf.get(u.id) ?? []
    const best = codes.map(c => c.type).sort((x, y) => ECC_TYPE_RANK[y] - ECC_TYPE_RANK[x])[0] ?? 'UNCLASSIFIED'
    const unclassified = best === 'UNCLASSIFIED'
    const eccType: EccType = unclassified ? p.unclassifiedAs : best
    const lfl = mapToTier(eccType, p)
    const rightSized: FueTier = u.dormant ? 'NONE' : u.trimmedTier
    // compare the ECC type with what the user needs after role clean-up (right-sized tier)
    const need = neededEccType(rightSized, p.conversionMap)
    let check: EccUserRow['check'], finding: string
    if (eccType === 'TEST' || eccType === 'NOT_COUNTED') { check = 'NOT_LICENSED'; finding = `${ECC_TYPE_LABEL[eccType]} in ECC; needs ${FUE_LABEL[rightSized]} after the move` }
    else if (u.dormant) { check = 'DORMANT'; finding = 'No activity in the usage window: lock or delete before migration' }
    else if (need && ECC_TYPE_RANK[eccType] < ECC_TYPE_RANK[need]) { check = 'UNDER_CLASSIFIED'; finding = `Classified ${ECC_TYPE_LABEL[eccType]} but needs ${FUE_LABEL[rightSized]} functions (ECC compliance exposure)` }
    else if (need && ECC_TYPE_RANK[eccType] > ECC_TYPE_RANK[need]) { check = 'OVER_CLASSIFIED'; finding = `Classified ${ECC_TYPE_LABEL[eccType]} but only needs ${FUE_LABEL[rightSized]} after role clean-up` }
    else if (!need) { check = 'OVER_CLASSIFIED'; finding = 'Valid user without measurable use' }
    else { check = 'MATCH'; finding = 'Classification matches usage' }
    rows.push({
      id: u.id, userName: u.userName, fullName: u.fullName, department: u.department, sids: u.sids, lastLogon: u.lastLogon,
      eccType, eccCodes: [...new Set(codes.map(c => `${c.sid}:${c.code || '–'}`))], unclassified,
      likeForLikeTier: lfl, assignedTier: u.assignedTier, rightSizedTier: rightSized, activeTier: u.activeTier, dormant: u.dormant,
      likeForLikeFue: r3(w(lfl, W)), rightSizedFue: r3(w(rightSized, W)), check, finding,
    })
  }

  // ---- AS-IS by type
  const ent = data.entitlements.filter(e => e.kind === 'USER')
  const licensedOf = (t: EccType): number | null => {
    if (!ent.length) return null
    let n = 0, any = false
    for (const e of ent) { const res = resolveEccCode(e.code, p.codeMap); const rt = res.type === 'UNCLASSIFIED' ? resolveEccCode(e.name, p.codeMap).type : res.type; if (rt === t && e.licensedQty != null) { n += e.licensedQty; any = true } }
    return any ? n : (ECC_LICENSED_TYPES.includes(t) ? 0 : null)
  }
  const typesShown: EccType[] = ['DEVELOPER', 'PROFESSIONAL', 'LIMITED', 'EMPLOYEE', 'TEST', 'NOT_COUNTED']
  const byType = typesShown.map(t => {
    const us = rows.filter(r => r.eccType === t)
    const inactive = p.countInactiveInAsIs ? (inactiveByType.get(t) ?? 0) : 0
    const named = us.length + inactive
    const licensed = licensedOf(t)
    return {
      type: t, label: ECC_TYPE_LABEL[t], licensed, namedUsers: named, activeUsers: us.filter(r => !r.dormant).length, dormantUsers: us.filter(r => r.dormant).length,
      inactiveAccounts: inactive, shelfware: licensed == null ? null : Math.max(0, licensed - named), overUse: licensed == null ? null : Math.max(0, named - licensed),
    }
  }).filter(x => x.namedUsers > 0 || (x.licensed ?? 0) > 0)
  const chargeable = byType.filter(b => ECC_LICENSED_TYPES.includes(b.type)).reduce((s, b) => s + b.namedUsers, 0)
  const licensedTotal = ent.length ? byType.filter(b => ECC_LICENSED_TYPES.includes(b.type)).reduce((s, b) => s + (b.licensed ?? 0), 0) : null
  const check = { match: 0, overClassified: 0, underClassified: 0, dormant: 0 }
  for (const r of rows) { if (r.check === 'MATCH') check.match++; else if (r.check === 'OVER_CLASSIFIED') check.overClassified++; else if (r.check === 'UNDER_CLASSIFIED') check.underClassified++; else if (r.check === 'DORMANT') check.dormant++ }

  // ---- indirect
  const originMap = new Map<string, { users: number; billable: boolean }>()
  for (const i of data.interfaces) { const o = originMap.get(i.origin) ?? { users: 0, billable: i.isBillable }; o.users++; originMap.set(i.origin, o) }
  const daDocs = data.digitalAccess.reduce((s, d) => s + d.docs, 0)
  const daGross = r2(data.digitalAccess.reduce((s, d) => s + d.grossUnits, 0))
  const daNet = r2(data.digitalAccess.reduce((s, d) => s + d.netUnits, 0))

  // ---- engines
  const engines = data.entitlements.filter(e => e.kind === 'ENGINE').map(e => ({
    code: e.code, name: e.name, metric: e.metric, licensedQty: e.licensedQty, measuredQty: e.measuredQty,
    utilisationPct: e.licensedQty && e.measuredQty != null ? r2(e.measuredQty / e.licensedQty * 100) : null,
    s4Target: e.s4Target || 'To be mapped', status: (e.status || 'REVIEW').toUpperCase(), notes: e.notes,
  }))

  // ---- TO-BE scenarios
  const scen = (key: ToBeBasis, description: string, tierOf: (r: EccUserRow) => FueTier): ToBeScenario => {
    const bt = emptyTiers(); let lic = 0, none = 0
    for (const r of rows) { const t = tierOf(r); if (t === 'NONE') { none++; continue } lic++; bt[t].users++; bt[t].fue += w(t, W) }
    for (const t of FUE_TIERS) bt[t].fue = r3(bt[t].fue)
    return { key, label: BASIS_LABEL[key], description, byTier: bt, licensedUsers: lic, unlicensedUsers: none, fue: r3(FUE_TIERS.reduce((s, t) => s + bt[t].fue, 0)), deltaVsLikeForLikeFue: 0 }
  }
  const scenarios = [
    scen('LIKE_FOR_LIKE', 'Every valid ECC user keeps an equivalent licence: ECC type mapped 1:1 to an FUE category (conversion map). Locked and expired accounts are left out.', r => r.likeForLikeTier),
    scen('AUTHORIZATION', 'Roles are migrated as they are; each user needs the highest FUE category reached by any authorisation in their roles (FUE ruleset).', r => r.assignedTier),
    scen('RIGHT_SIZED', 'Dormant users are locked or deleted before the move and roles are trimmed to the authorisations people used in the window (zero-disruption basis).', r => r.rightSizedTier),
  ]
  for (const s of scenarios) s.deltaVsLikeForLikeFue = r3(s.fue - scenarios[0].fue)
  const activeFloor = r3(rows.reduce((s, r) => s + w(r.activeTier, W), 0))
  const chosen = scenarios.find(s => s.key === p.basis) ?? scenarios[2]
  const contractFue = Math.ceil(chosen.fue * (1 + p.bufferPct / 100))
  const recByTier = { DEVELOPER: 0, ADVANCED: 0, CORE: 0, SELF_SERVICE: 0 } as Record<Exclude<FueTier, 'NONE'>, number>
  for (const t of FUE_TIERS) recByTier[t] = r2(chosen.byTier[t].fue * (1 + p.bufferPct / 100))
  const entitlementFue = ent.length
    ? r3(ent.reduce((s, e) => { const t = resolveEccCode(e.code, p.codeMap).type; const tier = mapToTier(t === 'UNCLASSIFIED' ? resolveEccCode(e.name, p.codeMap).type : t, p); return s + (e.licensedQty ?? 0) * w(tier, W) }, 0))
    : null

  const toBeEngines = engines.map(e => ({
    code: e.code, name: e.name, s4Target: e.s4Target, status: e.status,
    action: e.status === 'CONVERT' ? `Convert to ${e.s4Target}${e.measuredQty != null ? ` at measured volume ${fmt(e.measuredQty, 0)} ${e.metric}` : ''}`
      : e.status === 'RETIRE' ? 'Retire: not needed in the target (confirm scope before contract)'
      : e.status === 'INCLUDED' ? `Covered by the ${p.target === 'RISE' ? 'RISE' : 'S/4HANA'} base offering (confirm in the order form)`
      : 'Review with SAP: no 1:1 successor confirmed',
  }))

  const notes = p.target === 'RISE'
    ? ['RISE with SAP is a subscription: FUEs are bought per year for the contract term together with infrastructure, technical managed services and Digital Access options; ECC licences are terminated and credited under the conversion offer.',
       'FUE weights are the same as for S/4HANA on-premise (Advanced 1, Core 0.2, Self-Service 1/30, Developer 2 in this contract).',
       'Indirect use moves to the Digital Access document model; the billable document volume below is the starting point for the DA entitlement.']
    : ['S/4HANA on-premise under FUE licensing: perpetual licences bought (usually with a credit for the ECC licence value under contract conversion) plus annual maintenance.',
       'Product conversion (like-for-like swap inside the ECC contract) keeps named-user types and does not reduce shelfware; contract conversion re-bases on FUE.',
       'Indirect use: Digital Access documents licensed separately; the billable document volume below is the sizing basis.']

  // ---- matrix (ECC type × right-sized FUE)
  const matrix = (['DEVELOPER', 'PROFESSIONAL', 'LIMITED', 'EMPLOYEE', 'TEST', 'NOT_COUNTED'] as EccType[]).map(t => {
    const counts = { DEVELOPER: 0, ADVANCED: 0, CORE: 0, SELF_SERVICE: 0, NONE: 0 } as Record<FueTier, number>
    const rs = rows.filter(r => r.eccType === t)
    for (const r of rs) counts[r.rightSizedTier]++
    return { eccType: t, label: ECC_TYPE_LABEL[t], counts, total: rs.length }
  }).filter(m => m.total > 0)

  const lfl = scenarios[0].fue, auth = scenarios[1].fue, rs = scenarios[2].fue
  const delta = {
    eccNamedUsers: chargeable, eccLicensed: licensedTotal, likeForLikeFue: lfl, authorizationFue: auth, rightSizedFue: rs, recommendedFue: contractFue,
    savingVsLikeForLikeFue: r3(lfl - contractFue), savingVsLikeForLikePct: lfl ? r2((lfl - contractFue) / lfl * 100) : 0,
    usersRemoved: scenarios[2].unlicensedUsers + (p.countInactiveInAsIs ? [...inactiveByType.values()].reduce((s, n) => s + n, 0) : 0),
  }

  // ---- commercial (only with prices)
  let commercial: EccAssessment['commercial'] = null
  const pr = p.prices
  if (pr && (Object.values(pr.eccUserPrice ?? {}).some(v => (v ?? 0) > 0) || pr.s4FuePrice > 0 || pr.riseFuePerYear > 0)) {
    const basisCount = (t: 'DEVELOPER' | 'PROFESSIONAL' | 'LIMITED' | 'EMPLOYEE') => { const b = byType.find(x => x.type === t); return b ? (b.licensed ?? b.namedUsers) : 0 }
    const eccValue = (['DEVELOPER', 'PROFESSIONAL', 'LIMITED', 'EMPLOYEE'] as const).reduce((s, t) => s + basisCount(t) * (pr.eccUserPrice?.[t] ?? 0), 0)
    const eccMaint = eccValue * (pr.eccMaintenancePct ?? 0) / 100
    const daCost = daNet * (pr.daUnitPerYear ?? 0)
    const cnotes = ['Indicative only: list prices and percentages are inputs, not SAP prices. Discounts, bundles, infrastructure and services are not included.']
    if (p.target === 'S4HANA_ONPREM') {
      const value = contractFue * (pr.s4FuePrice ?? 0)
      const credit = eccValue * (pr.conversionCreditPct ?? 0) / 100
      const annual = value * (pr.s4MaintenancePct ?? 0) / 100 + daCost
      commercial = { currency: pr.currency || 'EUR', eccLicenceValue: r2(eccValue), eccAnnualMaintenance: r2(eccMaint), target: p.target, targetLicenceValue: r2(value), conversionCredit: r2(credit), oneOffNet: r2(Math.max(0, value - credit)), targetAnnualCost: r2(annual), annualDelta: r2(annual - eccMaint), daAnnualCost: r2(daCost), notes: cnotes }
    } else {
      const annual = contractFue * (pr.riseFuePerYear ?? 0) + daCost
      cnotes.push('RISE subscription also covers infrastructure and technical managed services that ECC maintenance does not, so the annual delta is not a like-for-like run-cost comparison.')
      commercial = { currency: pr.currency || 'EUR', eccLicenceValue: r2(eccValue), eccAnnualMaintenance: r2(eccMaint), target: p.target, targetLicenceValue: null, conversionCredit: null, oneOffNet: null, targetAnnualCost: r2(annual), annualDelta: r2(annual - eccMaint), daAnnualCost: r2(daCost), notes: cnotes }
    }
  }

  // ---- findings (rule-based, every number from the assessment)
  const findings: EccFinding[] = []
  const unclassifiedUsers = rows.filter(r => r.unclassified).length
  const inactiveTotal = [...inactiveByType.values()].reduce((s, n) => s + n, 0)
  if (licensedTotal != null) {
    const shelf = byType.reduce((s, b) => s + (b.shelfware ?? 0), 0), over = byType.reduce((s, b) => s + (b.overUse ?? 0), 0)
    if (over > 0) findings.push({ id: 'E-OVERUSE', severity: 'HIGH', title: 'ECC named users above entitlement', detail: `${over} named users exceed the purchased quantity of their type (${byType.filter(b => (b.overUse ?? 0) > 0).map(b => `${b.label} +${b.overUse}`).join(', ')}). Resolve before the conversion negotiation.` })
    if (shelf > 0) findings.push({ id: 'E-SHELF', severity: 'MEDIUM', title: 'Unused ECC entitlements (shelfware)', detail: `${shelf} purchased named-user licences are not assigned (${byType.filter(b => (b.shelfware ?? 0) > 0).map(b => `${b.label} ${b.shelfware}`).join(', ')}). They earn little or no credit in a contract conversion.` })
  }
  if (check.underClassified) findings.push({ id: 'E-UNDER', severity: 'HIGH', title: 'Users classified below their usage', detail: `${check.underClassified} users hold a lower ECC type than the functions they ran need. This is an ECC audit exposure, and a like-for-like conversion would carry the gap into the target (they need a higher FUE category than their ECC type maps to).` })
  if (check.overClassified) findings.push({ id: 'E-OVER', severity: 'MEDIUM', title: 'Users classified above their usage', detail: `${check.overClassified} active users hold a higher ECC type than they use; they map to a cheaper FUE category after right-sizing.` })
  if (check.dormant + inactiveTotal) findings.push({ id: 'E-DORMANT', severity: 'MEDIUM', title: 'Accounts that should not move', detail: `${check.dormant} valid users had no activity in the ${data.snapshot.windowMonths}-month window and ${inactiveTotal} accounts are locked or expired. None of them needs an FUE in the target.` })
  if (unclassifiedUsers) findings.push({ id: 'E-UNCLASS', severity: 'LOW', title: 'Users without a licence type', detail: `${unclassifiedUsers} users have no USR06 licence type and are counted as ${ECC_TYPE_LABEL[p.unclassifiedAs]} (SAP measurement default).` })
  const unknownCodes = [...codeStats.entries()].filter(([, v]) => v.source === 'unknown')
  if (unknownCodes.length) findings.push({ id: 'E-CODES', severity: 'LOW', title: 'Unknown licence type codes', detail: `Codes ${unknownCodes.map(([k]) => k).join(', ')} are not in the code table and are treated as unclassified. Map them in the code table.` })
  findings.push({ id: 'E-TOBE', severity: 'HIGH', title: `TO-BE: ${fmt(contractFue, 0)} FUE for ${p.target === 'RISE' ? 'RISE with SAP' : 'S/4HANA on-premise'}`, detail: `Like-for-like conversion needs ${fmt(lfl)} FUE, roles as-is ${fmt(auth)} FUE and the right-sized landscape ${fmt(rs)} FUE (usage floor ${fmt(activeFloor)} FUE). With a ${p.bufferPct}% buffer on the ${BASIS_LABEL[chosen.key].toLowerCase()} basis the recommended quantity is ${fmt(contractFue, 0)} FUE, ${fmt(lfl - contractFue)} FUE (${fmt(delta.savingVsLikeForLikePct)}%) below like-for-like.` })
  if (daNet > 0) findings.push({ id: 'E-DA', severity: 'MEDIUM', title: 'Indirect use moves to Digital Access', detail: `${data.interfaces.length} technical users, ${data.interfaces.filter(i => i.isBillable).length} of them creating billable documents, produce ${fmt(daNet, 0)} billable Digital Access units a year (${fmt(daGross, 0)} gross).` })
  if (engines.length) findings.push({ id: 'E-ENGINES', severity: 'MEDIUM', title: 'Engines to map', detail: `${engines.length} ECC engines: ${engines.filter(e => e.status === 'CONVERT').length} convert, ${engines.filter(e => e.status === 'INCLUDED').length} covered by the base offering, ${engines.filter(e => e.status === 'RETIRE').length} retire, ${engines.filter(e => e.status === 'REVIEW').length} to review.` })

  return {
    version: ECC_MODULE_VERSION, params: p, snapshot: data.snapshot, weights: W,
    asIs: {
      byType, namedUsersTotal: byType.reduce((s, b) => s + b.namedUsers, 0), licensedTotal, chargeableUsers: chargeable, unclassifiedUsers, inactiveAccounts: inactiveTotal, dormantUsers: check.dormant,
      bySid: [...bySid.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([sid, v]) => ({ sid, ...v })),
      codes: [...codeStats.entries()].sort((a, b) => b[1].accounts - a[1].accounts).map(([code, v]) => ({ code, ...v })),
      check,
      indirect: { technicalUsers: data.interfaces.length, billableInterfaces: data.interfaces.filter(i => i.isBillable).length, byOrigin: [...originMap.entries()].map(([origin, v]) => ({ origin, ...v })).sort((a, b) => b.users - a.users), daDocs, daGrossUnits: daGross, daNetUnits: daNet, byDocType: data.digitalAccess },
      engines, hasEntitlements: data.entitlements.length > 0, usr06Coverage: humanAccounts ? r2(withCode / humanAccounts * 100) : 0,
    },
    toBe: {
      target: p.target, targetLabel: TARGET_LABEL[p.target], scenarios, activeFloorFue: activeFloor,
      recommended: { basis: chosen.key, label: chosen.label, fue: chosen.fue, bufferPct: p.bufferPct, contractFue, byTier: recByTier },
      entitlementFue,
      digitalAccess: { netUnits: daNet, docs: daDocs, note: p.target === 'RISE' ? 'Size the RISE Digital Access entitlement on billable documents per year.' : 'Size Digital Access document licences on billable documents per year.' },
      engines: toBeEngines, notes,
    },
    matrix, delta, commercial, users: rows, findings,
  }
}

/** CSV of the per-user mapping (for the UI export and the MCP server). */
export function eccUsersCsv(a: EccAssessment): string {
  const head = ['user', 'full_name', 'department', 'systems', 'ecc_type', 'usr06_codes', 'unclassified', 'like_for_like_fue_tier', 'roles_as_is_fue_tier', 'right_sized_fue_tier', 'usage_tier', 'dormant', 'check', 'finding']
  const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
  return [head.join(','), ...a.users.map(u => [u.userName, u.fullName, u.department, u.sids.join(' '), ECC_TYPE_LABEL[u.eccType], u.eccCodes.join(' '), u.unclassified ? 'X' : '',
    FUE_LABEL[u.likeForLikeTier], FUE_LABEL[u.assignedTier], FUE_LABEL[u.rightSizedTier], FUE_LABEL[u.activeTier], u.dormant ? 'X' : '', u.check, u.finding].map(esc).join(','))].join('\n')
}

/** Small summary without the per-user list (MCP / LLM friendly). */
export function eccSummary(a: EccAssessment) {
  return { ...a, users: undefined, userCount: a.users.length, sampleUsers: a.users.filter(u => u.check === 'UNDER_CLASSIFIED').slice(0, 10).map(u => ({ user: u.userName, eccType: u.eccType, activeTier: u.activeTier, finding: u.finding })) }
}

export const fmtEcc = fmt
