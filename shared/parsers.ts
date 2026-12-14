// ============================================================================
// Engine A (part 1) — Zero-footprint extract parsers: CSV / TSV / XML / ZIP
// Accepts SE16N / SE16H / RFC_READ_TABLE / SQVI exports. Table name is detected from
// the file name (e.g. "PRD_ECC_USR02.csv", "agr_1251.tsv") or from the header columns.
// ============================================================================
import { unzipSync, strFromU8 } from 'fflate'
import type { Row, Tables } from './demo'

export const KNOWN_TABLES = [
  'USR02', 'USR06', 'USER_ADDR', 'AGR_DEFINE', 'AGR_AGRS', 'AGR_USERS', 'AGR_1251', 'AGR_1252', 'USOBT_C', 'TSTCA', 'SUSG', 'ST03N',
  'STAD', 'VBAK', 'VBRK', 'VBFA', 'EKKO', 'RBKP', 'BKPF', 'MKPF', 'AUFK', 'QALS', 'QMEL', 'CATSDB', 'CDHDR', 'EDIDC',
  'SAP_PASSPORT', 'INTERFACE_REGISTRY',
  // v1.7: ECC entitlements (purchased named users per licence type and engines), see USER_MANUAL ECC chapter
  'ECC_LICENSES',
  // SAM4U extractor add-on: SE16N export of /SAM4U/BEXDUSE (active usage, MONI + STAD)
  'BEXDUSE'
]

const HEADER_SIGNATURES: [string, string[]][] = [
  ['BEXDUSE', ['BNAME', 'PROGRAM_NAME', 'LASTUSEDDATE']],
  ['ECC_LICENSES', ['KIND', 'CODE', 'LICENSED_QTY']],
  ['AGR_1251', ['AGR_NAME', 'OBJECT', 'FIELD', 'LOW']],
  ['AGR_AGRS', ['AGR_NAME', 'CHILD_AGR']],
  ['AGR_USERS', ['AGR_NAME', 'UNAME']],
  ['AGR_DEFINE', ['AGR_NAME', 'TEXT']],
  ['USOBT_C', ['NAME', 'TYPE', 'OBJECT', 'FIELD']],
  ['TSTCA', ['TCODE', 'OBJCT', 'FIELD', 'VALUE']],
  ['SUSG', ['ACCOUNT', 'ENTRY_ID']],
  ['ST03N', ['ACCOUNT', 'ENTRY_ID']],
  ['USR02', ['BNAME', 'USTYP']],
  ['USR06', ['BNAME', 'LIC_TYPE']],
  ['USER_ADDR', ['BNAME', 'NAME_TEXTC']],
  ['VBFA', ['VBELV', 'VBELN']],
  ['VBRK', ['VBELN', 'FKART']],
  ['VBAK', ['VBELN', 'AUART']],
  ['EKKO', ['EBELN']],
  ['RBKP', ['BELNR', 'USNAM', 'CPUDT']],
  ['BKPF', ['BELNR', 'BUKRS']],
  ['MKPF', ['MBLNR']],
  ['AUFK', ['AUFNR']],
  ['QALS', ['PRUEFLOS']],
  ['QMEL', ['QMNUM']],
  ['CATSDB', ['COUNTER', 'ERSDA']],
  ['CDHDR', ['OBJECTCLAS', 'OBJECTID']],
  ['EDIDC', ['DOCNUM', 'MESTYP']],
  ['SAP_PASSPORT', ['DOC_NUMBER', 'PASSPORT_COMPONENT']],
  ['INTERFACE_REGISTRY', ['BNAME', 'PARTNER_SYSTEM']],
]

export function detectTable(fileName: string, headers: string[]): string | null {
  const base = fileName.toUpperCase().replace(/\.[A-Z0-9]+$/, '')
  // longest table name contained in the filename wins (AGR_1251 before AGR_1)
  const byName = [...KNOWN_TABLES].sort((a, b) => b.length - a.length).find(t => new RegExp(`(^|[^A-Z0-9])${t}($|[^A-Z0-9])`).test(base))
  if (byName) return byName === 'ST03N' || byName === 'STAD' ? 'SUSG' : byName === 'AGR_1252' ? 'AGR_1252' : byName
  const h = new Set(headers.map(x => x.toUpperCase()))
  for (const [t, cols] of HEADER_SIGNATURES) if (cols.every(c => h.has(c))) return t === 'ST03N' ? 'SUSG' : t
  return null
}

/** Extracts an SID prefix from file names such as "PRD_ECC__USR02.csv" or "S4_DEV-AGR_USERS.tsv". */
export function detectSid(fileName: string, table: string): string | null {
  const base = fileName.toUpperCase().replace(/\.[A-Z0-9]+$/, '')
  const i = base.indexOf(table)
  if (i <= 0) return null
  // "PRD_ECC__SAM4U_BEXDUSE" -> namespace token is not part of the SID
  const pre = base.slice(0, i).replace(/[_\-. #]+$/, '').replace(/[_\-. #]*SAM4U$/, '').replace(/[_\-. #]+$/, '')
  return pre.length >= 3 ? pre : null
}

export function parseDelimited(text: string): Row[] {
  const clean = text.replace(/^\uFEFF/, '')
  const firstLine = clean.slice(0, clean.indexOf('\n') >= 0 ? clean.indexOf('\n') : clean.length)
  const counts = { '\t': (firstLine.match(/\t/g) || []).length, ';': (firstLine.match(/;/g) || []).length, ',': (firstLine.match(/,/g) || []).length, '|': (firstLine.match(/\|/g) || []).length }
  const delim = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]) as string
  const rows: string[][] = []
  let cur: string[] = [], field = '', q = false
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (q) {
      if (ch === '"') { if (clean[i + 1] === '"') { field += '"'; i++ } else q = false }
      else field += ch
    } else if (ch === '"' && field === '') q = true
    else if (ch === delim) { cur.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++
      cur.push(field); field = ''
      if (cur.some(c => c !== '')) rows.push(cur)
      cur = []
    } else field += ch
  }
  if (field !== '' || cur.length) { cur.push(field); if (cur.some(c => c !== '')) rows.push(cur) }
  // SE16N "|" exports carry leading/trailing pipes and dashed separator lines
  const data = rows.filter(r => !r.every(c => /^-*$/.test(c.trim())))
  if (!data.length) return []
  const trimEdges = delim === '|' && data[0][0].trim() === ''
  const norm = (r: string[]) => (trimEdges ? r.slice(1, r[r.length - 1].trim() === '' ? -1 : undefined) : r).map(c => c.trim())
  const headers = norm(data[0]).map(h => h.toUpperCase().replace(/\s+/g, '_'))
  return data.slice(1).map(r => {
    const vals = norm(r)
    const o: Row = {}
    headers.forEach((h, i) => { o[h] = vals[i] ?? '' })
    return o
  })
}

/** Parses simple record XML: <TABLE><item><FIELD>value</FIELD>…</item>…</TABLE> (RFC_READ_TABLE / SAP XML exports). */
export function parseXml(text: string): { table: string | null; rows: Row[] } {
  const rootMatch = text.replace(/<\?xml[^>]*\?>/, '').match(/<([A-Za-z0-9_:\-]+)[^>]*>/)
  let table = rootMatch ? rootMatch[1].toUpperCase().replace(/^.*:/, '') : null
  const tableAttr = text.match(/<[^>]+\btable="([^"]+)"/i)
  if (tableAttr) table = tableAttr[1].toUpperCase()
  const rows: Row[] = []
  const recRe = /<(item|row|record|ROW|ITEM|RECORD)(\s[^>]*)?>([\s\S]*?)<\/\1>/g
  let m: RegExpExecArray | null
  while ((m = recRe.exec(text))) {
    const o: Row = {}
    const attrRe = /([A-Za-z0-9_]+)="([^"]*)"/g
    let a: RegExpExecArray | null
    while ((a = attrRe.exec(m[2] ?? ''))) o[a[1].toUpperCase()] = decodeXml(a[2])
    const fRe = /<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>/g
    let f: RegExpExecArray | null
    while ((f = fRe.exec(m[3]))) o[f[1].toUpperCase()] = decodeXml(f[2].trim())
    rows.push(o)
  }
  return { table, rows }
}
function decodeXml(s: string) { return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&') }

export interface ParsedFile { fileName: string; table: string | null; sid: string | null; rows: number }

/** Parses a set of uploaded files (CSV/TSV/TXT/XML/ZIP) into SAP tables; SID prefixes are injected as a SID column. */
export function parseUploads(files: { name: string; data: Uint8Array }[]): { tables: Tables; report: ParsedFile[] } {
  const tables: Tables = {}
  const report: ParsedFile[] = []
  const handle = (name: string, data: Uint8Array) => {
    const lower = name.toLowerCase()
    if (lower.endsWith('.zip')) {
      const inner = unzipSync(data)
      for (const [n, d] of Object.entries(inner)) if (!n.endsWith('/') && !n.startsWith('__MACOSX')) handle(n.split('/').pop()!, d)
      return
    }
    const text = strFromU8(data)
    let rows: Row[] = [], table: string | null = null
    if (lower.endsWith('.xml') || text.trimStart().startsWith('<')) {
      const x = parseXml(text)
      rows = x.rows
      table = detectTable(name, rows[0] ? Object.keys(rows[0]) : []) ?? (x.table && KNOWN_TABLES.includes(x.table) ? x.table : null)
    } else {
      rows = parseDelimited(text)
      table = detectTable(name, rows[0] ? Object.keys(rows[0]) : [])
    }
    if (table === 'AGR_1252') table = 'AGR_1251' // org-level values share the same shape (VARBL→FIELD)
    const sid = table ? detectSid(name, table) : null
    if (table) {
      if (sid) for (const r of rows) if (!r.SID) r.SID = sid
      ;(tables[table] ??= []).push(...rows)
    }
    report.push({ fileName: name, table, sid, rows: rows.length })
  }
  for (const f of files) handle(f.name, f.data)
  return { tables, report }
}
