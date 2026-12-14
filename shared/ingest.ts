// ============================================================================
// Engine A (part 2) — Normalisation of raw SAP table extracts into the
// tenant snapshot model: user consolidation across SIDs, composite-role flattening,
// AGR_1251 classification, USOBT_C/TSTCA check surfaces, SUSG footprint and the
// Digital Access document stream (VBAK/VBRK/VBFA/EKKO/RBKP/BKPF/MKPF/AUFK/QALS/QMEL/
// CATSDB/CDHDR/EDIDC + SAP Passport).
// ============================================================================
import { ENTRY_CATALOG, buildDefaultRuleset } from './catalog'
import { RawDaDoc, scoreDigitalAccess } from './da'
import { awkeyRefs, cdhdrKey, fiKey, mkpfKey, poKey, rbkpKey, sdKey } from './dakeys'
import type { Row, Tables } from './demo'
import { LicenseModel, mergeExec } from './engine'
import {
  AuthCheck, AuthRow, ConsolidatedUser, DaAggRow, DaDocType, DaDocument, ExecEntry, InterfaceUser, OriginCategory,
  RoleDef, Rule, SnapshotModel, TIER_PRIORITY, Tier, TierWeights
} from './types'

export interface IngestOptions { extractionDate: string; windowMonths: number; weights: TierWeights; rules?: Rule[] }

export interface Assignment { userId: number; sid: string; roleName: string; validFrom: string; validTo: string }
export interface ExecRow { userId: number; sid: string; entry: string; entryType: string; count: number; lastUsed: string }
export interface ExcludedAccount { userName: string; sid: string; userType: string; reason: string; lastLogon: string | null }
/** v1.7: every USR02 account with its USR06 licence type (ECC AS-IS assessment). */
export interface EccAccountRow { userId: number | null; userName: string; sid: string; userType: string; licType: string; status: string; lastLogon: string | null }

export interface IngestResult {
  model: SnapshotModel
  compositeRows: AuthRow[]
  assignments: Assignment[]
  execRows: ExecRow[]
  daDocs: DaDocument[]
  excluded: ExcludedAccount[]
  checkRows: { entryType: string; entryId: string; authObject: string; authField: string; value: string }[]
  eccAccounts: EccAccountRow[]
  stats: Record<string, any>
}

const iso = (sap: string | undefined | null): string | null => {
  if (!sap) return null
  const s = sap.trim()
  if (/^\d{8}$/.test(s)) return s === '00000000' ? null : `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(s)) return `${s.slice(6, 10)}-${s.slice(3, 5)}-${s.slice(0, 2)}`
  return null
}
const up = (s: string | undefined | null) => (s ?? '').trim().toUpperCase()
export function minusMonths(isoDate: string, months: number) {
  const d = new Date(isoDate + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - months); d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** Maps SUSG/ST03N/STAD ENTRY_TYPE values (and SU24/SAM4U object types) onto engine entry types. */
export function usageEntryType(t: string): string {
  const x = up(t)
  if (x === 'ODATA' || x === 'FIORI' || x === 'FIORI_ODATA' || x === 'HT' || x === 'IWSV') return 'FIORI_ODATA'
  if (x === 'RFC' || x === 'RF' || x === 'FU') return 'RFC'
  if (x === 'WEBDYNPRO' || x === 'WDYA') return 'WEBDYNPRO'
  if (x === 'REPORT' || x === 'RE' || x === 'PROGRAM') return 'REPORT'
  return 'TCODE'
}

/** SAM4U LASTUSEDDATE keeps only month + year (YYYYMM, YYYY-MM, MM.YYYY, MM/YYYY) -> last day of that month, capped at asOf. */
export function monthEnd(v: string | undefined | null, asOf: string): string | null {
  const s = (v ?? '').trim()
  let y = 0, m = 0, m1: RegExpMatchArray | null
  if ((m1 = s.match(/^(\d{4})(\d{2})$/)) || (m1 = s.match(/^(\d{4})[-/.](\d{1,2})$/))) { y = +m1[1]; m = +m1[2] }
  else if ((m1 = s.match(/^(\d{1,2})[-/.](\d{4})$/))) { y = +m1[2]; m = +m1[1] }
  else return iso(s)
  if (!y || m < 1 || m > 12) return null
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
  return last > asOf ? asOf : last
}

function inferModule(role: string, def?: Row): string {
  const m = up(def?.MODULE)
  if (m) return m
  const mm = role.match(/^Z[C]?_([A-Z]{2})_/)
  if (mm) return mm[1] === 'ES' ? 'HR' : mm[1]
  if (/ESS/.test(role)) return 'HR'
  return 'OTHER'
}

function inferOrigin(user: string, ustyp: string): OriginCategory {
  const u = user.toUpperCase()
  if (/BATCH|JOB|BWEXT|EXTRACT/.test(u)) return 'INTERNAL_BATCH'
  if (/BOT|RPA|UIPATH|BLUEPRISM|AUTOMATION/.test(u)) return 'UNATTENDED_RPA'
  if (/ARIBA|SFSF|SF_EC|CONCUR|FIELDGLASS|IBP|CPI_SAP/.test(u)) return 'LICENSED_SAP_APP'
  if (/SHARED|PI_|PO_|MIDDLEWARE/.test(u)) return 'MIXED'
  return ustyp === 'S' ? 'INTERNAL_BATCH' : 'NON_SAP_3RD_PARTY'
}

export function ingestTables(T: Tables, opt: IngestOptions): IngestResult {
  const asOf = opt.extractionDate
  const windowStart = minusMonths(asOf, opt.windowMonths)
  const rules: Rule[] = opt.rules ?? buildDefaultRuleset().map((r, i) => ({ ...r, id: i + 1, priority: TIER_PRIORITY[r.tier] }))
  const tbl = (n: string) => T[n] ?? []

  // ------------------------------------------------------------------ users
  const addr = new Map<string, Row>()
  for (const r of tbl('USER_ADDR')) addr.set(up(r.BNAME), r)
  const registry = new Map<string, Row>()
  for (const r of tbl('INTERFACE_REGISTRY')) registry.set(up(r.BNAME), r)

  const excluded: ExcludedAccount[] = []
  const users = new Map<string, ConsolidatedUser>() // consolidation key -> user
  const sidUserToKey = new Map<string, string>()    // SID|BNAME -> key
  const interfaces: InterfaceUser[] = []
  const ifaceSeen = new Set<string>()
  let uid = 1, iid = 1
  const stats: Record<string, any> = { usr02Rows: tbl('USR02').length, sids: [] as string[] }
  const sids = new Set<string>()
  // v1.7: USR06 licence type per SID|BNAME and the account list for the ECC assessment
  const licType = new Map<string, string>()
  for (const r of tbl('USR06')) { const k = (up(r.SID) || 'PRD') + '|' + up(r.BNAME); const v = (r.LIC_TYPE ?? '').trim().toUpperCase(); if (v && !licType.has(k)) licType.set(k, v) }
  const accts: (EccAccountRow & { key: string | null })[] = []
  const acctSeen = new Set<string>()
  const acct = (sid: string, bname: string, ustyp: string, status: string, key: string | null, lastLogon: string | null) => {
    if (acctSeen.has(sid + '|' + bname)) return
    acctSeen.add(sid + '|' + bname)
    accts.push({ userId: null, key, userName: bname, sid, userType: ustyp, licType: licType.get(sid + '|' + bname) ?? '', status, lastLogon })
  }

  for (const r of tbl('USR02')) {
    const sid = up(r.SID) || 'PRD'
    sids.add(sid)
    const bname = up(r.BNAME)
    const ustyp = up(r.USTYP) || 'A'
    const uflag = parseInt(r.UFLAG || '0', 10) || 0
    const validTo = iso(r.GLTGB)
    const validFrom = iso(r.GLTGV)
    const lastLogon = iso(r.TRDAT)
    if (ustyp === 'A' || ustyp === 'L') {
      if (uflag > 0) { excluded.push({ userName: bname, sid, userType: ustyp, reason: `LOCKED (UFLAG=${uflag})`, lastLogon }); acct(sid, bname, ustyp, 'LOCKED', null, lastLogon); continue }
      if (validTo && validTo < asOf) { excluded.push({ userName: bname, sid, userType: ustyp, reason: `EXPIRED (GLTGB=${validTo})`, lastLogon }); acct(sid, bname, ustyp, 'EXPIRED', null, lastLogon); continue }
      if (validFrom && validFrom > asOf) { excluded.push({ userName: bname, sid, userType: ustyp, reason: 'NOT_YET_VALID', lastLogon }); acct(sid, bname, ustyp, 'NOT_YET_VALID', null, lastLogon); continue }
      if (ustyp === 'L') { excluded.push({ userName: bname, sid, userType: ustyp, reason: 'REFERENCE_USER', lastLogon }); acct(sid, bname, ustyp, 'REFERENCE_USER', null, lastLogon); continue }
      const a = addr.get(bname)
      const key = up(a?.SMTP_ADDR) || bname
      let u = users.get(key)
      if (!u) {
        u = {
          id: uid++, userName: bname, fullName: a?.NAME_TEXTC ?? bname, email: a?.SMTP_ADDR ?? '', department: a?.DEPARTMENT || up(r.CLASS) || 'Unassigned',
          modulePrimary: '', sids: [], lastLogon: null, roles: [], exec: [], executionCount: 0,
          assignedTier: 'NONE', activeTier: 'NONE', assignedWeight: 0, activeWeight: 0, dormant: true, cohort: 'DORMANT'
        }
        users.set(key, u)
      }
      if (!u.sids.includes(sid)) u.sids.push(sid)
      if (lastLogon && (!u.lastLogon || lastLogon > u.lastLogon)) u.lastLogon = lastLogon
      sidUserToKey.set(sid + '|' + bname, key)
      acct(sid, bname, ustyp, 'ACTIVE', key, lastLogon)
    } else if (ustyp === 'B' || ustyp === 'C' || ustyp === 'S') {
      acct(sid, bname, ustyp, 'TECHNICAL', null, lastLogon)
      if (uflag > 0) { excluded.push({ userName: bname, sid, userType: ustyp, reason: `LOCKED (UFLAG=${uflag})`, lastLogon }); continue }
      if (ifaceSeen.has(sid + '|' + bname)) continue
      ifaceSeen.add(sid + '|' + bname)
      const reg = registry.get(bname)
      const origin = (up(reg?.ORIGIN_CATEGORY) as OriginCategory) || inferOrigin(bname, ustyp)
      interfaces.push({
        id: iid++, userName: bname, userType: ustyp, sid, partnerSystem: reg?.PARTNER_SYSTEM || bname, origin,
        hasSapPassport: false, passportTrafficPct: 0, isBillable: origin === 'NON_SAP_3RD_PARTY' || origin === 'UNATTENDED_RPA' || origin === 'MIXED'
      })
    }
  }
  stats.sids = [...sids].sort()
  const eccAccounts: EccAccountRow[] = accts.map(({ key, ...a }) => ({ ...a, userId: key ? users.get(key)!.id : null }))
  const eccEntitlements = tbl('ECC_LICENSES').map(r => {
    const num = (v: string | undefined) => { const t = (v ?? '').trim().replace(/,/g, ''); return t === '' || isNaN(Number(t)) ? null : Number(t) }
    const kind = up(r.KIND) === 'ENGINE' ? 'ENGINE' : 'USER'
    return { kind, code: up(r.CODE), name: (r.NAME ?? '').trim(), metric: (r.METRIC ?? (kind === 'USER' ? 'Named users' : '')).trim(), licensedQty: num(r.LICENSED_QTY), measuredQty: num(r.MEASURED_QTY),
      s4Target: (r.S4_TARGET ?? '').trim(), status: up(r.STATUS), unitPrice: num(r.UNIT_PRICE), notes: (r.NOTES ?? '').trim() }
  }).filter(e => e.code || e.name)
  stats.ecc = { usr06Rows: tbl('USR06').length, accounts: eccAccounts.length, accountsWithLicType: eccAccounts.filter(a => a.licType).length, entitlements: eccEntitlements.length }
  if (eccEntitlements.length) stats.eccEntitlements = eccEntitlements

  // ------------------------------------------------------------------ roles
  const defs = new Map<string, Row>()
  for (const r of tbl('AGR_DEFINE')) defs.set(up(r.AGR_NAME), r)
  const children = new Map<string, string[]>()
  for (const r of tbl('AGR_AGRS')) {
    const p = up(r.AGR_NAME), c = up(r.CHILD_AGR)
    const a = children.get(p) ?? []; if (!a.includes(c)) a.push(c); children.set(p, a)
  }
  const roles = new Map<string, RoleDef>()
  const ensureRole = (name: string) => {
    if (roles.has(name)) return
    const d = defs.get(name)
    const ch = children.get(name) ?? []
    roles.set(name, { roleName: name, description: d?.TEXT ?? name, module: inferModule(name, d), isComposite: ch.length > 0 || up(d?.COMPOSITE) === 'X', children: ch, tier: 'NONE' })
  }
  for (const n of defs.keys()) ensureRole(n)
  for (const [p, ch] of children) { ensureRole(p); ch.forEach(ensureRole) }

  const model0: SnapshotModel = { snapshotId: 0, weights: opt.weights, rules, roles, roleRows: new Map(), checks: new Map(), users: [], interfaces, daAgg: [] }
  const lm0 = new LicenseModel(model0)
  const roleRows = new Map<string, AuthRow[]>()
  let rowId = 1
  const seenRow = new Set<string>()
  for (const r of tbl('AGR_1251')) {
    if (up(r.DELETED) === 'X') continue
    const role = up(r.AGR_NAME)
    ensureRole(role)
    const obj = up(r.OBJECT), field = up(r.FIELD || r.VARBL)
    const low = (r.LOW ?? '').trim(), high = (r.HIGH ?? '').trim()
    if (!obj || !field) continue
    const k = `${role}|${obj}|${field}|${low}|${high}`
    if (seenRow.has(k)) continue
    seenRow.add(k)
    const tier = lm0.ruleIdx.classify(obj, field, low, high)
    const row: AuthRow = { id: rowId++, roleName: role, sourceSingleRole: role, isComposite: false, authObject: obj, authField: field, valLow: low, valHigh: high, tier, promoting: TIER_PRIORITY[tier] >= TIER_PRIORITY.CORE }
    const a = roleRows.get(role) ?? []; a.push(row); roleRows.set(role, a)
  }
  // flattened composite rows (storage / drill-down only — engine expands via AGR_AGRS)
  const compositeRows: AuthRow[] = []
  for (const role of roles.values()) {
    if (!role.isComposite) continue
    for (const ch of role.children) for (const r of roleRows.get(ch) ?? []) compositeRows.push({ ...r, id: rowId++, roleName: role.roleName, sourceSingleRole: ch, isComposite: true })
  }

  // ------------------------------------------------------------------ check surfaces (USOBT_C / TSTCA)
  const checks = new Map<string, AuthCheck[]>()
  const checkRows: IngestResult['checkRows'] = []
  const addCheck = (entryType: string, id: string, obj: string, field: string, val: string) => {
    if (!id || !obj || !field || !val) return
    const a = checks.get(id) ?? []
    if (a.some(c => c.authObject === obj && c.authField === field && c.value === val)) return
    a.push({ authObject: obj, authField: field, value: val }); checks.set(id, a)
    checkRows.push({ entryType, entryId: id, authObject: obj, authField: field, value: val })
  }
  const typeMap: Record<string, string> = { TR: 'TCODE', HT: 'FIORI_ODATA', FU: 'RFC', TCODE: 'TCODE', ODATA: 'FIORI_ODATA', RFC: 'RFC', FIORI_ODATA: 'FIORI_ODATA' }
  for (const r of tbl('USOBT_C')) {
    const ok = up(r.OKFLAG)
    if (ok && ok !== 'Y' && ok !== 'X') continue
    addCheck(typeMap[up(r.TYPE)] ?? 'TCODE', up(r.NAME), up(r.OBJECT), up(r.FIELD), up(r.LOW))
  }
  for (const r of tbl('TSTCA')) addCheck('TCODE', up(r.TCODE), up(r.OBJCT), up(r.FIELD), up(r.VALUE))
  let defaultsUsed = 0
  for (const e of ENTRY_CATALOG) if (!checks.has(e.id)) { defaultsUsed++; for (const c of e.checks) addCheck(e.type, e.id, c.obj, c.field, c.val) }
  stats.checkSurfaceDefaultsUsed = defaultsUsed

  // ------------------------------------------------------------------ role assignments
  const assignments: Assignment[] = []
  const userById = new Map<number, ConsolidatedUser>()
  for (const u of users.values()) userById.set(u.id, u)
  let expiredAssign = 0
  for (const r of tbl('AGR_USERS')) {
    const sid = up(r.SID) || 'PRD'
    const key = sidUserToKey.get(sid + '|' + up(r.UNAME))
    if (!key) continue
    const u = users.get(key)!
    const from = iso(r.FROM_DAT) ?? '1900-01-01', to = iso(r.TO_DAT) ?? '9999-12-31'
    if (to < asOf || from > asOf) { expiredAssign++; continue }
    const role = up(r.AGR_NAME)
    ensureRole(role)
    assignments.push({ userId: u.id, sid, roleName: role, validFrom: from, validTo: to })
    if (!u.roles.includes(role)) u.roles.push(role)
  }
  stats.expiredAssignmentsIgnored = expiredAssign

  // ------------------------------------------------------------------ SUSG / ST03N / STAD footprint
  const execRows: ExecRow[] = []
  const pushExec = (u: ConsolidatedUser, sid: string, entry: string, entryType: string, count: number, last: string) => {
    execRows.push({ userId: u.id, sid, entry, entryType, count, lastUsed: last })
    u.exec.push({ entry, entryType, count, lastUsed: last, sids: [sid] })
  }
  for (const r of [...tbl('SUSG'), ...tbl('ST03N'), ...tbl('STAD')]) {
    const sid = up(r.SID) || 'PRD'
    const key = sidUserToKey.get(sid + '|' + up(r.ACCOUNT || r.UNAME || r.BNAME))
    if (!key) continue
    const last = iso(r.LAST_USED || r.LAST_DATE) ?? asOf
    if (last < windowStart) continue
    const count = parseInt(r.COUNTER || r.EXECUTIONS || r.COUNT || '0', 10) || 0
    if (count <= 0) continue
    pushExec(users.get(key)!, sid, up(r.ENTRY_ID || r.TCODE || r.ENTRY), usageEntryType(r.ENTRY_TYPE || 'TCODE'), count, last)
  }

  // ------------------------------------------------------------------ SAM4U /SAM4U/BEXDUSE (MONI + STAD active usage)
  const bex = tbl('BEXDUSE')
  if (bex.length) {
    // S_SERVICE values in real roles are usually the USOBHASH hash (= BEXDUSE.PROGRAM_NAME); demo/custom roles may use names.
    const srvValues = new Set<string>()
    for (const r of tbl('AGR_1251')) if (up(r.OBJECT) === 'S_SERVICE' && up(r.FIELD || r.VARBL) === 'SRV_NAME') srvValues.add(up(r.LOW))
    for (const r of tbl('USOBT_C')) if (up(r.TYPE) === 'HT') srvValues.add(up(r.NAME))
    const st = { rows: bex.length, accepted: 0, tcode: 0, rfc: 0, odata: 0, webdynpro: 0, report: 0, odataMatchedByHash: 0,
      unknownUser: 0, outOfWindow: 0, unresolvedHttp: 0, placeholder: 0, unknownType: 0 }
    for (const r of bex) {
      const sid = up(r.SID) || 'PRD'
      const key = sidUserToKey.get(sid + '|' + up(r.BNAME))
      if (!key) { st.unknownUser++; continue }
      const last = monthEnd(r.LASTUSEDDATE || r.LAST_USED, asOf)
      if (!last || last < windowStart) { st.outOfWindow++; continue }
      const program = up(r.PROGRAM_NAME), objName = up(r.OBJECT_NAME), objType = up(r.OBJECT_TYPE)
      if (!program || program.startsWith('<')) { st.placeholder++; continue }
      const count = parseInt(r.COUNTER || r.EXECUTIONS || r.COUNT || '1', 10) || 1 // BEXDUSE keeps no counter: 1 row = used in the window
      const typ = up(r.TYPE || r.TYP)
      let entry = program, entryType: string
      if (typ === 'TR') { entryType = 'TCODE'; st.tcode++ }
      else if (typ === 'RF') { entryType = 'RFC'; st.rfc++ }
      else if (typ === 'RE') { entryType = 'REPORT'; st.report++ }
      else if (typ === 'HT') {
        // PROGRAM_NAME is the SU24 hash (USOBHASH); OBJECT_NAME is the readable WDYA / IWSV name.
        if (objType !== 'WDYA' && objType !== 'IWSV' && !objName) { st.unresolvedHttp++; continue }
        entryType = objType === 'WDYA' ? 'WEBDYNPRO' : 'FIORI_ODATA'
        if (entryType === 'WEBDYNPRO') st.webdynpro++; else st.odata++
        if (srvValues.has(program) || !objName) { entry = program; st.odataMatchedByHash++ } else entry = objName
      } else { st.unknownType++; continue }
      st.accepted++
      pushExec(users.get(key)!, sid, entry, entryType, count, last)
    }
    stats.sam4u = st
  }
  for (const u of users.values()) {
    u.exec = mergeExec(u.exec)
    u.executionCount = u.exec.reduce((s, e) => s + e.count, 0)
  }

  // ------------------------------------------------------------------ build model + compute FUE
  const model: SnapshotModel = { ...model0, roles, roleRows, checks, users: [...users.values()], interfaces }
  const lm = new LicenseModel(model)
  const base = lm.computeAll()
  for (const [n, t] of base.roleTiers) roles.get(n)!.tier = t
  for (const u of model.users) {
    // primary module = module of the role that drives the assigned ceiling (ignore ESS where possible)
    let best: { m: string; p: number } = { m: 'OTHER', p: -1 }
    for (const r of u.roles) {
      const def = roles.get(r)!
      const p = TIER_PRIORITY[def.tier] * 10 + (r.includes('ESS') ? 0 : 5)
      if (p > best.p) best = { m: def.module, p }
    }
    u.modulePrimary = best.m
  }

  // ------------------------------------------------------------------ Digital Access
  const passport = new Set(tbl('SAP_PASSPORT').map(r => up(r.DOC_NUMBER)))
  const vbfaPrev = new Map<string, string>()
  for (const r of tbl('VBFA')) vbfaPrev.set(up(r.VBELN), up(r.VBELV))
  const edi = new Map<string, Row>()
  for (const r of tbl('EDIDC')) if (up(r.REF_DOC)) edi.set(up(r.REF_DOC), r)
  const raw: RawDaDoc[] = []
  const sidOf = (sid: string) => up(sid) || 'PRD_ECC'
  const push = (docType: DaDocType, num: string, sid: string, date: string | null, by: string, src: string, prev: string | null, units = 1, op = 'CREATE',
                docKey?: string, precedingKeys?: string[]) => {
    if (!num || !date) return
    raw.push({ docType, sapDocNumber: up(num), sid: sidOf(sid), createdDate: date, createdBy: up(by), operation: op, sourceTable: src, precedingDoc: prev || null, rawUnitCount: units, passport: passport.has(up(num)),
      docKey, precedingKeys })
  }
  const sdPrev = (r: Row) => { const p = vbfaPrev.get(up(r.VBELN)); return p ? [sdKey(sidOf(r.SID), p)] : [] }
  const units = (r: Row) => Math.max(1, parseInt(r.LINE_ITEMS || '1', 10) || 1)
  for (const r of tbl('VBAK')) push('SALES', r.VBELN, r.SID, iso(r.ERDAT), r.ERNAM, edi.has(up(r.VBELN)) ? 'VBAK/EDIDC' : 'VBAK', vbfaPrev.get(up(r.VBELN)) ?? null, 1, 'CREATE', sdKey(sidOf(r.SID), r.VBELN), sdPrev(r))
  for (const r of tbl('VBRK')) push('INVOICE', r.VBELN, r.SID, iso(r.ERDAT), r.ERNAM, 'VBRK', vbfaPrev.get(up(r.VBELN)) ?? null, 1, 'CREATE', sdKey(sidOf(r.SID), r.VBELN), sdPrev(r))
  for (const r of tbl('RBKP')) { const d = iso(r.CPUDT); push('INVOICE', r.BELNR, r.SID, d, r.USNAM, 'RBKP', null, 1, 'CREATE', rbkpKey(sidOf(r.SID), r.BELNR, r.GJAHR, d)) }
  for (const r of tbl('EKKO')) push('PURCHASE', r.EBELN, r.SID, iso(r.AEDAT || r.BEDAT), r.ERNAM, 'EKKO', null, 1, 'CREATE', poKey(sidOf(r.SID), r.EBELN))
  for (const r of tbl('AUFK')) push('MANUFACTURING', r.AUFNR, r.SID, iso(r.ERDAT), r.ERNAM, 'AUFK', null)
  for (const r of tbl('QALS')) push('QM', r.PRUEFLOS, r.SID, iso(r.ENSTEHDAT), r.ERSTELLER, 'QALS', null)
  for (const r of tbl('QMEL')) push(up(r.QMART).startsWith('M') ? 'SERVICE_MAINT' : 'QM', r.QMNUM, r.SID, iso(r.ERDAT), r.ERNAM, 'QMEL', null)
  for (const r of tbl('CATSDB')) push('TIME', r.COUNTER, r.SID, iso(r.ERSDA), r.ERNAM, 'CATSDB', null)
  // BKPF: identity = company code + document number + fiscal year; AWTYP/AWKEY resolved to the originating
  // document (billing doc, goods movement or logistics invoice) instead of a raw 20-char slice
  for (const r of tbl('BKPF')) {
    const d = iso(r.CPUDT || r.BLDAT), sid = sidOf(r.SID)
    push('FINANCIAL', r.BELNR, r.SID, d, r.USNAM, 'BKPF', up(r.AWKEY).trim() || null, units(r), 'CREATE', fiKey(sid, r.BUKRS, r.BELNR, r.GJAHR, d), awkeyRefs(sid, r.AWTYP, r.AWKEY))
  }
  for (const r of tbl('MKPF')) {
    const d = iso(r.CPUDT || r.BLDAT), sid = sidOf(r.SID)
    push('MATERIAL', r.MBLNR, r.SID, d, r.USNAM, 'MKPF', up(r.REF_DOC) || null, units(r), 'CREATE', mkpfKey(sid, r.MBLNR, r.MJAHR, d))
  }
  const cdMap: Record<string, DaDocType> = { VERKBELEG: 'SALES', EINKBELEG: 'PURCHASE', BELEG: 'FINANCIAL', MATERIAL: 'MATERIAL', ORDER: 'MANUFACTURING', QMEL: 'QM' }
  // CDHDR inserts (CHANGE_IND = I) of VBAK/EKKO/BKPF documents share the primary table's key → counted once
  for (const r of tbl('CDHDR')) push(cdMap[up(r.OBJECTCLAS)] ?? 'SALES', r.OBJECTID, r.SID, iso(r.UDATE), r.USERNAME, 'CDHDR', null, 1, up(r.CHANGE_IND) === 'I' ? 'CREATE' : 'CHANGE',
    cdhdrKey(sidOf(r.SID), r.OBJECTCLAS, r.OBJECTID))

  const scored = scoreDigitalAccess(raw, interfaces, windowStart, asOf)
  // passport traffic share per interface (evidence for Rule 3 / Rule 4)
  const ptot = new Map<number, { all: number; pp: number }>()
  for (const d of scored.docs) {
    if (d.interfaceId == null || d.operation !== 'CREATE') continue
    const x = ptot.get(d.interfaceId) ?? { all: 0, pp: 0 }
    x.all++; if (d.hasPassport) x.pp++
    ptot.set(d.interfaceId, x)
  }
  for (const i of interfaces) {
    const x = ptot.get(i.id)
    i.passportTrafficPct = x && x.all ? Math.round(x.pp / x.all * 1000) / 10 : 0
    i.hasSapPassport = (x?.pp ?? 0) > 0
  }
  const agg = new Map<string, DaAggRow & { daySet: Set<string> }>()
  for (const d of scored.docs) {
    const k = `${d.interfaceId}|${d.docType}|${d.excludedReason}|${d.hasPassport}`
    let a = agg.get(k)
    if (!a) { a = { interfaceId: d.interfaceId, docType: d.docType, excludedReason: d.excludedReason, passport: d.hasPassport, docs: 0, weightedUnits: 0, grossUnits: 0, days: 0, daySet: new Set() }; agg.set(k, a) }
    a.docs++; a.weightedUnits += d.weightedUnits; a.grossUnits += d.rawUnitCount * d.weightMultiplier; a.daySet.add(d.createdDate)
  }
  model.daAgg = [...agg.values()].map(({ daySet, ...a }) => ({ ...a, days: daySet.size, weightedUnits: Math.round(a.weightedUnits * 100) / 100, grossUnits: Math.round(a.grossUnits * 100) / 100 }))

  Object.assign(stats, {
    windowStart, windowEnd: asOf, consolidatedUsers: model.users.length, interfaces: interfaces.length, excludedAccounts: excluded.length,
    roles: roles.size, authRows: rowId - 1, assignments: assignments.length, execRows: execRows.length, daDocuments: scored.docs.length, daStats: scored.stats,
    trimProposals: base.proposals.length
  })
  // persist trimmed tier for waterfall
  ;(model as any).trimmed = base.perUser
  return { model, compositeRows, assignments, execRows, daDocs: scored.docs, excluded, checkRows, eccAccounts, stats }
}

export type { ExecEntry, Tier }
