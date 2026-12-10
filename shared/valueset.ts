// ============================================================================
// AGR_1251 value-set algebra: exact values, wildcards (`*`, `VA*`) and LOW–HIGH ranges.
// ============================================================================

export type VSet =
  | { k: 'NONE' }
  | { k: 'ALL' }
  | { k: 'PREFIX'; p: string }
  | { k: 'RANGE'; lo: string; hi: string }

const MAXCHAR = '\uffff'

export function toSet(lowRaw: string | null | undefined, highRaw?: string | null): VSet {
  const low = (lowRaw ?? '').trim().toUpperCase()
  const high = (highRaw ?? '').trim().toUpperCase()
  if (low === '' && high === '') return { k: 'NONE' }
  if (low === '*' || (low === '' && high === '*')) return { k: 'ALL' }
  if (high && high !== low) {
    // PFCG range; a trailing * on HIGH extends to the end of that prefix
    const lo = low.endsWith('*') ? low.slice(0, -1) : low
    const hi = high.endsWith('*') ? high.slice(0, -1) + MAXCHAR : high
    return { k: 'RANGE', lo, hi }
  }
  if (low.endsWith('*')) {
    const p = low.slice(0, -1)
    return p === '' ? { k: 'ALL' } : { k: 'PREFIX', p }
  }
  return { k: 'RANGE', lo: low, hi: low }
}

function bounds(s: VSet): [string, string] | null {
  switch (s.k) {
    case 'NONE': return null
    case 'ALL': return ['', MAXCHAR]
    case 'PREFIX': return [s.p, s.p + MAXCHAR]
    case 'RANGE': return [s.lo, s.hi]
  }
}

/** True when two value sets share at least one concrete value. */
export function intersects(a: VSet, b: VSet): boolean {
  const ba = bounds(a), bb = bounds(b)
  if (!ba || !bb) return false
  return ba[0] <= bb[1] && bb[0] <= ba[1]
}

/** True when concrete value v is inside the set. */
export function contains(s: VSet, vRaw: string): boolean {
  const v = (vRaw ?? '').trim().toUpperCase()
  switch (s.k) {
    case 'NONE': return false
    case 'ALL': return true
    case 'PREFIX': return v.startsWith(s.p)
    case 'RANGE': return s.lo <= v && v <= s.hi
  }
}

export function describeSet(s: VSet): string {
  switch (s.k) {
    case 'NONE': return '(none)'
    case 'ALL': return '*'
    case 'PREFIX': return s.p + '*'
    case 'RANGE': return s.lo === s.hi ? s.lo : `${s.lo}–${s.hi.replace(MAXCHAR, '*')}`
  }
}
