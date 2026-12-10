// ============================================================================
// Shared domain types for the RISE & S/4HANA License Optimization Suite.
// Used by the edge API (Hono/D1) and mirrored 1:1 by the Spring Boot backend.
// ============================================================================

export type Tier = 'DEVELOPER' | 'ADVANCED' | 'CORE' | 'SELF_SERVICE' | 'NONE'
export const LICENSE_TIERS: Exclude<Tier, 'NONE'>[] = ['DEVELOPER', 'ADVANCED', 'CORE', 'SELF_SERVICE']
export const TIER_PRIORITY: Record<Tier, number> = { DEVELOPER: 4, ADVANCED: 3, CORE: 2, SELF_SERVICE: 1, NONE: 0 }
export const TIER_LABEL: Record<Tier, string> = {
  DEVELOPER: 'Developer', ADVANCED: 'Advanced', CORE: 'Core', SELF_SERVICE: 'Self-Service', NONE: 'None'
}
export function maxTier(a: Tier, b: Tier): Tier { return TIER_PRIORITY[a] >= TIER_PRIORITY[b] ? a : b }

export interface TierWeights { DEVELOPER: number; ADVANCED: number; CORE: number; SELF_SERVICE: number }
export const DEFAULT_WEIGHTS: TierWeights = { DEVELOPER: 2.0, ADVANCED: 1.0, CORE: 0.2, SELF_SERVICE: 1 / 30 }
export function tierWeight(t: Tier, w: TierWeights): number { return t === 'NONE' ? 0 : w[t] }

export type DaDocType = 'SALES' | 'INVOICE' | 'PURCHASE' | 'SERVICE_MAINT' | 'MANUFACTURING' | 'QM' | 'TIME' | 'FINANCIAL' | 'MATERIAL'
export const DA_DOC_TYPES: DaDocType[] = ['SALES', 'INVOICE', 'PURCHASE', 'SERVICE_MAINT', 'MANUFACTURING', 'QM', 'TIME', 'FINANCIAL', 'MATERIAL']
export const DA_DOC_LABEL: Record<DaDocType, string> = {
  SALES: 'Sales Documents', INVOICE: 'Invoice Documents', PURCHASE: 'Purchase Documents',
  SERVICE_MAINT: 'Service & Maintenance', MANUFACTURING: 'Manufacturing Documents', QM: 'Quality Management',
  TIME: 'Time Management', FINANCIAL: 'Financial Documents (line items)', MATERIAL: 'Material Documents (line items)'
}
/** SAP Digital Access multipliers: 1.0 per document for types 1-7, 0.2 per line item for Financial & Material. */
export function daMultiplier(t: DaDocType): number { return t === 'FINANCIAL' || t === 'MATERIAL' ? 0.2 : 1.0 }

export type OriginCategory = 'NON_SAP_3RD_PARTY' | 'LICENSED_SAP_APP' | 'INTERNAL_BATCH' | 'UNATTENDED_RPA' | 'MIXED'
export type ExcludedReason = 'SAP_APP_PASSPORT' | 'DOWNSTREAM_FOLLOW_ON' | 'INTERNAL_BATCH' | 'NON_CREATE_OPERATION' | null
export type Cohort = 'DORMANT' | 'RIGHT_SIZED' | 'ADVANCED_ONLY' | 'CORE_ONLY' | 'SELF_SERVICE_ONLY'
export type SimulationMode = 'MANUAL' | 'AI_AUTO'
export type StrategyProfile = 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE'
export type ActionType = 'REMOVE_AUTH_FROM_ROLE' | 'REASSIGN_USER_COHORT' | 'LOCK_DORMANT_USER' | 'ISOLATE_TECHNICAL_USER' | 'BATCH_CHATTY_INTERFACE'

// ---------------------------------------------------------------------------
// Snapshot model (in-memory representation used by all engines)
// ---------------------------------------------------------------------------
export interface Rule { id?: number; authObject: string; authField: string; valLow: string; valHigh: string; tier: Tier; priority: number; description?: string }

export interface AuthRow {
  id: number
  roleName: string            // role that carries the row (single OR composite after flattening)
  sourceSingleRole: string    // single role the row originates from
  isComposite: boolean
  authObject: string
  authField: string
  valLow: string
  valHigh: string
  tier: Tier                  // classified tier of the row
  promoting: boolean          // tier >= CORE
}

export interface RoleDef { roleName: string; description: string; module: string; isComposite: boolean; children: string[]; tier: Tier }

export interface AuthCheck { authObject: string; authField: string; value: string }

export interface ExecEntry { entry: string; entryType: string; count: number; lastUsed: string; sids: string[] }

export interface ConsolidatedUser {
  id: number
  userName: string
  fullName: string
  email: string
  department: string
  modulePrimary: string
  sids: string[]
  lastLogon: string | null
  roles: string[]             // assigned (top-level) role names currently valid
  exec: ExecEntry[]           // 12-month execution footprint
  executionCount: number
  // computed
  assignedTier: Tier
  activeTier: Tier
  assignedWeight: number
  activeWeight: number
  dormant: boolean
  cohort: Cohort
}

export interface InterfaceUser {
  id: number
  userName: string
  userType: string
  sid: string
  partnerSystem: string
  origin: OriginCategory
  hasSapPassport: boolean
  passportTrafficPct: number
  isBillable: boolean
}

export interface DaDocument {
  id: number
  docType: DaDocType
  sapDocNumber: string
  sid: string
  createdDate: string
  createdBy: string
  interfaceId: number | null
  operation: string
  sourceTable: string
  precedingDoc: string | null
  rawUnitCount: number
  weightMultiplier: number
  isDownstreamAuto: boolean
  hasPassport: boolean
  excludedReason: ExcludedReason
  weightedUnits: number
  auditTrail: string
}

export interface SnapshotModel {
  snapshotId: number
  weights: TierWeights
  rules: Rule[]
  roles: Map<string, RoleDef>
  roleRows: Map<string, AuthRow[]>         // roleName -> flattened rows
  checks: Map<string, AuthCheck[]>         // entry id (tcode/service/RFC) -> required checks
  users: ConsolidatedUser[]
  interfaces: InterfaceUser[]
  daAgg: DaAggRow[]                        // aggregated DA facts for simulation
}

export interface DaAggRow { interfaceId: number | null; docType: DaDocType; excludedReason: ExcludedReason; passport: boolean; docs: number; weightedUnits: number; grossUnits: number; days: number }

// ---------------------------------------------------------------------------
// Simulation types
// ---------------------------------------------------------------------------
export interface SimActionInput {
  id?: number
  actionType: ActionType
  params: Record<string, any>
  enabled?: boolean
  priority?: number
  explanation?: string
  confidence?: number
  title?: string
}

export interface SimActionResult {
  index: number
  actionType: ActionType
  fueSaved: number
  daUnitsSaved: number
  affectedUserIds: number[]
  disruptedUserIds: number[]
  zeroDisruptionVerified: boolean
  disruptionNotes: string
}

export interface SimImpact {
  baselineFue: number
  simulatedFue: number
  fueSaved: number
  baselineActiveFue: number
  baselineDa: number
  simulatedDa: number
  daSaved: number
  disruptionRiskCount: number
  tierBaseline: Record<string, { users: number; fue: number }>
  tierSimulated: Record<string, { users: number; fue: number }>
  daByTypeBaseline: Record<string, number>
  daByTypeSimulated: Record<string, number>
  actions: SimActionResult[]
}
