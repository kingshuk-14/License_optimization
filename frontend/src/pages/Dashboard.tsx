// Executive RISE Dashboard — 4 interactive charts, every element click-to-drill.
import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, AlertTriangle, Boxes, Database, FileStack, Gauge, TrendingDown, UserX, Users } from '../fiori/icons'
import { api } from '../api/client'
import type { Overview } from '../api/types'
import { Card, Empty, ErrorBox, Kpi, Spinner, Toggle } from '../components/ui'
import { KpiStrip, Page } from '../fiori/Page'
import { useApp } from '../context'
import { useDrill, type DrillNode } from '../drilldown/DrillContext'
import { useAsync } from '../lib/hooks'
import { CHART, DA_LABEL, TIER_COLOR, fmt0, fmt1, pct } from '../lib/format'

const LAND: DrillNode = { kind: 'landscape' }
// Display only: 1/30 is shown as "1/30" instead of 0.0333333333.
const fmt2w = (w: number) => Math.abs(w - 1 / 30) < 1e-9 ? '1/30' : String(w)
const DA: DrillNode = { kind: 'daSummary' }

export function Dashboard() {
  const { snapshotId, snapshot, navigate } = useApp()
  const { data, loading, error } = useAsync(() => snapshotId ? api.overview(snapshotId) : Promise.resolve(null), [snapshotId])
  if (!snapshotId) return (
    <Page title="Executive RISE Dashboard">
      <Empty icon={<Database className="w-12 h-12" />} title="No SAP landscape snapshot yet">
        Upload SAP table extracts or load the Enterprise Demo Landscape to populate the dashboard.
        <div className="mt-4"><button className="btn-primary" onClick={() => navigate('snapshots')}>Go to Landscape Upload</button></div>
      </Empty>
    </Page>
  )
  if (loading) return <Page title="Executive RISE Dashboard"><Spinner label="Computing license position…" /></Page>
  if (error) return <Page title="Executive RISE Dashboard"><ErrorBox error={error} /></Page>
  if (!data) return null
  return <DashboardBody d={data} snapshotName={snapshot?.snapshot_name ?? data.snapshot.name} />
}

function DashboardBody({ d, snapshotName }: { d: Overview; snapshotName: string }) {
  const { open } = useDrill()
  const k = d.kpis
  return (
    <Page title="Executive RISE Dashboard"
      subtitle={`${snapshotName} · extraction ${d.snapshot.extractionDate} · ${d.snapshot.windowMonths}-month usage window · ruleset ${d.snapshot.rulesetVersion}`}
      snappedSubtitle={`Assigned ${fmt1(k.assignedFue)} FUE · Active ${fmt1(k.activeFue)} FUE · Potential −${fmt1(k.optimizationPotential)} FUE · DA net ${fmt0(k.daNet)}`}
      header={<div className="space-y-3">
        <div className="text-xs text-slate-500"><span className="text-slate-700">{d.contract.name}</span> · {d.contract.startDate} → {d.contract.endDate} · weights Dev {d.contract.weights.DEVELOPER} / Adv {d.contract.weights.ADVANCED} / Core {d.contract.weights.CORE} / SS {fmt2w(d.contract.weights.SELF_SERVICE)}</div>
        <KpiStrip>
        <Kpi label="Contracted FUE" value={fmt0(k.contractedFue)} icon={<Gauge className="w-4 h-4" />} sub={k.fueUtilizationPct != null ? `${pct(k.fueUtilizationPct)} consumed` : 'not set'} />
        <Kpi label="Assigned FUE (ceiling)" value={fmt1(k.assignedFue)} tone="rose" icon={<AlertTriangle className="w-4 h-4" />} onClick={() => open([LAND, { kind: 'users', filter: {}, label: 'All users' }])} sub={k.assignedFue > k.contractedFue && k.contractedFue ? `+${fmt1(k.assignedFue - k.contractedFue)} over contract` : 'within contract'} />
        <Kpi label="Active FUE (12m)" value={fmt1(k.activeFue)} tone="sky" icon={<Activity className="w-4 h-4" />} onClick={() => open([LAND, { kind: 'users', filter: { waterfall: 'NET_ACTIVE' }, label: 'Active users' }])} sub="usage footprint" />
        <Kpi label="Optimization potential" value={`−${fmt1(k.optimizationPotential)}`} tone="emerald" icon={<TrendingDown className="w-4 h-4" />} sub={`${pct(k.assignedFue ? k.optimizationPotential / k.assignedFue * 100 : 0)} of ceiling`} />
        <Kpi label="Consolidated users" value={fmt0(k.totalUsers)} icon={<Users className="w-4 h-4" />} onClick={() => open(LAND)} sub={`${d.snapshot.stats?.sids?.length ?? '—'} SIDs deduplicated`} />
        <Kpi label="Dormant users" value={fmt0(k.dormantUsers)} tone="amber" icon={<UserX className="w-4 h-4" />} onClick={() => open([LAND, { kind: 'users', filter: { dormant: 'true' }, label: 'Dormant candidates' }])} sub="0 executions / 12m" />
        <Kpi label="DA net billable" value={fmt0(k.daNet)} tone="violet" icon={<FileStack className="w-4 h-4" />} onClick={() => open(DA)} sub={k.daUtilizationPct != null ? `${pct(k.daUtilizationPct)} of ${fmt0(k.contractedDigitalDocs)} docs` : ''} />
        <Kpi label="Excluded accounts" value={fmt0(k.excludedAccounts)} icon={<Boxes className="w-4 h-4" />} onClick={() => open([LAND, { kind: 'excluded' }])} sub="locked / expired" />
        </KpiStrip>
      </div>}>
      <div className="grid xl:grid-cols-2 gap-4">
        <TierChart d={d} />
        <WaterfallChart d={d} />
        <ModuleChart d={d} />
        <DaChart d={d} />
      </div>
    </Page>
  )
}

// ---------------------------------------------------------------------------
// Chart 1 — FUE Tier Breakdown (grouped / stacked)
// ---------------------------------------------------------------------------
function TierChart({ d }: { d: Overview }) {
  const { open } = useDrill()
  const [mode, setMode] = useState<'grouped' | 'stacked'>('grouped')
  const [metric, setMetric] = useState<'fue' | 'users'>('fue')
  const drill = (tier: string, basis: 'assigned' | 'active' | 'contracted') =>
    open([LAND, { kind: 'tier', tier, basis: basis === 'contracted' ? 'assigned' : basis, label: `${basis === 'active' ? 'Active' : 'Assigned'} tier: ${tier}` }])
  const grouped = d.tiers.map(t => metric === 'fue' ? t : { ...t, contracted: null, assigned: t.assignedUsers, active: t.activeUsers })
  const stacked = [
    { name: 'Contracted', basis: 'contracted', ...Object.fromEntries(d.tiers.map(t => [t.tier, metric === 'fue' ? t.contracted : 0])) },
    { name: 'Assigned', basis: 'assigned', ...Object.fromEntries(d.tiers.map(t => [t.tier, metric === 'fue' ? t.assigned : t.assignedUsers])) },
    { name: 'Active (12m)', basis: 'active', ...Object.fromEntries(d.tiers.map(t => [t.tier, metric === 'fue' ? t.active : t.activeUsers])) },
  ]
  return (
    <Card title="Chart 1 — FUE Tier Breakdown" sub="Contracted vs Assigned vs Active Usage · click any bar to see the users & roles in that tier"
      actions={<>
        <Toggle options={[['fue', 'FUE'], ['users', 'Users']]} value={metric} onChange={v => setMetric(v as any)} />
        <Toggle options={[['grouped', 'Grouped'], ['stacked', 'Stacked']]} value={mode} onChange={v => setMode(v as any)} />
      </>}>
      <div className="h-80">
        <ResponsiveContainer>
          {mode === 'grouped' ? (
            <BarChart data={grouped} margin={{ top: 20 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v: number) => fmt1(v)} /><Legend />
              {metric === 'fue' && <Bar dataKey="contracted" name="Contracted" fill={CHART.neutral} radius={[3, 3, 0, 0]} onClick={(p: any) => drill(p.tier, 'contracted')} />}
              <Bar dataKey="assigned" name="Assigned (ceiling)" fill={CHART.bad} radius={[3, 3, 0, 0]} onClick={(p: any) => drill(p.tier, 'assigned')}><LabelList dataKey="assigned" position="top" fontSize={10} formatter={(v: number) => fmt0(v)} /></Bar>
              <Bar dataKey="active" name="Active usage (12m)" fill={CHART.c1} radius={[3, 3, 0, 0]} onClick={(p: any) => drill(p.tier, 'active')}><LabelList dataKey="active" position="top" fontSize={10} formatter={(v: number) => fmt0(v)} /></Bar>
            </BarChart>
          ) : (
            <BarChart data={stacked}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v: number) => fmt1(v)} /><Legend />
              {d.tiers.map(t => <Bar key={t.tier} dataKey={t.tier} name={t.label} stackId="a" fill={TIER_COLOR[t.tier]} onClick={(p: any) => drill(t.tier, p.basis)} />)}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Chart 2 — FUE Optimization Waterfall
// ---------------------------------------------------------------------------
function WaterfallChart({ d }: { d: Overview }) {
  const { open } = useDrill()
  const SHORT: Record<string, string> = { BASELINE: 'Assigned baseline', DORMANT: 'Dormant users', UNUSED_AUTHS: 'Unused adv. auths', REASSIGN: 'Role reassignment', NET_ACTIVE: 'Net active FUE' }
  const data = d.waterfall.map(w => ({ ...w, short: SHORT[w.key] ?? w.label, base: Math.min(w.start, w.end), span: Math.abs(w.end - w.start) }))
  const color = (k: string) => k === 'BASELINE' ? CHART.bad : k === 'NET_ACTIVE' ? CHART.c1 : CHART.good
  const drill = (key: string) => {
    const label = d.waterfall.find(w => w.key === key)?.label ?? key
    if (key === 'BASELINE') return open([LAND, { kind: 'users', filter: {}, label }])
    open([LAND, { kind: 'users', filter: { waterfall: key }, label }])
  }
  return (
    <Card title="Chart 2 — FUE Optimization Waterfall" sub="Assigned baseline → dormant → unused advanced auths → role reassignments → net active · click a step">
      <div className="h-80">
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ top: 22 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="short" tick={{ fontSize: 11 }} interval={0} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip content={({ active, payload }) => active && payload?.length ? (
              <div className="bg-white rounded-lg shadow-md px-3 py-2 text-xs" style={{ boxShadow: 'var(--sapContent_Shadow1)' }}>
                <div className="font-semibold">{(payload[0].payload as any).label}</div>
                <div>{fmt1((payload[0].payload as any).value)} FUE · {fmt0((payload[0].payload as any).users)} users</div>
              </div>) : null} />
            {d.contract.contractedFue > 0 && <ReferenceLine y={d.contract.contractedFue} stroke={CHART.ref} strokeDasharray="5 4" label={{ value: `Contracted ${fmt0(d.contract.contractedFue)}`, fontSize: 11, fill: CHART.ref, position: 'insideTopRight' }} />}
            <Bar dataKey="base" stackId="w" fill="transparent" />
            <Bar dataKey="span" stackId="w" radius={[3, 3, 0, 0]} onClick={(p: any) => drill(p.key)}>
              {data.map(w => <Cell key={w.key} fill={color(w.key)} />)}
              <LabelList dataKey="value" position="top" fontSize={11} formatter={(v: number) => (v < 0 ? '−' : '') + fmt1(Math.abs(v))} />
            </Bar>
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Chart 3 — Module & Department FUE Heatmap / Bar chart
// ---------------------------------------------------------------------------
function ModuleChart({ d }: { d: Overview }) {
  const { open } = useDrill()
  const [view, setView] = useState<'bar' | 'heatmap'>('bar')
  const [by, setBy] = useState<'module' | 'department'>('module')
  const rows = by === 'module' ? d.modules.map(m => ({ name: m.module, ...m })) : d.departments.map(m => ({ name: m.department, ...m, bloatPct: m.assigned ? (m.assigned - m.active) / m.assigned * 100 : 0 }))
  const drill = (name: string) => open([LAND, by === 'module' ? { kind: 'module', module: name } : { kind: 'module', department: name }])
  const maxBloat = Math.max(1, ...rows.map(r => r.bloat))
  return (
    <Card title="Chart 3 — FUE Bloat by Module & Department" sub="Assigned − Active FUE · click a module to drill to its roles and users"
      actions={<>
        <Toggle options={[['module', 'Module'], ['department', 'Department']]} value={by} onChange={v => setBy(v as any)} />
        <Toggle options={[['bar', 'Bar'], ['heatmap', 'Heatmap']]} value={view} onChange={v => setView(v as any)} />
      </>}>
      {view === 'bar' ? (
        <div className="h-80">
          <ResponsiveContainer>
            <BarChart data={rows} onClick={(e: any) => e?.activeLabel && drill(e.activeLabel)}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={by === 'department' ? -18 : 0} textAnchor={by === 'department' ? 'end' : 'middle'} height={by === 'department' ? 55 : 30} />
              <YAxis tick={{ fontSize: 11 }} /><Tooltip formatter={(v: number) => fmt1(v)} /><Legend />
              <Bar dataKey="active" name="Active FUE" stackId="m" fill={CHART.c1} />
              <Bar dataKey="bloat" name="Bloat (assigned − active)" stackId="m" fill={CHART.bad} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="overflow-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-slate-700 border-b border-slate-200">{['', 'Users', 'Assigned', 'Active', 'Bloat', 'Bloat %', 'Dormant'].map(h => <th key={h} className="text-left px-2 py-2 font-normal">{h}</th>)}</tr></thead>
            <tbody>{rows.map(r => {
              const heat = (v: number, max: number) => ({ backgroundColor: `color-mix(in srgb, var(--sapChart_Bad) ${Math.round((0.08 + 0.75 * (v / max)) * 100)}%, transparent)`, color: v / max > 0.55 ? '#fff' : 'var(--sapTextColor)' })
              return (
                <tr key={r.name} tabIndex={0} className="cursor-pointer hover:bg-slate-100" onClick={() => drill(r.name)} onKeyDown={e => { if (e.key === 'Enter') drill(r.name) }}>
                  <td className="px-2 py-2 font-semibold text-slate-800">{r.name}</td>
                  <td className="px-2 py-2">{r.users}</td>
                  <td className="px-2 py-2">{fmt1(r.assigned)}</td>
                  <td className="px-2 py-2 text-sky-700">{fmt1(r.active)}</td>
                  <td className="px-2 py-2 font-semibold rounded" style={heat(r.bloat, maxBloat)}>{fmt1(r.bloat)}</td>
                  <td className="px-2 py-2 font-semibold rounded" style={heat(r.bloatPct, 100)}>{pct(r.bloatPct)}</td>
                  <td className="px-2 py-2">{r.dormant}</td>
                </tr>)
            })}</tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Chart 4 — Digital Access 9 document types & deduplication (stacked + waterfall)
// ---------------------------------------------------------------------------
function DaChart({ d }: { d: Overview }) {
  const { open } = useDrill()
  const [view, setView] = useState<'stacked' | 'waterfall'>('stacked')
  const rows = d.da.byType.map(r => ({ ...r, name: DA_LABEL[r.docType], dedup: r.followOn + r.nonCreate }))
  const t = d.da.totals
  const steps = [
    { key: 'GROSS', label: 'Gross', value: t.gross, start: 0, end: t.gross, filter: {} },
    { key: 'NONCREATE', label: 'Non-create', value: -t.nonCreate, start: t.gross - t.nonCreate, end: t.gross, filter: { excluded: 'NON_CREATE_OPERATION' } },
    { key: 'FOLLOW', label: 'Follow-on', value: -t.followOn, start: t.gross - t.nonCreate - t.followOn, end: t.gross - t.nonCreate, filter: { excluded: 'DOWNSTREAM_FOLLOW_ON' } },
    { key: 'PASSPORT', label: 'Passport', value: -t.passport, start: t.gross - t.nonCreate - t.followOn - t.passport, end: t.gross - t.nonCreate - t.followOn, filter: { excluded: 'SAP_APP_PASSPORT' } },
    { key: 'BATCH', label: 'Batch', value: -t.batch, start: t.net, end: t.net + t.batch, filter: { excluded: 'INTERNAL_BATCH' } },
    { key: 'NET', label: 'Net billable', value: t.net, start: 0, end: t.net, filter: { excluded: 'NET' } },
  ].map(s => ({ ...s, base: Math.min(s.start, s.end), span: Math.abs(s.end - s.start) }))
  const wcolor: Record<string, string> = { GROSS: CHART.neutral, NONCREATE: CHART.c11, FOLLOW: CHART.c1, PASSPORT: CHART.good, BATCH: CHART.light, NET: CHART.bad }
  const drillType = (docType: string) => open([DA, { kind: 'daType', docType, label: `Doc type: ${DA_LABEL[docType]}` }])
  return (
    <Card title="Chart 4 — Digital Access: 9 Document Types & Deduplication" sub={`Gross ${fmt0(t.gross)} → Net billable ${fmt0(t.net)} units${d.contract.contractedDigitalDocs ? ` · contract ${fmt0(d.contract.contractedDigitalDocs)}` : ''} · click to open documents`}
      actions={<Toggle options={[['stacked', 'By category'], ['waterfall', 'Dedup waterfall']]} value={view} onChange={v => setView(v as any)} />}>
      <div className="h-80">
        <ResponsiveContainer>
          {view === 'stacked' ? (
            <BarChart data={rows} onClick={(e: any) => { const r = e?.activePayload?.[0]?.payload; if (r) drillType(r.docType) }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 10 }} interval={0} angle={-22} textAnchor="end" height={60} />
              <YAxis tick={{ fontSize: 11 }} /><Tooltip formatter={(v: number) => fmt1(v)} /><Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="net" name="Net billable" stackId="d" fill={CHART.bad} />
              <Bar dataKey="dedup" name="Deduplicated (VBFA / non-create)" stackId="d" fill={CHART.c1} />
              <Bar dataKey="passport" name="SAP Passport exempt" stackId="d" fill={CHART.good} />
              <Bar dataKey="batch" name="Internal batch" stackId="d" fill={CHART.light} radius={[3, 3, 0, 0]} />
            </BarChart>
          ) : (
            <ComposedChart data={steps} margin={{ top: 22 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 10 }} interval={0} /><YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v: number, n: string, p: any) => [fmt1(p.payload.value), p.payload.label]} />
              {d.contract.contractedDigitalDocs > 0 && <ReferenceLine y={d.contract.contractedDigitalDocs} stroke={CHART.ref} strokeDasharray="5 4" label={{ value: 'Contracted', fontSize: 11, position: 'insideTopRight' }} />}
              <Bar dataKey="base" stackId="w" fill="transparent" />
              <Bar dataKey="span" stackId="w" radius={[3, 3, 0, 0]} onClick={(p: any) => open([DA, { kind: 'daDocs', filter: p.filter, label: p.label }])}>
                {steps.map(s => <Cell key={s.key} fill={wcolor[s.key]} />)}
                <LabelList dataKey="value" position="top" fontSize={10} formatter={(v: number) => (v < 0 ? '−' : '') + fmt0(Math.abs(v))} />
              </Bar>
            </ComposedChart>
          )}
        </ResponsiveContainer>
      </div>
    </Card>
  )
}
