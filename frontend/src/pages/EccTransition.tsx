// ECC → S/4HANA / RISE (v1.7): AS-IS assessment of classic SAP ECC named-user licences (USR06 licence types,
// entitlements, engines, indirect use) and the TO-BE FUE projection for S/4HANA on-premise or RISE with SAP.
// Data: GET /api/ecc/{snapshotId}; the assessment runs in the browser (shared/ecc.ts) so every assumption
// can be changed without a round trip. PDF via shared/eccPdf.ts.
import { useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis, LabelList, Cell } from 'recharts'
import { MessageStrip, ToolbarButton } from '@ui5/webcomponents-react'
import '@ui5/webcomponents-icons/dist/download.js'
import '@ui5/webcomponents-icons/dist/excel-attachment.js'
import '@ui5/webcomponents-icons/dist/reset.js'
import { api } from '../api/client'
import { DataTable } from '../components/DataTable'
import { Badge, Card, Empty, ErrorBox, Kpi, Spinner, Status, TierBadge, Toggle } from '../components/ui'
import { KpiStrip, Page } from '../fiori/Page'
import { Database } from '../fiori/icons'
import { useApp } from '../context'
import { useAsync } from '../lib/hooks'
import { CHART, TIER_COLOR, cls, fmt0, fmt1, pct, type StatusState } from '../lib/format'
import { saveBytes } from '../lib/report'
import {
  assessEcc, eccUsersCsv, withDefaults, BASIS_LABEL, DEFAULT_ECC_PARAMS, ECC_TYPE_LABEL, ECC_TYPES, FUE_LABEL, FUE_TIERS, TARGET_LABEL,
  type EccAssessment, type EccData, type EccParams, type EccPrices, type EccType, type EccUserRow, type FueTier,
} from '../../../shared/ecc'

type Section = 'asis' | 'tobe' | 'delta' | 'users'
const KEY = 'rise.ecc.params.v1'
const loadParams = (): EccParams => { try { return withDefaults(JSON.parse(localStorage.getItem(KEY) ?? '{}')) } catch { return withDefaults() } }
const DEFAULT_PRICES: EccPrices = { currency: 'EUR', eccUserPrice: {}, eccMaintenancePct: 22, s4FuePrice: 0, s4MaintenancePct: 22, conversionCreditPct: 0, riseFuePerYear: 0, daUnitPerYear: 0 }
const CHECK_STATE: Record<EccUserRow['check'], StatusState> = { MATCH: 'Positive', OVER_CLASSIFIED: 'Information', UNDER_CLASSIFIED: 'Negative', DORMANT: 'Indication09', NOT_LICENSED: 'None' }
const CHECK_LABEL: Record<EccUserRow['check'], string> = { MATCH: 'Matches use', OVER_CLASSIFIED: 'Above use', UNDER_CLASSIFIED: 'Below use', DORMANT: 'Dormant', NOT_LICENSED: 'Not licensed' }
const ECC_STATE: Record<string, StatusState> = { DEVELOPER: 'Indication07', PROFESSIONAL: 'Negative', LIMITED: 'Critical', EMPLOYEE: 'Positive', TEST: 'None', NOT_COUNTED: 'None', UNCLASSIFIED: 'Indication09' }
const ENGINE_STATE: Record<string, StatusState> = { CONVERT: 'Information', INCLUDED: 'Positive', RETIRE: 'None', REVIEW: 'Critical' }
const ORIGIN_LABEL: Record<string, string> = { NON_SAP_3RD_PARTY: 'Third-party system', LICENSED_SAP_APP: 'Licensed SAP application', INTERNAL_BATCH: 'Internal batch', UNATTENDED_RPA: 'RPA bot', MIXED: 'Mixed (shared PI/PO)' }
const SHORT: Record<EccType, string> = { DEVELOPER: 'Dev.', PROFESSIONAL: 'Prof.', LIMITED: 'Ltd. Prof.', EMPLOYEE: 'ESS', TEST: 'Test', NOT_COUNTED: 'Not counted', UNCLASSIFIED: 'No type' }
const EccBadge = ({ t }: { t: EccType }) => <Status state={ECC_STATE[t] ?? 'None'}>{ECC_TYPE_LABEL[t]}</Status>

export function EccTransition() {
  const { snapshotId, navigate } = useApp()
  const { data, loading, error } = useAsync(() => snapshotId ? api.get(`/api/ecc/${snapshotId}`) as Promise<EccData> : Promise.resolve(null), [snapshotId])
  const title = 'ECC → S/4HANA / RISE'
  if (!snapshotId) return (
    <Page title={title}>
      <Empty icon={<Database className="w-12 h-12" />} title="No SAP landscape snapshot yet">
        Upload ECC extracts (USR02, USR06, AGR_*, SUSG and optionally ECC_LICENSES) or load the Enterprise Demo Landscape.
        <div className="mt-4"><button className="btn-primary" onClick={() => navigate('snapshots')}>Go to Landscape Upload</button></div>
      </Empty>
    </Page>
  )
  if (loading) return <Page title={title}><Spinner label="Reading ECC licence data…" /></Page>
  if (error) return <Page title={title}><ErrorBox error={error} /></Page>
  if (!data) return null
  return <EccBody data={data} />
}

function EccBody({ data }: { data: EccData }) {
  const { user, tenantName } = useApp()
  const [params, setParamsState] = useState<EccParams>(loadParams)
  const [section, setSection] = useState<Section>('asis')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const setParams = (p: Partial<EccParams>) => setParamsState(prev => { const n = withDefaults({ ...prev, ...p }); localStorage.setItem(KEY, JSON.stringify(n)); return n })
  const a = useMemo(() => assessEcc(data, params), [data, params])
  const R = a.toBe.recommended, D = a.delta
  const target = params.target === 'RISE' ? 'RISE with SAP' : 'S/4HANA on-premise'

  const pdf = async () => {
    setBusy(true); setErr(null)
    try {
      const lib = await import('pdf-lib')
      const { renderEccPdf } = await import('../../../shared/eccPdf')
      const bytes = await renderEccPdf(lib, a, { clientName: tenantName, preparedBy: user ? `${user.name}, ${tenantName}` : tenantName, includeUserAppendix: true })
      saveBytes(bytes, `ECC_to_${params.target === 'RISE' ? 'RISE' : 'S4HANA'}_assessment_${a.snapshot.extractionDate}.pdf`)
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  const csv = () => saveBytes(new TextEncoder().encode(eccUsersCsv(a)), `ECC_user_mapping_${a.snapshot.extractionDate}.csv`, 'text/csv')

  return (
    <Page title="ECC → S/4HANA / RISE"
      subtitle={`AS-IS SAP ECC named-user licences and TO-BE FUE projection for ${TARGET_LABEL[params.target]} · ${a.snapshot.name}`}
      actions={<>
        <ToolbarButton design="Emphasized" icon="download" text={busy ? 'Rendering…' : 'Assessment report (PDF)'} disabled={busy} onClick={pdf} />
        <ToolbarButton design="Transparent" icon="excel-attachment" text="User mapping (CSV)" onClick={csv} />
        <ToolbarButton design="Transparent" icon="reset" text="Reset assumptions" onClick={() => { localStorage.removeItem(KEY); setParamsState(withDefaults()) }} />
      </>}
      header={<KpiStrip min="9rem">
        <Kpi label="ECC named users" value={fmt0(D.eccNamedUsers)} sub={a.asIs.licensedTotal != null ? `${fmt0(a.asIs.licensedTotal)} licensed` : 'no entitlements loaded'} />
        <Kpi label="Like-for-like FUE" value={fmt1(D.likeForLikeFue)} sub="ECC type mapped 1:1" tone="rose" />
        <Kpi label="Roles as-is FUE" value={fmt1(D.authorizationFue)} sub="authorisation ceiling" tone="amber" />
        <Kpi label="Right-sized FUE" value={fmt1(D.rightSizedFue)} sub={`usage floor ${fmt1(a.toBe.activeFloorFue)}`} tone="sky" />
        <Kpi label={`Recommended (${target})`} value={fmt0(R.contractFue)} sub={`${BASIS_LABEL[R.basis].split(' (')[0]} + ${R.bufferPct}% buffer`} tone="emerald" />
        <Kpi label="vs like-for-like" value={`${D.savingVsLikeForLikeFue >= 0 ? '−' : '+'}${fmt1(Math.abs(D.savingVsLikeForLikeFue))}`} sub={`${pct(D.savingVsLikeForLikePct)} FUE`} tone={D.savingVsLikeForLikeFue >= 0 ? 'emerald' : 'rose'} />
      </KpiStrip>}>
      <ErrorBox error={err} />
      <Assumptions a={a} params={params} setParams={setParams} />
      <div className="flex items-center justify-between flex-wrap gap-2">
        <Toggle label="Section" value={section} onChange={v => setSection(v as Section)}
          options={[['asis', 'AS-IS (ECC)'], ['tobe', `TO-BE (${params.target === 'RISE' ? 'RISE' : 'S/4HANA'})`], ['delta', 'Delta & cost'], ['users', `User mapping (${fmt0(a.users.length)})`]]} />
        <span className="text-xs text-slate-500">USR06 coverage {pct(a.asIs.usr06Coverage)} · systems {a.snapshot.sids.join(', ')} · ruleset {a.snapshot.rulesetVersion}</span>
      </div>
      {section === 'asis' && <AsIs a={a} />}
      {section === 'tobe' && <ToBe a={a} />}
      {section === 'delta' && <Delta a={a} params={params} setParams={setParams} />}
      {section === 'users' && <Users a={a} />}
    </Page>
  )
}

// ---------------------------------------------------------------------------------------------------
function Assumptions({ a, params, setParams }: { a: EccAssessment; params: EccParams; setParams: (p: Partial<EccParams>) => void }) {
  const [open, setOpen] = useState(false)
  const mapped: EccType[] = ['DEVELOPER', 'PROFESSIONAL', 'LIMITED', 'EMPLOYEE', 'TEST', 'NOT_COUNTED', 'UNCLASSIFIED']
  return (
    <Card title="Target and assumptions" sub="Target model, FUE basis and the mapping of ECC licence types. Changes recalculate immediately and are remembered in this browser."
      actions={<button className="btn-transparent text-xs" onClick={() => setOpen(!open)}>{open ? 'Hide mapping' : 'Show mapping and code table'}</button>}>
      <div className="flex flex-wrap items-end gap-4">
        <div><span className="label">Target</span>
          <Toggle label="Target" value={params.target} onChange={v => setParams({ target: v as EccParams['target'] })} options={[['RISE', 'RISE with SAP'], ['S4HANA_ONPREM', 'S/4HANA on-premise']]} /></div>
        <div><span className="label">Recommendation basis</span>
          <Toggle label="Basis" value={params.basis} onChange={v => setParams({ basis: v as EccParams['basis'] })} options={[['LIKE_FOR_LIKE', 'Like-for-like'], ['AUTHORIZATION', 'Roles as-is'], ['RIGHT_SIZED', 'Right-sized']]} /></div>
        <label className="w-28"><span className="label">Buffer %</span><input className="input" type="number" min={0} max={100} value={params.bufferPct} onChange={e => setParams({ bufferPct: Number(e.target.value) })} /></label>
        <label className="w-48"><span className="label">Users without licence type</span>
          <select className="input" value={params.unclassifiedAs} onChange={e => setParams({ unclassifiedAs: e.target.value as EccType })}>
            {(['PROFESSIONAL', 'LIMITED', 'EMPLOYEE', 'NOT_COUNTED'] as EccType[]).map(t => <option key={t} value={t}>{ECC_TYPE_LABEL[t]}</option>)}
          </select></label>
        <label className="flex items-center gap-2 pb-2"><input type="checkbox" checked={params.countInactiveInAsIs} onChange={e => setParams({ countInactiveInAsIs: e.target.checked })} /><span className="text-sm">Count locked / expired accounts in AS-IS</span></label>
      </div>
      {open && <div className="grid gap-4 mt-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(22rem, 1fr))' }}>
        <div>
          <h4 className="card-title mb-2">ECC type → FUE category (like-for-like)</h4>
          <table className="rls-table dense"><thead><tr><th>ECC licence type</th><th>FUE category</th></tr></thead><tbody>
            {(['DEVELOPER', 'PROFESSIONAL', 'LIMITED', 'EMPLOYEE'] as const).map(t => (
              <tr key={t}><td><EccBadge t={t} /></td><td>
                <select className="input" value={params.conversionMap[t]} onChange={e => setParams({ conversionMap: { ...params.conversionMap, [t]: e.target.value as FueTier } })}>
                  {[...FUE_TIERS, 'NONE' as const].map(f => <option key={f} value={f}>{FUE_LABEL[f]}</option>)}
                </select></td></tr>))}
          </tbody></table>
        </div>
        <div>
          <h4 className="card-title mb-2">USR06 licence type codes found</h4>
          <table className="rls-table dense"><thead><tr><th>Code</th><th>Accounts</th><th>Source</th><th>Mapped to</th></tr></thead><tbody>
            {a.asIs.codes.map(c => (
              <tr key={c.code}><td className="font-mono">{c.code}</td><td>{fmt0(c.accounts)}</td>
                <td>{c.source === 'unknown' ? <Badge state="Critical">unknown</Badge> : c.source}</td>
                <td>{c.code === '(blank)' ? <span className="text-xs text-slate-500">counted as {ECC_TYPE_LABEL[params.unclassifiedAs]}</span> :
                  <select className="input" value={params.codeMap[c.code] ?? c.type} onChange={e => setParams({ codeMap: { ...params.codeMap, [c.code]: e.target.value as EccType } })}>
                    {mapped.map(t => <option key={t} value={t}>{ECC_TYPE_LABEL[t]}</option>)}
                  </select>}</td></tr>))}
          </tbody></table>
          <p className="text-xs text-slate-500 mt-2">Default codes: CA Developer, CB Professional, CC Limited Professional, CD Employee, 11/91 Test. Codes depend on the price list in USMM; check them against your contract.</p>
        </div>
      </div>}
    </Card>
  )
}

// ---------------------------------------------------------------------------------------------------
function AsIs({ a }: { a: EccAssessment }) {
  const S = a.asIs
  const chart = S.byType.filter(b => b.type !== 'TEST' && b.type !== 'NOT_COUNTED').map(b => ({ name: b.label, Licensed: b.licensed ?? 0, 'Named users': b.namedUsers, Active: b.activeUsers }))
  return (
    <div className="space-y-4">
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(42rem, 1fr))' }}>
        <Card title="Named-user licences by ECC type" sub="Each person counted once with the highest type across systems (LAW-style consolidation)">
          <div className="overflow-x-auto"><table className="rls-table dense">
            <thead><tr>{['ECC licence type', 'Licensed', 'Named users', 'Active', 'Dormant', 'Locked / expired', 'Shelfware', 'Over use'].map(h => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>
              {S.byType.map(b => <tr key={b.type}><td><EccBadge t={b.type} /></td><td>{b.licensed == null ? '—' : fmt0(b.licensed)}</td><td className="font-semibold">{fmt0(b.namedUsers)}</td><td>{fmt0(b.activeUsers)}</td><td>{fmt0(b.dormantUsers)}</td><td>{fmt0(b.inactiveAccounts)}</td>
                <td className={cls((b.shelfware ?? 0) > 0 && 'text-amber-600')}>{b.shelfware == null ? '—' : fmt0(b.shelfware)}</td><td className={cls((b.overUse ?? 0) > 0 && 'text-rose-600 font-semibold')}>{b.overUse == null ? '—' : fmt0(b.overUse)}</td></tr>)}
              <tr className="font-semibold"><td>Total</td><td>{S.licensedTotal == null ? '—' : fmt0(S.licensedTotal)}</td><td>{fmt0(S.namedUsersTotal)}</td><td></td><td>{fmt0(S.dormantUsers)}</td><td>{fmt0(S.inactiveAccounts)}</td><td></td><td></td></tr>
            </tbody></table></div>
          {!S.hasEntitlements && <MessageStrip design="Information" hideCloseButton className="mt-3">No ECC_LICENSES extract in this snapshot, so licensed quantities, shelfware and engines are not shown. Add the file to the upload to compare entitlements with use.</MessageStrip>}
        </Card>
        <Card title="Licensed vs named vs active users">
          <div style={{ height: 280 }}><ResponsiveContainer>
            <BarChart data={chart} margin={{ top: 18 }}>
              <CartesianGrid vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend />
              <Bar dataKey="Licensed" fill={CHART.neutral} radius={[3, 3, 0, 0]} />
              <Bar dataKey="Named users" fill={CHART.bad} radius={[3, 3, 0, 0]}><LabelList dataKey="Named users" position="top" fontSize={10} /></Bar>
              <Bar dataKey="Active" fill={CHART.c1} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer></div>
        </Card>
      </div>
      <KpiStrip min="11rem">
        <Kpi label="Classification matches use" value={fmt0(S.check.match)} tone="emerald" />
        <Kpi label="Classified above use" value={fmt0(S.check.overClassified)} sub="cheaper FUE after right-sizing" tone="sky" />
        <Kpi label="Classified below use" value={fmt0(S.check.underClassified)} sub="ECC audit exposure" tone="rose" />
        <Kpi label="Dormant valid users" value={fmt0(S.check.dormant)} sub={`${a.snapshot.windowMonths}-month window`} tone="violet" />
        <Kpi label="Users without type" value={fmt0(S.unclassifiedUsers)} sub={`counted as ${ECC_TYPE_LABEL[a.params.unclassifiedAs]}`} tone="amber" />
      </KpiStrip>
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(26rem, 1fr))' }}>
        <Card title="Indirect use (technical users)" sub="Communication, system and service users (USR02 USTYP B, C, S)">
          <table className="rls-table dense"><thead><tr><th>Origin</th><th>Technical users</th><th>Billable documents</th></tr></thead><tbody>
            {S.indirect.byOrigin.map(o => <tr key={o.origin}><td>{ORIGIN_LABEL[o.origin] ?? o.origin}</td><td>{o.users}</td><td>{o.billable ? <Badge state="Negative">yes</Badge> : <Badge state="Positive">no</Badge>}</td></tr>)}
          </tbody></table>
          <p className="text-sm mt-3">{fmt0(S.indirect.daDocs)} documents created by technical users in the window: <b>{fmt0(S.indirect.daGrossUnits)}</b> gross and <b>{fmt0(S.indirect.daNetUnits)}</b> billable Digital Access units.</p>
        </Card>
        <Card title="Accounts per system" sub="USR06 licence types per SID (one row per account)">
          <div className="overflow-x-auto"><table className="rls-table dense"><thead><tr><th>System</th><th>Accounts</th>{ECC_TYPES.filter(t => S.bySid.some(s => s.byType[t])).map(t => <th key={t}>{SHORT[t]}</th>)}</tr></thead><tbody>
            {S.bySid.map(s => <tr key={s.sid}><td className="font-mono">{s.sid}</td><td>{fmt0(s.accounts)}</td>{ECC_TYPES.filter(t => S.bySid.some(x => x.byType[t])).map(t => <td key={t}>{fmt0(s.byType[t] ?? 0)}</td>)}</tr>)}
          </tbody></table></div>
        </Card>
      </div>
      {S.engines.length > 0 && <Card title="Engines and packages (ECC_LICENSES)" sub="Licensed vs measured volume (USMM)">
        <div className="overflow-x-auto"><table className="rls-table dense"><thead><tr>{['Engine', 'Metric', 'Licensed', 'Measured', 'Use', 'Notes'].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>
          {S.engines.map(e => <tr key={e.code}><td><div className="font-semibold">{e.name}</div><div className="text-xs text-slate-500 font-mono">{e.code}</div></td><td>{e.metric}</td><td>{e.licensedQty == null ? '—' : fmt0(e.licensedQty)}</td><td>{e.measuredQty == null ? '—' : fmt0(e.measuredQty)}</td>
            <td>{e.utilisationPct == null ? '—' : <Badge state={e.utilisationPct > 100 ? 'Negative' : e.utilisationPct < 50 ? 'Critical' : 'Positive'}>{pct(e.utilisationPct)}</Badge>}</td><td className="text-xs" style={{ whiteSpace: 'normal' }}>{e.notes}</td></tr>)}
        </tbody></table></div>
      </Card>}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------
function ToBe({ a }: { a: EccAssessment }) {
  const T = a.toBe, R = T.recommended
  const chart = T.scenarios.map(s => ({ name: s.label.split(' (')[0], ...Object.fromEntries(FUE_TIERS.map(t => [t, Math.round(s.byTier[t].fue * 10) / 10])), total: s.fue }))
  const maxCell = Math.max(1, ...a.matrix.flatMap(m => Object.values(m.counts)))
  return (
    <div className="space-y-4">
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(17rem, 1fr))' }}>
        {T.scenarios.map(s => (
          <div key={s.key} className={cls('card p-4', s.key === R.basis && 'ring-2 ring-sky-500')}>
            <div className="flex items-center justify-between gap-2"><h3 className="card-title">{s.label}</h3>{s.key === R.basis && <Badge state="Information">basis</Badge>}</div>
            <div className="kpi-value mt-1">{fmt1(s.fue)} <span className="text-sm text-slate-500">FUE</span></div>
            <div className="text-xs text-slate-500">{s.key === 'LIKE_FOR_LIKE' ? 'reference' : `${s.deltaVsLikeForLikeFue <= 0 ? '−' : '+'}${fmt1(Math.abs(s.deltaVsLikeForLikeFue))} FUE vs like-for-like`} · {fmt0(s.licensedUsers)} licensed users{s.unlicensedUsers ? `, ${fmt0(s.unlicensedUsers)} without licence` : ''}</div>
            <p className="text-sm mt-2">{s.description}</p>
            <div className="flex flex-wrap gap-1 mt-2">{FUE_TIERS.map(t => <span key={t} className="text-xs"><TierBadge tier={t} /> {fmt0(s.byTier[t].users)}</span>)}</div>
          </div>))}
      </div>
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(30rem, 1fr))' }}>
        <Card title="FUE by category per scenario">
          <div style={{ height: 290 }}><ResponsiveContainer>
            <BarChart data={chart} margin={{ top: 18 }}>
              <CartesianGrid vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend />
              {FUE_TIERS.map((t, i) => <Bar key={t} dataKey={t} name={FUE_LABEL[t]} stackId="s" fill={TIER_COLOR[t]}>{i === FUE_TIERS.length - 1 && <LabelList dataKey="total" position="top" fontSize={11} formatter={(v: number) => fmt1(v)} />}</Bar>)}
            </BarChart>
          </ResponsiveContainer></div>
        </Card>
        <Card title={`Recommended FUE for ${T.targetLabel}`} sub={`${BASIS_LABEL[R.basis]} + ${R.bufferPct}% buffer, rounded up`}>
          <table className="rls-table dense"><thead><tr><th>FUE category</th><th>Users</th><th>FUE needed</th><th>FUE incl. buffer</th></tr></thead><tbody>
            {FUE_TIERS.map(t => { const s = T.scenarios.find(x => x.key === R.basis)!; return <tr key={t}><td><TierBadge tier={t} /></td><td>{fmt0(s.byTier[t].users)}</td><td>{fmt1(s.byTier[t].fue)}</td><td>{fmt1(R.byTier[t])}</td></tr> })}
            <tr className="font-semibold"><td>Contract quantity</td><td></td><td>{fmt1(R.fue)}</td><td className="text-emerald-600">{fmt0(R.contractFue)} FUE</td></tr>
          </tbody></table>
          <p className="text-sm mt-3">Usage floor: {fmt1(T.activeFloorFue)} FUE.{T.entitlementFue != null && <> ECC entitlements under the conversion map: {fmt1(T.entitlementFue)} FUE.</>}</p>
        </Card>
      </div>
      <Card title="ECC licence type → TO-BE FUE category (right-sized)" sub="How today's ECC classification lands after clean-up; the diagonal is a like-for-like move">
        <div className="overflow-x-auto"><table className="rls-table dense">
          <thead><tr><th>ECC type</th>{[...FUE_TIERS, 'NONE' as const].map(t => <th key={t}>{FUE_LABEL[t]}</th>)}<th>Users</th></tr></thead>
          <tbody>{a.matrix.map(m => <tr key={m.eccType}><td><EccBadge t={m.eccType} /></td>
            {[...FUE_TIERS, 'NONE' as const].map(t => { const v = m.counts[t]; const diag = a.params.conversionMap[m.eccType as keyof EccParams['conversionMap']] === t
              return <td key={t} style={{ background: v ? `color-mix(in srgb, ${TIER_COLOR[t]} ${Math.round(12 + 50 * v / maxCell)}%, transparent)` : undefined, fontWeight: diag ? 700 : 400 }}>{v ? fmt0(v) : '·'}</td> })}
            <td className="font-semibold">{fmt0(m.total)}</td></tr>)}</tbody>
        </table></div>
      </Card>
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(30rem, 1fr))' }}>
        <Card title="Indirect use in the target: Digital Access">
          <KpiStrip><Kpi label="Billable DA units / year" value={fmt0(T.digitalAccess.netUnits)} tone="rose" /><Kpi label="Documents" value={fmt0(T.digitalAccess.docs)} /></KpiStrip>
          <p className="text-sm mt-3">{T.digitalAccess.note} See the Executive Dashboard and Simulation Studio to reduce the billable volume before contracting.</p>
        </Card>
        {T.engines.length > 0 && <Card title="Engines in the target">
          <table className="rls-table dense"><thead><tr><th>Engine</th><th>Target</th><th>Status</th></tr></thead><tbody>
            {T.engines.map(e => <tr key={e.code}><td style={{ whiteSpace: 'normal' }}>{e.name}</td><td className="text-xs" style={{ whiteSpace: 'normal', minWidth: '14rem' }} title={e.action}>{e.s4Target}</td><td><Status state={ENGINE_STATE[e.status] ?? 'None'}>{e.status.toLowerCase()}</Status></td></tr>)}
          </tbody></table>
        </Card>}
      </div>
      <MessageStrip design="Information" hideCloseButton>{T.notes.join(' ')}</MessageStrip>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------
function Delta({ a, params, setParams }: { a: EccAssessment; params: EccParams; setParams: (p: Partial<EccParams>) => void }) {
  const D = a.delta, C = a.commercial
  const pr: EccPrices = params.prices ?? DEFAULT_PRICES
  const setPr = (p: Partial<EccPrices>) => setParams({ prices: { ...pr, ...p } })
  const steps = [
    { name: 'ECC entitlements', v: a.toBe.entitlementFue, c: CHART.neutral },
    { name: 'Like-for-like', v: D.likeForLikeFue, c: CHART.bad },
    { name: 'Roles as-is', v: D.authorizationFue, c: CHART.critical },
    { name: 'Right-sized', v: D.rightSizedFue, c: CHART.c1 },
    { name: 'Recommended', v: D.recommendedFue, c: CHART.good },
    { name: 'Usage floor', v: a.toBe.activeFloorFue, c: CHART.muted },
  ].filter(s => s.v != null) as { name: string; v: number; c: string }[]
  const num = (v: string) => (v === '' ? 0 : Number(v))
  return (
    <div className="space-y-4">
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(30rem, 1fr))' }}>
        <Card title="From ECC to the TO-BE FUE quantity" sub="FUE equivalent at each step">
          <div style={{ height: 300 }}><ResponsiveContainer>
            <BarChart data={steps} margin={{ top: 18 }}>
              <CartesianGrid vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip formatter={(v: number) => fmt1(v)} />
              <Bar dataKey="v" name="FUE" radius={[3, 3, 0, 0]}>{steps.map(s => <Cell key={s.name} fill={s.c} />)}<LabelList dataKey="v" position="top" fontSize={11} formatter={(v: number) => fmt1(v)} /></Bar>
            </BarChart>
          </ResponsiveContainer></div>
        </Card>
        <Card title="Findings">
          <ol className="space-y-2">{a.findings.map(f => <li key={f.id} className="text-sm"><div className="flex items-center gap-2"><Badge state={f.severity === 'HIGH' ? 'Negative' : f.severity === 'MEDIUM' ? 'Critical' : 'None'}>{f.severity}</Badge><b>{f.title}</b></div><div className="text-slate-600 mt-0.5">{f.detail}</div></li>)}</ol>
        </Card>
      </div>
      <Card title="Indicative commercial view (optional)" sub="Enter your own contract or list prices. Nothing here is an SAP price; leave the fields empty to hide the cost view.">
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(10rem, 1fr))' }}>
          <label><span className="label">Currency</span><input className="input" value={pr.currency} onChange={e => setPr({ currency: e.target.value })} /></label>
          {(['PROFESSIONAL', 'LIMITED', 'EMPLOYEE', 'DEVELOPER'] as const).map(t => <label key={t}><span className="label">ECC {ECC_TYPE_LABEL[t]} / user</span><input className="input" type="number" min={0} value={pr.eccUserPrice[t] ?? ''} onChange={e => setPr({ eccUserPrice: { ...pr.eccUserPrice, [t]: num(e.target.value) } })} /></label>)}
          <label><span className="label">ECC maintenance %</span><input className="input" type="number" min={0} value={pr.eccMaintenancePct} onChange={e => setPr({ eccMaintenancePct: num(e.target.value) })} /></label>
          {params.target === 'S4HANA_ONPREM' ? <>
            <label><span className="label">S/4HANA price / FUE</span><input className="input" type="number" min={0} value={pr.s4FuePrice || ''} onChange={e => setPr({ s4FuePrice: num(e.target.value) })} /></label>
            <label><span className="label">S/4HANA maintenance %</span><input className="input" type="number" min={0} value={pr.s4MaintenancePct} onChange={e => setPr({ s4MaintenancePct: num(e.target.value) })} /></label>
            <label><span className="label">Conversion credit %</span><input className="input" type="number" min={0} max={100} value={pr.conversionCreditPct || ''} onChange={e => setPr({ conversionCreditPct: num(e.target.value) })} /></label>
          </> : <label><span className="label">RISE / FUE / year</span><input className="input" type="number" min={0} value={pr.riseFuePerYear || ''} onChange={e => setPr({ riseFuePerYear: num(e.target.value) })} /></label>}
          <label><span className="label">DA / unit / year</span><input className="input" type="number" min={0} step="0.01" value={pr.daUnitPerYear || ''} onChange={e => setPr({ daUnitPerYear: num(e.target.value) })} /></label>
        </div>
        {C && <div className="mt-4 grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(26rem, 1fr))' }}>
          <table className="rls-table dense"><tbody>
            <tr><td>ECC licence value (credit basis)</td><td className="text-right">{fmt0(C.eccLicenceValue)} {C.currency}</td></tr>
            <tr><td>ECC annual maintenance</td><td className="text-right">{fmt0(C.eccAnnualMaintenance)} {C.currency}</td></tr>
            {C.target === 'S4HANA_ONPREM' && <>
              <tr><td>S/4HANA FUE licence value ({fmt0(D.recommendedFue)} FUE)</td><td className="text-right">{fmt0(C.targetLicenceValue)} {C.currency}</td></tr>
              <tr><td>Conversion credit</td><td className="text-right">−{fmt0(C.conversionCredit)} {C.currency}</td></tr>
              <tr className="font-semibold"><td>One-off net investment</td><td className="text-right">{fmt0(C.oneOffNet)} {C.currency}</td></tr></>}
            <tr className="font-semibold"><td>{C.target === 'RISE' ? 'RISE subscription per year (FUE + DA)' : 'S/4HANA annual maintenance (+ DA)'}</td><td className="text-right">{fmt0(C.targetAnnualCost)} {C.currency}</td></tr>
            <tr className="font-semibold"><td>Annual delta vs ECC maintenance</td><td className={cls('text-right', C.annualDelta > 0 ? 'text-rose-600' : 'text-emerald-600')}>{C.annualDelta > 0 ? '+' : ''}{fmt0(C.annualDelta)} {C.currency}</td></tr>
          </tbody></table>
          <MessageStrip design="Critical" hideCloseButton>{C.notes.join(' ')}</MessageStrip>
        </div>}
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------
function Users({ a }: { a: EccAssessment }) {
  const [filter, setFilter] = useState<'ALL' | EccUserRow['check']>('ALL')
  const rows = filter === 'ALL' ? a.users : a.users.filter(u => u.check === filter)
  const cols: ColumnDef<EccUserRow, any>[] = [
    { accessorKey: 'userName', header: 'User', cell: i => <span className="font-mono text-xs font-semibold">{i.getValue()}</span> },
    { accessorKey: 'fullName', header: 'Name' },
    { accessorKey: 'department', header: 'Department' },
    { accessorKey: 'eccType', header: 'ECC type', cell: i => <EccBadge t={i.getValue()} /> },
    { accessorKey: 'eccCodes', header: 'USR06', cell: i => <span className="font-mono text-xs">{(i.getValue() as string[]).join(' ')}</span> },
    { accessorKey: 'likeForLikeTier', header: 'Like-for-like', cell: i => <TierBadge tier={i.getValue()} /> },
    { accessorKey: 'assignedTier', header: 'Roles as-is', cell: i => <TierBadge tier={i.getValue()} /> },
    { accessorKey: 'rightSizedTier', header: 'Right-sized', cell: i => <TierBadge tier={i.getValue()} /> },
    { accessorKey: 'check', header: 'Check', cell: i => <Status state={CHECK_STATE[i.getValue() as EccUserRow['check']]}>{CHECK_LABEL[i.getValue() as EccUserRow['check']]}</Status> },
    { accessorKey: 'finding', header: 'Finding', cell: i => <span className="text-xs" style={{ whiteSpace: 'normal', display: 'inline-block', minWidth: '16rem' }}>{i.getValue()}</span> },
  ]
  const counts = (k: EccUserRow['check']) => a.users.filter(u => u.check === k).length
  return (
    <Card title="User mapping" sub="Every consolidated user with ECC type, the three TO-BE FUE categories and the classification check"
      actions={<Toggle label="Filter" value={filter} onChange={v => setFilter(v as any)} options={[['ALL', 'All'], ['UNDER_CLASSIFIED', `Below use (${counts('UNDER_CLASSIFIED')})`], ['OVER_CLASSIFIED', `Above use (${counts('OVER_CLASSIFIED')})`], ['DORMANT', `Dormant (${counts('DORMANT')})`], ['MATCH', `Match (${counts('MATCH')})`]]} />}>
      <DataTable data={rows} columns={cols} exportName={`ecc_user_mapping_${a.snapshot.extractionDate}`} pageSize={15} dense
        exportColumns={[{ key: 'userName', header: 'User' }, { key: 'fullName', header: 'Name' }, { key: 'department', header: 'Department' }, { key: 'eccType', header: 'ECC type' }, { key: 'eccCodes', header: 'USR06' },
          { key: 'likeForLikeTier', header: 'Like-for-like' }, { key: 'assignedTier', header: 'Roles as-is' }, { key: 'rightSizedTier', header: 'Right-sized' }, { key: 'check', header: 'Check' }, { key: 'finding', header: 'Finding' }]} />
    </Card>
  )
}

export { DEFAULT_ECC_PARAMS }
