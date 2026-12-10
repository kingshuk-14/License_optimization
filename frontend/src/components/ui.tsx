// Shared presentation building blocks (v1.6: SAP Fiori / Horizon via UI5 Web Components for React).
import type { KeyboardEvent, ReactNode } from 'react'
import { BusyIndicator, IllustratedMessage, MessageStrip, ObjectStatus, SegmentedButton, SegmentedButtonItem } from '@ui5/webcomponents-react'
import '@ui5/webcomponents-fiori/dist/illustrations/NoData.js'
import { CheckCircle2, XCircle } from '../fiori/icons'
import { COHORT_LABEL, COHORT_STATE, EXCL_STATE, ORIGIN_STATE, TIER_LABEL, TIER_STATE, cls, type StatusState } from '../lib/format'

/** Semantic status (Fiori ObjectStatus). `inverted` renders the filled "tag" variant. */
export function Status({ state = 'None', inverted = true, icon, children, title }: { state?: StatusState; inverted?: boolean; icon?: ReactNode; children: ReactNode; title?: string }) {
  return <span className="rls-status inline-flex align-middle whitespace-nowrap" title={title}><ObjectStatus state={state} inverted={inverted} icon={icon}>{children}</ObjectStatus></span>
}

/** Legacy badge API: tone classes from the previous palette map onto Fiori value states. */
const toneOf = (c?: string): StatusState => {
  if (!c) return 'None'
  if (/rose|red/.test(c)) return 'Negative'
  if (/emerald|green/.test(c)) return 'Positive'
  if (/amber|orange/.test(c)) return 'Critical'
  if (/sky|blue/.test(c)) return 'Information'
  if (/indigo|violet|fuchsia|purple/.test(c)) return 'Indication07'
  return 'None'
}
export function Badge({ children, className, state }: { children: ReactNode; className?: string; state?: StatusState }) {
  return <Status state={state ?? toneOf(className)}>{children}</Status>
}
export const TierBadge = ({ tier }: { tier: string }) => <Status state={TIER_STATE[tier] ?? 'None'}>{TIER_LABEL[tier] ?? tier}</Status>
export const CohortBadge = ({ cohort }: { cohort: string }) => <Status state={COHORT_STATE[cohort] ?? 'None'}>{COHORT_LABEL[cohort] ?? cohort}</Status>
export const OriginBadge = ({ origin }: { origin: string }) => <Status state={ORIGIN_STATE[origin] ?? 'None'}>{origin.replace(/_/g, ' ')}</Status>
export const ExclBadge = ({ reason }: { reason: string | null }) => <Status state={EXCL_STATE[reason ?? 'NET'] ?? 'None'}>{reason ? reason.replace(/_/g, ' ') : 'BILLABLE'}</Status>
export function ZeroDisruption({ ok, label }: { ok: boolean; label?: string }) {
  return ok
    ? <Status state="Positive" inverted={false} icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{label ?? 'Zero-Disruption'}</Status>
    : <Status state="Negative" inverted={false} icon={<XCircle className="w-3.5 h-3.5" />}>{label ?? 'Disruption risk'}</Status>
}

const TONE_CLASS: Record<string, string> = {
  slate: '', sky: 'text-sky-700', rose: 'text-rose-600', emerald: 'text-emerald-600', amber: 'text-amber-600', violet: 'text-violet-700',
}
/** Keyboard support for clickable non-button elements (Enter / Space). */
export const keyActivate = (fn?: () => void) => fn ? {
  role: 'button', tabIndex: 0,
  onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn() } },
} : {}

/** KPI tile (Fiori numeric content). Clickable tiles are keyboard-focusable. */
export function Kpi({ label, value, sub, tone = 'slate', icon, onClick }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'slate' | 'sky' | 'rose' | 'emerald' | 'amber' | 'violet'; icon?: ReactNode; onClick?: () => void }) {
  return (
    <div className={cls('kpi', onClick && 'interactive')} onClick={onClick} {...keyActivate(onClick)} aria-label={onClick ? `${label}: open details` : undefined}>
      <div className="kpi-label"><span>{label}</span>{icon && <span className="text-slate-500">{icon}</span>}</div>
      <div className={cls('kpi-value', TONE_CLASS[tone])}>{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  )
}

export function Spinner({ label }: { label?: string }) {
  return <div className="flex items-center justify-center py-16"><BusyIndicator active size="M" text={label ?? 'Loading…'} /></div>
}
export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null
  return <MessageStrip design="Negative" hideCloseButton>{String((error as any)?.message ?? error)}</MessageStrip>
}
export function Card({ title, sub, actions, children, className, bodyClass }: { title?: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cls('card', className)}>
      {(title || actions) && <div className="card-h"><div className="min-w-0 flex-1"><h3 className="card-title">{title}</h3>{sub && <p className="card-sub">{sub}</p>}</div>{actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}</div>}
      <div className={bodyClass ?? 'px-4 pb-4'}>{children}</div>
    </section>
  )
}
export function Empty({ title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center justify-center text-center py-6 px-6">
      <IllustratedMessage name="NoData" design="Spot" titleText={title} subtitle={<div className="text-sm text-slate-500 max-w-lg">{children}</div>} />
    </div>
  )
}

/** Fiori segmented button for view toggles. */
export function Toggle({ options, value, onChange, label }: { options: [string, string][]; value: string; onChange: (v: string) => void; label?: string }) {
  return (
    <SegmentedButton accessibleName={label} onSelectionChange={e => { const k = (e.detail.selectedItems[0] as unknown as HTMLElement | undefined)?.dataset.key; if (k) onChange(k) }}>
      {options.map(([v, l]) => <SegmentedButtonItem key={v} data-key={v} selected={value === v}>{l}</SegmentedButtonItem>)}
    </SegmentedButton>
  )
}
