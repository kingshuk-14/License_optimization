// Level views for the universal drill-down (drawer + full-page explorer).
// Direct FUE:  Landscape -> Module/Dept -> Role -> Cohort -> User -> Promoting auths & executed T-Codes
// DA:          DA Summary -> Doc type -> Technical user/partner -> Documents -> Dedup audit trail
import { useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowRight, CheckCircle2, KeyRound, Link2, ShieldAlert, XCircle } from '../fiori/icons'
import { api } from '../api/client'
import type { UserRow } from '../api/types'
import { DataTable, type ServerState } from '../components/DataTable'
import { Badge, Card, CohortBadge, ErrorBox, ExclBadge, Kpi, OriginBadge, Spinner, TierBadge, Toggle } from '../components/ui'
import { useAsync, useDebounced } from '../lib/hooks'
import { CHART, COHORT_LABEL, DA_LABEL, TIER_COLOR, TIER_LABEL, cls, fmt0, fmt1, fmt2 } from '../lib/format'
import { Avatar } from '@ui5/webcomponents-react'
import '@ui5/webcomponents-icons/dist/person-placeholder.js'
import '@ui5/webcomponents-icons/dist/product.js'
import { useDrill, type DrillNode } from './DrillContext'

type P = { sid: number; node: DrillNode }
const COHORT_COLORS: Record<string, string> = { DORMANT: 'var(--sapIndicationColor_9)', RIGHT_SIZED: CHART.c1, ADVANCED_ONLY: CHART.bad, CORE_ONLY: CHART.critical, SELF_SERVICE_ONLY: CHART.good }

export function DrillView({ sid, node }: P) {
  switch (node.kind) {
    case 'landscape': return <LandscapeView sid={sid} />
    case 'tier': return <UsersView sid={sid} filter={{ [node.basis === 'active' ? 'activeTier' : 'assignedTier']: node.tier }} showRoles />
    case 'module': return <ModuleView sid={sid} module={node.module} department={node.department} />
    case 'roles': return <RolesView sid={sid} filter={node.filter} />
    case 'role': return <RoleView sid={sid} role={node.role} />
    case 'cohorts': return <CohortsView sid={sid} filter={node.filter} />
    case 'users': return <UsersView sid={sid} filter={node.filter} showRoles />
    case 'user': return <UserView sid={sid} userId={node.userId} />
    case 'daSummary': return <DaSummaryView sid={sid} />
    case 'daType': return <DaTypeView sid={sid} docType={node.docType} />
    case 'daInterface': return <DaInterfaceView sid={sid} interfaceId={node.interfaceId} docType={node.docType} />
    case 'daDocs': return <DaDocsView sid={sid} filter={node.filter} />
    case 'daDoc': return <DaDocView sid={sid} docNumber={node.docNumber} />
    case 'excluded': return <ExcludedView sid={sid} />
  }
}

// ---------------------------------------------------------------------------
function LandscapeView({ sid }: { sid: number }) {
  const { push } = useDrill()
  const [by, setBy] = useState<'module' | 'department'>('module')
  const { data, loading, error } = useAsync(() => api.modules(sid, by), [sid, by])
  const cols: ColumnDef<any, any>[] = [
    { accessorKey: 'name', header: by === 'module' ? 'SAP Module' : 'Department', cell: i => <span className="font-semibold text-sky-700">{i.getValue()}</span> },
    { accessorKey: 'users', header: 'Users' },
    { accessorKey: 'assigned', header: 'Assigned FUE', cell: i => fmt1(i.getValue()) },
    { accessorKey: 'trimmed', header: 'Trimmed FUE', cell: i => fmt1(i.getValue()) },
    { accessorKey: 'active', header: 'Active FUE', cell: i => fmt1(i.getValue()) },
    { accessorKey: 'bloat', header: 'Bloat', cell: i => <span className="font-semibold text-rose-600">{fmt1(i.getValue())}</span> },
    { accessorKey: 'dormant', header: 'Dormant' },
    { accessorKey: 'developer', header: 'Dev' }, { accessorKey: 'advanced', header: 'Adv' }, { accessorKey: 'core', header: 'Core' }, { accessorKey: 'self_service', header: 'SS' },
  ]
  if (error) return <ErrorBox error={error} />
  return (
    <div className="space-y-4">
      <div className="flex gap-2"><Toggle label="Group by" options={[['module', 'By module'], ['department', 'By department']]} value={by} onChange={v => setBy(v as 'module' | 'department')} /></div>
      <Card title={`Assigned vs Active FUE by ${by}`} sub="Click a bar to drill into its roles">
        <div className="h-64">
          <ResponsiveContainer>
            <BarChart data={data ?? []} onClick={(e: any) => { const n = e?.activePayload?.[0]?.payload?.name; if (n) push(by === 'module' ? { kind: 'module', module: n } : { kind: 'module', department: n }) }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={by === 'department' ? -20 : 0} height={by === 'department' ? 50 : 30} textAnchor={by === 'department' ? 'end' : 'middle'} /><YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v: number) => fmt1(v)} /><Legend />
              <Bar dataKey="assigned" name="Assigned FUE" fill={CHART.bad} radius={[3, 3, 0, 0]} />
              <Bar dataKey="active" name="Active FUE" fill={CHART.c1} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <DataTable data={data ?? []} columns={cols} loading={loading} exportName={`fue_by_${by}`} onRowClick={r => push(by === 'module' ? { kind: 'module', module: r.name } : { kind: 'module', department: r.name })} />
    </div>
  )
}

// ---------------------------------------------------------------------------
function ModuleView({ sid, module, department }: { sid: number; module?: string; department?: string }) {
  const { push } = useDrill()
  const filter: Record<string, string> = module ? { userModule: module } : { department: department! }
  const ufilter: Record<string, string> = module ? { module } : { department: department! }
  const cohorts = useAsync(() => api.cohorts(sid, ufilter), [sid, module, department])
  return (
    <div className="space-y-4">
      <div className="grid md:grid-cols-[1fr_1.4fr] gap-4">
        <Card title="Behavioral cohorts" sub="12-month usage vs assigned ceiling · click a slice">
          {cohorts.loading ? <Spinner /> : (
            <div className="h-56"><ResponsiveContainer>
              <PieChart>
                <Pie data={cohorts.data ?? []} dataKey="users" nameKey="label" innerRadius={45} outerRadius={80} paddingAngle={2} onClick={(d: any) => push({ kind: 'users', filter: { ...ufilter, cohort: d.cohort }, label: `Cohort: ${COHORT_LABEL[d.cohort]}` })}>
                  {(cohorts.data ?? []).map((c: any) => <Cell key={c.cohort} fill={COHORT_COLORS[c.cohort] ?? CHART.neutral} />)}
                </Pie>
                <Tooltip /><Legend wrapperStyle={{ fontSize: 11 }} />
              </PieChart>
            </ResponsiveContainer></div>
          )}
        </Card>
        <Card title="Cohort savings potential" sub="Assigned − Active FUE">
          <div className="space-y-1.5">{(cohorts.data ?? []).map((c: any) => (
            <button key={c.cohort} onClick={() => push({ kind: 'users', filter: { ...ufilter, cohort: c.cohort }, label: `Cohort: ${COHORT_LABEL[c.cohort]}` })} className="w-full flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 hover:bg-sky-50 text-sm">
              <span className="flex items-center gap-2"><CohortBadge cohort={c.cohort} /><span className="text-slate-500">{c.users} users</span></span>
              <span className="tabular-nums"><span className="text-slate-500">{fmt1(c.assigned)} → {fmt1(c.active)}</span> <b className="text-rose-600 ml-2">−{fmt1(c.savings)}</b></span>
            </button>))}</div>
        </Card>
      </div>
      <RolesView sid={sid} filter={filter} title={`Roles held by ${module ? 'module ' + module : department} users`} />
    </div>
  )
}

// ---------------------------------------------------------------------------
function RolesView({ sid, filter, title }: { sid: number; filter: Record<string, string>; title?: string }) {
  const { push } = useDrill()
  const { data, loading, error } = useAsync(() => api.roles(sid, filter), [sid, JSON.stringify(filter)])
  const cols: ColumnDef<any, any>[] = [
    { accessorKey: 'role_name', header: 'Role', cell: i => <span className="font-mono text-xs font-semibold text-sky-700">{i.getValue()}</span> },
    { accessorKey: 'description', header: 'Description' },
    { accessorKey: 'sap_module', header: 'Module' },
    { accessorKey: 'is_composite', header: 'Type', cell: i => i.getValue() ? <Badge className="bg-indigo-50 text-indigo-700 ring-indigo-200">Composite</Badge> : <Badge>Single</Badge>, meta: { exportValue: (r: any) => r.is_composite ? 'Composite' : 'Single' } },
    { accessorKey: 'role_fue_tier', header: 'Role Tier', cell: i => <TierBadge tier={i.getValue()} /> },
    { accessorKey: 'members', header: 'Members' },
    { accessorKey: 'auth_rows', header: 'Auth Rows' },
    { accessorKey: 'promoting_rows', header: 'Promoting' },
    { accessorKey: 'members_assigned_fue', header: 'Members Assigned', cell: i => fmt1(i.getValue()) },
    { accessorKey: 'members_active_fue', header: 'Members Active', cell: i => fmt1(i.getValue()) },
    { accessorKey: 'overlicensed_members', header: 'Over-licensed', cell: i => <span className={i.getValue() ? 'text-rose-600 font-semibold' : ''}>{i.getValue()}</span> },
    { accessorKey: 'dormant_members', header: 'Dormant' },
  ]
  if (error) return <ErrorBox error={error} />
  const top = (data ?? []).filter((r: any) => r.members > 0).slice(0, 12)
  return (
    <div className="space-y-4">
      <Card title={title ?? 'Roles'} sub="Member FUE: assigned ceiling vs active footprint · click a bar">
        <div className="h-60"><ResponsiveContainer>
          <BarChart data={top} layout="vertical" margin={{ left: 40 }} onClick={(e: any) => { const r = e?.activePayload?.[0]?.payload; if (r) push({ kind: 'role', role: r.role_name }) }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} /><XAxis type="number" tick={{ fontSize: 11 }} /><YAxis type="category" dataKey="role_name" width={150} tick={{ fontSize: 10 }} />
            <Tooltip formatter={(v: number) => fmt1(v)} /><Legend />
            <Bar dataKey="members_assigned_fue" name="Assigned" fill={CHART.bad} /><Bar dataKey="members_active_fue" name="Active" fill={CHART.c1} />
          </BarChart>
        </ResponsiveContainer></div>
      </Card>
      <DataTable data={data ?? []} columns={cols} loading={loading} exportName="roles" onRowClick={r => push({ kind: 'role', role: r.role_name })} />
    </div>
  )
}

// ---------------------------------------------------------------------------
function RoleView({ sid, role }: { sid: number; role: string }) {
  const { push } = useDrill()
  const { data, loading, error } = useAsync(() => api.role(sid, role), [sid, role])
  const [tab, setTab] = useState<'auth' | 'members'>('auth')
  if (loading) return <Spinner />
  if (error) return <ErrorBox error={error} />
  const r = data.role
  const authCols: ColumnDef<any, any>[] = [
    ...(r.is_composite ? [{ accessorKey: 'source_single_role', header: 'Source Single Role', cell: (i: any) => <span className="font-mono text-xs">{i.getValue()}</span> } as ColumnDef<any, any>] : []),
    { accessorKey: 'auth_object', header: 'Auth Object', cell: i => <span className="font-mono text-xs font-semibold">{i.getValue()}</span> },
    { accessorKey: 'auth_field', header: 'Field', cell: i => <span className="font-mono text-xs">{i.getValue()}</span> },
    { accessorKey: 'val_low', header: 'LOW', cell: i => <span className="font-mono text-xs">{i.getValue()}</span> },
    { accessorKey: 'val_high', header: 'HIGH', cell: i => <span className="font-mono text-xs">{i.getValue()}</span> },
    { accessorKey: 'classified_tier', header: 'Tier', cell: i => <TierBadge tier={i.getValue()} /> },
    { accessorKey: 'is_promoting_auth', header: 'Promoting', cell: i => i.getValue() ? <Badge className="bg-rose-50 text-rose-700 ring-rose-200">Promoting</Badge> : '' },
    { accessorKey: 'used_values', header: 'Used (12m)', cell: i => (i.getValue() as string[]).length ? <span className="font-mono text-xs text-emerald-700">{(i.getValue() as string[]).join(', ')}</span> : <span className="text-xs text-slate-400">unused</span> },
    { id: 'trim', header: 'Trim proposal', accessorFn: (x: any) => x.trim_proposal ? `${x.trim_proposal.kind} → ${x.trim_proposal.replaceValues.join(',') || '∅'} (${x.trim_proposal.tierAfter})` : '',
      cell: i => i.getValue() ? <Badge className="bg-amber-50 text-amber-800 ring-amber-200">{i.getValue() as string}</Badge> : '' },
  ]
  const memCols: ColumnDef<any, any>[] = [
    { accessorKey: 'user_name', header: 'User', cell: i => <span className="font-semibold text-sky-700">{i.getValue()}</span> },
    { accessorKey: 'full_name', header: 'Name' }, { accessorKey: 'department', header: 'Department' },
    { accessorKey: 'assigned_fue_tier', header: 'Assigned', cell: i => <TierBadge tier={i.getValue()} /> },
    { accessorKey: 'active_usage_fue_tier', header: 'Active', cell: i => <TierBadge tier={i.getValue()} /> },
    { accessorKey: 'behavioral_cohort', header: 'Cohort', cell: i => <CohortBadge cohort={i.getValue()} /> },
    { accessorKey: 'execution_count_12m', header: 'Executions 12m', cell: i => fmt0(i.getValue()) },
  ]
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Kpi label="Role tier" value={<TierBadge tier={r.role_fue_tier} />} sub={r.description} />
        <Kpi label="Module" value={r.sap_module} sub={r.is_composite ? `Composite of ${r.child_roles.length}` : 'Single role'} />
        <Kpi label="Members" value={data.members.length} />
        <Kpi label="AGR_1251 rows" value={data.authorizations.length} sub={`${data.authorizations.filter((a: any) => a.is_promoting_auth).length} promoting`} />
        <Kpi label="Trim proposals" value={data.proposals.length} tone={data.proposals.length ? 'amber' : 'slate'} sub="usage-proven" />
      </div>
      {r.is_composite && <div className="flex flex-wrap gap-2 text-xs">Child roles: {r.child_roles.map((c: string) => <button key={c} className="font-mono text-sky-700 hover:underline" onClick={() => push({ kind: 'role', role: c })}>{c}</button>)}</div>}
      <Card title="Member cohorts in this role" sub="Click a cohort to see its users">
        <div className="flex flex-wrap gap-2">{data.cohorts.map((c: any) => (
          <button key={c.cohort} className="rounded-lg border border-slate-200 px-3 py-2 hover:bg-sky-50 text-sm flex items-center gap-2" onClick={() => push({ kind: 'users', filter: { role, cohort: c.cohort }, label: `Cohort: ${COHORT_LABEL[c.cohort]}` })}>
            <CohortBadge cohort={c.cohort} /><b>{c.users}</b><ArrowRight className="w-3 h-3 text-slate-400" />
          </button>))}</div>
      </Card>
      <div className="flex border-b border-slate-200">
        <button className={cls('tab', tab === 'auth' && 'tab-active')} onClick={() => setTab('auth')}>AGR_1251 Authorizations</button>
        <button className={cls('tab', tab === 'members' && 'tab-active')} onClick={() => setTab('members')}>Members ({data.members.length})</button>
      </div>
      {tab === 'auth'
        ? <DataTable data={data.authorizations} columns={authCols} exportName={`agr_1251_${role}`} dense rowClassName={(x: any) => x.trim_proposal ? 'bg-amber-50/50' : ''} />
        : <DataTable data={data.members} columns={memCols} exportName={`members_${role}`} onRowClick={(m: any) => push({ kind: 'user', userId: m.consolidated_user_id, label: `User: ${m.user_name}` })} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
function CohortsView({ sid, filter }: { sid: number; filter: Record<string, string> }) {
  const { push } = useDrill()
  const { data, loading, error } = useAsync(() => api.cohorts(sid, filter), [sid, JSON.stringify(filter)])
  if (error) return <ErrorBox error={error} />
  if (loading) return <Spinner />
  return (
    <div className="grid md:grid-cols-2 gap-3">{(data ?? []).map((c: any) => (
      <button key={c.cohort} onClick={() => push({ kind: 'users', filter: { ...filter, cohort: c.cohort }, label: `Cohort: ${COHORT_LABEL[c.cohort]}` })} className="card p-4 text-left hover:ring-2 hover:ring-sky-200">
        <CohortBadge cohort={c.cohort} />
        <div className="text-2xl font-bold mt-2">{c.users} users</div>
        <div className="text-sm text-slate-500">{fmt1(c.assigned)} assigned → {fmt1(c.active)} active FUE · <b className="text-rose-600">−{fmt1(c.savings)}</b></div>
      </button>))}</div>
  )
}

// ---------------------------------------------------------------------------
export function UsersView({ sid, filter, showRoles }: { sid: number; filter: Record<string, string>; showRoles?: boolean }) {
  const { push } = useDrill()
  const [st, setSt] = useState<ServerState>({ page: 0, size: 15, sort: 'savings', dir: 'DESC', q: '' })
  const q = useDebounced(st.q, 300)
  const { data, loading, error } = useAsync(() => api.users(sid, { ...filter, page: st.page, size: st.size, sort: st.sort, dir: st.dir, q }), [sid, JSON.stringify(filter), st.page, st.size, st.sort, st.dir, q])
  const cols = useMemo<ColumnDef<UserRow, any>[]>(() => [
    { accessorKey: 'userName', id: 'user_name', header: 'User', cell: i => <span className="font-semibold text-sky-700">{i.getValue() as string}</span> },
    { accessorKey: 'fullName', id: 'full_name', header: 'Name' },
    { accessorKey: 'department', id: 'department', header: 'Department' },
    { accessorKey: 'module', id: 'sap_module_primary', header: 'Module' },
    { accessorKey: 'sids', id: 'sids', header: 'SIDs', enableSorting: false, cell: i => <span className="text-xs">{(i.getValue() as string[]).join(', ')}</span> },
    { accessorKey: 'assignedTier', id: 'assigned_fue_weight', header: 'Assigned', cell: i => <TierBadge tier={i.getValue() as string} /> },
    { accessorKey: 'activeTier', id: 'active_usage_fue_weight', header: 'Active (12m)', cell: i => <TierBadge tier={i.getValue() as string} /> },
    { accessorKey: 'savings', id: 'savings', header: 'FUE Δ', cell: i => <span className="font-semibold text-rose-600 tabular-nums">{(i.getValue() as number) > 0 ? '−' + fmt2(i.getValue() as number) : '0'}</span> },
    { accessorKey: 'cohort', id: 'behavioral_cohort', header: 'Cohort', cell: i => <CohortBadge cohort={i.getValue() as string} /> },
    { accessorKey: 'executions', id: 'execution_count_12m', header: 'Exec 12m', cell: i => fmt0(i.getValue() as number) },
    { accessorKey: 'lastLogon', id: 'last_logon_date', header: 'Last logon' },
    ...(showRoles ? [{ accessorKey: 'roles', id: 'roles', header: 'Roles', enableSorting: false, cell: (i: any) => <span className="text-xs font-mono text-slate-500">{(i.getValue() as string[]).join(', ')}</span> } as ColumnDef<UserRow, any>] : []),
  ], [showRoles])
  const exportColumns = [
    { key: 'userName', header: 'User' }, { key: 'fullName', header: 'Name' }, { key: 'email', header: 'Email' }, { key: 'department', header: 'Department' }, { key: 'module', header: 'Module' },
    { key: 'sids', header: 'SIDs' }, { key: 'assignedTier', header: 'Assigned Tier' }, { key: 'assignedWeight', header: 'Assigned FUE' }, { key: 'activeTier', header: 'Active Tier' },
    { key: 'activeWeight', header: 'Active FUE' }, { key: 'savings', header: 'FUE Delta' }, { key: 'cohort', header: 'Cohort' }, { key: 'executions', header: 'Executions 12m' },
    { key: 'lastLogon', header: 'Last Logon' }, { key: 'roles', header: 'Roles' },
  ]
  if (error) return <ErrorBox error={error} />
  return (
    <div className="space-y-3">
      {data?.aggregates && <div className="flex gap-4 text-sm"><span>Assigned FUE <b>{fmt1(data.aggregates.assigned)}</b></span><span>Active FUE <b className="text-sky-700">{fmt1(data.aggregates.active)}</b></span><span>Potential <b className="text-rose-600">−{fmt1(data.aggregates.assigned - data.aggregates.active)}</b></span></div>}
      <DataTable data={data?.content ?? []} columns={cols} loading={loading} exportName="consolidated_users" exportColumns={exportColumns}
        onRowClick={u => push({ kind: 'user', userId: u.id, label: `User: ${u.userName}` })}
        server={{ total: data?.totalElements ?? 0, state: st, onChange: setSt, fetchAll: async () => (await api.users(sid, { ...filter, page: 0, size: 50000, sort: st.sort, dir: st.dir, q })).content }} />
    </div>
  )
}

// ---------------------------------------------------------------------------
function UserView({ sid, userId }: { sid: number; userId: number }) {
  const { push } = useDrill()
  const { data, loading, error } = useAsync(() => api.user(sid, userId), [sid, userId])
  const [tab, setTab] = useState<'promoting' | 'exec' | 'all' | 'roles'>('promoting')
  if (loading) return <Spinner />
  if (error) return <ErrorBox error={error} />
  const u = data.user
  const authCols: ColumnDef<any, any>[] = [
    { accessorKey: 'viaRole', header: 'Via Role', cell: i => <button className="font-mono text-xs text-sky-700 hover:underline" onClick={e => { e.stopPropagation(); push({ kind: 'role', role: i.getValue() as string }) }}>{i.getValue() as string}</button> },
    { accessorKey: 'singleRole', header: 'Single Role', cell: i => <span className="font-mono text-xs">{i.getValue() as string}</span> },
    { accessorKey: 'authObject', header: 'Object', cell: i => <span className="font-mono text-xs font-semibold">{i.getValue() as string}</span> },
    { accessorKey: 'authField', header: 'Field', cell: i => <span className="font-mono text-xs">{i.getValue() as string}</span> },
    { accessorKey: 'valLow', header: 'LOW', cell: i => <span className="font-mono text-xs">{i.getValue() as string}</span> },
    { accessorKey: 'valHigh', header: 'HIGH', cell: i => <span className="font-mono text-xs">{i.getValue() as string}</span> },
    { accessorKey: 'tier', header: 'Tier', cell: i => <TierBadge tier={i.getValue() as string} /> },
    { accessorKey: 'drivesCeiling', header: 'Drives ceiling', cell: i => i.getValue() ? <Badge className="bg-rose-50 text-rose-700 ring-rose-200">ceiling</Badge> : '' },
    { accessorKey: 'usedValues', header: 'Used values (12m)', cell: i => (i.getValue() as string[]).length ? <span className="text-emerald-700 font-mono text-xs">{(i.getValue() as string[]).join(', ')}</span> : <span className="text-xs text-rose-500 font-medium">never used</span> },
  ]
  const execCols: ColumnDef<any, any>[] = [
    { accessorKey: 'entry', header: 'T-Code / Service', cell: i => <span className="font-mono text-xs font-semibold">{i.getValue() as string}</span> },
    { accessorKey: 'entryType', header: 'Type' },
    { accessorKey: 'count', header: 'Executions', cell: i => fmt0(i.getValue() as number) },
    { accessorKey: 'lastUsed', header: 'Last used' },
    { accessorKey: 'sids', header: 'SIDs', cell: i => (i.getValue() as string[]).join(', ') },
    { accessorKey: 'requiredTier', header: 'Required tier', cell: i => <TierBadge tier={i.getValue() as string} /> },
    { accessorKey: 'authorized', header: 'Authorized', cell: i => i.getValue() ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <XCircle className="w-4 h-4 text-rose-600" /> },
    { accessorKey: 'checks', header: 'USOBT_C check surface', cell: i => <span className="font-mono text-xs text-slate-500">{(i.getValue() as string[]).join(' · ')}</span> },
  ]
  const tierChart = [
    { name: 'Assigned', value: u.assignedWeight, tier: u.assignedTier }, { name: 'Trimmed', value: u.trimmedWeight, tier: u.trimmedTier }, { name: 'Active 12m', value: u.activeWeight, tier: u.activeTier },
  ]
  return (
    <div className="space-y-4">
      <div className="card p-4 flex flex-wrap items-center gap-4">
        <Avatar icon="person-placeholder" size="M" colorScheme="Accent6" accessibleName="User" />
        <div className="flex-1 min-w-[200px]">
          <div className="text-lg font-bold">{u.fullName} <span className="font-mono text-sm text-slate-500">({u.userName})</span></div>
          <div className="text-sm text-slate-500">{u.department} · {u.module} · {u.email} · SIDs: {u.sids.join(', ')} · Last logon {u.lastLogon ?? 'never'}</div>
        </div>
        <div className="flex items-center gap-2"><CohortBadge cohort={u.cohort} />{u.dormant && <Badge state="Indication09">DORMANT_CANDIDATE</Badge>}</div>
      </div>
      <div className="grid md:grid-cols-[1fr_1.3fr] gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Kpi label="Assigned ceiling" value={<TierBadge tier={u.assignedTier} />} sub={`${fmt2(u.assignedWeight)} FUE`} />
          <Kpi label="Active footprint" value={<TierBadge tier={u.activeTier} />} sub={`${fmt2(u.activeWeight)} FUE`} />
          <Kpi label="Executions (12m)" value={fmt0(u.executions)} sub={`${data.executions.length} distinct entries`} />
          <Kpi label="Savings potential" value={`−${fmt2(u.assignedWeight - u.activeWeight)}`} tone="rose" sub="FUE" />
        </div>
        <Card title="FUE ceiling vs footprint">
          <div className="h-40"><ResponsiveContainer><BarChart data={tierChart}><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} domain={[0, (max: number) => Math.max(0.25, Math.ceil(max * 1.15 * 4) / 4)]} /><Tooltip formatter={(v: number) => fmt2(v)} />
            <Bar dataKey="value" name="FUE" radius={[3, 3, 0, 0]} maxBarSize={70}>{tierChart.map(t => <Cell key={t.name} fill={TIER_COLOR[t.tier] ?? CHART.neutral} />)}</Bar></BarChart></ResponsiveContainer></div>
        </Card>
      </div>
      <div className="flex border-b border-slate-200 overflow-x-auto">
        <button className={cls('tab', tab === 'promoting' && 'tab-active')} onClick={() => setTab('promoting')}><KeyRound className="w-3.5 h-3.5 inline mr-1" />Promoting auth objects ({data.promotingAuthorizations.length})</button>
        <button className={cls('tab', tab === 'exec' && 'tab-active')} onClick={() => setTab('exec')}>12-month executed T-Codes ({data.executions.length})</button>
        <button className={cls('tab', tab === 'all' && 'tab-active')} onClick={() => setTab('all')}>All AGR_1251 ({data.authorizations.length})</button>
        <button className={cls('tab', tab === 'roles' && 'tab-active')} onClick={() => setTab('roles')}>Roles ({data.roles.length})</button>
      </div>
      {tab === 'promoting' && <DataTable data={data.promotingAuthorizations} columns={authCols} exportName={`promoting_auths_${u.userName}`} dense rowClassName={(r: any) => !r.used && r.drivesCeiling ? 'bg-rose-50/60' : ''} />}
      {tab === 'exec' && <DataTable data={data.executions} columns={execCols} exportName={`st03n_susg_${u.userName}`} dense emptyText="No executions in the 12-month window — dormant candidate" />}
      {tab === 'all' && <DataTable data={data.authorizations} columns={authCols} exportName={`agr_1251_${u.userName}`} dense />}
      {tab === 'roles' && <DataTable data={data.roles} exportName={`roles_${u.userName}`} onRowClick={(r: any) => push({ kind: 'role', role: r.roleName })} columns={[
        { accessorKey: 'roleName', header: 'Role', cell: i => <span className="font-mono text-xs font-semibold text-sky-700">{i.getValue() as string}</span> },
        { accessorKey: 'description', header: 'Description' }, { accessorKey: 'module', header: 'Module' },
        { accessorKey: 'isComposite', header: 'Composite', cell: i => i.getValue() ? 'Yes' : '' },
        { accessorKey: 'tier', header: 'Tier', cell: i => <TierBadge tier={i.getValue() as string} /> },
        { accessorKey: 'sids', header: 'SIDs', cell: i => (i.getValue() as string[]).join(', ') },
      ]} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Digital Access
// ---------------------------------------------------------------------------
function DaSummaryView({ sid }: { sid: number }) {
  const { push } = useDrill()
  const ov = useAsync(() => api.overview(sid), [sid])
  const ifs = useAsync(() => api.daInterfaces(sid, {}), [sid])
  if (ov.loading) return <Spinner />
  if (ov.error) return <ErrorBox error={ov.error} />
  const t = ov.data!.da.totals
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Kpi label="Gross units" value={fmt0(t.gross)} sub={`${fmt0(t.docs)} documents`} />
        <Kpi label="Follow-on (VBFA/AWKEY)" value={`−${fmt0(t.followOn)}`} tone="sky" onClick={() => push({ kind: 'daDocs', filter: { excluded: 'DOWNSTREAM_FOLLOW_ON' }, label: 'Follow-on suppressed' })} />
        <Kpi label="SAP Passport exempt" value={`−${fmt0(t.passport)}`} tone="emerald" onClick={() => push({ kind: 'daDocs', filter: { excluded: 'SAP_APP_PASSPORT' }, label: 'Passport exempt' })} />
        <Kpi label="Batch / non-create" value={`−${fmt0(t.batch + t.nonCreate)}`} onClick={() => push({ kind: 'daDocs', filter: { excluded: 'INTERNAL_BATCH' }, label: 'Internal batch' })} />
        <Kpi label="Net billable" value={fmt0(t.net)} tone="rose" onClick={() => push({ kind: 'daDocs', filter: { excluded: 'NET' }, label: 'Net billable' })} />
      </div>
      <DataTable data={ov.data!.da.byType} exportName="da_by_doc_type" onRowClick={r => push({ kind: 'daType', docType: r.docType, label: `Doc type: ${DA_LABEL[r.docType]}` })} columns={[
        { accessorKey: 'label', header: 'Document category', cell: i => <span className="font-semibold text-sky-700">{i.getValue() as string}</span> },
        { accessorKey: 'multiplier', header: 'Multiplier', cell: i => `${i.getValue()}×` },
        { accessorKey: 'docs', header: 'Documents', cell: i => fmt0(i.getValue() as number) },
        { accessorKey: 'gross', header: 'Gross', cell: i => fmt1(i.getValue() as number) },
        { accessorKey: 'followOn', header: 'Follow-on', cell: i => fmt1(i.getValue() as number) },
        { accessorKey: 'passport', header: 'Passport', cell: i => fmt1(i.getValue() as number) },
        { accessorKey: 'batch', header: 'Batch', cell: i => fmt1(i.getValue() as number) },
        { accessorKey: 'nonCreate', header: 'Non-create', cell: i => fmt1(i.getValue() as number) },
        { accessorKey: 'net', header: 'Net billable', cell: i => <b className="text-rose-600">{fmt1(i.getValue() as number)}</b> },
      ]} />
      <Card title="Technical users / partner systems">
        <InterfaceTable rows={ifs.data ?? []} loading={ifs.loading} onOpen={r => push({ kind: 'daInterface', interfaceId: r.interface_id, name: r.tech_user_name })} />
      </Card>
    </div>
  )
}

function InterfaceTable({ rows, loading, onOpen }: { rows: any[]; loading: boolean; onOpen: (r: any) => void }) {
  return <DataTable data={rows} loading={loading} exportName="da_interfaces" onRowClick={onOpen} columns={[
    { accessorKey: 'tech_user_name', header: 'Tech user', cell: i => <span className="font-mono text-xs font-semibold text-sky-700">{i.getValue() as string}</span> },
    { accessorKey: 'user_type', header: 'USTYP' },
    { accessorKey: 'partner_system_name', header: 'Partner system' },
    { accessorKey: 'origin_category', header: 'Origin', cell: i => <OriginBadge origin={i.getValue() as string} /> },
    { accessorKey: 'passport_traffic_pct', header: 'Passport %', cell: i => `${fmt1(i.getValue() as number)}%` },
    { accessorKey: 'docs', header: 'Docs', cell: i => fmt0(i.getValue() as number) },
    { accessorKey: 'docs_per_day', header: 'Docs/day' },
    { accessorKey: 'gross', header: 'Gross', cell: i => fmt1(i.getValue() as number) },
    { accessorKey: 'follow_on', header: 'Follow-on', cell: i => fmt1(i.getValue() as number) },
    { accessorKey: 'passport', header: 'Passport', cell: i => fmt1(i.getValue() as number) },
    { accessorKey: 'batch', header: 'Batch', cell: i => fmt1(i.getValue() as number) },
    { accessorKey: 'net', header: 'Net', cell: i => <b className="text-rose-600">{fmt1(i.getValue() as number)}</b> },
  ]} />
}

function DaTypeView({ sid, docType }: { sid: number; docType: string }) {
  const { push } = useDrill()
  const ifs = useAsync(() => api.daInterfaces(sid, { docType }), [sid, docType])
  const monthly = useAsync(() => api.daMonthly(sid, { docType }), [sid, docType])
  return (
    <div className="space-y-4">
      <div className="grid md:grid-cols-2 gap-4">
        <Card title={`${DA_LABEL[docType]} — by partner system`} sub="Gross vs net · click a bar">
          <div className="h-56"><ResponsiveContainer>
            <BarChart data={ifs.data ?? []} onClick={(e: any) => { const r = e?.activePayload?.[0]?.payload; if (r) push({ kind: 'daInterface', interfaceId: r.interface_id, name: r.tech_user_name, docType }) }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="tech_user_name" tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip formatter={(v: number) => fmt1(v)} /><Legend />
              <Bar dataKey="gross" name="Gross" fill={CHART.neutral} /><Bar dataKey="net" name="Net billable" fill={CHART.bad} />
            </BarChart>
          </ResponsiveContainer></div>
        </Card>
        <Card title="Monthly trend" sub="Gross vs net billable units">
          <div className="h-56"><ResponsiveContainer>
            <LineChart data={monthly.data ?? []} onClick={(e: any) => { const m = e?.activeLabel; if (m) push({ kind: 'daDocs', filter: { docType, month: m }, label: `Month ${m}` }) }}>
              <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="month" tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend />
              <Line dataKey="gross" name="Gross" stroke={CHART.neutral} dot={false} strokeWidth={2} /><Line dataKey="net" name="Net" stroke={CHART.bad} dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer></div>
        </Card>
      </div>
      <InterfaceTable rows={ifs.data ?? []} loading={ifs.loading} onOpen={r => push({ kind: 'daInterface', interfaceId: r.interface_id, name: r.tech_user_name, docType })} />
      <DaDocsView sid={sid} filter={{ docType }} />
    </div>
  )
}

function DaInterfaceView({ sid, interfaceId, docType }: { sid: number; interfaceId: number; docType?: string }) {
  const all = useAsync(() => api.daInterfaces(sid, {}), [sid])
  const monthly = useAsync(() => api.daMonthly(sid, { interfaceId, docType }), [sid, interfaceId, docType])
  const i = all.data?.find((x: any) => x.interface_id === interfaceId)
  return (
    <div className="space-y-4">
      {i && <div className="card p-4 flex flex-wrap items-center gap-4">
        <Avatar icon="product" shape="Square" size="S" colorScheme="Accent10" accessibleName="Technical user" />
        <div className="flex-1"><div className="font-bold">{i.partner_system_name}</div><div className="text-sm text-slate-500 font-mono">{i.tech_user_name} · USTYP {i.user_type} · {i.sap_sid}</div></div>
        <OriginBadge origin={i.origin_category} />
        {i.origin_category === 'MIXED' && <Badge className="bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200"><ShieldAlert className="w-3 h-3" />Rule 4: shared user — isolate</Badge>}
        <div className="text-sm">Passport traffic <b>{fmt1(i.passport_traffic_pct)}%</b> · Gross <b>{fmt0(i.gross)}</b> · Net <b className="text-rose-600">{fmt0(i.net)}</b> · {i.docs_per_day} docs/day</div>
      </div>}
      <Card title="Monthly units">
        <div className="h-48"><ResponsiveContainer><BarChart data={monthly.data ?? []}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="month" tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend />
          <Bar dataKey="gross" fill={CHART.neutral} name="Gross" /><Bar dataKey="net" fill={CHART.bad} name="Net" /></BarChart></ResponsiveContainer></div>
      </Card>
      <DaDocsView sid={sid} filter={{ interfaceId: String(interfaceId), ...(docType ? { docType } : {}) }} />
    </div>
  )
}

function DaDocsView({ sid, filter }: { sid: number; filter: Record<string, string> }) {
  const { push } = useDrill()
  const [st, setSt] = useState<ServerState>({ page: 0, size: 15, sort: 'created_date', dir: 'DESC', q: '' })
  const [excl, setExcl] = useState(filter.excluded ?? '')
  const q = useDebounced(st.q, 300)
  const f = { ...filter, excluded: excl || undefined }
  const { data, loading, error } = useAsync(() => api.daDocuments(sid, { ...f, page: st.page, size: st.size, sort: st.sort, dir: st.dir, q }), [sid, JSON.stringify(f), st.page, st.size, st.sort, st.dir, q])
  const cols: ColumnDef<any, any>[] = [
    { accessorKey: 'sap_doc_number', id: 'sap_doc_number', header: 'Document', cell: i => <span className="font-mono text-xs font-semibold text-sky-700">{i.getValue()}</span> },
    { accessorKey: 'doc_type', id: 'doc_type', header: 'Type', cell: i => DA_LABEL[i.getValue() as string] },
    { accessorKey: 'source_table', id: 'source_table', header: 'Table' },
    { accessorKey: 'created_date', id: 'created_date', header: 'Created' },
    { accessorKey: 'created_by', id: 'created_by', header: 'Created by', cell: i => <span className="font-mono text-xs">{i.getValue()}</span> },
    { accessorKey: 'operation', id: 'operation', header: 'Op', enableSorting: false },
    { accessorKey: 'preceding_doc', id: 'preceding_doc', header: 'Preceding (VBFA/AWKEY)', enableSorting: false, cell: i => i.getValue() ? <span className="font-mono text-xs">{i.getValue()}</span> : '' },
    { accessorKey: 'has_sap_passport', id: 'has_sap_passport', header: 'Passport', enableSorting: false, cell: i => i.getValue() ? <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-200">SAP Passport</Badge> : '' },
    { accessorKey: 'raw_unit_count', id: 'raw_unit_count', header: 'Units' },
    { accessorKey: 'weight_multiplier', id: 'weight_multiplier', header: '×', enableSorting: false },
    { accessorKey: 'excluded_reason', id: 'excluded_reason', header: 'Dedup status', cell: i => <ExclBadge reason={i.getValue() as string | null} /> },
    { accessorKey: 'weighted_da_units', id: 'weighted_da_units', header: 'Billable', cell: i => <b className={(i.getValue() as number) > 0 ? 'text-rose-600' : 'text-slate-400'}>{fmt1(i.getValue() as number)}</b> },
    { accessorKey: 'audit_trail', id: 'audit_trail', header: 'Audit trail', enableSorting: false, cell: i => <span className="text-xs text-slate-500 max-w-[420px] truncate inline-block align-bottom" title={i.getValue() as string}>{i.getValue() as string}</span> },
  ]
  if (error) return <ErrorBox error={error} />
  return (
    <Card title="Individual SAP documents & deduplication audit trail" sub={data?.aggregates ? `Gross ${fmt1(data.aggregates.gross)} · Net billable ${fmt1(data.aggregates.net)}` : undefined} bodyClass="px-5 pb-4">
      <DataTable data={data?.content ?? []} columns={cols} loading={loading} exportName="da_documents" dense
        onRowClick={r => push({ kind: 'daDoc', docNumber: r.sap_doc_number })}
        toolbar={<select className="input w-auto" value={excl} onChange={e => { setExcl(e.target.value); setSt(s => ({ ...s, page: 0 })) }}>
          <option value="">All dedup states</option><option value="NET">Billable (net)</option><option value="DOWNSTREAM_FOLLOW_ON">Follow-on suppressed</option>
          <option value="SAP_APP_PASSPORT">SAP Passport exempt</option><option value="INTERNAL_BATCH">Internal batch</option><option value="NON_CREATE_OPERATION">Non-create</option>
        </select>}
        server={{ total: data?.totalElements ?? 0, state: st, onChange: setSt, fetchAll: async () => (await api.daDocuments(sid, { ...f, page: 0, size: 50000, sort: st.sort, dir: st.dir, q })).content }} />
    </Card>
  )
}

function DaDocView({ sid, docNumber }: { sid: number; docNumber: string }) {
  const { push } = useDrill()
  const { data, loading, error } = useAsync(() => api.daDocument(sid, docNumber), [sid, docNumber])
  if (loading) return <Spinner />
  if (error) return <ErrorBox error={error} />
  const d = data.document
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Kpi label="Document" value={<span className="font-mono text-lg">{d.sap_doc_number}</span>} sub={`${d.source_table} · ${DA_LABEL[d.doc_type]}`} />
        <Kpi label="Created" value={<span className="text-lg">{d.created_date}</span>} sub={`by ${d.created_by} (${d.partner_system_name ?? '—'})`} />
        <Kpi label="Dedup status" value={<ExclBadge reason={d.excluded_reason} />} sub={d.origin_category} />
        <Kpi label="Billable units" value={fmt1(d.weighted_da_units)} tone={d.weighted_da_units > 0 ? 'rose' : 'emerald'} sub={`${d.raw_unit_count} × ${d.weight_multiplier}`} />
      </div>
      <Card title="Deduplication audit trail">
        <ol className="relative border-l-2 border-sky-200 ml-2 space-y-3">{d.audit.map((a: string, i: number) => (
          <li key={i} className="ml-4"><span className="absolute -left-[7px] w-3 h-3 rounded-full bg-sky-500 mt-1.5" /><div className="text-sm text-slate-700">{a}</div></li>))}</ol>
      </Card>
      <div className="grid md:grid-cols-2 gap-4">
        <Card title={<span className="flex items-center gap-1"><Link2 className="w-4 h-4" />Preceding document chain (VBFA / AWKEY)</span>}>
          {data.precedingChain.length ? data.precedingChain.map((p: any) => (
            <button key={p.sap_doc_number} className="w-full text-left flex items-center justify-between border-b border-slate-100 py-1.5 text-sm hover:bg-sky-50" onClick={() => push({ kind: 'daDoc', docNumber: p.sap_doc_number })}>
              <span className="font-mono text-sky-700">{p.sap_doc_number}</span><span>{p.source_table} · {p.created_date}</span><ExclBadge reason={p.excluded_reason} />
            </button>)) : <div className="text-sm text-slate-400">Initial document — no predecessor</div>}
        </Card>
        <Card title="Follow-on documents (suppressed downstream)">
          {data.followOnDocuments.length ? data.followOnDocuments.map((p: any) => (
            <button key={p.sap_doc_number} className="w-full text-left flex items-center justify-between border-b border-slate-100 py-1.5 text-sm hover:bg-sky-50" onClick={() => push({ kind: 'daDoc', docNumber: p.sap_doc_number })}>
              <span className="font-mono text-sky-700">{p.sap_doc_number}</span><span>{p.source_table} · {p.created_date}</span><ExclBadge reason={p.excluded_reason} />
            </button>)) : <div className="text-sm text-slate-400">No follow-on documents</div>}
        </Card>
      </div>
    </div>
  )
}

function ExcludedView({ sid }: { sid: number }) {
  const { data, loading } = useAsync(() => api.excluded(sid), [sid])
  return <DataTable data={data ?? []} loading={loading} exportName="excluded_accounts" columns={[
    { accessorKey: 'user_name', header: 'User' }, { accessorKey: 'sap_sid', header: 'SID' }, { accessorKey: 'user_type', header: 'USTYP' },
    { accessorKey: 'exclusion_reason', header: 'Exclusion reason', cell: i => <Badge>{i.getValue() as string}</Badge> }, { accessorKey: 'last_logon_date', header: 'Last logon' },
  ]} />
}

export { TIER_LABEL }
