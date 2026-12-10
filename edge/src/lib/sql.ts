// ============================================================================
// D1 helpers — safe literal encoding for high-volume multi-row inserts
// (JDBC-batch equivalent) and small typed query helpers.
// ============================================================================

export type Val = string | number | boolean | null | undefined

/** Encodes a JS value as a SQLite literal (strings are quote-escaped, numbers validated). */
export function lit(v: Val): string {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'boolean') return v ? '1' : '0'
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return 'NULL'
    return String(v)
  }
  return "'" + String(v).replace(/\u0000/g, '').replace(/'/g, "''") + "'"
}

/**
 * Inserts many rows using multi-row VALUES statements executed as D1 batches.
 * ~200 rows per statement keeps statements well below D1's 100 KB SQL limit.
 */
export async function insertMany(db: D1Database, table: string, cols: string[], rows: Val[][], rowsPerStmt = 200, stmtsPerBatch = 40) {
  if (!rows.length) return
  const head = `INSERT INTO ${table} (${cols.join(',')}) VALUES `
  const MAX_BYTES = 90_000 // D1 limit is 100 KB per SQL statement
  const stmts: D1PreparedStatement[] = []
  let buf: string[] = [], size = head.length
  const flush = () => { if (buf.length) { stmts.push(db.prepare(head + buf.join(','))); buf = []; size = head.length } }
  for (const r of rows) {
    const t = '(' + r.map(lit).join(',') + ')'
    if (buf.length && (buf.length >= rowsPerStmt || size + t.length + 1 > MAX_BYTES)) flush()
    buf.push(t); size += t.length + 1
  }
  flush()
  for (let i = 0; i < stmts.length; i += stmtsPerBatch) await db.batch(stmts.slice(i, i + stmtsPerBatch))
}

export async function all<T = any>(db: D1Database, sql: string, ...binds: any[]): Promise<T[]> {
  const r = await db.prepare(sql).bind(...binds).all<T>()
  return (r.results ?? []) as T[]
}
export async function first<T = any>(db: D1Database, sql: string, ...binds: any[]): Promise<T | null> {
  return (await db.prepare(sql).bind(...binds).first<T>()) ?? null
}
export async function run(db: D1Database, sql: string, ...binds: any[]) {
  return db.prepare(sql).bind(...binds).run()
}

export interface PageReq { page: number; size: number; sort: string; dir: 'ASC' | 'DESC'; q: string }
export function pageReq(query: Record<string, string | undefined>, allowedSort: string[], defSort: string, defDir: 'ASC' | 'DESC' = 'DESC'): PageReq {
  const page = Math.max(0, parseInt(query.page ?? '0', 10) || 0)
  const size = Math.min(50000, Math.max(1, parseInt(query.size ?? '25', 10) || 25))
  const sort = allowedSort.includes(query.sort ?? '') ? query.sort! : defSort
  const dir = (query.dir ?? '').toUpperCase() === 'ASC' ? 'ASC' : (query.dir ?? '').toUpperCase() === 'DESC' ? 'DESC' : defDir
  return { page, size, sort, dir, q: (query.q ?? '').trim() }
}
export interface Page<T> { content: T[]; page: number; size: number; totalElements: number; totalPages: number }
export function pageOf<T>(content: T[], total: number, p: PageReq): Page<T> {
  return { content, page: p.page, size: p.size, totalElements: total, totalPages: Math.max(1, Math.ceil(total / p.size)) }
}
export const bool = (v: any) => v === 1 || v === true || v === '1'
export const jsonArr = (v: any): string[] => { try { return Array.isArray(v) ? v : JSON.parse(v ?? '[]') } catch { return [] } }
