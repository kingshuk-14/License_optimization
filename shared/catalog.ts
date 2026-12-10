// ============================================================================
// SAP reference catalog used for (a) the default FUE classification ruleset,
// (b) the USOBT_C / TSTCA check-surface defaults and (c) the demo landscape.
// ============================================================================
import type { Tier } from './types'

export interface CheckDef { obj: string; field: string; val: string }
export interface EntryDef { id: string; type: 'TCODE' | 'FIORI_ODATA' | 'RFC'; module: string; tier: Tier; text: string; checks: CheckDef[] }

const c = (obj: string, field: string, val: string): CheckDef => ({ obj, field, val })
const T = (id: string, module: string, tier: Tier, text: string, ...checks: CheckDef[]): EntryDef => ({ id, type: 'TCODE', module, tier, text, checks })
const F = (id: string, module: string, tier: Tier, text: string, ...checks: CheckDef[]): EntryDef => ({ id, type: 'FIORI_ODATA', module, tier, text, checks })
const R = (id: string, module: string, tier: Tier, text: string, ...checks: CheckDef[]): EntryDef => ({ id, type: 'RFC', module, tier, text, checks })

export const ENTRY_CATALOG: EntryDef[] = [
  // ---------------- FI ----------------
  T('FB50', 'FI', 'ADVANCED', 'Enter G/L Account Document', c('F_BKPF_BUK', 'ACTVT', '01')),
  T('FB60', 'FI', 'ADVANCED', 'Enter Vendor Invoice', c('F_BKPF_BUK', 'ACTVT', '01'), c('F_BKPF_KOA', 'ACTVT', '01')),
  T('FB70', 'FI', 'ADVANCED', 'Enter Customer Invoice', c('F_BKPF_BUK', 'ACTVT', '01'), c('F_BKPF_KOA', 'ACTVT', '01')),
  T('FB02', 'FI', 'ADVANCED', 'Change Accounting Document', c('F_BKPF_BUK', 'ACTVT', '02')),
  T('F-53', 'FI', 'ADVANCED', 'Post Outgoing Payment', c('F_BKPF_BUK', 'ACTVT', '01')),
  T('F110', 'FI', 'ADVANCED', 'Automatic Payment Run', c('F_REGU_BUK', 'FBTCH', '21')),
  T('FS00', 'FI', 'ADVANCED', 'G/L Account Master Maintenance', c('F_SKA1_BUK', 'ACTVT', '02')),
  T('XK01', 'FI', 'ADVANCED', 'Create Vendor (Central)', c('F_LFA1_BUK', 'ACTVT', '01')),
  T('AS01', 'FI', 'ADVANCED', 'Create Asset Master', c('A_S_ANLKL', 'ACTVT', '01')),
  T('AJAB', 'FI', 'ADVANCED', 'Asset Year-End Closing', c('A_PERI_BUK', 'ACTVT', '01')),
  T('FB03', 'FI', 'SELF_SERVICE', 'Display Accounting Document', c('F_BKPF_BUK', 'ACTVT', '03')),
  T('FBL1N', 'FI', 'SELF_SERVICE', 'Vendor Line Items', c('F_BKPF_BUK', 'ACTVT', '03')),
  T('FBL3N', 'FI', 'SELF_SERVICE', 'G/L Account Line Items', c('F_BKPF_BUK', 'ACTVT', '03')),
  T('FK03', 'FI', 'SELF_SERVICE', 'Display Vendor', c('F_LFA1_BUK', 'ACTVT', '03')),
  F('FAP_APPROVEBANKPAYMENTS_SRV', 'FI', 'SELF_SERVICE', 'Fiori: Approve Bank Payments', c('F_PAYRQ', 'ACTVT', '43')),
  // ---------------- CO ----------------
  T('KS01', 'CO', 'ADVANCED', 'Create Cost Center', c('K_CSKS', 'ACTVT', '01')),
  T('CK11N', 'CO', 'ADVANCED', 'Create Material Cost Estimate', c('K_KEKO', 'ACTVT', '01')),
  T('KP06', 'CO', 'ADVANCED', 'Cost Center Planning', c('K_CSKS_PLA', 'ACTVT', '02')),
  T('KSB1', 'CO', 'SELF_SERVICE', 'Cost Center Actual Line Items', c('K_CSKS', 'ACTVT', '03')),
  T('S_ALR_87013611', 'CO', 'SELF_SERVICE', 'Cost Centers: Actual/Plan/Variance', c('K_CSKS', 'ACTVT', '03')),
  // ---------------- MM ----------------
  T('ME21N', 'MM', 'ADVANCED', 'Create Purchase Order', c('M_BEST_BSA', 'ACTVT', '01')),
  T('ME22N', 'MM', 'ADVANCED', 'Change Purchase Order', c('M_BEST_BSA', 'ACTVT', '02')),
  T('MM01', 'MM', 'CORE', 'Create Material', c('M_MATE_STA', 'ACTVT', '01')),
  T('MM02', 'MM', 'CORE', 'Change Material', c('M_MATE_STA', 'ACTVT', '02')),
  T('ME29N', 'MM', 'SELF_SERVICE', 'Release Purchase Order', c('M_EINK_FRG', 'FRGCO', '01')),
  T('ME54N', 'MM', 'SELF_SERVICE', 'Release Purchase Requisition', c('M_EINK_FRG', 'FRGCO', '01')),
  T('MIGO', 'MM', 'SELF_SERVICE', 'Goods Movement', c('M_MSEG_BWA', 'ACTVT', '01')),
  T('MI04', 'MM', 'SELF_SERVICE', 'Enter Inventory Count', c('M_ISEG_WIB', 'ACTVT', '01')),
  T('ME23N', 'MM', 'SELF_SERVICE', 'Display Purchase Order', c('M_BEST_BSA', 'ACTVT', '03')),
  T('ME2N', 'MM', 'SELF_SERVICE', 'Purchase Orders by PO Number', c('M_BEST_BSA', 'ACTVT', '03')),
  T('MM03', 'MM', 'SELF_SERVICE', 'Display Material', c('M_MATE_STA', 'ACTVT', '03')),
  T('MB52', 'MM', 'SELF_SERVICE', 'Warehouse Stocks of Material', c('M_MSEG_LGO', 'ACTVT', '03')),
  F('MM_PUR_PO_MAINT_V2_SRV', 'MM', 'ADVANCED', 'Fiori: Manage Purchase Orders', c('M_BEST_BSA', 'ACTVT', '02')),
  // ---------------- SD ----------------
  T('VA01', 'SD', 'CORE', 'Create Sales Order', c('V_VBAK_VKO', 'ACTVT', '01')),
  T('VA02', 'SD', 'CORE', 'Change Sales Order', c('V_VBAK_VKO', 'ACTVT', '02')),
  T('VF01', 'SD', 'CORE', 'Create Billing Document', c('V_VBRK_VKO', 'ACTVT', '01')),
  T('VK11', 'SD', 'CORE', 'Create Condition Record', c('V_KONH_VKO', 'ACTVT', '01')),
  T('FD32', 'SD', 'ADVANCED', 'Change Customer Credit Management', c('F_KNKA_MAN', 'ACTVT', '02')),
  T('VL01N', 'SD', 'SELF_SERVICE', 'Create Outbound Delivery', c('V_LIKP_VST', 'ACTVT', '01')),
  T('VL02N', 'SD', 'SELF_SERVICE', 'Change Outbound Delivery', c('V_LIKP_VST', 'ACTVT', '02')),
  T('VA03', 'SD', 'SELF_SERVICE', 'Display Sales Order', c('V_VBAK_VKO', 'ACTVT', '03')),
  T('VA05', 'SD', 'SELF_SERVICE', 'List of Sales Orders', c('V_VBAK_VKO', 'ACTVT', '03')),
  T('VF03', 'SD', 'SELF_SERVICE', 'Display Billing Document', c('V_VBRK_VKO', 'ACTVT', '03')),
  // ---------------- PP ----------------
  T('CO01', 'PP', 'SELF_SERVICE', 'Create Production Order', c('C_AFKO_AWK', 'ACTVT', '01')),
  T('CO02', 'PP', 'SELF_SERVICE', 'Change Production Order', c('C_AFKO_AWK', 'ACTVT', '02')),
  T('MD01', 'PP', 'SELF_SERVICE', 'MRP Run', c('M_MTDI_ORG', 'ACTVT', '01')),
  T('CS01', 'PP', 'CORE', 'Create Bill of Material', c('C_STUE_BER', 'ACTVT', '01')),
  T('CO11N', 'PP', 'SELF_SERVICE', 'Enter Time Ticket for Production Order', c('C_AFRU_AWK', 'ACTVT', '01')),
  T('CO03', 'PP', 'SELF_SERVICE', 'Display Production Order', c('C_AFKO_AWK', 'ACTVT', '03')),
  T('MD04', 'PP', 'SELF_SERVICE', 'Stock/Requirements List', c('M_MTDI_ORG', 'ACTVT', '03')),
  T('CS03', 'PP', 'SELF_SERVICE', 'Display Bill of Material', c('C_STUE_BER', 'ACTVT', '03')),
  // ---------------- WM ----------------
  T('LT01', 'WM', 'SELF_SERVICE', 'Create Transfer Order', c('L_TCODE', 'TCD', 'LT01')),
  T('LT10', 'WM', 'SELF_SERVICE', 'Create Transfer Order from List', c('L_TCODE', 'TCD', 'LT10')),
  T('LT03', 'WM', 'SELF_SERVICE', 'Create TO for Delivery', c('L_TCODE', 'TCD', 'LT03')),
  T('LT12', 'WM', 'SELF_SERVICE', 'Confirm Transfer Order', c('L_TCODE', 'TCD', 'LT12')),
  T('LI11N', 'WM', 'SELF_SERVICE', 'Enter Inventory Count (WM)', c('L_TCODE', 'TCD', 'LI11N')),
  T('LX03', 'WM', 'SELF_SERVICE', 'Bin Status Report', c('L_TCODE', 'TCD', 'LX03')),
  T('LS24', 'WM', 'SELF_SERVICE', 'Display Quants for Material', c('L_TCODE', 'TCD', 'LS24')),
  // ---------------- HR ----------------
  T('PA30', 'HR', 'ADVANCED', 'Maintain HR Master Data', c('P_ORGIN', 'AUTHC', 'W')),
  T('PA40', 'HR', 'ADVANCED', 'Personnel Actions', c('P_ORGIN', 'AUTHC', 'W')),
  T('PC00_M99_CALC', 'HR', 'ADVANCED', 'Start Payroll', c('P_PCLX', 'AUTHC', 'U')),
  T('CAT2', 'HR', 'SELF_SERVICE', 'Time Sheet: Maintain Times', c('P_TCODE', 'TCD', 'CAT2')),
  T('PT60', 'HR', 'CORE', 'Time Evaluation', c('P_TCODE', 'TCD', 'PT60')),
  T('PA20', 'HR', 'SELF_SERVICE', 'Display HR Master Data', c('P_ORGIN', 'AUTHC', 'R')),
  F('HCMFAB_APPROVE_LEAVE_SRV', 'HR', 'SELF_SERVICE', 'Fiori: Approve Leave Requests', c('P_ORGIN', 'AUTHC', 'M')),
  F('HCMFAB_LEAVE_REQUEST_SRV', 'HR', 'SELF_SERVICE', 'Fiori: My Leave Requests', c('P_PERNR', 'AUTHC', 'W')),
  F('HCMFAB_MYPAYSTUBS_SRV', 'HR', 'SELF_SERVICE', 'Fiori: My Paystubs', c('P_PERNR', 'AUTHC', 'R')),
  F('HCMFAB_TIMESHEET_SRV', 'HR', 'SELF_SERVICE', 'Fiori: My Timesheet', c('P_PERNR', 'AUTHC', 'E')),
  // ---------------- BC / Development ----------------
  T('SE38', 'BC', 'DEVELOPER', 'ABAP Editor', c('S_DEVELOP', 'ACTVT', '02')),
  T('SE80', 'BC', 'DEVELOPER', 'Object Navigator', c('S_DEVELOP', 'ACTVT', '02')),
  T('SE11', 'BC', 'DEVELOPER', 'ABAP Dictionary Maintenance', c('S_DEVELOP', 'ACTVT', '02')),
  T('SE37', 'BC', 'ADVANCED', 'Function Builder', c('S_DEVELOP', 'ACTVT', '16')),
  T('SU01', 'BC', 'ADVANCED', 'User Maintenance', c('S_USER_GRP', 'ACTVT', '02')),
  T('STMS', 'BC', 'ADVANCED', 'Transport Management System', c('S_CTS_ADMI', 'CTS_ADMFCT', 'TABL')),
  T('SM37', 'BC', 'SELF_SERVICE', 'Job Overview', c('S_BTCH_JOB', 'JOBACTION', 'LIST')),
  T('ST22', 'BC', 'SELF_SERVICE', 'ABAP Runtime Error Analysis', c('S_ADMI_FCD', 'S_ADMI_FCD', 'ST0R')),
  // ---------------- BW ----------------
  T('RSRT', 'BW', 'SELF_SERVICE', 'BW Query Monitor', c('S_RS_COMP', 'ACTVT', '16')),
  T('RSA1', 'BW', 'ADVANCED', 'Data Warehousing Workbench', c('S_RS_ADMWB', 'ACTVT', '23')),
  // ---------------- RFC surfaces (technical users) ----------------
  R('BAPI_SALESORDER_CREATEFROMDAT2', 'SD', 'CORE', 'RFC: Create Sales Order', c('V_VBAK_VKO', 'ACTVT', '01')),
  R('BAPI_PO_CREATE1', 'MM', 'ADVANCED', 'RFC: Create Purchase Order', c('M_BEST_BSA', 'ACTVT', '01')),
  R('BAPI_GOODSMVT_CREATE', 'MM', 'SELF_SERVICE', 'RFC: Post Goods Movement', c('M_MSEG_BWA', 'ACTVT', '01')),
  R('BAPI_ACC_DOCUMENT_POST', 'FI', 'ADVANCED', 'RFC: Post Accounting Document', c('F_BKPF_BUK', 'ACTVT', '01')),
]

export const ENTRY_BY_ID = new Map(ENTRY_CATALOG.map(e => [e.id, e]))

export interface RuleDef { authObject: string; authField: string; valLow: string; valHigh: string; tier: Tier; description: string }

/**
 * Builds the default, versioned FUE classification ruleset (see RULESET_VERSION).
 * Tiers follow the capability lists of the SAP S/4HANA Cloud Private Edition Service Description
 * Guide (v11 2024, §5): Self-Service = display/approval for all capabilities plus the listed
 * self-service capabilities (goods movement, physical inventory, warehouse, delivery, MRP,
 * production control/execution, time sheet, ...); Core = the listed core capabilities (sales order
 * management, billing, price management, production BOM, master data maintenance, ...); everything else
 * = Advanced. Executing/testing function modules (SE37, S_DEVELOP ACTVT 16) is not add-on development and
 * is Advanced; Developer is reserved for the development tools that create or change repository objects.
 */
export function buildDefaultRuleset(): RuleDef[] {
  const map = new Map<string, RuleDef>()
  const prio: Record<Tier, number> = { DEVELOPER: 4, ADVANCED: 3, CORE: 2, SELF_SERVICE: 1, NONE: 0 }
  const put = (r: RuleDef) => {
    const k = `${r.authObject}|${r.authField}|${r.valLow}|${r.valHigh}`
    const prev = map.get(k)
    if (!prev || prio[r.tier] > prio[prev.tier]) map.set(k, r)
  }
  for (const e of ENTRY_CATALOG) {
    if (e.type === 'TCODE') put({ authObject: 'S_TCODE', authField: 'TCD', valLow: e.id, valHigh: '', tier: e.tier, description: `Start authorization ${e.id} – ${e.text}` })
    if (e.type === 'FIORI_ODATA') put({ authObject: 'S_SERVICE', authField: 'SRV_NAME', valLow: e.id, valHigh: '', tier: e.tier, description: `OData service ${e.text}` })
    for (const ch of e.checks) put({ authObject: ch.obj, authField: ch.field, valLow: ch.val, valHigh: '', tier: e.tier, description: `${e.id}: ${ch.obj}-${ch.field}=${ch.val}` })
  }
  // generic activity semantics: display (03) is self-service; delete (06) is never below CORE and
  // never below any non-display activity (01 create, 02 change, 16 execute, 23 maintain, 43 release, ...)
  // checked by a catalog entry on the same object: tier(06) = max(CORE, highest non-display tier).
  const actvtObjects = new Set<string>()
  for (const e of ENTRY_CATALOG) for (const ch of e.checks) if (ch.field === 'ACTVT') actvtObjects.add(ch.obj)
  for (const obj of actvtObjects) {
    let deleteTier: Tier = 'CORE'
    for (const e of ENTRY_CATALOG)
      if (e.checks.some(ch => ch.obj === obj && ch.field === 'ACTVT' && ch.val !== '03' && ch.val !== '06') && prio[e.tier] > prio[deleteTier]) deleteTier = e.tier
    put({ authObject: obj, authField: 'ACTVT', valLow: '06', valHigh: '', tier: deleteTier, description: `${obj} delete activity` })
    put({ authObject: obj, authField: 'ACTVT', valLow: '03', valHigh: '', tier: 'SELF_SERVICE', description: `${obj} display activity` })
  }
  put({ authObject: 'S_DEVELOP', authField: 'ACTVT', valLow: '01', valHigh: '', tier: 'DEVELOPER', description: 'Create repository objects' })
  put({ authObject: 'S_RFC', authField: 'RFC_NAME', valLow: 'BAPI_SALESORDER_CREATEFROMDAT2', valHigh: '', tier: 'CORE', description: 'RFC sales order create' })
  return [...map.values()].sort((a, b) => (a.authObject + a.authField + a.valLow).localeCompare(b.authObject + b.authField + b.valLow))
}

/**
 * Version of the default ruleset. This is a homemade ruleset aligned to the capability lists of the
 * SAP S/4HANA Cloud Private Edition Service Description Guide (v11 2024, §5). It is NOT SAP's STAR list
 * or the SAP Note 3113382 classification. Snapshots keep the version they were classified with
 * (sap_snapshots.ruleset_version), so rules of earlier versions (e.g. 'SAM4U-STAR-2026.2') stay in the
 * database and still load for those snapshots.
 */
export const RULESET_VERSION = 'RLS-SDG2024-2026.4'
