// Generates a realistic SE16N export of the SAM4U table /SAM4U/BEXDUSE from the demo landscape usage
// (same column layout as the SAM4U user guide: MANDT BNAME PROGRAM_NAME TYP LASTUSEDDATE TASK UNCLASSIFIED SOURCE OBJECT_TYPE OBJECT_NAME)
// plus golden values used by the Java parity test.
//   database/seed/sam4u/<SID>__SAM4U_BEXDUSE.txt               (one tab-delimited export per system)
//   backend/src/test/resources/parity/sam4u/*.txt + sam4u-parity.json
import { mkdirSync, writeFileSync } from 'node:fs'
import { strToU8 } from 'fflate'
import { generateDemoLandscape, DEMO_EXTRACTION_DATE, type Row } from '../shared/demo'
import { ingestTables } from '../shared/ingest'
import { parseUploads } from '../shared/parsers'
import { DEFAULT_WEIGHTS } from '../shared/types'

/** Deterministic 30-char upper-hex pseudo USOBHASH (FNV-1a based) — stands in for SAP's SU24 hash of an external service. */
function hash30(s: string): string {
  let out = '', h = 0x811c9dc5
  for (let round = 0; out.length < 30; round++) {
    for (const ch of s + '#' + round) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0 }
    out += h.toString(16).toUpperCase().padStart(8, '0')
  }
  return out.slice(0, 30)
}

const demo = generateDemoLandscape()
const COLS = ['MANDT', 'BNAME', 'PROGRAM_NAME', 'TYP', 'LASTUSEDDATE', 'TASK', 'UNCLASSIFIED', 'SOURCE', 'OBJECT_TYPE', 'OBJECT_NAME']
const bySid = new Map<string, Row[]>()
const add = (sid: string, r: Row) => (bySid.get(sid) ?? bySid.set(sid, []).get(sid)!).push(r)

// 1) every SUSG row -> one BEXDUSE row (BEXDUSE keeps no counter; LASTUSEDDATE = YYYYMM of last execution)
for (const s of demo.tables.SUSG) {
  const ym = s.LAST_USED.slice(0, 6)
  if (s.ENTRY_TYPE === 'TCODE') add(s.SID, { MANDT: '100', BNAME: s.ACCOUNT, PROGRAM_NAME: s.ENTRY_ID, TYP: 'TR', LASTUSEDDATE: ym, TASK: 'D', UNCLASSIFIED: '', SOURCE: 'M', OBJECT_TYPE: '', OBJECT_NAME: '' })
  else if (s.ENTRY_TYPE === 'RFC') add(s.SID, { MANDT: '100', BNAME: s.ACCOUNT, PROGRAM_NAME: s.ENTRY_ID, TYP: 'RF', LASTUSEDDATE: ym, TASK: 'R', UNCLASSIFIED: '', SOURCE: 'M', OBJECT_TYPE: '', OBJECT_NAME: '' })
  else add(s.SID, { MANDT: '100', BNAME: s.ACCOUNT, PROGRAM_NAME: hash30(s.ENTRY_ID), TYP: 'HT', LASTUSEDDATE: ym, TASK: 'H', UNCLASSIFIED: '', SOURCE: 'S', OBJECT_TYPE: 'IWSV', OBJECT_NAME: s.ENTRY_ID })
}
// 2) records SAM4U collects that ST03N-style extracts do not carry (exercise every mapping branch)
const ecc = demo.tables.USR02.filter(r => r.SID === 'PRD_ECC' && r.USTYP === 'A').map(r => r.BNAME)
const extras: [string, Row][] = [
  ['PRD_ECC', { MANDT: '100', BNAME: ecc[0], PROGRAM_NAME: 'RFITEMGL', TYP: 'RE', LASTUSEDDATE: '202611', TASK: 'D', UNCLASSIFIED: 'X', SOURCE: 'M', OBJECT_TYPE: '', OBJECT_NAME: '' }],
  ['PRD_ECC', { MANDT: '100', BNAME: ecc[1], PROGRAM_NAME: 'RSUSR002', TYP: 'RE', LASTUSEDDATE: '202609', TASK: 'D', UNCLASSIFIED: 'X', SOURCE: 'M', OBJECT_TYPE: '', OBJECT_NAME: '' }],
  ['PRD_ECC', { MANDT: '100', BNAME: ecc[2], PROGRAM_NAME: hash30('FITV_POWL_TRIPS'), TYP: 'HT', LASTUSEDDATE: '202610', TASK: 'H', UNCLASSIFIED: 'X', SOURCE: 'S', OBJECT_TYPE: 'WDYA', OBJECT_NAME: 'FITV_POWL_TRIPS' }],
  ['PRD_ECC', { MANDT: '100', BNAME: ecc[3], PROGRAM_NAME: '<HANDLE RFC>', TYP: 'RE', LASTUSEDDATE: '202611', TASK: 'R', UNCLASSIFIED: 'X', SOURCE: 'M', OBJECT_TYPE: '', OBJECT_NAME: '' }],
  ['PRD_ECC', { MANDT: '100', BNAME: ecc[4], PROGRAM_NAME: 'FB03', TYP: 'TR', LASTUSEDDATE: '202409', TASK: 'D', UNCLASSIFIED: '', SOURCE: 'M', OBJECT_TYPE: '', OBJECT_NAME: '' }],
  ['PRD_ECC', { MANDT: '100', BNAME: 'LEFT_COMPANY', PROGRAM_NAME: 'VA01', TYP: 'TR', LASTUSEDDATE: '202611', TASK: 'D', UNCLASSIFIED: '', SOURCE: 'M', OBJECT_TYPE: '', OBJECT_NAME: '' }],
  ['PRD_ECC', { MANDT: '100', BNAME: ecc[5], PROGRAM_NAME: hash30('UNKNOWN_HTTP'), TYP: 'HT', LASTUSEDDATE: '202611', TASK: 'H', UNCLASSIFIED: 'X', SOURCE: 'S', OBJECT_TYPE: '', OBJECT_NAME: '' }],
]
for (const [sid, r] of extras) add(sid, r)

const files: { name: string; data: Uint8Array }[] = []
mkdirSync('database/seed/sam4u', { recursive: true })
mkdirSync('backend/src/test/resources/parity/sam4u', { recursive: true })
for (const [sid, rows] of [...bySid.entries()].sort()) {
  const txt = [COLS.join('\t'), ...rows.map(r => COLS.map(c => r[c] ?? '').join('\t'))].join('\r\n') + '\r\n'
  const name = `${sid}__SAM4U_BEXDUSE.txt`
  writeFileSync(`database/seed/sam4u/${name}`, txt)
  writeFileSync(`backend/src/test/resources/parity/sam4u/${name}`, txt)
  files.push({ name, data: strToU8(txt) })
}

// golden: demo landscape with SUSG replaced by the SAM4U exports
const parsed = parseUploads(files)
const tables = { ...demo.tables, ...parsed.tables }
delete (tables as any).SUSG
const opt = { extractionDate: DEMO_EXTRACTION_DATE, windowMonths: 12, weights: DEFAULT_WEIGHTS }
const viaSam4u = ingestTables(tables, opt)
const viaSusg = ingestTables(demo.tables, opt)
const tot = (r: typeof viaSusg) => ({
  assigned: r.model.users.reduce((s, u) => s + u.assignedWeight, 0),
  active: r.model.users.reduce((s, u) => s + u.activeWeight, 0),
  dormant: r.model.users.filter(u => u.dormant).length,
})
const golden = { report: parsed.report, sam4u: viaSam4u.stats.sam4u, execRows: viaSam4u.execRows.length, fue: tot(viaSam4u) }
writeFileSync('backend/src/test/resources/parity/sam4u-parity.json', JSON.stringify(golden, null, 2))
console.log(JSON.stringify(golden.report))
console.log('sam4u stats', JSON.stringify(golden.sam4u))
console.log('FUE via SUSG ', JSON.stringify(tot(viaSusg)))
console.log('FUE via SAM4U', JSON.stringify(golden.fue))
const cohorts = (r: typeof viaSusg) => r.model.users.reduce((m: any, u) => (m[u.cohort] = (m[u.cohort] || 0) + 1, m), {})
console.log('cohorts SUSG ', JSON.stringify(cohorts(viaSusg)))
console.log('cohorts SAM4U', JSON.stringify(cohorts(viaSam4u)))
