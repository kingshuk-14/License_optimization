// Frontend API contract types (shared by the Hono edge API and the Spring Boot backend).
export type Tier = 'DEVELOPER' | 'ADVANCED' | 'CORE' | 'SELF_SERVICE' | 'NONE'
export type DaDocType = 'SALES' | 'INVOICE' | 'PURCHASE' | 'SERVICE_MAINT' | 'MANUFACTURING' | 'QM' | 'TIME' | 'FINANCIAL' | 'MATERIAL'
export type ActionType = 'REMOVE_AUTH_FROM_ROLE' | 'REASSIGN_USER_COHORT' | 'LOCK_DORMANT_USER' | 'ISOLATE_TECHNICAL_USER' | 'BATCH_CHATTY_INTERFACE'
export type Profile = 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE'

export interface Principal { sub: number; tid: number; email: string; role: string; name: string }
export interface AuthResponse { token: string; user: Principal; tenantName: string }

export interface Page<T> { content: T[]; page: number; size: number; totalElements: number; totalPages: number; aggregates?: Record<string, number> }

export interface Snapshot {
  snapshot_id: number; snapshot_name: string; extraction_date: string; usage_window_months: number; status: 'PROCESSING' | 'READY' | 'FAILED'
  source_type: 'UPLOAD' | 'DEMO'; ruleset_version: string; stats: any; error_message: string | null; created_at: string
  contract_id: number; contract_name: string; contracted_fue: number; contracted_digital_docs: number
}

export interface TierRow { tier: Tier; label: string; contracted: number; assigned: number; active: number; assignedUsers: number; activeUsers: number }
export interface WaterfallStep { key: string; label: string; value: number; type: 'total' | 'delta'; users: number; start: number; end: number }
export interface ModuleRow { module: string; users: number; assigned: number; active: number; dormant: number; bloat: number; bloatPct: number }
export interface DaTypeRow { docType: DaDocType; label: string; multiplier: number; docs: number; gross: number; nonCreate: number; followOn: number; passport: number; batch: number; net: number }

export interface Overview {
  snapshot: { id: number; name: string; extractionDate: string; windowMonths: number; rulesetVersion: string; stats: any }
  contract: { id: number; name: string; contractedFue: number; contractedDigitalDocs: number; startDate: string; endDate: string; years: number; weights: Record<string, number>; planned: Record<string, number> }
  kpis: { totalUsers: number; dormantUsers: number; excludedAccounts: number; interfaces: number; contractedFue: number; assignedFue: number; activeFue: number; optimizationPotential: number
    fueUtilizationPct: number | null; daGross: number; daNet: number; contractedDigitalDocs: number; daUtilizationPct: number | null }
  tiers: TierRow[]; waterfall: WaterfallStep[]; modules: ModuleRow[]
  departments: { department: string; users: number; assigned: number; active: number; dormant: number; bloat: number }[]
  cohorts: { cohort: string; label: string; users: number; assigned: number; active: number }[]
  da: { byType: DaTypeRow[]; totals: Omit<DaTypeRow, 'docType' | 'label' | 'multiplier'>; byOrigin: { origin_category: string; n: number }[] }
}

export interface UserRow {
  id: number; userName: string; fullName: string; email: string; department: string; module: string; sids: string[]; lastLogon: string | null
  assignedTier: Tier; assignedWeight: number; activeTier: Tier; activeWeight: number; trimmedTier: Tier; trimmedWeight: number
  dormant: boolean; executions: number; cohort: string; savings: number; roles: string[]
}

export interface SimActionResult {
  index: number; actionType: ActionType; fueSaved: number; daUnitsSaved: number; affectedUserIds: number[]; disruptedUserIds: number[]
  zeroDisruptionVerified: boolean; disruptionNotes: string; affectedUsers?: number; disruptedUsers?: string[]
}
export interface SimImpact {
  baselineFue: number; simulatedFue: number; fueSaved: number; baselineActiveFue: number; baselineDa: number; simulatedDa: number; daSaved: number
  disruptionRiskCount: number; tierBaseline: Record<string, { users: number; fue: number }>; tierSimulated: Record<string, { users: number; fue: number }>
  daByTypeBaseline: Record<string, number>; daByTypeSimulated: Record<string, number>; actions: SimActionResult[]
}
export interface SimAction { id: number; actionType: ActionType; params: any; enabled: boolean; priority: number; explanation: string | null; confidence: number | null; title: string | null; result: SimActionResult }
export interface Scenario {
  scenario_id: number; snapshot_id: number; scenario_name: string; simulation_mode: 'MANUAL' | 'AI_AUTO'; ai_strategy_profile: Profile | null; target_fue_reduction: number | null
  baseline_total_fue: number; simulated_total_fue: number; fue_saved: number; baseline_da_units: number; simulated_da_units: number; da_units_saved: number
  disruption_risk_count: number; summary: string | null; cloned_from_id: number | null; created_at: string; action_count?: number
}
export interface ScenarioDetail { scenario: Scenario; impact: SimImpact; actions: SimAction[]; summary?: string; candidatesConsidered?: number }

export interface Workbench {
  roles: { roleName: string; description: string; module: string; isComposite: boolean; children: string[]; tier: Tier; members: number
    promotingRows: { rowId: number; authObject: string; authField: string; valLow: string; valHigh: string; tier: Tier; unused: boolean; suggestedKeep: string[] | null }[] }[]
  dormant: { id: number; userName: string; fullName: string; department: string; lastLogon: string | null; assignedTier: Tier; assignedWeight: number; sids: string[] }[]
  interfaces: { id: number; userName: string; userType: string; sid: string; partnerSystem: string; origin: string; hasSapPassport: boolean; passportTrafficPct: number
    isBillable: boolean; netUnits: number; grossUnits: number; billableDocs: number; docsPerDay: number; maxCompressionPct: number }[]
  cohorts: { fromRole: string; activeTier: Tier; userIds: number[]; label: string; users: number; module: string }[]
}
