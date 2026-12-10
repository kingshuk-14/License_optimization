// SAP Landscape Upload & Snapshot Manager — multi-file drag-and-drop + one-click demo landscape.
import { useRef, useState, type DragEvent } from 'react'
import { CloudUpload, Database, Download, FileArchive, FileText, Loader2, Play, Trash2, XCircle } from '../fiori/icons'
import { MessageStrip } from '@ui5/webcomponents-react'
import { Page } from '../fiori/Page'
import { api, download } from '../api/client'
import { Badge, Card, ErrorBox, keyActivate } from '../components/ui'
import { useApp } from '../context'
import { cls, fmt0 } from '../lib/format'

const EXPECTED: [string, string][] = [
  ['USR02', 'User master: type, lock flag (UFLAG), validity, last logon'], ['USR06', 'License type (optional)'], ['USER_ADDR', 'Name, department, e-mail (cross-SID consolidation)'],
  ['AGR_DEFINE', 'Role catalog'], ['AGR_AGRS', 'Composite → single role mapping'], ['AGR_USERS', 'User role assignments + validity'],
  ['AGR_1251 / AGR_1252', 'Role authorization values (LOW / HIGH, wildcards)'], ['USOBT_C / TSTCA', 'T-Code / OData / RFC check surfaces'],
  ['SUSG / ST03N / STAD', '12-month execution footprint'], ['/SAM4U/BEXDUSE', 'SAM4U active usage (alternative to ST03N; TR / RF / HT / RE)'], ['VBAK, VBRK, VBFA', 'Sales, billing + document flow'], ['EKKO, RBKP, BKPF, MKPF', 'Purchase, invoice, FI & material documents'],
  ['AUFK, QALS, QMEL, CATSDB', 'Manufacturing, QM, service, time'], ['EDIDC, CDHDR', 'IDoc control + change documents'], ['SAP_PASSPORT, INTERFACE_REGISTRY', 'Passport evidence + partner mapping'],
]

export function Snapshots() {
  const { snapshots, refreshSnapshots, snapshotId, setSnapshotId, navigate, user } = useApp()
  const [files, setFiles] = useState<File[]>([])
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState<'demo' | 'upload' | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [result, setResult] = useState<any>(null)
  const [name, setName] = useState('')
  const [extractionDate, setExtractionDate] = useState(new Date().toISOString().slice(0, 10))
  const [windowMonths, setWindowMonths] = useState(12)
  const input = useRef<HTMLInputElement>(null)
  const canWrite = user?.role !== 'VIEWER'

  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); add([...e.dataTransfer.files]) }
  const add = (fs: File[]) => setFiles(cur => [...cur, ...fs.filter(f => /\.(csv|tsv|txt|xml|zip)$/i.test(f.name) && !cur.some(c => c.name === f.name))])

  const seed = async () => {
    setBusy('demo'); setErr(null); setResult(null)
    try { const r = await api.seedDemo(); setResult(r); await refreshSnapshots(); setSnapshotId(r.snapshotId) } catch (e) { setErr(e) } finally { setBusy(null) }
  }
  const upload = async () => {
    setBusy('upload'); setErr(null); setResult(null)
    try {
      const fd = new FormData()
      files.forEach(f => fd.append('files', f, f.name))
      fd.append('snapshotName', name || `Upload ${extractionDate}`); fd.append('extractionDate', extractionDate); fd.append('windowMonths', String(windowMonths))
      const r = await api.upload(fd); setResult(r); setFiles([]); await refreshSnapshots(); setSnapshotId(r.snapshotId)
    } catch (e) { setErr(e); await refreshSnapshots() } finally { setBusy(null) }
  }

  return (
    <Page title="Landscape Upload & Snapshot Manager"
      subtitle="Zero-footprint analysis: export tables with SE16N / SE16H / RFC_READ_TABLE and upload them. No add-on or RFC connection into your SAP system is needed.">

      <div className="grid xl:grid-cols-[1.4fr_1fr] gap-5">
        <div className="space-y-4">
          <div className="card p-5 flex flex-wrap items-center gap-4" style={{ borderLeft: '.25rem solid var(--sapBrandColor)' }}>
            <Database className="w-8 h-8 text-sky-600" />
            <div className="flex-1 min-w-[240px]">
              <div className="text-base text-slate-900" style={{ fontFamily: 'var(--sapFontBoldFamily)' }}>Load Enterprise Demo Landscape</div>
              <div className="text-sm text-slate-500">1,200 users across PRD_ECC / PRD_BW / S4_DEV · 45 roles (FI, CO, MM, SD, PP, WM, HR) · dormant accounts · Salesforce, Shopify, MES, EDI, UiPath, Ariba & shared PI/PO integrations (~34k documents).</div>
            </div>
            <div className="flex flex-col gap-2">
              <button className={files.length ? 'btn-ghost' : 'btn-primary'} disabled={!!busy || !canWrite} onClick={seed}>{busy === 'demo' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}Load demo landscape</button>
              <button className="btn-transparent text-xs" onClick={() => download('/api/snapshots/demo/extract-pack', 'demo_enterprise_sap_extracts.zip')}><Download className="w-3.5 h-3.5" />Download demo extract pack (ZIP)</button>
            </div>
          </div>

          <div onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={onDrop} onClick={() => input.current?.click()}
            {...keyActivate(() => input.current?.click())} aria-label="Add SAP table extract files"
            className={cls('card border-2 border-dashed p-8 text-center cursor-pointer transition', drag ? 'border-sky-500 bg-sky-50' : 'border-slate-300 hover:border-sky-400')}>
            <CloudUpload className="w-10 h-10 mx-auto text-sky-600" />
            <div className="font-semibold mt-2">Drag & drop SAP table extracts</div>
            <div className="text-sm text-slate-500">CSV · TSV · TXT (SE16N "|" exports) · XML · ZIP · prefix files with the SID for multi-system consolidation, e.g. <code className="text-xs bg-slate-100 px-1 rounded">PRD_ECC__USR02.csv</code></div>
            <input ref={input} type="file" multiple accept=".csv,.tsv,.txt,.xml,.zip" className="hidden" onChange={e => { add([...(e.target.files ?? [])]); e.target.value = '' }} />
          </div>

          {files.length > 0 && (
            <Card title={`${files.length} file(s) staged`}>
              <div className="divide-y divide-slate-100 max-h-56 overflow-auto mb-3">
                {files.map(f => (
                  <div key={f.name} className="flex items-center gap-2 py-1.5 text-sm">
                    {/\.zip$/i.test(f.name) ? <FileArchive className="w-4 h-4 text-amber-600" /> : <FileText className="w-4 h-4 text-slate-500" />}
                    <span className="flex-1 font-mono text-xs">{f.name}</span><span className="text-xs text-slate-400">{fmt0(f.size / 1024)} KB</span>
                    <button className="btn-transparent" style={{ minHeight: '1.75rem' }} aria-label={`Remove ${f.name}`} onClick={() => setFiles(fs => fs.filter(x => x !== f))}><XCircle className="w-4 h-4" /></button>
                  </div>))}
              </div>
              <div className="grid md:grid-cols-3 gap-3">
                <div><label className="label">Snapshot name</label><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Q4 2026 true-up" /></div>
                <div><label className="label">Extraction date</label><input type="date" className="input" value={extractionDate} onChange={e => setExtractionDate(e.target.value)} /></div>
                <div><label className="label">Usage window (months)</label><input type="number" min={1} max={24} className="input" value={windowMonths} onChange={e => setWindowMonths(Number(e.target.value))} /></div>
              </div>
              <button className="btn-primary mt-3" disabled={!!busy || !canWrite} onClick={upload}>{busy === 'upload' ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudUpload className="w-4 h-4" />}Ingest & analyse</button>
            </Card>
          )}
          <ErrorBox error={err} />
          {result && (
            <div className="card p-4 space-y-2">
              <MessageStrip design="Positive" hideCloseButton>Snapshot #{result.snapshotId} ready</MessageStrip>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-2 text-sm">
                {[['SIDs', result.stats.sids?.join(', ')], ['Consolidated users', result.stats.consolidatedUsers], ['Excluded (locked/expired)', result.stats.excludedAccounts], ['Technical users', result.stats.interfaces],
                  ['Roles', result.stats.roles], ['AGR_1251 rows', result.stats.authRows], ['Execution rows', result.stats.execRows], ['DA documents', result.stats.daDocuments]].map(([l, v]) => (
                  <div key={l as string}><div className="text-xs text-slate-500">{l}</div><div className="font-semibold">{typeof v === 'number' ? fmt0(v) : v}</div></div>))}
              </div>
              {result.stats.files && <div className="mt-2 text-xs text-slate-600">{result.stats.files.map((f: any) => <Badge key={f.fileName} className={f.table ? 'bg-white text-slate-700 ring-slate-200 mr-1 mb-1' : 'bg-rose-50 text-rose-700 ring-rose-200 mr-1 mb-1'}>{f.fileName} → {f.table ?? 'unrecognised'}{f.sid ? ` @${f.sid}` : ''} ({f.rows})</Badge>)}</div>}
              <button className="btn-ghost mt-3" onClick={() => navigate('dashboard')}>Open Executive Dashboard</button>
            </div>
          )}
        </div>

        <Card title="Expected SAP extracts" sub="Only USR02 is mandatory; every additional table deepens the analysis">
          <div className="divide-y divide-slate-100">{EXPECTED.map(([t, d]) => <div key={t} className="py-1.5 text-sm flex gap-3"><span className="font-mono text-xs font-semibold w-44 shrink-0 text-slate-800">{t}</span><span className="text-slate-500 text-xs">{d}</span></div>)}</div>
        </Card>
      </div>

      <Card title="Snapshots" sub="Each snapshot is an immutable, tenant-isolated analysis baseline">
        <div className="overflow-auto rounded-lg" style={{ border: '1px solid var(--sapList_BorderColor)' }}>
        <table className="rls-table">
          <thead><tr>{['#', 'Name', 'Source', 'Extraction', 'Window', 'Status', 'Users', 'DA docs', 'Contract', ''].map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{snapshots.map(s => (
            <tr key={s.snapshot_id} className={cls(s.snapshot_id === snapshotId && 'bg-sky-50')}>
              <td>{s.snapshot_id}</td><td>{s.snapshot_name}</td><td><Badge>{s.source_type}</Badge></td>
              <td>{s.extraction_date}</td><td>{s.usage_window_months}m</td>
              <td>{s.status === 'READY' ? <Badge state="Positive">READY</Badge> : s.status === 'FAILED' ? <Badge state="Negative">FAILED</Badge> : <Badge state="Information">PROCESSING</Badge>}
                {s.error_message && <div className="text-xs text-rose-600 max-w-xs truncate" title={s.error_message}>{s.error_message}</div>}</td>
              <td>{fmt0(s.stats?.consolidatedUsers)}</td><td>{fmt0(s.stats?.daDocuments)}</td><td className="text-xs">{s.contract_name}</td>
              <td className="text-right whitespace-nowrap">
                {s.status === 'READY' && <button className="btn-ghost text-xs mr-1" onClick={() => { setSnapshotId(s.snapshot_id); navigate('dashboard') }}>Open</button>}
                {canWrite && <button className="btn-danger text-xs" aria-label={`Delete snapshot ${s.snapshot_name}`} title="Delete snapshot" onClick={async () => { if (confirm(`Delete snapshot "${s.snapshot_name}" and its scenarios?`)) { await api.deleteSnapshot(s.snapshot_id); await refreshSnapshots() } }}><Trash2 className="w-3.5 h-3.5" /></button>}
              </td>
            </tr>))}
            {!snapshots.length && <tr><td colSpan={10} className="text-center text-slate-500" style={{ padding: '2rem 0' }}>No snapshots yet</td></tr>}
          </tbody>
        </table>
        </div>
      </Card>
      <ContractEditor />
    </Page>
  )
}

function ContractEditor() {
  const { snapshot, refreshSnapshots } = useApp()
  const [form, setForm] = useState<any>(null)
  const [saved, setSaved] = useState(false)
  const load = async () => { const cs = await api.contracts(); const c = cs.find((x: any) => x.contract_id === snapshot?.contract_id) ?? cs[0]; setForm(c ?? null) }
  if (!snapshot) return null
  if (!form) return <div><button className="btn-ghost" onClick={load}>Edit RISE contract parameters…</button></div>
  const f = (k: string, label: string, type = 'number') => (
    <div><label className="label">{label}</label><input type={type} className="input" value={form[k] ?? ''} onChange={e => setForm({ ...form, [k]: type === 'number' ? Number(e.target.value) : e.target.value })} /></div>)
  return (
    <Card title="RISE contract parameters" sub="Contracted FUE, planned tier mix and Digital Access document entitlement">
      <div className="grid md:grid-cols-5 gap-3">
        {f('contract_name', 'Contract name', 'text')}{f('contracted_fue', 'Contracted FUE')}{f('contracted_digital_docs', 'Contracted DA documents')}{f('contract_start_date', 'Start', 'date')}{f('contract_end_date', 'End', 'date')}
        {f('planned_developer_fue', 'Planned Developer FUE')}{f('planned_advanced_fue', 'Planned Advanced FUE')}{f('planned_core_fue', 'Planned Core FUE')}{f('planned_self_service_fue', 'Planned Self-Service FUE')}
      </div>
      <div className="flex items-center gap-2 mt-3">
        <button className="btn-ghost" onClick={async () => {
          await api.updateContract(form.contract_id, { contractName: form.contract_name, contractedFue: form.contracted_fue, contractedDigitalDocs: form.contracted_digital_docs, contractStartDate: form.contract_start_date, contractEndDate: form.contract_end_date,
            plannedDeveloperFue: form.planned_developer_fue, plannedAdvancedFue: form.planned_advanced_fue, plannedCoreFue: form.planned_core_fue, plannedSelfServiceFue: form.planned_self_service_fue })
          setSaved(true); setTimeout(() => setSaved(false), 2000); refreshSnapshots()
        }}>Save contract</button>
        <button className="btn-ghost" onClick={() => setForm(null)}>Close</button>
        {saved && <span className="text-sm text-emerald-600" role="status">Saved ✓</span>}
      </div>
    </Card>
  )
}
