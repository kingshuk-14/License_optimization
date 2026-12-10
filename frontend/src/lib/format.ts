import type { Tier } from '../api/types'

export const TIER_LABEL: Record<string, string> = { DEVELOPER: 'Developer', ADVANCED: 'Advanced', CORE: 'Core', SELF_SERVICE: 'Self-Service', NONE: 'None' }
/** SAP Horizon chart palette (theme parameters, so light and dark Horizon both apply). */
export const CHART = {
  bad: 'var(--sapChart_Bad)', critical: 'var(--sapChart_Critical)', good: 'var(--sapChart_Good)', neutral: 'var(--sapChart_Neutral)',
  c1: 'var(--sapChart_OrderedColor_1)', c2: 'var(--sapChart_OrderedColor_2)', c3: 'var(--sapChart_OrderedColor_3)', c4: 'var(--sapChart_OrderedColor_4)',
  c5: 'var(--sapChart_OrderedColor_5)', c6: 'var(--sapChart_OrderedColor_6)', c7: 'var(--sapChart_OrderedColor_7)', c11: 'var(--sapChart_OrderedColor_11)',
  muted: 'var(--sapChart_Sequence_Neutral)', light: 'var(--sapGroup_ContentBorderColor)', ref: 'var(--sapContent_LabelColor)',
} as const
export const TIER_COLOR: Record<string, string> = { DEVELOPER: CHART.c11, ADVANCED: CHART.bad, CORE: CHART.critical, SELF_SERVICE: CHART.good, NONE: CHART.neutral }

/** Fiori semantic value states (ObjectStatus). */
export type StatusState = 'None' | 'Positive' | 'Critical' | 'Negative' | 'Information' | 'Indication07' | 'Indication09'
export const TIER_STATE: Record<string, StatusState> = { DEVELOPER: 'Indication07', ADVANCED: 'Negative', CORE: 'Critical', SELF_SERVICE: 'Positive', NONE: 'None' }
export const COHORT_STATE: Record<string, StatusState> = { DORMANT: 'Indication09', RIGHT_SIZED: 'Information', ADVANCED_ONLY: 'Negative', CORE_ONLY: 'Critical', SELF_SERVICE_ONLY: 'Positive' }
export const ORIGIN_STATE: Record<string, StatusState> = { NON_SAP_3RD_PARTY: 'Negative', LICENSED_SAP_APP: 'Positive', INTERNAL_BATCH: 'None', UNATTENDED_RPA: 'Critical', MIXED: 'Indication07' }
export const EXCL_STATE: Record<string, StatusState> = { NET: 'Negative', DOWNSTREAM_FOLLOW_ON: 'Information', SAP_APP_PASSPORT: 'Positive', INTERNAL_BATCH: 'None', NON_CREATE_OPERATION: 'Information' }
export const COHORT_LABEL: Record<string, string> = {
  DORMANT: 'Dormant', RIGHT_SIZED: 'Right-Sized', ADVANCED_ONLY: 'Advanced-Only', CORE_ONLY: 'Core-Only', SELF_SERVICE_ONLY: 'Self-Service-Only'
}
export const DA_LABEL: Record<string, string> = {
  SALES: 'Sales', INVOICE: 'Invoice', PURCHASE: 'Purchase', SERVICE_MAINT: 'Service & Maint.', MANUFACTURING: 'Manufacturing', QM: 'Quality Mgmt', TIME: 'Time Mgmt', FINANCIAL: 'Financial (0.2×)', MATERIAL: 'Material (0.2×)'
}
export const ACTION_LABEL: Record<string, string> = {
  REMOVE_AUTH_FROM_ROLE: 'Remove / narrow auth', REASSIGN_USER_COHORT: 'Reassign cohort', LOCK_DORMANT_USER: 'Lock dormant users',
  ISOLATE_TECHNICAL_USER: 'Isolate technical user', BATCH_CHATTY_INTERFACE: 'Batch chatty interface'
}

const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const nf1 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const nf2 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
export const fmt0 = (n: number | null | undefined) => n == null ? '—' : nf0.format(n)
export const fmt1 = (n: number | null | undefined) => n == null ? '—' : nf1.format(n)
export const fmt2 = (n: number | null | undefined) => n == null ? '—' : nf2.format(n)
export const pct = (n: number | null | undefined) => n == null ? '—' : `${nf1.format(n)}%`
export const tierOrder = (t: Tier) => ({ DEVELOPER: 4, ADVANCED: 3, CORE: 2, SELF_SERVICE: 1, NONE: 0 }[t] ?? 0)
export const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ')
