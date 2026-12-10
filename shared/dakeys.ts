// ============================================================================
// Digital Access document identity keys (v1.4)
//
// Every SAP document gets one canonical key so that
//   (a) the same document extracted from two tables (e.g. VBAK + CDHDR change-document
//       insert) is counted once, and
//   (b) follow-on chains (VBFA, BKPF-AWKEY, MKPF reference) match the exact predecessor.
// Keys are scoped by SID. Numeric parts are ALPHA-normalised (leading zeros removed), so
// "0090000123" and "90000123" are the same document.
//   SD sales/billing doc  SID|SD|<VBELN>                 (VBAK, VBRK, CDHDR VERKBELEG)
//   Purchase order        SID|PO|<EBELN>                 (EKKO, CDHDR EINKBELEG)
//   FI document           SID|FI|<BUKRS>|<BELNR>|<GJAHR> (BKPF, CDHDR BELEG)
//   Material document     SID|MKPF|<MBLNR>|<MJAHR>
//   Logistics invoice     SID|RBKP|<BELNR>|<GJAHR>
// ============================================================================

export const alpha = (s: string | null | undefined): string => {
  const t = (s ?? '').trim().toUpperCase()
  return /^\d+$/.test(t) ? (t.replace(/^0+/, '') || '0') : t
}
const year = (y: string | null | undefined, isoDate?: string | null): string => {
  const t = (y ?? '').trim()
  return /^\d{4}$/.test(t) ? t : (isoDate ?? '').slice(0, 4)
}

export const sdKey = (sid: string, vbeln: string) => `${sid}|SD|${alpha(vbeln)}`
export const poKey = (sid: string, ebeln: string) => `${sid}|PO|${alpha(ebeln)}`
export const fiKey = (sid: string, bukrs: string, belnr: string, gjahr: string | null | undefined, isoDate?: string | null) =>
  `${sid}|FI|${alpha(bukrs)}|${alpha(belnr)}|${year(gjahr, isoDate)}`
export const mkpfKey = (sid: string, mblnr: string, mjahr: string | null | undefined, isoDate?: string | null) => `${sid}|MKPF|${alpha(mblnr)}|${year(mjahr, isoDate)}`
export const rbkpKey = (sid: string, belnr: string, gjahr: string | null | undefined, isoDate?: string | null) => `${sid}|RBKP|${alpha(belnr)}|${year(gjahr, isoDate)}`
/** Table-scoped key for documents that have no cross-table duplicate source. */
export const tableKey = (sid: string, table: string, num: string) => `${sid}|${table}|${alpha(num)}`
/** Unqualified reference (only a document number is known, no type/year/company code). */
export const bareKey = (sid: string, num: string) => `${sid}|#|${alpha(num)}`

/**
 * Resolves BKPF-AWTYP/AWKEY into the key(s) of the originating document.
 * AWKEY layouts (CHAR 20, left-aligned, not ALPHA-converted):
 *   VBRK        VBELN(10)                          SD billing document
 *   MKPF        MBLNR(10) + MJAHR(4)               goods movement
 *   RMRP        BELNR(10) + GJAHR(4)               logistics invoice (RBKP)
 *   BKPF/BKPFF  BELNR(10) + BUKRS(4) + GJAHR(4)    FI-native (self reference)
 * Without AWTYP the layout is inferred from the length; a 14-char key is ambiguous between
 * MKPF and RMRP, so both candidates are returned. The v1.3 code compared the raw 20-char
 * slice with bare document numbers, so MKPF/RBKP-originated postings never matched.
 */
export function awkeyRefs(sid: string, awtyp: string | null | undefined, awkey: string | null | undefined): string[] {
  const k = (awkey ?? '').toUpperCase().replace(/\s+$/, '')
  if (!k.trim()) return []
  const t = (awtyp ?? '').trim().toUpperCase()
  const n10 = k.slice(0, 10)
  switch (t) {
    case 'VBRK': return [sdKey(sid, n10)]
    case 'MKPF': return [mkpfKey(sid, n10, k.slice(10, 14))]
    case 'RMRP': return [rbkpKey(sid, n10, k.slice(10, 14))]
    case 'BKPF': case 'BKPFF': return k.length >= 18 ? [fiKey(sid, k.slice(10, 14), n10, k.slice(14, 18))] : []
    case '': break
    default: return [bareKey(sid, n10)]
  }
  const s = k.trim()
  if (s.length <= 10) return [bareKey(sid, s)]
  if (s.length === 14 && /^\d{4}$/.test(s.slice(10))) return [mkpfKey(sid, s.slice(0, 10), s.slice(10)), rbkpKey(sid, s.slice(0, 10), s.slice(10))]
  if (s.length === 18 && /^\d{4}$/.test(s.slice(14))) return [fiKey(sid, s.slice(10, 14), s.slice(0, 10), s.slice(14))]
  return [bareKey(sid, n10)]
}

/**
 * Key of the document a CDHDR change-document header belongs to.
 * OBJECTID layouts: VERKBELEG = VBELN, EINKBELEG = EBELN, BELEG = MANDT(3)+BUKRS(4)+BELNR(10)+GJAHR(4)
 * (some extracts omit MANDT: BUKRS+BELNR+GJAHR). Other classes get a CDHDR-scoped key and are
 * never merged with a primary table.
 */
export function cdhdrKey(sid: string, objectClass: string, objectId: string): string {
  const c = (objectClass ?? '').trim().toUpperCase()
  const id = (objectId ?? '').toUpperCase().replace(/\s+$/, '')
  if (c === 'VERKBELEG') return sdKey(sid, id)
  if (c === 'EINKBELEG') return poKey(sid, id)
  if (c === 'BELEG') {
    if (id.length === 21 && /^\d{4}$/.test(id.slice(17))) return fiKey(sid, id.slice(3, 7), id.slice(7, 17), id.slice(17))
    if (id.length === 18 && /^\d{4}$/.test(id.slice(14))) return fiKey(sid, id.slice(0, 4), id.slice(4, 14), id.slice(14))
  }
  return `${sid}|CDHDR:${c}|${alpha(id)}`
}
