// Writes database/seed/demo_enterprise_sap_extracts.zip (the demo landscape as SAP table CSVs)
// and backend/src/test/resources/parity/demo-parity.json (golden values for the Java port).
import { writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { zipSync, strToU8 } from 'fflate'
import { DEMO_EXTRACTION_DATE, generateDemoLandscape, tableToCsv } from '../shared/demo'
import { ingestTables } from '../shared/ingest'
import { LicenseModel } from '../shared/engine'
import { runAiOptimizer } from '../shared/ai'
import { DEFAULT_WEIGHTS } from '../shared/types'

const demo = generateDemoLandscape()
const files: Record<string, Uint8Array> = {}
const tableHashes: Record<string, { rows: number; sha256: string }> = {}
const bySid = new Set(['USR02', 'USR06', 'AGR_USERS', 'SUSG'])
for (const [t, rows] of Object.entries(demo.tables)) {
  const csv = tableToCsv(rows)
  tableHashes[t] = { rows: rows.length, sha256: createHash('sha256').update(csv).digest('hex') }
  if (!rows.length) continue
  if (bySid.has(t)) {
    const groups = new Map<string, any[]>()
    for (const row of rows) { const { SID, ...rest } = row; (groups.get(SID) ?? groups.set(SID, []).get(SID)!).push(rest) }
    for (const [s, g] of groups) files[`${s}__${t}.csv`] = strToU8(tableToCsv(g))
  } else files[`${t}.csv`] = strToU8(tableToCsv(rows))
}
writeFileSync('database/seed/demo_enterprise_sap_extracts.zip', zipSync(files, { level: 9 }))

const r = ingestTables(demo.tables, { extractionDate: DEMO_EXTRACTION_DATE, windowMonths: 12, weights: DEFAULT_WEIGHTS })
const u = r.model.users
const sum = (f: (x: any) => number) => Math.round(u.reduce((s, x) => s + f(x), 0) * 1000) / 1000
const lm = new LicenseModel(r.model)
const ai: Record<string, any> = {}
for (const p of ['CONSERVATIVE', 'BALANCED', 'AGGRESSIVE'] as const) {
  const plan = runAiOptimizer(lm, p, null, DEMO_EXTRACTION_DATE)
  ai[p] = { actions: plan.actions.length, fueSaved: plan.impact.fueSaved, daSaved: plan.impact.daSaved, baselineFue: plan.impact.baselineFue, baselineDa: plan.impact.baselineDa }
}
const target = runAiOptimizer(lm, 'BALANCED', 150, DEMO_EXTRACTION_DATE)
const golden = {
  tables: tableHashes,
  stats: { consolidatedUsers: r.stats.consolidatedUsers, interfaces: r.stats.interfaces, excludedAccounts: r.stats.excludedAccounts, roles: r.stats.roles, authRows: r.stats.authRows,
    assignments: r.stats.assignments, execRows: r.stats.execRows, daDocuments: r.stats.daDocuments, trimProposals: r.stats.trimProposals, daStats: r.stats.daStats },
  fue: { assigned: sum(x => x.assignedWeight), active: sum(x => x.activeWeight), dormant: u.filter(x => x.dormant).length },
  daNet: Math.round(r.daDocs.reduce((s, d) => s + d.weightedUnits, 0) * 100) / 100,
  ai, balancedTarget150: { actions: target.actions.length, fueSaved: target.impact.fueSaved },
  // v1.7: ECC accounts (USR02 + USR06) per status and licence type, and the ECC stats block
  ecc: { stats: r.stats.ecc, accountsByStatusAndType: Object.fromEntries([...r.eccAccounts.reduce((m, a) => m.set(`${a.status}|${a.licType}`, (m.get(`${a.status}|${a.licType}`) ?? 0) + 1), new Map<string, number>())].sort((a, b) => a[0].localeCompare(b[0]))),
    linkedAccounts: r.eccAccounts.filter(a => a.userId != null).length, entitlements: (r.stats.eccEntitlements ?? []).length }
}
mkdirSync('backend/src/test/resources/parity', { recursive: true })
writeFileSync('backend/src/test/resources/parity/demo-parity.json', JSON.stringify(golden, null, 2))
console.log(JSON.stringify({ fue: golden.fue, daNet: golden.daNet, ai, t: golden.balancedTarget150 }))
