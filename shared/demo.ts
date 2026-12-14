// ============================================================================
// "Enterprise Demo Landscape" generator.
// Produces SAP table-shaped extracts (USR02, USER_ADDR, AGR_DEFINE, AGR_AGRS, AGR_USERS,
// AGR_1251, USOBT_C, SUSG, VBAK, VBRK, VBFA, EKKO, RBKP, BKPF, MKPF, AUFK, QALS, QMEL,
// CATSDB, CDHDR, EDIDC, SAP_PASSPORT, INTERFACE_REGISTRY) which are then fed through the
// exact same ingestion pipeline (Engine A) as real customer uploads.
// Deterministic (seeded PRNG) so every environment shows the same numbers.
// ============================================================================
import { ENTRY_BY_ID, ENTRY_CATALOG } from './catalog'
import type { Tier } from './types'

export type Row = Record<string, string>
export type Tables = Record<string, Row[]>

export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface RoleSpec {
  name: string; text: string; module: string; entries: string[]
  tcodeOverride?: [string, string][]          // replaces S_TCODE rows (wildcards / ranges = bloat)
  fieldOverride?: Record<string, [string, string][]>  // "OBJ|FIELD" -> rows
  extra?: [string, string, string, string][]  // obj, field, low, high
}

export const ORG: Record<string, [string, string, string, string][]> = {
  FI: [['F_BKPF_BUK', 'BUKRS', '1000', '1999']], CO: [['K_CSKS', 'KOKRS', '1000', '']],
  MM: [['M_BEST_EKO', 'EKORG', '1000', '1100'], ['M_MSEG_WWA', 'WERKS', '1000', '1999']],
  SD: [['V_VBAK_VKO', 'VKORG', '1000', '1200']], PP: [['C_AFKO_AWK', 'WERKS', '1000', '1999']],
  WM: [['L_LGNUM', 'LGNUM', '100', '199']], HR: [['P_ORGIN', 'PERSA', '1000', '1999']], BC: [], BW: [['S_RS_COMP', 'RSINFOAREA', '*', '']]
}

export const ROLE_SPECS: RoleSpec[] = [
  // FI
  { name: 'Z_FI_AP_CLERK', text: 'Accounts Payable Clerk', module: 'FI', entries: ['FB60', 'F-53', 'FBL1N', 'FK03', 'FB03'] },
  { name: 'Z_FI_AR_CLERK', text: 'Accounts Receivable Clerk', module: 'FI', entries: ['FB70', 'FB03', 'FBL3N'] },
  { name: 'Z_FI_GL_ACCOUNTANT', text: 'General Ledger Accountant', module: 'FI', entries: ['FB50', 'FS00', 'FBL3N', 'FB03', 'F110'] },
  { name: 'Z_FI_DISPLAY', text: 'FI Display (all company codes)', module: 'FI', entries: ['FB03', 'FBL1N', 'FBL3N', 'FK03'], tcodeOverride: [['FB01', 'FB99'], ['FBL1N', ''], ['FBL3N', ''], ['FK03', '']], fieldOverride: { 'F_BKPF_BUK|ACTVT': [['*', '']] } },
  { name: 'Z_FI_PAYMENT_APPROVER', text: 'Bank Payment Approver (Fiori)', module: 'FI', entries: ['FAP_APPROVEBANKPAYMENTS_SRV', 'FB03'] },
  { name: 'Z_FI_ASSET_ACCT', text: 'Asset Accountant', module: 'FI', entries: ['AS01', 'AJAB', 'FB03'] },
  { name: 'Z_FI_VENDOR_MASTER', text: 'Vendor Master Data Steward', module: 'FI', entries: ['XK01', 'FK03'] },
  // CO
  { name: 'Z_CO_CONTROLLER', text: 'Cost Controller', module: 'CO', entries: ['KS01', 'CK11N', 'KP06', 'KSB1', 'S_ALR_87013611'] },
  { name: 'Z_CO_PLANNER', text: 'Cost Center Planner', module: 'CO', entries: ['KP06', 'KSB1'] },
  { name: 'Z_CO_REPORTING', text: 'CO Reporting', module: 'CO', entries: ['KSB1', 'S_ALR_87013611'], fieldOverride: { 'K_CSKS|ACTVT': [['01', '03']] } },
  // MM
  { name: 'Z_MM_BUYER', text: 'Purchasing Buyer', module: 'MM', entries: ['ME21N', 'ME22N', 'ME23N', 'ME2N', 'MM_PUR_PO_MAINT_V2_SRV'] },
  { name: 'Z_MM_PO_APPROVER', text: 'PO / PR Release Approver', module: 'MM', entries: ['ME29N', 'ME54N', 'ME23N'], fieldOverride: { 'M_BEST_BSA|ACTVT': [['01', ''], ['02', ''], ['03', '']] } },
  { name: 'Z_MM_MATERIAL_MASTER', text: 'Material Master Maintenance', module: 'MM', entries: ['MM01', 'MM02', 'MM03'] },
  { name: 'Z_MM_GOODS_RECEIPT', text: 'Goods Receipt Clerk', module: 'MM', entries: ['MIGO', 'MB52', 'ME23N'] },
  { name: 'Z_MM_INVENTORY', text: 'Inventory Counter', module: 'MM', entries: ['MI04', 'MB52', 'MM03'] },
  { name: 'Z_MM_DISPLAY', text: 'MM Display', module: 'MM', entries: ['ME23N', 'ME2N', 'MM03', 'MB52'], fieldOverride: { 'M_BEST_BSA|ACTVT': [['*', '']], 'M_MATE_STA|ACTVT': [['01', '03']] } },
  // SD
  { name: 'Z_SD_ORDER_ENTRY', text: 'Sales Order Entry', module: 'SD', entries: ['VA01', 'VA02', 'VA03', 'VA05'] },
  { name: 'Z_SD_BILLING', text: 'Billing Clerk', module: 'SD', entries: ['VF01', 'VF03', 'VA03'] },
  { name: 'Z_SD_PRICING', text: 'Pricing Analyst', module: 'SD', entries: ['VK11', 'VA03'] },
  { name: 'Z_SD_SHIPPING', text: 'Shipping Specialist', module: 'SD', entries: ['VL01N', 'VL02N', 'VA03'] },
  { name: 'Z_SD_CREDIT_MGMT', text: 'Credit Manager', module: 'SD', entries: ['FD32', 'VA03', 'VA05'] },
  { name: 'Z_SD_DISPLAY', text: 'SD Display', module: 'SD', entries: ['VA03', 'VA05', 'VF03'], tcodeOverride: [['VA0*', ''], ['VF03', '']] },
  // PP
  { name: 'Z_PP_PLANNER', text: 'Production Planner', module: 'PP', entries: ['MD01', 'MD04', 'CO01', 'CO02', 'CO03'] },
  { name: 'Z_PP_SHOPFLOOR', text: 'Shop Floor Confirmation', module: 'PP', entries: ['CO11N', 'CO03'] },
  { name: 'Z_PP_BOM_ENGINEER', text: 'BOM Engineer', module: 'PP', entries: ['CS01', 'CS03'] },
  { name: 'Z_PP_DISPLAY', text: 'PP Display', module: 'PP', entries: ['CO03', 'MD04', 'CS03'], fieldOverride: { 'C_AFKO_AWK|ACTVT': [['*', '']] } },
  // WM
  { name: 'Z_WM_SUPERVISOR', text: 'Warehouse Supervisor', module: 'WM', entries: ['LT01', 'LT10', 'LX03', 'LS24'] },
  { name: 'Z_WM_OPERATOR', text: 'Warehouse Operator', module: 'WM', entries: ['LT03', 'LT12', 'LI11N', 'LS24'] },
  { name: 'Z_WM_DISPLAY', text: 'WM Display', module: 'WM', entries: ['LX03', 'LS24'], fieldOverride: { 'L_TCODE|TCD': [['L*', '']] } },
  // HR
  { name: 'Z_HR_ADMIN', text: 'HR Administrator', module: 'HR', entries: ['PA30', 'PA40', 'PA20'] },
  { name: 'Z_HR_PAYROLL', text: 'Payroll Administrator', module: 'HR', entries: ['PC00_M99_CALC', 'PA20'] },
  { name: 'Z_HR_TIME_ADMIN', text: 'Time Administrator', module: 'HR', entries: ['CAT2', 'PT60', 'PA20'] },
  { name: 'Z_HR_MANAGER', text: 'Line Manager (MSS)', module: 'HR', entries: ['HCMFAB_APPROVE_LEAVE_SRV'], fieldOverride: { 'P_ORGIN|AUTHC': [['M', ''], ['W', '']] } },
  { name: 'Z_ESS_EMPLOYEE', text: 'Employee Self-Service', module: 'HR', entries: ['HCMFAB_LEAVE_REQUEST_SRV', 'HCMFAB_MYPAYSTUBS_SRV', 'HCMFAB_TIMESHEET_SRV'] },
  // BC / BW
  { name: 'Z_BC_DEVELOPER', text: 'ABAP Developer', module: 'BC', entries: ['SE38', 'SE80', 'SE11', 'SE37', 'ST22', 'SM37'] },
  { name: 'Z_BC_BASIS_ADMIN', text: 'Basis Administrator', module: 'BC', entries: ['SU01', 'STMS', 'SM37', 'ST22'] },
  { name: 'Z_BC_JOB_MONITOR', text: 'Batch Job Monitor', module: 'BC', entries: ['SM37', 'ST22'], extra: [['S_DEVELOP', 'ACTVT', '*', '']] },
  { name: 'Z_BW_REPORTING', text: 'BW Query Consumer', module: 'BW', entries: ['RSRT'] },
]

export const COMPOSITES: { name: string; text: string; module: string; children: string[] }[] = [
  { name: 'ZC_FI_FULL_ACCOUNTANT', text: 'Composite: Full Accountant', module: 'FI', children: ['Z_FI_AP_CLERK', 'Z_FI_AR_CLERK', 'Z_FI_GL_ACCOUNTANT'] },
  { name: 'ZC_MM_PURCHASING_LEAD', text: 'Composite: Purchasing Lead', module: 'MM', children: ['Z_MM_BUYER', 'Z_MM_PO_APPROVER', 'Z_MM_MATERIAL_MASTER'] },
  { name: 'ZC_SD_SALES_REP', text: 'Composite: Sales Representative', module: 'SD', children: ['Z_SD_ORDER_ENTRY', 'Z_SD_SHIPPING', 'Z_SD_DISPLAY'] },
  { name: 'ZC_PP_PRODUCTION_LEAD', text: 'Composite: Production Lead', module: 'PP', children: ['Z_PP_PLANNER', 'Z_PP_SHOPFLOOR', 'Z_PP_BOM_ENGINEER'] },
  { name: 'ZC_WM_WAREHOUSE_LEAD', text: 'Composite: Warehouse Lead', module: 'WM', children: ['Z_WM_SUPERVISOR', 'Z_WM_OPERATOR'] },
  { name: 'ZC_HR_BUSINESS_PARTNER', text: 'Composite: HR Business Partner', module: 'HR', children: ['Z_HR_ADMIN', 'Z_HR_TIME_ADMIN', 'Z_HR_MANAGER'] },
  { name: 'ZC_SUPPLY_CHAIN_ANALYST', text: 'Composite: Supply Chain Analyst', module: 'MM', children: ['Z_MM_DISPLAY', 'Z_SD_DISPLAY', 'Z_PP_DISPLAY'] },
]

export interface Dept { name: string; module: string; count: number; bundles: [number, string[]][] }
export const DEPTS: Dept[] = [
  { name: 'Finance', module: 'FI', count: 150, bundles: [[0.32, ['Z_FI_AP_CLERK']], [0.2, ['Z_FI_AR_CLERK']], [0.12, ['Z_FI_GL_ACCOUNTANT', 'Z_FI_PAYMENT_APPROVER']], [0.12, ['ZC_FI_FULL_ACCOUNTANT']], [0.14, ['Z_FI_DISPLAY']], [0.05, ['Z_FI_ASSET_ACCT', 'Z_FI_DISPLAY']], [0.05, ['Z_FI_VENDOR_MASTER', 'Z_FI_AP_CLERK']]] },
  { name: 'Controlling', module: 'CO', count: 50, bundles: [[0.35, ['Z_CO_CONTROLLER']], [0.3, ['Z_CO_PLANNER', 'Z_CO_REPORTING']], [0.35, ['Z_CO_REPORTING', 'Z_FI_DISPLAY']]] },
  { name: 'Procurement', module: 'MM', count: 160, bundles: [[0.38, ['Z_MM_BUYER', 'Z_MM_DISPLAY']], [0.14, ['ZC_MM_PURCHASING_LEAD']], [0.16, ['Z_MM_PO_APPROVER']], [0.12, ['Z_MM_MATERIAL_MASTER', 'Z_MM_DISPLAY']], [0.2, ['Z_MM_DISPLAY']]] },
  { name: 'Sales', module: 'SD', count: 200, bundles: [[0.32, ['ZC_SD_SALES_REP']], [0.2, ['Z_SD_ORDER_ENTRY', 'Z_SD_DISPLAY']], [0.12, ['Z_SD_BILLING', 'Z_SD_DISPLAY']], [0.06, ['Z_SD_PRICING']], [0.06, ['Z_SD_CREDIT_MGMT']], [0.24, ['Z_SD_DISPLAY']]] },
  { name: 'Production', module: 'PP', count: 180, bundles: [[0.2, ['Z_PP_PLANNER']], [0.1, ['ZC_PP_PRODUCTION_LEAD']], [0.4, ['Z_PP_SHOPFLOOR', 'Z_PP_DISPLAY']], [0.08, ['Z_PP_BOM_ENGINEER']], [0.22, ['Z_PP_DISPLAY']]] },
  { name: 'Warehouse', module: 'WM', count: 170, bundles: [[0.15, ['Z_WM_SUPERVISOR']], [0.08, ['ZC_WM_WAREHOUSE_LEAD']], [0.45, ['Z_WM_OPERATOR', 'Z_MM_GOODS_RECEIPT']], [0.12, ['Z_MM_INVENTORY', 'Z_WM_DISPLAY']], [0.2, ['Z_WM_DISPLAY']]] },
  { name: 'Human Resources', module: 'HR', count: 60, bundles: [[0.35, ['Z_HR_ADMIN']], [0.15, ['Z_HR_PAYROLL']], [0.25, ['Z_HR_TIME_ADMIN']], [0.25, ['ZC_HR_BUSINESS_PARTNER']]] },
  { name: 'IT', module: 'BC', count: 50, bundles: [[0.5, ['Z_BC_DEVELOPER']], [0.2, ['Z_BC_BASIS_ADMIN']], [0.3, ['Z_BC_JOB_MONITOR']]] },
  { name: 'Supply Chain Mgmt', module: 'MM', count: 80, bundles: [[0.6, ['ZC_SUPPLY_CHAIN_ANALYST']], [0.25, ['ZC_SUPPLY_CHAIN_ANALYST', 'Z_HR_MANAGER']], [0.15, ['Z_MM_DISPLAY', 'Z_HR_MANAGER']]] },
  { name: 'Corporate Services', module: 'HR', count: 100, bundles: [[0.8, ['Z_ESS_EMPLOYEE']], [0.2, ['Z_ESS_EMPLOYEE', 'Z_HR_MANAGER']]] },
]

export const FIRST = ['James', 'Mary', 'John', 'Patricia', 'Robert', 'Jennifer', 'Michael', 'Linda', 'David', 'Elizabeth', 'William', 'Barbara', 'Richard', 'Susan', 'Joseph', 'Jessica', 'Thomas', 'Sarah', 'Carlos', 'Karen', 'Daniel', 'Lisa', 'Matthew', 'Nancy', 'Anthony', 'Sandra', 'Mark', 'Ashley', 'Priya', 'Kimberly', 'Hiroshi', 'Emily', 'Lukas', 'Sofia', 'Ahmed', 'Mia', 'Wei', 'Olga', 'Raj', 'Elena', 'Kofi', 'Anna', 'Diego', 'Fatima', 'Sven', 'Ingrid', 'Mateo', 'Chloe', 'Arjun', 'Yuki']
export const LAST = ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez', 'Hernandez', 'Lopez', 'Gonzalez', 'Wilson', 'Anderson', 'Thomas', 'Taylor', 'Moore', 'Jackson', 'Martin', 'Lee', 'Perez', 'Thompson', 'White', 'Harris', 'Sanchez', 'Clark', 'Ramirez', 'Lewis', 'Robinson', 'Walker', 'Young', 'Allen', 'King', 'Wright', 'Scott', 'Torres', 'Nguyen', 'Hill', 'Flores', 'Mueller', 'Schmidt', 'Tanaka', 'Patel', 'Kowalski', 'Novak', 'Rossi', 'Dubois', 'Larsen', 'Okafor']

export interface IfaceSpec { user: string; ustyp: string; sid: string; partner: string; pid: string; origin: string }
export const IFACES: IfaceSpec[] = [
  { user: 'SFDC_RFC', ustyp: 'B', sid: 'PRD_ECC', partner: 'Salesforce Sales Cloud', pid: 'SFDC01', origin: 'NON_SAP_3RD_PARTY' },
  { user: 'SHOPIFY_API', ustyp: 'C', sid: 'PRD_ECC', partner: 'Shopify Plus Storefront', pid: 'SHOP01', origin: 'NON_SAP_3RD_PARTY' },
  { user: 'MES_OPCENTER', ustyp: 'B', sid: 'PRD_ECC', partner: 'Siemens Opcenter MES', pid: 'MES01', origin: 'NON_SAP_3RD_PARTY' },
  { user: 'LIMS_LABWARE', ustyp: 'B', sid: 'PRD_ECC', partner: 'LabWare LIMS', pid: 'LIMS01', origin: 'NON_SAP_3RD_PARTY' },
  { user: 'SNOW_INT', ustyp: 'C', sid: 'PRD_ECC', partner: 'ServiceNow ITSM/FSM', pid: 'SNOW01', origin: 'NON_SAP_3RD_PARTY' },
  { user: 'WORKDAY_TIME', ustyp: 'C', sid: 'PRD_ECC', partner: 'Workday Time Tracking', pid: 'WDAY01', origin: 'NON_SAP_3RD_PARTY' },
  { user: 'EDI_VAN', ustyp: 'B', sid: 'PRD_ECC', partner: 'OpenText EDI VAN', pid: 'EDIVAN01', origin: 'NON_SAP_3RD_PARTY' },
  { user: 'UIPATH_BOT01', ustyp: 'S', sid: 'PRD_ECC', partner: 'UiPath AP Invoice Bot', pid: 'RPA01', origin: 'UNATTENDED_RPA' },
  { user: 'ARIBA_COMM', ustyp: 'C', sid: 'PRD_ECC', partner: 'SAP Ariba Buying', pid: 'ARIBA01', origin: 'LICENSED_SAP_APP' },
  { user: 'SF_EC_INT', ustyp: 'C', sid: 'PRD_ECC', partner: 'SAP SuccessFactors EC', pid: 'SFSF01', origin: 'LICENSED_SAP_APP' },
  { user: 'CONCUR_INT', ustyp: 'C', sid: 'PRD_ECC', partner: 'SAP Concur Expense', pid: 'CNQR01', origin: 'LICENSED_SAP_APP' },
  { user: 'BATCH_FI_JOBS', ustyp: 'B', sid: 'PRD_ECC', partner: 'Internal SM36 Batch Scheduler', pid: 'BATCH', origin: 'INTERNAL_BATCH' },
  { user: 'PI_SHARED_RFC', ustyp: 'B', sid: 'PRD_ECC', partner: 'SAP PO Middleware (shared: Ariba + Coupa + Legacy WMS)', pid: 'PIPO01', origin: 'MIXED' },
  { user: 'BW_EXTRACT', ustyp: 'B', sid: 'PRD_BW', partner: 'BW Extraction (read-only)', pid: 'BWEXT', origin: 'INTERNAL_BATCH' },
]

export const DEMO_EXTRACTION_DATE = '2026-11-30'
export const DEMO_WINDOW_START = '2025-12-01'

function fmtDate(d: Date) { return d.toISOString().slice(0, 10) }
function sapDate(iso: string) { return iso.replace(/-/g, '') }
function addDays(iso: string, n: number) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return fmtDate(d) }

/** Builds the AGR_1251 rows of a single role from its entry list + overrides. */
function roleAuthRows(spec: RoleSpec): [string, string, string, string][] {
  const rows: [string, string, string, string][] = []
  if (spec.tcodeOverride) for (const [lo, hi] of spec.tcodeOverride) rows.push(['S_TCODE', 'TCD', lo, hi])
  const fields = new Map<string, Set<string>>()
  const add = (o: string, f: string, v: string) => { const k = o + '|' + f; if (!fields.has(k)) fields.set(k, new Set()); fields.get(k)!.add(v) }
  for (const id of spec.entries) {
    const e = ENTRY_BY_ID.get(id)!
    if (e.type === 'TCODE' && !spec.tcodeOverride) rows.push(['S_TCODE', 'TCD', id, ''])
    if (e.type === 'FIORI_ODATA') rows.push(['S_SERVICE', 'SRV_NAME', id, ''])
    if (e.type === 'RFC') rows.push(['S_RFC', 'RFC_NAME', id, ''])
    for (const c of e.checks) add(c.obj, c.field, c.val)
  }
  for (const [k, vals] of fields) {
    const [o, f] = k.split('|')
    if (spec.fieldOverride?.[k]) { for (const [lo, hi] of spec.fieldOverride[k]) rows.push([o, f, lo, hi]); continue }
    for (const v of [...vals].sort()) rows.push([o, f, v, ''])
  }
  for (const [k, ov] of Object.entries(spec.fieldOverride ?? {})) {
    if (fields.has(k)) continue
    const [o, f] = k.split('|')
    for (const [lo, hi] of ov) rows.push([o, f, lo, hi])
  }
  for (const x of spec.extra ?? []) rows.push(x)
  for (const x of ORG[spec.module] ?? []) rows.push(x)
  return rows
}

export interface DemoResult { tables: Tables; contractedFue: number; contractedDocs: number }

export function generateDemoLandscape(seed = 20261130): DemoResult {
  const rnd = mulberry32(seed)
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]
  const between = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1))
  const T: Tables = {
    USR02: [], USER_ADDR: [], USR06: [], AGR_DEFINE: [], AGR_AGRS: [], AGR_USERS: [], AGR_1251: [], USOBT_C: [], SUSG: [],
    VBAK: [], VBRK: [], VBFA: [], EKKO: [], RBKP: [], BKPF: [], MKPF: [], AUFK: [], QALS: [], QMEL: [], CATSDB: [], CDHDR: [],
    EDIDC: [], SAP_PASSPORT: [], INTERFACE_REGISTRY: []
  }
  const END = DEMO_EXTRACTION_DATE
  const roleByName = new Map(ROLE_SPECS.map(r => [r.name, r]))

  // ---------------- Roles (AGR_DEFINE / AGR_AGRS / AGR_1251) ----------------
  for (const r of ROLE_SPECS) {
    T.AGR_DEFINE.push({ AGR_NAME: r.name, TEXT: r.text, MODULE: r.module, COMPOSITE: '' })
    roleAuthRows(r).forEach(([o, f, lo, hi], i) => T.AGR_1251.push({
      AGR_NAME: r.name, COUNTER: String(i + 1).padStart(6, '0'), OBJECT: o, AUTH: `T-${r.name.slice(2, 8)}${String(i).padStart(4, '0')}`, FIELD: f, LOW: lo, HIGH: hi, DELETED: ''
    }))
  }
  for (const c of COMPOSITES) {
    T.AGR_DEFINE.push({ AGR_NAME: c.name, TEXT: c.text, MODULE: c.module, COMPOSITE: 'X' })
    for (const ch of c.children) T.AGR_AGRS.push({ AGR_NAME: c.name, CHILD_AGR: ch })
  }
  // ---------------- USOBT_C check surfaces ----------------
  for (const e of ENTRY_CATALOG) {
    const type = e.type === 'TCODE' ? 'TR' : e.type === 'FIORI_ODATA' ? 'HT' : 'FU'
    for (const c of e.checks) T.USOBT_C.push({ NAME: e.id, TYPE: type, OBJECT: c.obj, FIELD: c.field, LOW: c.val, HIGH: '', OKFLAG: 'Y', MODULE: e.module, TEXT: e.text })
  }

  // ---------------- Human dialog users ----------------
  const usedNames = new Set<string>()
  const mkName = () => {
    for (; ;) {
      const f = pick(FIRST), l = pick(LAST)
      let base = (f[0] + l).toUpperCase().slice(0, 10)
      let n = base, i = 1
      while (usedNames.has(n)) n = base.slice(0, 9) + (i++)
      usedNames.add(n)
      return { bname: n, full: `${f} ${l}`, email: `${f}.${l}${n.replace(/\D/g, '')}@demo-enterprise.com`.toLowerCase() }
    }
  }
  const logonRecent = () => addDays(END, -between(0, 25))
  const bundlePick = (d: Dept) => { let x = rnd(), acc = 0; for (const [p, b] of d.bundles) { acc += p; if (x <= acc) return b } return d.bundles[d.bundles.length - 1][1] }

  for (const d of DEPTS) {
    for (let k = 0; k < d.count; k++) {
      const u = mkName()
      const dormant = rnd() < (d.name === 'Corporate Services' ? 0.18 : 0.11)
      const mode = rnd() < 0.5 ? 'full' : rnd() < 0.42 ? 'core' : 'display'
      const roles = [...bundlePick(d)]
      if (d.name !== 'Corporate Services' && d.name !== 'IT' && rnd() < 0.55) roles.push('Z_ESS_EMPLOYEE')
      const inBW = (d.name === 'Supply Chain Mgmt' || d.name === 'Controlling' || d.name === 'Finance' || d.name === 'Sales') && rnd() < 0.45
      const isDev = roles.includes('Z_BC_DEVELOPER')
      const lastLogon = dormant ? addDays(END, -(rnd() < 0.25 ? between(30, 89) : between(120, 540))) : logonRecent()
      const sids: string[] = isDev ? ['PRD_ECC', 'S4_DEV'] : ['PRD_ECC']
      if (inBW) sids.push('PRD_BW')
      for (const sid of sids) {
        T.USR02.push({ SID: sid, MANDT: '100', BNAME: u.bname, USTYP: 'A', UFLAG: '0', GLTGV: '20200101', GLTGB: '99991231', TRDAT: sapDate(sid === 'PRD_ECC' ? lastLogon : addDays(lastLogon, -between(0, 20))), CLASS: d.module })
        T.USR06.push({ SID: sid, BNAME: u.bname, LIC_TYPE: '91' })
      }
      T.USER_ADDR.push({ BNAME: u.bname, NAME_TEXTC: u.full, DEPARTMENT: d.name, SMTP_ADDR: u.email })
      const ecc = isDev ? roles.filter(r => r !== 'Z_BC_DEVELOPER').concat(['Z_BC_JOB_MONITOR']) : roles
      for (const r of new Set(ecc)) T.AGR_USERS.push({ SID: 'PRD_ECC', AGR_NAME: r, UNAME: u.bname, FROM_DAT: '20230101', TO_DAT: '99991231' })
      if (isDev) T.AGR_USERS.push({ SID: 'S4_DEV', AGR_NAME: 'Z_BC_DEVELOPER', UNAME: u.bname, FROM_DAT: '20230101', TO_DAT: '99991231' })
      if (inBW) T.AGR_USERS.push({ SID: 'PRD_BW', AGR_NAME: 'Z_BW_REPORTING', UNAME: u.bname, FROM_DAT: '20230101', TO_DAT: '99991231' })
      // a historic, already-expired assignment (must be ignored by the engine)
      if (rnd() < 0.06) T.AGR_USERS.push({ SID: 'PRD_ECC', AGR_NAME: 'Z_FI_GL_ACCOUNTANT', UNAME: u.bname, FROM_DAT: '20210101', TO_DAT: '20240630' })
      if (dormant) continue
      // ---- SUSG / ST03N footprint ----
      const allowed = (t: Tier) => mode === 'full' ? true : mode === 'core' ? (t === 'CORE' || t === 'SELF_SERVICE') : t === 'SELF_SERVICE'
      const singles = new Set<string>()
      for (const r of ecc) { const comp = COMPOSITES.find(c => c.name === r); if (comp) comp.children.forEach(c => singles.add(c)); else singles.add(r) }
      const execs = new Map<string, { sid: string; n: number }>()
      for (const r of singles) {
        const spec = roleByName.get(r)!
        const cands = spec.entries.filter(e => allowed(ENTRY_BY_ID.get(e)!.tier))
        for (const e of cands) if (rnd() < 0.72) execs.set(e, { sid: 'PRD_ECC', n: between(3, 2400) })
        if (cands.length && ![...execs.keys()].some(e => cands.includes(e))) execs.set(cands[0], { sid: 'PRD_ECC', n: between(3, 400) })
      }
      if (isDev) for (const e of ['SE38', 'SE80', 'SE11', 'SE37']) if (rnd() < 0.8) execs.set(e, { sid: 'S4_DEV', n: between(50, 4000) })
      if (inBW && rnd() < 0.8) execs.set('RSRT', { sid: 'PRD_BW', n: between(5, 900) })
      for (const [e, x] of execs) {
        const ent = ENTRY_BY_ID.get(e)!
        T.SUSG.push({ SID: x.sid, ACCOUNT: u.bname, ENTRY_ID: e, ENTRY_TYPE: ent.type === 'TCODE' ? 'TCODE' : ent.type === 'FIORI_ODATA' ? 'ODATA' : 'RFC', COUNTER: String(x.n), LAST_USED: sapDate(addDays(lastLogon, -between(0, 60))) })
      }
    }
  }
  // locked / expired human accounts (excluded from direct FUE)
  for (let k = 0; k < 72; k++) {
    const u = mkName()
    const reason = k < 48 ? 'LOCK' : 'EXPIRED'
    T.USR02.push({ SID: k % 5 === 0 ? 'PRD_BW' : 'PRD_ECC', MANDT: '100', BNAME: u.bname, USTYP: 'A', UFLAG: reason === 'LOCK' ? (k % 3 === 0 ? '128' : '64') : '0', GLTGV: '20190101', GLTGB: reason === 'EXPIRED' ? sapDate(addDays(END, -between(10, 400))) : '99991231', TRDAT: sapDate(addDays(END, -between(200, 900))), CLASS: '' })
    T.USER_ADDR.push({ BNAME: u.bname, NAME_TEXTC: u.full, DEPARTMENT: pick(DEPTS).name, SMTP_ADDR: u.email })
    T.AGR_USERS.push({ SID: 'PRD_ECC', AGR_NAME: pick(ROLE_SPECS).name, UNAME: u.bname, FROM_DAT: '20200101', TO_DAT: '99991231' })
  }

  // ---------------- Technical / interface users ----------------
  for (const i of IFACES) {
    T.USR02.push({ SID: i.sid, MANDT: '100', BNAME: i.user, USTYP: i.ustyp, UFLAG: '0', GLTGV: '20200101', GLTGB: '99991231', TRDAT: sapDate(END), CLASS: 'TECH' })
    T.INTERFACE_REGISTRY.push({ SID: i.sid, BNAME: i.user, PARTNER_SYSTEM: i.partner, PARTNER_ID: i.pid, ORIGIN_CATEGORY: i.origin })
  }

  // ---------------- Digital Access documents ----------------
  let seq = 100000
  const num = (prefix: string) => `${prefix}${String(seq++).padStart(8, '0')}`
  const days: string[] = []
  for (let d = DEMO_WINDOW_START; d <= END; d = addDays(d, 1)) days.push(d)
  const weekday = (d: string) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6 }
  const pois = (mean: number) => { let n = 0; const L = Math.exp(-mean); let p = 1; do { n++; p *= rnd() } while (p > L); return n - 1 }
  const each = (mean: number, onlyWeekdays: boolean, fn: (day: string) => void) => {
    for (const d of days) { if (onlyWeekdays && !weekday(d)) continue; const n = pois(mean); for (let i = 0; i < n; i++) fn(d) }
  }
  const passport = (doc: string, comp: string) => T.SAP_PASSPORT.push({ DOC_NUMBER: doc, PASSPORT_COMPONENT: comp })

  // Salesforce: sales orders, auto follow-on billing (VBFA) + FI (AWKEY)
  each(9, true, d => {
    const so = num('SO'); T.VBAK.push({ VBELN: so, ERDAT: sapDate(d), ERNAM: 'SFDC_RFC', AUART: 'ZSF', VKORG: '1000' })
    if (rnd() < 0.85) {
      const inv = num('BI'); const d2 = addDays(d, between(1, 4)); if (d2 > END) return
      T.VBRK.push({ VBELN: inv, ERDAT: sapDate(d2), ERNAM: 'SFDC_RFC', FKART: 'F2' })
      T.VBFA.push({ VBELV: so, VBELN: inv, VBTYP_N: 'M' })
      T.BKPF.push({ BELNR: num('FI'), BUKRS: '1000', CPUDT: sapDate(d2), USNAM: 'SFDC_RFC', AWKEY: inv, LINE_ITEMS: String(between(2, 5)) })
    }
    if (rnd() < 0.2) T.CDHDR.push({ OBJECTCLAS: 'VERKBELEG', OBJECTID: so, USERNAME: 'SFDC_RFC', UDATE: sapDate(addDays(d, 1) > END ? d : addDays(d, 1)), CHANGE_IND: 'U' })
  })
  // Shopify: webshop orders (very chatty, 7 days/week) + incoming payments (FI line items)
  each(11, false, d => {
    const so = num('SO'); T.VBAK.push({ VBELN: so, ERDAT: sapDate(d), ERNAM: 'SHOPIFY_API', AUART: 'ZWEB', VKORG: '1100' })
    T.BKPF.push({ BELNR: num('FI'), BUKRS: '1100', CPUDT: sapDate(d), USNAM: 'SHOPIFY_API', AWKEY: '', LINE_ITEMS: '2' })
    if (rnd() < 0.9) { const inv = num('BI'); T.VBRK.push({ VBELN: inv, ERDAT: sapDate(d), ERNAM: 'SHOPIFY_API', FKART: 'F2' }); T.VBFA.push({ VBELV: so, VBELN: inv, VBTYP_N: 'M' }) }
  })
  // MES: production orders + backflush goods movements (follow-on) + independent receipts
  each(4, true, d => {
    const po = num('PO'); T.AUFK.push({ AUFNR: po, ERDAT: sapDate(d), ERNAM: 'MES_OPCENTER', AUART: 'PP01' })
    T.MKPF.push({ MBLNR: num('MD'), CPUDT: sapDate(d), USNAM: 'MES_OPCENTER', REF_DOC: po, LINE_ITEMS: String(between(3, 8)) })
  })
  each(2, true, d => T.MKPF.push({ MBLNR: num('MD'), CPUDT: sapDate(d), USNAM: 'MES_OPCENTER', REF_DOC: '', LINE_ITEMS: String(between(1, 4)) }))
  each(2.2, true, d => T.QALS.push({ PRUEFLOS: num('QL'), ENSTEHDAT: sapDate(d), ERSTELLER: 'LIMS_LABWARE' }))
  each(2.8, true, d => T.QMEL.push({ QMNUM: num('QN'), ERDAT: sapDate(d), ERNAM: 'SNOW_INT', QMART: 'M1' }))
  each(3.5, true, d => T.CATSDB.push({ COUNTER: num('CT'), ERSDA: sapDate(d), ERNAM: 'WORKDAY_TIME' }))
  // EDI inbound ORDERS IDocs -> sales orders
  each(4, true, d => {
    const so = num('SO'), idoc = num('ID')
    T.VBAK.push({ VBELN: so, ERDAT: sapDate(d), ERNAM: 'EDI_VAN', AUART: 'ZEDI', VKORG: '1000' })
    T.EDIDC.push({ DOCNUM: idoc, CREDAT: sapDate(d), SNDPRN: 'EDIVAN01', MESTYP: 'ORDERS', DIRECT: '2', REF_DOC: so })
  })
  // UiPath bot: supplier invoices + follow-on FI documents
  each(4.5, true, d => {
    const inv = num('IV'); T.RBKP.push({ BELNR: inv, CPUDT: sapDate(d), USNAM: 'UIPATH_BOT01' })
    T.BKPF.push({ BELNR: num('FI'), BUKRS: '1000', CPUDT: sapDate(d), USNAM: 'UIPATH_BOT01', AWKEY: inv, LINE_ITEMS: String(between(2, 6)) })
  })
  // Licensed SAP apps (SAP Passport present)
  each(6, true, d => { const po = num('PU'); T.EKKO.push({ EBELN: po, AEDAT: sapDate(d), ERNAM: 'ARIBA_COMM', BSART: 'NB' }); passport(po, 'SAP_ARIBA') })
  each(7, true, d => { const c = num('CT'); T.CATSDB.push({ COUNTER: c, ERSDA: sapDate(d), ERNAM: 'SF_EC_INT' }); passport(c, 'SAP_SUCCESSFACTORS') })
  each(4, true, d => { const f = num('FI'); T.BKPF.push({ BELNR: f, BUKRS: '1000', CPUDT: sapDate(d), USNAM: 'CONCUR_INT', AWKEY: '', LINE_ITEMS: String(between(2, 6)) }); passport(f, 'SAP_CONCUR') })
  // Internal batch
  each(2, false, d => T.BKPF.push({ BELNR: num('FI'), BUKRS: '1000', CPUDT: sapDate(d), USNAM: 'BATCH_FI_JOBS', AWKEY: '', LINE_ITEMS: String(between(8, 40)) }))
  each(1, false, d => T.MKPF.push({ MBLNR: num('MD'), CPUDT: sapDate(d), USNAM: 'BATCH_FI_JOBS', REF_DOC: '', LINE_ITEMS: String(between(5, 20)) }))
  // MIXED shared PI/PO user
  each(3, true, d => { const po = num('PU'); T.EKKO.push({ EBELN: po, AEDAT: sapDate(d), ERNAM: 'PI_SHARED_RFC', BSART: 'NB' }); if (rnd() < 0.62) passport(po, 'SAP_ARIBA') })
  each(1.2, true, d => T.QMEL.push({ QMNUM: num('QN'), ERDAT: sapDate(d), ERNAM: 'PI_SHARED_RFC', QMART: 'Q1' }))
  each(1.5, true, d => { const so = num('SO'); T.VBAK.push({ VBELN: so, ERDAT: sapDate(d), ERNAM: 'PI_SHARED_RFC', AUART: 'ZOR', VKORG: '1000' }); if (rnd() < 0.3) passport(so, 'SAP_COMMERCE') })

  applyDemoEccLicences(T)
  return { tables: T, contractedFue: 1000, contractedDocs: 18000 }
}

// ---------------------------------------------------------------------------
// v1.7: ECC licence data for the demo (USR06 licence types + ECC_LICENSES entitlements).
// Deterministic post-pass without the PRNG, so every other demo figure stays as in v1.6.
// Codes follow the suite's default code table (shared/ecc.ts): CA Developer, CB Professional,
// CC Limited Professional, CD Employee; a few users are left unclassified on purpose.
// ---------------------------------------------------------------------------
export function fnv1a(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}

export const DEMO_ECC_LICENSES: Row[] = [
  { KIND: 'USER', CODE: 'CA', NAME: 'SAP Application Developer', METRIC: 'Named users', LICENSED_QTY: '60', MEASURED_QTY: '', S4_TARGET: '', STATUS: '', UNIT_PRICE: '', NOTES: 'Demo entitlement' },
  { KIND: 'USER', CODE: 'CB', NAME: 'SAP Application Professional', METRIC: 'Named users', LICENSED_QTY: '820', MEASURED_QTY: '', S4_TARGET: '', STATUS: '', UNIT_PRICE: '', NOTES: 'Demo entitlement' },
  { KIND: 'USER', CODE: 'CC', NAME: 'SAP Application Limited Professional', METRIC: 'Named users', LICENSED_QTY: '300', MEASURED_QTY: '', S4_TARGET: '', STATUS: '', UNIT_PRICE: '', NOTES: 'Demo entitlement' },
  { KIND: 'USER', CODE: 'CD', NAME: 'SAP Employee (ESS)', METRIC: 'Named users', LICENSED_QTY: '600', MEASURED_QTY: '', S4_TARGET: '', STATUS: '', UNIT_PRICE: '', NOTES: 'Demo entitlement' },
  { KIND: 'ENGINE', CODE: 'HR_PAYROLL', NAME: 'SAP Payroll Processing', METRIC: 'Employee master records', LICENSED_QTY: '2500', MEASURED_QTY: '2214', S4_TARGET: 'SAP S/4HANA HCM compatibility scope or SAP SuccessFactors Employee Central Payroll', STATUS: 'REVIEW', UNIT_PRICE: '', NOTES: 'Demo assumption: HCM roadmap decision pending' },
  { KIND: 'ENGINE', CODE: 'TRM', NAME: 'SAP Treasury and Risk Management', METRIC: 'Revenue (EUR m)', LICENSED_QTY: '2000', MEASURED_QTY: '1850', S4_TARGET: 'SAP S/4HANA Treasury and Risk Management', STATUS: 'CONVERT', UNIT_PRICE: '', NOTES: 'Demo assumption' },
  { KIND: 'ENGINE', CODE: 'BATCH_MGMT', NAME: 'Batch Management for process industries', METRIC: 'Revenue (EUR m)', LICENSED_QTY: '2000', MEASURED_QTY: '1850', S4_TARGET: 'SAP S/4HANA base scope', STATUS: 'INCLUDED', UNIT_PRICE: '', NOTES: 'Demo assumption: confirm in order form' },
  { KIND: 'ENGINE', CODE: 'WM', NAME: 'Warehouse Management (LE-WM)', METRIC: 'Warehouse numbers', LICENSED_QTY: '4', MEASURED_QTY: '3', S4_TARGET: 'SAP Extended Warehouse Management (embedded)', STATUS: 'REVIEW', UNIT_PRICE: '', NOTES: 'Demo assumption: basic vs advanced EWM scope' },
  { KIND: 'ENGINE', CODE: 'BW_RUNTIME', NAME: 'SAP NetWeaver BW runtime', METRIC: 'Users', LICENSED_QTY: '400', MEASURED_QTY: '310', S4_TARGET: 'SAP BW/4HANA or SAP Datasphere', STATUS: 'REVIEW', UNIT_PRICE: '', NOTES: 'Demo assumption' },
  { KIND: 'ENGINE', CODE: 'SRM', NAME: 'SAP SRM 7.0 (legacy procurement)', METRIC: 'Users', LICENSED_QTY: '150', MEASURED_QTY: '0', S4_TARGET: 'Not needed (procurement runs in SAP Ariba)', STATUS: 'RETIRE', UNIT_PRICE: '', NOTES: 'Demo assumption' },
]

export function applyDemoEccLicences(T: Tables): void {
  const roles = new Map<string, Set<string>>()
  for (const a of T.AGR_USERS ?? []) {
    if (a.SID !== 'PRD_ECC' || a.TO_DAT !== '99991231') continue
    const s = roles.get(a.UNAME) ?? new Set<string>(); s.add(a.AGR_NAME); roles.set(a.UNAME, s)
  }
  const codeFor = (bname: string): string => {
    const rs = roles.get(bname)
    if (rs && rs.size > 0 && [...rs].every(r => r === 'Z_ESS_EMPLOYEE')) return 'CD'
    const h = fnv1a(bname) % 100
    return h < 64 ? 'CB' : h < 86 ? 'CC' : h < 92 ? 'CD' : h < 96 ? '' : 'CB'
  }
  const out: Row[] = []
  for (const r of T.USR06 ?? []) {
    const c = r.SID === 'S4_DEV' ? 'CA' : codeFor(r.BNAME)
    if (c) out.push({ SID: r.SID, BNAME: r.BNAME, LIC_TYPE: c })
  }
  for (const u of T.USR02 ?? []) {
    if (u.USTYP === 'A' && (u.UFLAG !== '0' || u.GLTGB !== '99991231')) out.push({ SID: u.SID, BNAME: u.BNAME, LIC_TYPE: fnv1a(u.BNAME) % 4 === 0 ? 'CC' : 'CB' })
  }
  T.USR06 = out
  T.ECC_LICENSES = DEMO_ECC_LICENSES.map(r => ({ ...r }))
}

// ---------------------------------------------------------------------------
// CSV serialisation (for the downloadable demo extract pack)
// ---------------------------------------------------------------------------
export function tableToCsv(rows: Row[]): string {
  if (!rows.length) return ''
  const cols = Object.keys(rows[0])
  const esc = (v: string) => /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v
  return [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c] ?? '')).join(','))].join('\n')
}
