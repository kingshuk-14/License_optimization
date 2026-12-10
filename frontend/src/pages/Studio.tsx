// Dual Simulation Studio — Manual Simulator, AI Simulator, Scenario Comparison.
import { useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  Bot, Check, Copy, Download, FileText, FlaskConical, GitCompare, Layers, Lock, Plus, Rocket, Scissors, ShieldAlert, ShieldCheck, Sparkles, Trash2, Unplug, Users, Wand2
} from '../fiori/icons'
import { api, download } from '../api/client'
import type { Profile, ScenarioDetail, SimAction, SimImpact, Workbench } from '../api/types'
import { Badge, Card, Empty, ErrorBox, Spinner, TierBadge, ZeroDisruption } from '../components/ui'
import { useApp } from '../context'
import { useDrill } from '../drilldown/DrillContext'
import { useAsync } from '../lib/hooks'
import { ACTION_LABEL, CHART, DA_LABEL, TIER_LABEL, cls, fmt0, fmt1, fmt2 } from '../lib/format'
import { Tab as UI5Tab, TabContainer } from '@ui5/webcomponents-react'
import { Page } from '../fiori/Page'
import { generateReport, loadSettings, saveBytes, settingsToOptions, type ReportStep } from '../lib/report'

type Tab = 'manual' | 'ai' | 'compare'

export function Studio() {
  const { snapshotId, navigate } = useApp()
  const [tab, setTab] = useState<Tab>('manual')
  const [manual, setManual] = useState<ScenarioDetail | null>(null)
  const [ai, setAi] = useState<ScenarioDetail | null>(null)
  const wb = useAsync(() => snapshotId ? api.workbench(snapshotId) : Promise.resolve(null), [snapshotId])
  const scenarios = useAsync(() => snapshotId ? api.scenarios(snapshotId) : Promise.resolve([]), [snapshotId])
  useEffect(() => { setManual(null); setAi(null) }, [snapshotId])

  if (!snapshotId) return <Page title="Simulation Studio"><Empty icon={<FlaskConical className="w-12 h-12" />} title="Load a snapshot to start simulating"><button className="btn-primary mt-3" onClick={() => navigate('snapshots')}>Landscape Upload</button></Empty></Page>
  const active = tab === 'ai' ? ai : tab === 'manual' ? manual : null
  const handoff = async (id: number) => {
    const d = await api.cloneScenario(id)
    setManual(d); setTab('manual'); scenarios.reload()
  }
  return (
    <Page title="Simulation Studio" subtitle="Manual and AI optimisation scenarios · every change runs the Zero-Disruption Check"
      header={<ImpactHeader detail={active} tab={tab} />} headerPinned>
      {!!wb.error && <ErrorBox error={wb.error} />}
      <TabContainer className="rls-tabs" contentBackgroundDesign="Transparent" onTabSelect={e => { const k = (e.detail.tab as unknown as HTMLElement).dataset.key as Tab | undefined; if (k) setTab(k) }}>
        <UI5Tab data-key="manual" text="Mode A — Manual Simulator" selected={tab === 'manual'}>
          <div className="rls-tab-body">{tab === 'manual' && (wb.data ? <ManualTab sid={snapshotId} wb={wb.data} detail={manual} setDetail={d => { setManual(d); scenarios.reload() }} scenarios={(scenarios.data ?? []).filter(s => s.simulation_mode === 'MANUAL')} /> : <Spinner label="Loading workbench…" />)}</div>
        </UI5Tab>
        <UI5Tab data-key="ai" text="Mode B — AI Simulator" selected={tab === 'ai'}>
          <div className="rls-tab-body">{tab === 'ai' && <AiTab sid={snapshotId} detail={ai} setDetail={d => { setAi(d); scenarios.reload() }} onHandoff={handoff} scenarios={(scenarios.data ?? []).filter(s => s.simulation_mode === 'AI_AUTO')} />}</div>
        </UI5Tab>
        <UI5Tab data-key="compare" text="Mode C — Scenario Comparison" selected={tab === 'compare'}>
          <div className="rls-tab-body">{tab === 'compare' && <CompareTab scenarios={scenarios.data ?? []} preselect={[manual?.scenario.scenario_id, ai?.scenario.scenario_id].filter(Boolean) as number[]} />}</div>
        </UI5Tab>
      </TabContainer>
    </Page>
  )
}

// ---------------------------------------------------------------------------
// Sticky Live Impact Header
// ---------------------------------------------------------------------------
function ImpactHeader({ detail, tab }: { detail: ScenarioDetail | null; tab: Tab }) {
  const i = detail?.impact
  const cell = (label: string, value: string, tone = 'text-slate-900', sub?: string) => (
    <div className="min-w-[8.5rem]">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={cls('text-2xl tabular-nums leading-tight', tone)}>{value}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  )
  return (
    <div className="flex flex-wrap items-start gap-x-8 gap-y-3" aria-live="polite">
      <div className="flex items-start gap-2 min-w-[13rem] max-w-[18rem]">
        <Sparkles className="w-5 h-5 text-sky-600 mt-1" />
        <div className="min-w-0"><div className="text-xs text-slate-500">Live impact</div>
          <div className="text-sm font-semibold truncate" style={{ fontFamily: 'var(--sapFontBoldFamily)' }}>{detail ? detail.scenario.scenario_name : tab === 'compare' ? 'Comparison mode' : 'No scenario selected'}</div></div>
      </div>
      {cell('Baseline FUE', i ? fmt1(i.baselineFue) : '—')}
      {cell('Simulated FUE', i ? fmt1(i.simulatedFue) : '—', 'text-sky-700')}
      {cell('FUE Δ saved', i ? `−${fmt1(i.fueSaved)}` : '—', 'text-emerald-600', i && i.baselineFue ? `${fmt1(i.fueSaved / i.baselineFue * 100)}%` : undefined)}
      {cell('Net DA units', i ? fmt0(i.simulatedDa) : '—', 'text-violet-700', i ? `−${fmt0(i.daSaved)} vs ${fmt0(i.baselineDa)}` : undefined)}
      {cell('Disruption risk', i ? String(i.disruptionRiskCount) : '—', i && i.disruptionRiskCount > 0 ? 'text-rose-600' : 'text-emerald-600', i ? (i.disruptionRiskCount ? 'users / actions at risk' : 'zero-disruption') : undefined)}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Impact charts (shared by Manual & AI)
// ---------------------------------------------------------------------------
function ImpactCharts({ impact }: { impact: SimImpact }) {
  const tiers = ['DEVELOPER', 'ADVANCED', 'CORE', 'SELF_SERVICE'].map(t => ({ name: TIER_LABEL[t], Baseline: impact.tierBaseline[t]?.fue ?? 0, Simulated: impact.tierSimulated[t]?.fue ?? 0, bu: impact.tierBaseline[t]?.users ?? 0, su: impact.tierSimulated[t]?.users ?? 0 }))
  const da = Object.keys(impact.daByTypeBaseline).map(t => ({ name: DA_LABEL[t], Baseline: impact.daByTypeBaseline[t], Simulated: impact.daByTypeSimulated[t] }))
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Card title="FUE by tier — baseline vs simulated">
        <div className="h-56"><ResponsiveContainer><BarChart data={tiers}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} />
          <Tooltip formatter={(v: number, n, p: any) => [`${fmt1(v)} FUE (${n === 'Baseline' ? p.payload.bu : p.payload.su} users)`, n]} /><Legend />
          <Bar dataKey="Baseline" fill={CHART.bad} radius={[3, 3, 0, 0]} /><Bar dataKey="Simulated" fill={CHART.c1} radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></div>
      </Card>
      <Card title="Net Digital Access units by document type">
        <div className="h-56"><ResponsiveContainer><BarChart data={da}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 9 }} interval={0} angle={-20} textAnchor="end" height={50} /><YAxis tick={{ fontSize: 11 }} />
          <Tooltip formatter={(v: number) => fmt1(v)} /><Legend /><Bar dataKey="Baseline" fill={CHART.c5} radius={[3, 3, 0, 0]} /><Bar dataKey="Simulated" fill={CHART.good} radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></div>
      </Card>
    </div>
  )
}

const ACTION_ICON: Record<string, JSX.Element> = {
  REMOVE_AUTH_FROM_ROLE: <Scissors className="w-4 h-4" />, REASSIGN_USER_COHORT: <Users className="w-4 h-4" />, LOCK_DORMANT_USER: <Lock className="w-4 h-4" />,
  ISOLATE_TECHNICAL_USER: <Unplug className="w-4 h-4" />, BATCH_CHATTY_INTERFACE: <Layers className="w-4 h-4" />
}

// ---------------------------------------------------------------------------
// Mode A — Manual Simulator
// ---------------------------------------------------------------------------
function ManualTab({ sid, wb, detail, setDetail, scenarios }: { sid: number; wb: Workbench; detail: ScenarioDetail | null; setDetail: (d: ScenarioDetail | null) => void; scenarios: any[] }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [section, setSection] = useState<'roles' | 'cohorts' | 'dormant' | 'interfaces'>('roles')
  const run = async (fn: () => Promise<ScenarioDetail>) => { setBusy(true); setErr(null); try { setDetail(await fn()) } catch (e) { setErr(e) } finally { setBusy(false) } }
  const ensure = async (): Promise<number> => {
    if (detail) return detail.scenario.scenario_id
    const d = await api.createScenario(sid); setDetail(d); return d.scenario.scenario_id
  }
  const add = (action: any) => run(async () => api.addActions(await ensure(), action))

  return (
    <div className="space-y-4">
      <div className="card px-4 py-3 flex flex-wrap items-center gap-2">
        <FlaskConical className="w-4 h-4 text-sky-600" /><span className="text-sm font-semibold">Sandbox scenario</span>
        <select className="input w-auto min-w-[260px]" value={detail?.scenario.scenario_id ?? ''} onChange={e => e.target.value ? run(() => api.scenario(Number(e.target.value))) : setDetail(null)}>
          <option value="">— new sandbox (created on first change) —</option>
          {scenarios.map(s => <option key={s.scenario_id} value={s.scenario_id}>{s.scenario_name} · −{fmt1(s.fue_saved)} FUE</option>)}
        </select>
        <button className="btn-ghost" disabled={busy} onClick={() => run(() => api.createScenario(sid))}><Plus className="w-4 h-4" />New sandbox</button>
        {detail && <button className="btn-danger" disabled={busy} onClick={async () => { await api.deleteScenario(detail.scenario.scenario_id); setDetail(null) }}><Trash2 className="w-4 h-4" />Delete</button>}
        {detail && <RunbookButtons id={detail.scenario.scenario_id} />}
        {busy && <span className="text-xs text-sky-600 animate-pulse">Recalculating cross-role FUE ceilings…</span>}
      </div>
      <ErrorBox error={err} />
      <div className="grid xl:grid-cols-[1.25fr_1fr] gap-4">
        <div className="card">
          <div className="flex border-b border-slate-200 px-2 overflow-x-auto">
            {([['roles', 'Role authorizations', Scissors], ['cohorts', 'Reassign cohorts', Users], ['dormant', `Dormant accounts (${wb.dormant.length})`, Lock], ['interfaces', 'Digital Access interfaces', Unplug]] as const).map(([k, l, I]) => (
              <button key={k} className={cls('tab flex items-center gap-1.5 whitespace-nowrap', section === k && 'tab-active')} onClick={() => setSection(k)}><I className="w-4 h-4" />{l}</button>))}
          </div>
          <div className="p-4">
            {section === 'roles' && <RoleWorkbench wb={wb} busy={busy} onApply={add} />}
            {section === 'cohorts' && <CohortWorkbench wb={wb} busy={busy} onApply={add} />}
            {section === 'dormant' && <DormantWorkbench wb={wb} busy={busy} onApply={add} />}
            {section === 'interfaces' && <InterfaceWorkbench wb={wb} busy={busy} onApply={add} detail={detail} onPatch={(aid, params) => run(async () => api.patchAction(detail!.scenario.scenario_id, aid, { params }))} />}
          </div>
        </div>
        <div className="space-y-4">
          <Card title="Scenario action list" sub="Toggle to see the live impact; every change runs the Zero-Disruption Check">
            {!detail || detail.actions.length === 0
              ? <div className="text-sm text-slate-400 py-6 text-center">No changes yet — pick a change on the left.</div>
              : <ActionList actions={detail.actions} busy={busy}
                onToggle={a => run(() => api.patchAction(detail.scenario.scenario_id, a.id, { enabled: !a.enabled }))}
                onDelete={a => run(() => api.deleteAction(detail.scenario.scenario_id, a.id))} />}
          </Card>
        </div>
      </div>
      {detail && <ImpactCharts impact={detail.impact} />}
    </div>
  )
}

function RoleWorkbench({ wb, busy, onApply }: { wb: Workbench; busy: boolean; onApply: (a: any) => void }) {
  const singles = wb.roles.filter(r => !r.isComposite && r.promotingRows.length)
  const [role, setRole] = useState(singles.find(r => r.promotingRows.some(p => p.unused))?.roleName ?? singles[0]?.roleName ?? '')
  const [keepProven, setKeepProven] = useState(true)
  const def = wb.roles.find(r => r.roleName === role)
  const [removed, setRemoved] = useState<Set<number>>(new Set())
  useEffect(() => setRemoved(new Set()), [role])
  if (!def) return <div className="text-sm text-slate-400">No roles with promoting authorizations.</div>
  const keepFor = (p: Workbench['roles'][0]['promotingRows'][0]) => keepProven ? (p.suggestedKeep ?? (p.authField === 'ACTVT' ? ['03'] : [])) : (p.authField === 'ACTVT' ? ['03'] : [])
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-end">
        <div className="flex-1 min-w-[240px]"><label className="label">Single role (PFCG)</label>
          <select className="input" value={role} onChange={e => setRole(e.target.value)}>
            {singles.map(r => <option key={r.roleName} value={r.roleName}>{r.module} · {r.roleName} ({TIER_LABEL[r.tier]}, {r.members} members{r.promotingRows.some(p => p.unused) ? ', ⚠ unused auths' : ''})</option>)}
          </select></div>
        <label className="flex items-center gap-2 text-xs text-slate-600 pb-2"><input type="checkbox" checked={keepProven} onChange={e => setKeepProven(e.target.checked)} />Narrow to usage-proven values (keep ACTVT 03)</label>
      </div>
      <p className="text-xs text-slate-500">{def.description} · uncheck promoting AGR_1251 rows (ACTVT 01/02, wildcards, ranges) to remove them from the role.</p>
      <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-[380px] overflow-auto">
        {def.promotingRows.map(p => {
          const off = removed.has(p.rowId)
          return (
            <label key={p.rowId} className={cls('flex items-center gap-3 px-3 py-2 text-sm cursor-pointer', off ? 'bg-rose-50/60' : 'hover:bg-slate-50')}>
              <input type="checkbox" checked={!off} onChange={() => setRemoved(s => { const n = new Set(s); n.has(p.rowId) ? n.delete(p.rowId) : n.add(p.rowId); return n })} />
              <span className="font-mono text-xs font-semibold w-28">{p.authObject}</span>
              <span className="font-mono text-xs w-20 text-slate-500">{p.authField}</span>
              <span className={cls('font-mono text-xs flex-1', off && 'line-through text-rose-600')}>{p.valLow}{p.valHigh ? ` – ${p.valHigh}` : ''}</span>
              {off && keepFor(p).length > 0 && <span className="font-mono text-xs text-emerald-700">→ {keepFor(p).join(', ')}</span>}
              <TierBadge tier={p.tier} />
              {p.unused ? <Badge className="bg-amber-50 text-amber-800 ring-amber-200">unused 12m</Badge> : <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-200">in use</Badge>}
            </label>)
        })}
      </div>
      <div className="flex gap-2">
        <button className="btn-ghost" onClick={() => setRemoved(new Set(def.promotingRows.filter(p => p.unused).map(p => p.rowId)))}><Wand2 className="w-4 h-4" />Select all unused</button>
        <button className="btn-primary" disabled={busy || removed.size === 0} onClick={() => onApply({
          actionType: 'REMOVE_AUTH_FROM_ROLE',
          params: { roleName: role, rows: def.promotingRows.filter(p => removed.has(p.rowId)).map(p => ({ rowId: p.rowId, keepValues: keepFor(p), authObject: p.authObject, authField: p.authField, valLow: p.valLow, valHigh: p.valHigh })) }
        })}><Scissors className="w-4 h-4" />Apply {removed.size} change(s) to sandbox</button>
      </div>
    </div>
  )
}

function CohortWorkbench({ wb, busy, onApply }: { wb: Workbench; busy: boolean; onApply: (a: any) => void }) {
  const [targets, setTargets] = useState<Record<string, string>>({})
  const { open } = useDrill()
  return (
    <div className="space-y-2 max-h-[470px] overflow-auto pr-1">
      <p className="text-xs text-slate-500">Users whose 12-month footprint is below the ceiling driven by their role. Pick a lower-FUE target role — the Zero-Disruption Check verifies every executed T-Code stays authorized.</p>
      {wb.cohorts.map(c => {
        const k = `${c.fromRole}|${c.activeTier}`
        const options = wb.roles.filter(r => r.module === c.module && r.roleName !== c.fromRole && ['CORE', 'SELF_SERVICE', 'NONE'].includes(r.tier) || (r.module === c.module && r.roleName !== c.fromRole && r.tier === 'ADVANCED' && c.activeTier === 'ADVANCED'))
        const to = targets[k] ?? options.find(o => o.tier === c.activeTier)?.roleName ?? options[0]?.roleName ?? ''
        return (
          <div key={k} className="border border-slate-200 rounded-lg p-3 flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[200px]">
              <div className="text-sm font-semibold font-mono">{c.fromRole}</div>
              <div className="text-xs text-slate-500 flex items-center gap-1">{c.users} users · active usage <TierBadge tier={c.activeTier} />
                <button className="text-sky-700 hover:underline ml-1" onClick={() => open([{ kind: 'landscape' }, { kind: 'users', filter: { ids: c.userIds.join(',') }, label: `Cohort ${c.fromRole}` }])}>inspect</button></div>
            </div>
            <span className="text-slate-400">→</span>
            <select className="input w-auto max-w-[240px]" value={to} onChange={e => setTargets(t => ({ ...t, [k]: e.target.value }))}>
              {options.map(o => <option key={o.roleName} value={o.roleName}>{o.roleName} ({TIER_LABEL[o.tier]})</option>)}
              <option value="">(remove role only)</option>
            </select>
            <button className="btn-ghost" disabled={busy} onClick={() => onApply({ actionType: 'REASSIGN_USER_COHORT', params: { fromRole: c.fromRole, toRole: to, userIds: c.userIds } })}>Reassign</button>
          </div>)
      })}
    </div>
  )
}

function DormantWorkbench({ wb, busy, onApply }: { wb: Workbench; busy: boolean; onApply: (a: any) => void }) {
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [minDays, setMinDays] = useState(90)
  const asOf = Date.now()
  const days = (d: string | null) => d ? Math.floor((asOf - Date.parse(d)) / 86400000) : 9999
  const list = wb.dormant
  const fue = list.filter(u => sel.has(u.id)).reduce((s, u) => s + u.assignedWeight, 0)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-ghost" onClick={() => setSel(new Set(list.map(u => u.id)))}>Select all ({list.length})</button>
        <button className="btn-ghost" onClick={() => setSel(new Set(list.filter(u => days(u.lastLogon) >= minDays).map(u => u.id)))}>Select inactive ≥</button>
        <input type="number" className="input w-20" value={minDays} onChange={e => setMinDays(Number(e.target.value))} /><span className="text-xs text-slate-500">days</span>
        <button className="btn-ghost" onClick={() => setSel(new Set())}>Clear</button>
        <button className="btn-primary ml-auto" disabled={busy || !sel.size} onClick={() => onApply({ actionType: 'LOCK_DORMANT_USER', params: { userIds: [...sel] } })}><Lock className="w-4 h-4" />Lock {sel.size} (−{fmt1(fue)} FUE)</button>
      </div>
      <div className="border border-slate-200 rounded-lg max-h-[400px] overflow-auto">
        <table className="w-full text-sm"><thead className="bg-slate-50 sticky top-0"><tr className="text-xs text-slate-500 text-left">{['', 'User', 'Name', 'Department', 'Last logon', 'Tier', 'SIDs'].map(h => <th key={h} className="px-2 py-1.5">{h}</th>)}</tr></thead>
          <tbody>{list.map(u => (
            <tr key={u.id} className={cls('border-t border-slate-100 cursor-pointer', sel.has(u.id) ? 'bg-sky-50' : 'hover:bg-slate-50')} onClick={() => setSel(s => { const n = new Set(s); n.has(u.id) ? n.delete(u.id) : n.add(u.id); return n })}>
              <td className="px-2"><input type="checkbox" readOnly checked={sel.has(u.id)} /></td><td className="px-2 py-1 font-semibold">{u.userName}</td><td className="px-2">{u.fullName}</td>
              <td className="px-2">{u.department}</td><td className="px-2 text-xs">{u.lastLogon ?? 'never'} <span className="text-slate-400">({days(u.lastLogon)}d)</span></td><td className="px-2"><TierBadge tier={u.assignedTier} /></td><td className="px-2 text-xs">{u.sids.join(', ')}</td>
            </tr>))}</tbody></table>
      </div>
    </div>
  )
}

function InterfaceWorkbench({ wb, busy, onApply, detail, onPatch }: { wb: Workbench; busy: boolean; onApply: (a: any) => void; detail: ScenarioDetail | null; onPatch: (actionId: number, params: any) => void }) {
  const [pct, setPct] = useState<Record<number, number>>({})
  const existing = (id: number) => detail?.actions.find(a => a.actionType === 'BATCH_CHATTY_INTERFACE' && a.params.interfaceId === id)
  return (
    <div className="space-y-2 max-h-[470px] overflow-auto pr-1">
      {wb.interfaces.map(i => {
        const ex = existing(i.id)
        const v = pct[i.id] ?? ex?.params.compressionPct ?? 0
        const billable = ['NON_SAP_3RD_PARTY', 'UNATTENDED_RPA', 'MIXED'].includes(i.origin)
        return (
          <div key={i.id} className="border border-slate-200 rounded-lg p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-semibold">{i.userName}</span><Badge>{i.origin.replace(/_/g, ' ')}</Badge>
              <span className="text-xs text-slate-500 flex-1">{i.partnerSystem}</span>
              <span className="text-xs">Net <b className="text-rose-600">{fmt0(i.netUnits)}</b> · {i.docsPerDay}/day · passport {fmt1(i.passportTrafficPct)}%</span>
            </div>
            {billable && i.billableDocs > 0 && (
              <div className="flex items-center gap-3 mt-2">
                <span className="text-xs text-slate-500 w-36">Daily batching compression</span>
                <input type="range" min={0} max={95} value={v} onChange={e => setPct(p => ({ ...p, [i.id]: Number(e.target.value) }))} className="flex-1 accent-sky-600" />
                <span className={cls('text-xs font-semibold w-24 text-right', v > i.maxCompressionPct ? 'text-rose-600' : 'text-slate-700')}>{v}% <span className="text-slate-400 font-normal">/ max {i.maxCompressionPct}%</span></span>
                <button className="btn-ghost" disabled={busy} onClick={() => ex ? onPatch(ex.id, { interfaceId: i.id, compressionPct: v }) : onApply({ actionType: 'BATCH_CHATTY_INTERFACE', params: { interfaceId: i.id, compressionPct: v } })}>{ex ? 'Update' : 'Apply'}</button>
              </div>)}
            <div className="flex flex-wrap gap-2 mt-2">
              {i.origin === 'MIXED' && <button className="btn-ghost text-xs" disabled={busy} onClick={() => onApply({ actionType: 'ISOLATE_TECHNICAL_USER', params: { interfaceId: i.id } })}><Unplug className="w-3.5 h-3.5" />Isolate shared user (split per origin)</button>}
              <select className="input w-auto text-xs" defaultValue="" onChange={e => { if (e.target.value) { onApply({ actionType: 'ISOLATE_TECHNICAL_USER', params: { interfaceId: i.id, newOrigin: e.target.value } }); e.target.value = '' } }}>
                <option value="">Reclassify origin…</option>
                {['NON_SAP_3RD_PARTY', 'LICENSED_SAP_APP', 'INTERNAL_BATCH', 'UNATTENDED_RPA', 'MIXED'].filter(o => o !== i.origin).map(o => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
          </div>)
      })}
    </div>
  )
}

function ActionList({ actions, busy, onToggle, onDelete, onInspect }: { actions: SimAction[]; busy: boolean; onToggle?: (a: SimAction) => void; onDelete?: (a: SimAction) => void; onInspect?: (a: SimAction) => void }) {
  return (
    <div className="space-y-2 max-h-[520px] overflow-auto pr-1">
      {actions.map(a => (
        <div key={a.id} className={cls('border rounded-lg p-3', a.enabled ? 'border-slate-200 bg-white' : 'border-dashed border-slate-300 bg-slate-50 opacity-60')}>
          <div className="flex items-start gap-2">
            <div className="mt-0.5 text-sky-600">{ACTION_ICON[a.actionType]}</div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold">{a.title}</div>
              <div className="text-xs text-slate-500">{ACTION_LABEL[a.actionType]}{a.result.affectedUsers ? ` · ${a.result.affectedUsers} users affected` : ''}</div>
            </div>
            {onToggle && <button disabled={busy} onClick={() => onToggle(a)} className={cls('relative w-9 h-5 rounded-full transition', a.enabled ? 'bg-sky-600' : 'bg-slate-300')}><span className={cls('absolute top-0.5 w-4 h-4 bg-white rounded-full transition', a.enabled ? 'left-[18px]' : 'left-0.5')} /></button>}
            {onDelete && <button disabled={busy} onClick={() => onDelete(a)} className="p-1 text-slate-400 hover:text-rose-600"><Trash2 className="w-4 h-4" /></button>}
          </div>
          {a.enabled && <div className="flex flex-wrap items-center gap-2 mt-2 text-xs">
            <span className="font-semibold text-emerald-700">−{fmt2(a.result.fueSaved)} FUE</span>
            {a.result.daUnitsSaved !== 0 && <span className="font-semibold text-violet-700">−{fmt0(a.result.daUnitsSaved)} DA</span>}
            <ZeroDisruption ok={a.result.zeroDisruptionVerified} />
            {onInspect && a.result.affectedUserIds.length > 0 && <button className="text-sky-700 hover:underline" onClick={() => onInspect(a)}>inspect users</button>}
          </div>}
          {a.enabled && <div className={cls('text-xs mt-1', a.result.zeroDisruptionVerified ? 'text-slate-500' : 'text-rose-700')}>{a.result.disruptionNotes}</div>}
        </div>))}
    </div>
  )
}

function RunbookButtons({ id, compact = false }: { id: number; compact?: boolean }) {
  return (
    <span className="inline-flex flex-wrap gap-1 ml-auto items-start justify-end">
      <ReportButton ids={[id]} compact={compact} label={compact ? 'PDF' : undefined} />
      <button className="btn-ghost" onClick={() => download(`/api/simulations/scenarios/${id}/runbook`, 'runbook.md')}><Download className="w-4 h-4" />PFCG/SU10 Runbook</button>
      <button className="btn-ghost" onClick={() => download(`/api/simulations/scenarios/${id}/runbook?format=csv`, 'runbook.csv')}>CSV</button>
    </span>
  )
}

/** v1.5: one-click client-ready PDF for the scenario(s) just simulated (settings from the Client Reports page). */
function ReportButton({ ids, label = 'Client report (PDF)', emphasized = false }: { ids: number[]; label?: string; compact?: boolean; emphasized?: boolean }) {
  const { snapshotId } = useApp()
  const [step, setStep] = useState<ReportStep | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const run = async () => {
    if (!snapshotId || !ids.length) return
    setErr(null)
    try {
      const r = await generateReport(snapshotId, ids, { ...settingsToOptions(loadSettings()), focusScenarioId: ids.length === 1 ? ids[0] : null }, setStep)
      saveBytes(r.pdf, r.fileName)
      if (r.result.source === 'fallback' && settingsToOptions(loadSettings()).useAi) setErr(`Rule-based narrative used: ${r.result.reason}`)
      else if (r.result.warnings.length) setErr(`${r.result.warnings.length} narrative figure(s) to check — open Client Reports to review`)
    } catch (e) { setErr((e as Error).message) } finally { setStep(null) }
  }
  return (
    <span className="inline-flex flex-col items-end">
      <button className={emphasized ? 'btn-primary' : 'btn-ghost'} disabled={!!step || !ids.length} onClick={run} title="Download a client-ready PDF of the findings and this optimisation scope">
        <FileText className={cls('w-4 h-4', step && 'animate-pulse')} />{step ? (step === 'narrative' ? 'Writing narrative…' : step === 'render' ? 'Rendering…' : 'Collecting…') : label}
      </button>
      {err && <span className="text-xs text-amber-700 max-w-[260px] text-right mt-0.5" role="status">{err}</span>}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Mode B — AI Simulator
// ---------------------------------------------------------------------------
const PROFILES: { id: Profile; title: string; icon: JSX.Element; desc: string; bullets: string[]; tone: string }[] = [
  { id: 'CONSERVATIVE', title: 'Conservative', icon: <ShieldCheck className="w-5 h-5" />, tone: 'emerald', desc: 'Only no-regret moves with ≥ 90% confidence.', bullets: ['Lock accounts dormant ≥ 180 days', 'Trim unused auths in roles with ≥ 5 active members', 'No role reassignments / DA changes'] },
  { id: 'BALANCED', title: 'Balanced', icon: <Rocket className="w-5 h-5" />, tone: 'sky', desc: 'Usage-proven trims, cohort moves and DA hygiene.', bullets: ['Lock dormant ≥ 90 days', 'Reassign cohorts (≥ 3 users) to lower-FUE roles', 'Isolate MIXED users, 50% feasible batching'] },
  { id: 'AGGRESSIVE', title: 'Aggressive', icon: <Sparkles className="w-5 h-5" />, tone: 'rose', desc: 'Maximum savings that still pass Zero-Disruption.', bullets: ['Lock all dormant accounts', 'Single-user reassignments + role removals', '90% feasible interface batching'] },
]

function AiTab({ sid, detail, setDetail, onHandoff, scenarios }: { sid: number; detail: ScenarioDetail | null; setDetail: (d: ScenarioDetail | null) => void; onHandoff: (id: number) => void; scenarios: any[] }) {
  const { open } = useDrill()
  const [profile, setProfile] = useState<Profile>('BALANCED')
  const [target, setTarget] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const ov = useAsync(() => api.overview(sid), [sid])
  const maxTarget = Math.ceil(ov.data?.kpis.optimizationPotential ?? 500)
  const runAi = async () => { setBusy(true); setErr(null); try { setDetail(await api.runAi(sid, profile, target > 0 ? target : null)) } catch (e) { setErr(e) } finally { setBusy(false) } }
  const totalSaved = detail?.impact.fueSaved ?? 0
  return (
    <div className="space-y-4">
      <div className="grid md:grid-cols-3 gap-3">
        {PROFILES.map(p => (
          <button key={p.id} onClick={() => setProfile(p.id)} className={cls('card p-4 text-left transition', profile === p.id ? 'ring-2 ring-sky-500 border-sky-300' : 'hover:ring-2 hover:ring-slate-200')}>
            <div className="flex items-center gap-2 font-semibold">{p.icon}{p.title}{profile === p.id && <Check className="w-4 h-4 text-sky-600 ml-auto" />}</div>
            <p className="text-xs text-slate-500 mt-1">{p.desc}</p>
            <ul className="mt-2 space-y-0.5">{p.bullets.map(b => <li key={b} className="text-xs text-slate-600">• {b}</li>)}</ul>
          </button>))}
      </div>
      <div className="card p-4 flex flex-wrap items-center gap-4">
        <div className="flex-1 min-w-[280px]">
          <label className="label">Target FUE savings goal (optional) — {target > 0 ? `${target} FUE` : 'maximise within profile'}</label>
          <input type="range" min={0} max={maxTarget} value={target} onChange={e => setTarget(Number(e.target.value))} className="w-full accent-sky-600" />
          <div className="flex justify-between text-xs text-slate-400"><span>0 (no target)</span><span>theoretical max {fmt0(maxTarget)} FUE</span></div>
        </div>
        <button className="btn-primary px-4" disabled={busy} onClick={runAi}><Bot className="w-4 h-4" />{busy ? 'Solving…' : 'Run AI Simulation'}</button>
        {scenarios.length > 0 && <select className="input w-auto" value={detail?.scenario.scenario_id ?? ''} onChange={async e => { if (e.target.value) setDetail(await api.scenario(Number(e.target.value))) }}>
          <option value="">Previous AI runs…</option>{scenarios.map(s => <option key={s.scenario_id} value={s.scenario_id}>{s.scenario_name} · −{fmt1(s.fue_saved)}</option>)}
        </select>}
      </div>
      <ErrorBox error={err} />
      {busy && <Spinner label="Intersecting USOBT_C check surfaces with SUSG footprint, replaying every candidate through the Zero-Disruption Check…" />}
      {detail && !busy && (
        <>
          <div className="card p-4 flex flex-wrap items-center gap-3">
            <Sparkles className="w-5 h-5 text-sky-600" />
            <div className="flex-1 text-sm"><b>{detail.scenario.scenario_name}</b> — {detail.summary ?? detail.scenario.summary}</div>
            <button className="btn-ghost" onClick={() => onHandoff(detail.scenario.scenario_id)}><Copy className="w-4 h-4" />Clone AI Plan to Manual Sandbox</button>
            <RunbookButtons id={detail.scenario.scenario_id} />
          </div>
          <ImpactCharts impact={detail.impact} />
          <Card title={`Explainable AI recommendations (${detail.actions.length})`} sub="Ranked by priority · each validated by the Zero-Disruption Check">
            <div className="grid lg:grid-cols-2 gap-3">
              {detail.actions.map((a, idx) => (
                <div key={a.id} className="border border-slate-200 rounded-xl p-4 flex flex-col">
                  <div className="flex items-start gap-2">
                    <span className="w-6 h-6 rounded-full bg-sky-600 text-white text-xs flex items-center justify-center shrink-0">{idx + 1}</span>
                    <div className="flex-1"><div className="font-semibold text-sm">{a.title}</div><div className="text-xs text-slate-500">{ACTION_LABEL[a.actionType]}</div></div>
                    <div className="text-right"><div className="text-xs text-slate-400">confidence</div><div className="font-bold text-sm">{Math.round((a.confidence ?? 0) * 100)}%</div></div>
                  </div>
                  <div className="h-1.5 bg-slate-100 rounded mt-2"><div className="h-1.5 bg-sky-500 rounded" style={{ width: `${(a.confidence ?? 0) * 100}%` }} /></div>
                  <p className="text-xs text-slate-600 mt-2 flex-1">{a.explanation}</p>
                  <div className="flex flex-wrap items-center gap-2 mt-3 text-xs">
                    <span className="font-semibold text-emerald-700">−{fmt2(a.result.fueSaved)} FUE</span>
                    {a.result.daUnitsSaved > 0 && <span className="font-semibold text-violet-700">−{fmt0(a.result.daUnitsSaved)} DA units</span>}
                    {totalSaved > 0 && a.result.fueSaved > 0 && <span className="text-slate-400">{fmt1(a.result.fueSaved / totalSaved * 100)}% of plan</span>}
                    <ZeroDisruption ok={a.result.zeroDisruptionVerified} />
                  </div>
                  <div className="flex gap-2 mt-3">
                    {a.result.affectedUserIds.length > 0 && <button className="btn-ghost text-xs" onClick={() => open([{ kind: 'landscape' }, { kind: 'users', filter: { ids: a.result.affectedUserIds.join(',') }, label: `Affected: ${a.title}` }])}><Users className="w-3.5 h-3.5" />Inspect {a.result.affectedUserIds.length} affected users</button>}
                    {a.actionType === 'REMOVE_AUTH_FROM_ROLE' && <button className="btn-ghost text-xs" onClick={() => open([{ kind: 'landscape' }, { kind: 'role', role: a.params.roleName }])}><Layers className="w-3.5 h-3.5" />Open role</button>}
                    <button className="btn-ghost text-xs" onClick={() => onHandoff(detail.scenario.scenario_id)}><Wand2 className="w-3.5 h-3.5" />Edit in Manual Simulator</button>
                  </div>
                </div>))}
            </div>
          </Card>
        </>
      )}
      {!detail && !busy && <Empty icon={<Bot className="w-12 h-12" />} title="Choose a strategy and run the AI optimizer">The deterministic solver proposes prioritized, explainable remediation actions with exact FUE and Digital Access savings.</Empty>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Mode C — Scenario Comparison
// ---------------------------------------------------------------------------
function CompareTab({ scenarios, preselect }: { scenarios: any[]; preselect: number[] }) {
  const manualDefault = preselect.find(id => scenarios.find(s => s.scenario_id === id)?.simulation_mode === 'MANUAL') ?? scenarios.find(s => s.simulation_mode === 'MANUAL')?.scenario_id
  const aiDefault = preselect.find(id => scenarios.find(s => s.scenario_id === id)?.simulation_mode === 'AI_AUTO') ?? scenarios.find(s => s.simulation_mode === 'AI_AUTO')?.scenario_id
  const [a, setA] = useState<number | undefined>(manualDefault)
  const [b, setB] = useState<number | undefined>(aiDefault)
  useEffect(() => { if (a === undefined) setA(manualDefault); if (b === undefined) setB(aiDefault) }, [manualDefault, aiDefault]) // eslint-disable-line
  const ids = [a, b].filter((x): x is number => !!x)
  const cmp = useAsync(() => ids.length ? api.compare(ids) : Promise.resolve(null), [ids.join(',')])
  const d = cmp.data
  const cols = useMemo(() => d ? [{ name: 'Baseline', fue: d.baseline.simulatedFue, da: d.baseline.simulatedDa, tiers: d.baseline.tiers, daByType: d.baseline.daByType, saved: 0, daSaved: 0, risk: 0, actions: 0, mode: 'BASELINE' },
    ...d.scenarios.map((s: any) => ({ name: s.name, fue: s.simulatedFue, da: s.simulatedDa, tiers: s.tiers, daByType: s.daByType, saved: s.fueSaved, daSaved: s.daSaved, risk: s.disruptionRiskCount, actions: s.actionCount, mode: s.mode, id: s.scenarioId, byType: s.byActionType }))] : [], [d])
  if (!scenarios.length) return <Empty icon={<GitCompare className="w-12 h-12" />} title="No scenarios yet">Create a manual sandbox or run the AI simulator, then compare them side by side.</Empty>
  const colors = [CHART.neutral, CHART.c1, CHART.c5, CHART.c2]
  const totals = [{ metric: 'Total FUE', ...Object.fromEntries(cols.map(c => [c.name, c.fue])) }, { metric: 'Net DA units (÷100)', ...Object.fromEntries(cols.map(c => [c.name, c.da / 100])) }]
  const tierData = ['DEVELOPER', 'ADVANCED', 'CORE', 'SELF_SERVICE'].map(t => ({ tier: TIER_LABEL[t], ...Object.fromEntries(cols.map(c => [c.name, c.tiers?.[t]?.fue ?? 0])) }))
  const daData = d ? Object.keys(d.baseline.daByType).map(t => ({ type: DA_LABEL[t], ...Object.fromEntries(cols.map(c => [c.name, c.daByType?.[t] ?? 0])) })) : []
  const actionTypes = ['LOCK_DORMANT_USER', 'REMOVE_AUTH_FROM_ROLE', 'REASSIGN_USER_COHORT', 'ISOLATE_TECHNICAL_USER', 'BATCH_CHATTY_INTERFACE']
  return (
    <div className="space-y-4">
      <div className="card p-4 flex flex-wrap items-end gap-3">
        <div><label className="label">Manual scenario</label>
          <select className="input w-auto min-w-[260px]" value={a ?? ''} onChange={e => setA(e.target.value ? Number(e.target.value) : undefined)}>
            <option value="">— none —</option>{scenarios.map(s => <option key={s.scenario_id} value={s.scenario_id}>[{s.simulation_mode === 'MANUAL' ? 'Manual' : 'AI'}] {s.scenario_name}</option>)}</select></div>
        <div><label className="label">AI scenario</label>
          <select className="input w-auto min-w-[260px]" value={b ?? ''} onChange={e => setB(e.target.value ? Number(e.target.value) : undefined)}>
            <option value="">— none —</option>{scenarios.map(s => <option key={s.scenario_id} value={s.scenario_id}>[{s.simulation_mode === 'MANUAL' ? 'Manual' : 'AI'}] {s.scenario_name}</option>)}</select></div>
      </div>
      {cmp.loading && <Spinner />}
      <ErrorBox error={cmp.error} />
      {d && !cmp.loading && (
        <>
          <div className="flex justify-end"><ReportButton ids={ids} label="Download comparison report (PDF)" emphasized /></div>
          <div className="grid md:grid-cols-3 gap-3">
            {cols.map((c, i) => (
              <div key={c.name} className="card p-4" style={{ borderTop: `4px solid ${colors[i]}` }}>
                <div className="text-xs text-slate-500">{c.mode === 'BASELINE' ? 'Baseline' : c.mode === 'MANUAL' ? 'Manual scenario' : 'AI scenario'}</div>
                <div className="font-semibold truncate">{c.name}</div>
                <div className="grid grid-cols-2 gap-2 mt-3 text-sm">
                  <div><div className="text-xs text-slate-500">Total FUE</div><div className="text-xl font-bold">{fmt1(c.fue)}</div></div>
                  <div><div className="text-xs text-slate-500">FUE saved</div><div className="text-xl font-bold text-emerald-600">{c.saved ? `−${fmt1(c.saved)}` : '—'}</div></div>
                  <div><div className="text-xs text-slate-500">Net DA units</div><div className="text-lg font-bold">{fmt0(c.da)}</div></div>
                  <div><div className="text-xs text-slate-500">DA saved</div><div className="text-lg font-bold text-violet-600">{c.daSaved ? `−${fmt0(c.daSaved)}` : '—'}</div></div>
                </div>
                {c.mode !== 'BASELINE' && <div className="flex flex-wrap items-center gap-2 mt-3 text-xs">{c.risk ? <Badge className="bg-rose-50 text-rose-700 ring-rose-200"><ShieldAlert className="w-3 h-3" />{c.risk} at risk</Badge> : <ZeroDisruption ok />}<span className="text-slate-500">{c.actions} actions</span>
                  <span className="ml-auto"><RunbookButtons id={c.id} compact /></span></div>}
              </div>))}
          </div>
          <div className="grid lg:grid-cols-3 gap-4">
            <Card title="Totals"><div className="h-60"><ResponsiveContainer><BarChart data={totals}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="metric" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip formatter={(v: number) => fmt1(v)} /><Legend wrapperStyle={{ fontSize: 11 }} />
              {cols.map((c, i) => <Bar key={c.name} dataKey={c.name} fill={colors[i]} radius={[3, 3, 0, 0]} />)}</BarChart></ResponsiveContainer></div></Card>
            <Card title="FUE by tier"><div className="h-60"><ResponsiveContainer><BarChart data={tierData}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="tier" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip formatter={(v: number) => fmt1(v)} /><Legend wrapperStyle={{ fontSize: 11 }} />
              {cols.map((c, i) => <Bar key={c.name} dataKey={c.name} fill={colors[i]} radius={[3, 3, 0, 0]} />)}</BarChart></ResponsiveContainer></div></Card>
            <Card title="Net DA by document type"><div className="h-60"><ResponsiveContainer><BarChart data={daData}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="type" tick={{ fontSize: 9 }} interval={0} angle={-25} textAnchor="end" height={55} /><YAxis tick={{ fontSize: 11 }} /><Tooltip formatter={(v: number) => fmt1(v)} /><Legend wrapperStyle={{ fontSize: 11 }} />
              {cols.map((c, i) => <Bar key={c.name} dataKey={c.name} fill={colors[i]} />)}</BarChart></ResponsiveContainer></div></Card>
          </div>
          <Card title="Delta table — savings by action type">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b border-slate-200"><th className="py-2">Action type</th>{cols.slice(1).map(c => <th key={c.name} className="py-2">{c.name}</th>)}</tr></thead>
              <tbody>
                {actionTypes.map(t => (
                  <tr key={t} className="border-b border-slate-100"><td className="py-2 flex items-center gap-2">{ACTION_ICON[t]}{ACTION_LABEL[t]}</td>
                    {cols.slice(1).map(c => { const v = c.byType?.[t]; return <td key={c.name} className="py-2 tabular-nums">{v ? <>{v.count}× · <b className="text-emerald-700">−{fmt1(v.fue)} FUE</b>{v.da ? <> · <b className="text-violet-700">−{fmt0(v.da)} DA</b></> : null}</> : <span className="text-slate-300">—</span>}</td> })}</tr>))}
                <tr className="font-semibold"><td className="py-2">Total vs baseline</td>{cols.slice(1).map(c => <td key={c.name} className="py-2">−{fmt1(c.saved)} FUE · −{fmt0(c.daSaved)} DA</td>)}</tr>
                {cols.length === 3 && <tr className="text-xs text-slate-500"><td className="py-2">Δ {cols[1].name} vs {cols[2].name}</td><td colSpan={2} className="py-2">{fmt1(cols[1].saved - cols[2].saved)} FUE · {fmt0(cols[1].daSaved - cols[2].daSaved)} DA</td></tr>}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  )
}
