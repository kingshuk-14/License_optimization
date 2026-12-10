// ============================================================================
// Engine C — SAP Digital Access (Indirect Document Licensing) & Deduplication
//
// Rule 1  Count initial CREATE operations only (changes/reads are never counted)
// Rule 2  Suppress downstream follow-on documents (VBFA preceding-doc / BKPF-AWKEY chains)
// Rule 3  Exempt licensed SAP applications carrying an SAP Passport header
// Rule 4  Flag MIXED shared technical users — SAP cannot attribute their traffic, so it
//         stays billable (audit-safe) until the user is isolated (split per origin)
// Dedup   (v1.4) The same document extracted from two tables (e.g. VBAK + CDHDR insert, or a
//         BKPF row exported twice) is counted once. Identity = docKey (see dakeys.ts):
//         FI documents are matched by SID + company code + number + fiscal year.
// ============================================================================
import { DaDocType, DaDocument, ExcludedReason, InterfaceUser, OriginCategory, daMultiplier } from './types'
import { alpha, bareKey } from './dakeys'

export type StructuralReason = 'DOWNSTREAM_FOLLOW_ON' | 'NON_CREATE_OPERATION' | null

export interface RawDaDoc {
  docType: DaDocType
  sapDocNumber: string
  sid: string
  createdDate: string
  createdBy: string
  operation: string
  sourceTable: string
  precedingDoc: string | null
  rawUnitCount: number
  passport: boolean
  partner?: string | null
  /** Canonical document identity (dakeys.ts). Default: SID|sourceTable|number (no cross-table dedup). */
  docKey?: string
  /** Candidate keys of the preceding document. Default: bare key of precedingDoc. */
  precedingKeys?: string[]
}

const keyOf = (d: RawDaDoc) => d.docKey ?? `${d.sid}|${d.sourceTable}|${alpha(d.sapDocNumber)}`
const prevKeysOf = (d: RawDaDoc) => d.precedingKeys ?? (d.precedingDoc ? [bareKey(d.sid, d.precedingDoc)] : [])
const isCreate = (d: RawDaDoc) => d.operation.toUpperCase() === 'CREATE'

/** Origin-level exclusion (Rules 3 & 4) for a document that survived the structural rules. */
export function originExclusion(origin: OriginCategory, passport: boolean): ExcludedReason {
  switch (origin) {
    case 'LICENSED_SAP_APP': return 'SAP_APP_PASSPORT'
    case 'INTERNAL_BATCH': return 'INTERNAL_BATCH'
    case 'MIXED': return null // Rule 4: shared user — not attributable, stays billable until isolated
    default: return passport ? 'SAP_APP_PASSPORT' : null
  }
}

export interface DaScoreResult {
  docs: DaDocument[]
  stats: { total: number; creates: number; followOn: number; passportExempt: number; batchExempt: number; billable: number; mixedFlagged: number; duplicates: number }
}

/**
 * Scores raw document creations of interface users. Documents created by human dialog users are
 * covered by Named-User FUE licensing and must be removed before calling this function.
 */
export function scoreDigitalAccess(raw: RawDaDoc[], interfaces: InterfaceUser[], windowStart: string, windowEnd: string): DaScoreResult {
  const byUser = new Map<string, InterfaceUser>()
  for (const i of interfaces) byUser.set(i.userName.toUpperCase(), i)
  const byPartner = new Map<string, InterfaceUser>()
  for (const i of interfaces) byPartner.set(i.partnerSystem.toUpperCase(), i)

  // index of all CREATE documents, for follow-on chain detection (exact key + bare number for unqualified refs)
  const created = new Set<string>()
  // dedup: one CREATE record per docKey; the primary table row wins over a CDHDR insert record
  const winner = new Map<string, number>()
  const dupSources = new Map<string, string[]>()
  raw.forEach((d, i) => {
    if (!isCreate(d)) return
    const k = keyOf(d)
    created.add(k); created.add(bareKey(d.sid, d.sapDocNumber))
    const w = winner.get(k)
    if (w === undefined) { winner.set(k, i); return }
    const loser = raw[w].sourceTable === 'CDHDR' && d.sourceTable !== 'CDHDR' ? (winner.set(k, i), raw[w]) : d
    ;(dupSources.get(k) ?? dupSources.set(k, []).get(k)!).push(loser.sourceTable)
  })

  const stats = { total: 0, creates: 0, followOn: 0, passportExempt: 0, batchExempt: 0, billable: 0, mixedFlagged: 0, duplicates: 0 }
  const docs: DaDocument[] = []
  let id = 1
  for (let i = 0; i < raw.length; i++) {
    const d = raw[i]
    if (d.createdDate < windowStart || d.createdDate > windowEnd) continue
    const iface = byUser.get(d.createdBy.toUpperCase()) ?? (d.partner ? byPartner.get(d.partner.toUpperCase()) : undefined)
    if (!iface) continue
    const key = keyOf(d)
    if (isCreate(d) && winner.get(key) !== i) { stats.duplicates++; continue }
    stats.total++
    const mult = daMultiplier(d.docType)
    const trail: string[] = [`${d.sourceTable} ${d.sapDocNumber} created ${d.createdDate} by ${d.createdBy} (${iface.partnerSystem}, ${iface.origin})`]
    const dups = dupSources.get(key)
    if (isCreate(d) && dups) trail.push(`Dedup: same document also extracted from ${dups.join(', ')} → counted once`)
    let structural: StructuralReason = null
    if (!isCreate(d)) {
      structural = 'NON_CREATE_OPERATION'
      trail.push(`Rule 1: operation ${d.operation} is not an initial CREATE → not counted`)
    } else {
      stats.creates++
      const self = bareKey(d.sid, d.sapDocNumber)
      if (prevKeysOf(d).some(p => p !== key && p !== self && created.has(p))) {
        structural = 'DOWNSTREAM_FOLLOW_ON'
        trail.push(`Rule 2: follow-on of ${d.precedingDoc} (VBFA/AWKEY chain) → suppressed`)
      }
    }
    let reason: ExcludedReason = structural
    if (!reason) {
      reason = originExclusion(iface.origin, d.passport)
      if (reason === 'SAP_APP_PASSPORT') trail.push(`Rule 3: licensed SAP application${d.passport ? ' with SAP Passport header' : ''} → exempt`)
      else if (reason === 'INTERNAL_BATCH') trail.push('Internal batch job scheduled by licensed named user → not Digital Access')
      else if (iface.origin === 'MIXED') { trail.push(`Rule 4: MIXED shared technical user${d.passport ? ' (passport present but not attributable)' : ''} → billable, isolate user`); stats.mixedFlagged++ }
      else trail.push(`Billable: ${d.rawUnitCount} unit(s) × ${mult}`)
    }
    if (reason === 'DOWNSTREAM_FOLLOW_ON') stats.followOn++
    if (reason === 'SAP_APP_PASSPORT') stats.passportExempt++
    if (reason === 'INTERNAL_BATCH') stats.batchExempt++
    if (!reason) stats.billable++
    const units = d.docType === 'FINANCIAL' || d.docType === 'MATERIAL' ? Math.max(1, d.rawUnitCount) : 1
    docs.push({
      id: id++, docType: d.docType, sapDocNumber: d.sapDocNumber, sid: d.sid, createdDate: d.createdDate,
      createdBy: d.createdBy.toUpperCase(), interfaceId: iface.id, operation: d.operation.toUpperCase(), sourceTable: d.sourceTable,
      precedingDoc: d.precedingDoc, rawUnitCount: units, weightMultiplier: mult,
      isDownstreamAuto: structural === 'DOWNSTREAM_FOLLOW_ON', hasPassport: d.passport, excludedReason: reason,
      weightedUnits: reason ? 0 : units * mult, auditTrail: trail.join(' | ')
    })
  }
  return { docs, stats }
}
