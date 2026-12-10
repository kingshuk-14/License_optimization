// Client report generation in the browser (v1.5): collect -> facts -> narrative (AI or rule-based) -> PDF.
import { api } from '../api/client'
import { buildReportFacts, collectReportSources, resolveNarrative } from '../../../shared/report'
import type { NarrativeResult, ReportFacts, ReportOptions } from '../../../shared/report'
import { renderReportPdf } from '../../../shared/reportPdf'

export type { NarrativeResult, ReportFacts, ReportOptions }
export type ReportStep = 'collect' | 'narrative' | 'render'

export interface GeneratedReport { facts: ReportFacts; result: NarrativeResult; pdf: Uint8Array; fileName: string }

export async function buildFacts(snapshotId: number, scenarioIds: number[], options: ReportOptions): Promise<ReportFacts> {
  const src = await collectReportSources(api.get, snapshotId, scenarioIds)
  return buildReportFacts(src, options)
}

export async function writeNarrative(facts: ReportFacts, useAi: boolean): Promise<NarrativeResult> {
  if (!useAi) return resolveNarrative(facts, { reason: 'Rule-based narrative selected' })
  try {
    const r = await api.reportNarrative(facts)
    return resolveNarrative(facts, r.narrative ? { narrative: r.narrative, provider: r.provider, model: r.model } : { reason: r.reason ?? 'AI narrative unavailable' })
  } catch (e) {
    return resolveNarrative(facts, { reason: `AI narrative request failed: ${(e as Error).message}` })
  }
}

export async function renderPdf(facts: ReportFacts, result: NarrativeResult, includeAppendix = true): Promise<Uint8Array> {
  const lib = await import('pdf-lib')            // lazy: keeps pdf-lib out of the main bundle
  return renderReportPdf(lib, facts, result, { includeAppendix })
}

export function reportFileName(facts: ReportFacts, suffix = ''): string {
  const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)
  return `${slug(facts.meta.clientName) || 'Client'}_SAP_Licence_Report${suffix ? '_' + slug(suffix) : ''}_${facts.meta.generatedAt.slice(0, 10)}.pdf`
}

export async function generateReport(snapshotId: number, scenarioIds: number[], options: ReportOptions & { useAi?: boolean },
  onStep?: (s: ReportStep) => void): Promise<GeneratedReport> {
  onStep?.('collect')
  const facts = await buildFacts(snapshotId, scenarioIds, options)
  onStep?.('narrative')
  const result = await writeNarrative(facts, options.useAi !== false)
  onStep?.('render')
  const pdf = await renderPdf(facts, result, options.includeAppendix !== false)
  return { facts, result, pdf, fileName: reportFileName(facts, scenarioIds.length === 1 ? facts.scenarios[0]?.name : '') }
}

export function saveBytes(bytes: Uint8Array, name: string, type = 'application/pdf') {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
  const a = document.createElement('a')
  a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

/** Report settings the analyst typed last time (client name, preparer, price), kept per browser. */
const KEY = 'rise.report.settings'
export interface ReportSettings { clientName: string; preparedBy: string; title: string; pricePerFuePerYear: string; currency: string; useAi: boolean; includeAppendix: boolean }
export function loadSettings(): Partial<ReportSettings> { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} } }
export function saveSettings(s: ReportSettings) { localStorage.setItem(KEY, JSON.stringify(s)) }
export function settingsToOptions(s: Partial<ReportSettings>): ReportOptions & { useAi: boolean } {
  const price = Number(s.pricePerFuePerYear)
  return { clientName: s.clientName || undefined, preparedBy: s.preparedBy || undefined, title: s.title || undefined, currency: s.currency || 'EUR',
    pricePerFuePerYear: Number.isFinite(price) && price > 0 ? price : null, includeAppendix: s.includeAppendix !== false, useAi: s.useAi !== false }
}
