// Builds the GET /api/ecc/{id} payload straight from an ingestion result (same fields the edge route reads from D1).
import type { IngestResult } from '../../shared/ingest'
import type { EccData } from '../../shared/ecc'
import { DA_DOC_LABEL, DA_DOC_TYPES, type TierWeights } from '../../shared/types'

export function eccDataFromIngest(r: IngestResult, weights: TierWeights, meta: Partial<EccData['snapshot']> = {}): EccData {
  const trimmed = (r.model as any).trimmed as Map<number, { trimmedTier: any }>
  const da = new Map<string, { docs: number; gross: number; net: number }>()
  for (const d of r.daDocs) { const x = da.get(d.docType) ?? { docs: 0, gross: 0, net: 0 }; x.docs++; x.gross += d.rawUnitCount * d.weightMultiplier; x.net += d.weightedUnits; da.set(d.docType, x) }
  const r2 = (n: number) => Math.round(n * 100) / 100
  return {
    snapshot: { snapshotId: 1, name: 'Enterprise Demo Landscape', extractionDate: r.stats.windowEnd, windowMonths: 12, rulesetVersion: 'RLS-SDG2024-2026.4', sids: r.stats.sids, ...meta },
    weights: { ...weights },
    users: r.model.users.map(u => ({ id: u.id, userName: u.userName, fullName: u.fullName, department: u.department, module: u.modulePrimary, sids: u.sids, lastLogon: u.lastLogon,
      assignedTier: u.assignedTier, activeTier: u.activeTier, trimmedTier: trimmed.get(u.id)!.trimmedTier, dormant: u.dormant, executionCount: u.executionCount })),
    accounts: r.eccAccounts.map(a => ({ ...a })),
    interfaces: r.model.interfaces.map(i => ({ id: i.id, userName: i.userName, userType: i.userType, sid: i.sid, partnerSystem: i.partnerSystem, origin: i.origin, isBillable: i.isBillable })),
    digitalAccess: DA_DOC_TYPES.filter(t => da.has(t)).map(t => { const x = da.get(t)!; return { docType: t, label: DA_DOC_LABEL[t], docs: x.docs, grossUnits: r2(x.gross), netUnits: r2(x.net) } }),
    entitlements: r.stats.eccEntitlements ?? [],
  }
}
