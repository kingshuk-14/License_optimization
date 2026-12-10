// Client Reports (v1.5): client-ready PDF of all findings and the optimisation scope.
// Figures come from the analytics/simulation APIs; the narrative is written by Claude (server-side key)
// or, without a key, by the deterministic writer in shared/report.ts.
import { useEffect, useMemo, useState } from 'react'
import { Download, FileJson, FileText, RefreshCw, Sparkles } from '../fiori/icons'
import { BusyIndicator, MessageStrip } from '@ui5/webcomponents-react'
import { Page } from '../fiori/Page'
import { api } from '../api/client'
import { Badge, Card, Empty, ErrorBox, Spinner } from '../components/ui'
import { useApp } from '../context'
import { useAsync } from '../lib/hooks'
import { cls, fmt1 } from '../lib/format'
import { buildFacts, loadSettings, renderPdf, reportFileName, saveBytes, saveSettings, settingsToOptions, writeNarrative,
  type NarrativeResult, type ReportFacts, type ReportSettings, type ReportStep } from '../lib/report'

const STEP_LABEL: Record<ReportStep, string> = { collect: 'Collecting findings…', narrative: 'Writing the narrative…', render: 'Rendering the PDF…' }

export function Reports() {
  const { snapshotId, snapshot, user, tenantName, navigate } = useApp()
  const cfg = useAsync(() => api.reportConfig(), [])
  const scenarios = useAsync(() => snapshotId ? api.scenarios(snapshotId) : Promise.resolve([]), [snapshotId])
  const saved = useMemo(loadSettings, [])
  const [s, setS] = useState<ReportSettings>({
    clientName: saved.clientName ?? '', preparedBy: saved.preparedBy ?? (user ? `${user.name}, ${tenantName}` : ''), title: saved.title ?? 'SAP Licence Optimisation Report',
    pricePerFuePerYear: saved.pricePerFuePerYear ?? '', currency: saved.currency ?? 'EUR', useAi: saved.useAi ?? true, includeAppendix: saved.includeAppendix ?? true,
  })
  const [picked, setPicked] = useState<number[]>([])
  const [focus, setFocus] = useState<number | ''>('')
  const [step, setStep] = useState<ReportStep | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [facts, setFacts] = useState<ReportFacts | null>(null)
  const [result, setResult] = useState<NarrativeResult | null>(null)
  const [summary, setSummary] = useState('')
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  const [pdf, setPdf] = useState<Uint8Array | null>(null)

  // default selection: the newest AI scenario and the newest manual scenario
  useEffect(() => {
    const list = scenarios.data ?? []
    // newest scenario per AI profile, plus the newest manual sandbox that has actions
    const ai = ['CONSERVATIVE', 'BALANCED', 'AGGRESSIVE'].map(p => list.find(x => x.simulation_mode === 'AI_AUTO' && x.ai_strategy_profile === p))
    const man = list.find(x => x.simulation_mode === 'MANUAL' && (x.action_count ?? 0) > 0)
    setPicked([...ai, man].map(x => x?.scenario_id).filter((x): x is number => !!x).slice(0, 6))
    setFocus('')
  }, [scenarios.data])
  useEffect(() => { setFacts(null); setResult(null); setPdf(null) }, [snapshotId])
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl) }, [pdfUrl])

  if (!snapshotId) return <Page title="Client Reports"><Empty icon={<FileText className="w-12 h-12" />} title="Load a snapshot to create a client report"><button className="btn-primary mt-3" onClick={() => navigate('snapshots')}>Landscape Upload</button></Empty></Page>
  const aiOk = !!cfg.data?.aiAvailable
  const set = <K extends keyof ReportSettings>(k: K, v: ReportSettings[K]) => setS(p => ({ ...p, [k]: v }))

  const show = (bytes: Uint8Array) => {
    setPdf(bytes)
    if (pdfUrl) URL.revokeObjectURL(pdfUrl)
    setPdfUrl(URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' })))
  }
  const generate = async () => {
    setErr(null); saveSettings(s)
    try {
      setStep('collect')
      const f = await buildFacts(snapshotId, picked, { ...settingsToOptions(s), focusScenarioId: focus || null })
      setStep('narrative')
      const r = await writeNarrative(f, s.useAi && aiOk)
      setStep('render')
      const bytes = await renderPdf(f, r, s.includeAppendix)
      setFacts(f); setResult(r); setSummary(r.narrative.executiveSummary); show(bytes)
    } catch (e) { setErr(e) } finally { setStep(null) }
  }
  const rerender = async () => {
    if (!facts || !result) return
    setStep('render'); setErr(null)
    try {
      const r = { ...result, narrative: { ...result.narrative, executiveSummary: summary } }
      setResult(r); show(await renderPdf(facts, r, s.includeAppendix))
    } catch (e) { setErr(e) } finally { setStep(null) }
  }
  const toggle = (id: number) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id].slice(-6))

  return (
    <Page title="Client Reports"
      subtitle={`A client-ready PDF with the licence position, where the gap sits, Digital Access exposure, the simulated optimisation scope, recommendations, roadmap and caveats for ${snapshot?.snapshot_name ?? 'the selected snapshot'}.`}>
      <div className="grid lg:grid-cols-3 gap-4">
        <Card title="Report details" className="lg:col-span-2" bodyClass="p-5 pt-2 space-y-3">
          <div className="grid md:grid-cols-2 gap-3">
            <div><label className="label">Client name</label><input className="input" placeholder={snapshot?.contract_name ?? 'Client'} value={s.clientName} onChange={e => set('clientName', e.target.value)} /></div>
            <div><label className="label">Prepared by</label><input className="input" value={s.preparedBy} onChange={e => set('preparedBy', e.target.value)} /></div>
            <div><label className="label">Report title</label><input className="input" value={s.title} onChange={e => set('title', e.target.value)} /></div>
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2"><label className="label">Price per FUE per year (optional)</label><input className="input" inputMode="decimal" placeholder="e.g. 1500" value={s.pricePerFuePerYear} onChange={e => set('pricePerFuePerYear', e.target.value)} /></div>
              <div><label className="label">Currency</label><input className="input" value={s.currency} onChange={e => set('currency', e.target.value.toUpperCase().slice(0, 3))} /></div>
            </div>
          </div>
          <div>
            <label className="label">Optimisation scenarios to include (up to 6)</label>
            {scenarios.loading ? <Spinner /> : !(scenarios.data ?? []).length
              ? <div className="text-sm text-slate-500">No scenarios yet. The report will show the theoretical potential only. <button className="text-sky-700 hover:underline" onClick={() => navigate('studio')}>Open Simulation Studio</button></div>
              : <div className="max-h-48 overflow-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                {(scenarios.data ?? []).map(x => (
                  <label key={x.scenario_id} className="flex items-center gap-3 px-3 py-1.5 text-sm hover:bg-slate-50 cursor-pointer">
                    <input type="checkbox" checked={picked.includes(x.scenario_id)} onChange={() => toggle(x.scenario_id)} />
                    <span className="flex-1 truncate">[{x.simulation_mode === 'MANUAL' ? 'Manual' : 'AI'}] {x.scenario_name}</span>
                    <span className="text-xs tabular-nums text-emerald-700">−{fmt1(x.fue_saved)} FUE</span>
                  </label>))}
              </div>}
          </div>
          <div className="grid md:grid-cols-2 gap-3">
            <div><label className="label">Recommended plan</label>
              <select className="input" value={focus} onChange={e => setFocus(e.target.value ? Number(e.target.value) : '')}>
                <option value="">Automatic (largest zero-disruption saving)</option>
                {(scenarios.data ?? []).filter(x => picked.includes(x.scenario_id)).map(x => <option key={x.scenario_id} value={x.scenario_id}>{x.scenario_name}</option>)}
              </select></div>
            <div className="flex flex-col justify-end gap-1.5 text-sm">
              <label className={cls('flex items-center gap-2', !aiOk && 'text-slate-400')}><input type="checkbox" disabled={!aiOk} checked={s.useAi && aiOk} onChange={e => set('useAi', e.target.checked)} />Write the narrative with AI {cfg.data && <span className="text-xs text-slate-500">({cfg.data.model})</span>}</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={s.includeAppendix} onChange={e => set('includeAppendix', e.target.checked)} />Include appendix (detailed findings, method)</label>
            </div>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button className="btn-primary" disabled={!!step} onClick={generate}><Sparkles className="w-4 h-4" />{facts ? 'Regenerate report' : 'Generate report'}</button>
            {step && <span className="text-sm text-slate-500 flex items-center gap-2" role="status"><BusyIndicator active size="S" />{STEP_LABEL[step]}</span>}
          </div>
          <ErrorBox error={err} />
        </Card>

        <Card title="AI narrative" bodyClass="p-5 pt-2 text-sm space-y-2">
          {cfg.loading ? <Spinner /> : aiOk
            ? <MessageStrip design="Information" hideCloseButton>Enabled. The server sends the computed facts (no user names or document numbers) to <b>{cfg.data!.provider}</b> model <code>{cfg.data!.model}</code>, effort {cfg.data!.effort}. Every figure in the prose is checked against the source data.</MessageStrip>
            : <MessageStrip design="Critical" hideCloseButton>Not configured: {cfg.data?.reason ?? String(cfg.error ?? '')}. Reports use the rule-based writer. Set <code>ANTHROPIC_API_KEY</code> on the API server to enable Claude.</MessageStrip>}
          <p className="text-xs text-slate-500">Tables and charts are always computed from the SAP extracts; only the summary, findings, recommendations, roadmap and next steps are written by the model.</p>
        </Card>
      </div>

      {facts && result && (
        <div className="grid xl:grid-cols-5 gap-4">
          <div className="xl:col-span-2 space-y-4">
            <Card title="Narrative" actions={result.source === 'ai'
              ? <Badge state="Information">AI · {result.model}</Badge>
              : <Badge className="bg-slate-100 text-slate-700 ring-slate-200">Rule-based</Badge>} bodyClass="p-5 pt-2 space-y-3 text-sm">
              {result.source === 'fallback' && result.reason && <div className="text-xs text-slate-500">{result.reason}</div>}
              {result.warnings.length > 0
                ? <MessageStrip design="Critical" hideCloseButton><div className="font-semibold mb-1">Check these figures before sending</div>
                  <ul className="list-disc ml-4 space-y-0.5">{result.warnings.map(w => <li key={w}>{w}</li>)}</ul></MessageStrip>
                : result.source === 'ai' && <MessageStrip design="Positive" hideCloseButton>Every figure in the narrative was found in the source data.</MessageStrip>}
              <div><label className="label">Executive summary (editable)</label>
                <textarea className="input min-h-[220px] font-[inherit]" value={summary} onChange={e => setSummary(e.target.value)} /></div>
              <button className="btn-ghost" disabled={!!step || summary === result.narrative.executiveSummary} onClick={rerender}><RefreshCw className="w-4 h-4" />Apply edits to PDF</button>
              <div>
                <div className="label">Key findings</div>
                <ol className="list-decimal ml-5 space-y-1">{result.narrative.keyFindings.map(k => <li key={k.title}><b>{k.title}.</b> <span className="text-slate-600">{k.detail}</span></li>)}</ol>
              </div>
              <div>
                <div className="label">Recommendations</div>
                <ol className="list-decimal ml-5 space-y-1">{result.narrative.recommendations.map(r => <li key={r.title}><b>{r.title}</b> <span className="text-xs text-slate-500">({r.priority})</span></li>)}</ol>
              </div>
            </Card>
          </div>
          <Card title="PDF preview" className="xl:col-span-3" actions={<span className="flex gap-2">
            <button className="btn-ghost" disabled={!pdf} onClick={() => pdf && saveBytes(pdf, reportFileName(facts))}><Download className="w-4 h-4" />Download PDF</button>
            <button className="btn-ghost" title="Facts used for this report (audit trail)" onClick={() => saveBytes(new TextEncoder().encode(JSON.stringify({ facts, narrative: result }, null, 2)), reportFileName(facts).replace(/\.pdf$/, '.json'), 'application/json')}><FileJson className="w-4 h-4" />Facts</button>
          </span>} bodyClass="p-2">
            {pdfUrl ? <iframe title="Report preview" src={pdfUrl} className="w-full h-[78vh] rounded-lg border border-slate-200" /> : <Spinner />}
          </Card>
        </div>
      )}
    </Page>
  )
}
