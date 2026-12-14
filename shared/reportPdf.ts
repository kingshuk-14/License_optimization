// ============================================================================
// Client Report — PDF renderer (v1.5)
//
// Pure layout code on top of pdf-lib. The pdf-lib module is passed in by the caller
// (browser: dynamic import in the React app; Node: the MCP server), so this shared file
// has no runtime dependency of its own and works in every runtime.
// ============================================================================
import type * as PDFLibNS from 'pdf-lib'
import type { NarrativeResult, ReportFacts } from './report'
import { fmtNum } from './report'

type PDFLib = typeof PDFLibNS
type Font = PDFLibNS.PDFFont
type Page = PDFLibNS.PDFPage
type RGB = ReturnType<PDFLib['rgb']>

export const A4: [number, number] = [595.28, 841.89]
export const M = { l: 52, r: 52, t: 64, b: 64 }

export interface PdfRenderOptions { includeAppendix?: boolean }

export async function renderReportPdf(lib: PDFLib, facts: ReportFacts, nr: NarrativeResult, opt: PdfRenderOptions = {}): Promise<Uint8Array> {
  const doc = await lib.PDFDocument.create()
  doc.setTitle(`${facts.meta.title} – ${facts.meta.clientName}`)
  doc.setSubject('SAP licence optimisation: FUE and Digital Access findings and optimisation scope')
  doc.setAuthor(facts.meta.preparedBy)
  doc.setCreator(`RISE & S/4HANA License Optimization Suite v${facts.reportVersion}`)
  doc.setProducer('pdf-lib')
  doc.setCreationDate(new Date(facts.meta.generatedAt))
  const font = await doc.embedFont(lib.StandardFonts.Helvetica)
  const bold = await doc.embedFont(lib.StandardFonts.HelveticaBold)
  const italic = await doc.embedFont(lib.StandardFonts.HelveticaOblique)
  const w = new Writer(lib, doc, font, bold, italic)

  const F = facts, L = F.licence, D = F.digitalAccess, N = nr.narrative
  const focus = F.scenarios.find(s => s.scenarioId === F.focusScenarioId) ?? null

  // ---- Cover ---------------------------------------------------------------------------
  w.cover(F, focus)

  // ---- 1. Executive summary ------------------------------------------------------------
  w.newPage()
  w.h1('1. Executive summary')
  for (const p of N.executiveSummary.split(/\n\s*\n/)) w.para(p.trim())
  w.space(6)
  w.kpis([
    { label: 'Contracted FUE', value: fmtNum(L.contractedFue, 0) },
    { label: 'Assigned FUE', value: fmtNum(L.assignedFue), tone: L.assignedMinusContractFue > 0 ? 'bad' : undefined },
    { label: 'Needed by usage', value: fmtNum(L.activeFue), tone: 'good' },
    { label: focus ? 'Plan saving' : 'Potential', value: focus ? neg(focus.fueSaved) : fmtNum(L.optimizationPotentialFue), tone: 'good' },
  ])
  w.h2('Key findings')
  N.keyFindings.forEach((k, i) => w.numbered(i + 1, k.title, k.detail))

  // ---- 2. Licence position -------------------------------------------------------------
  w.section()
  w.h1('2. Named-user licence position (FUE)')
  w.para(`Analysis of ${L.totalUsers} consolidated users over ${F.meta.usageWindowMonths} months (extract of ${F.meta.extractionDate}). ${L.excludedAccounts} technical or system accounts were excluded from the FUE count. Weights: ${Object.entries(L.weights).map(([t, v]) => `${TL[t] ?? t} ${v}`).join(', ')}.`)
  w.table(['Licence tier', 'Contracted FUE', 'Assigned FUE', 'Users (assigned)', 'Needed FUE', 'Users (usage)'], [0.24, 0.15, 0.15, 0.15, 0.15, 0.16],
    [...F.tiers.map(t => [t.label, fmtNum(t.contracted), fmtNum(t.assigned), String(t.assignedUsers), fmtNum(t.active), String(t.activeUsers)]),
     ['Total', fmtNum(L.contractedFue), fmtNum(L.assignedFue), String(L.totalUsers), fmtNum(L.activeFue), '']], { boldLast: true })
  w.bars('FUE by tier: contracted, assigned and needed by usage', F.tiers.map(t => ({ label: t.label, values: [t.contracted, t.assigned, t.active] })),
    ['Contracted', 'Assigned', 'Needed'], [w.c.slate, w.c.rose, w.c.sky])
  w.h2('From assigned to needed FUE')
  w.waterfall(F.waterfall)
  w.h2('Behavioural cohorts')
  w.table(['Cohort', 'Users', 'Assigned FUE', 'Needed FUE', 'Gap FUE'], [0.36, 0.14, 0.16, 0.16, 0.18],
    F.cohorts.map(c => [c.label, String(c.users), fmtNum(c.assignedFue), fmtNum(c.activeFue), fmtNum(c.assignedFue - c.activeFue)]))

  // ---- 3. Where the gap sits -----------------------------------------------------------
  w.section()
  w.h1('3. Where the licence gap sits')
  w.h2('By SAP module')
  w.table(['Module', 'Users', 'Dormant', 'Assigned FUE', 'Needed FUE', 'Unused FUE', 'Unused %'], [0.16, 0.12, 0.12, 0.15, 0.15, 0.15, 0.15],
    F.modules.map(m => [m.module, String(m.users), String(m.dormant), fmtNum(m.assignedFue), fmtNum(m.activeFue), fmtNum(m.bloatFue), fmtNum(m.bloatPct) + '%']))
  w.h2('By department')
  w.table(['Department', 'Users', 'Dormant', 'Assigned FUE', 'Needed FUE', 'Unused FUE'], [0.3, 0.12, 0.12, 0.15, 0.15, 0.16],
    F.departments.map(m => [m.department, String(m.users), String(m.dormant), fmtNum(m.assignedFue), fmtNum(m.activeFue), fmtNum(m.bloatFue)]))
  w.h2('Roles with the largest gap')
  w.table(['Role', 'Description', 'Tier', 'Members', 'Above usage', 'Assigned', 'Needed'], [0.2, 0.26, 0.11, 0.1, 0.11, 0.11, 0.11],
    F.roles.map(r => [r.role, r.description, TL[r.tier] ?? r.tier, String(r.members), String(r.overlicensedMembers), fmtNum(r.assignedFue), fmtNum(r.activeFue)]), { small: true, text: [1, 2] })
  w.note('Member FUE of a role counts every member\'s full FUE, so a user with several roles appears under each of them.')

  // ---- 4. Digital Access ---------------------------------------------------------------
  w.section()
  w.h1('4. Digital Access (indirect use)')
  w.kpis([
    { label: 'Gross units', value: fmtNum(D.grossUnits, 0) },
    { label: 'Billable units', value: fmtNum(D.netUnits, 0), tone: D.utilizationPct !== null && D.utilizationPct > 100 ? 'bad' : undefined },
    { label: 'Contracted docs', value: D.contractedDocs ? fmtNum(D.contractedDocs, 0) : '–' },
    { label: 'Reduction', value: `-${fmtNum(D.reductionPct)}%`, tone: 'good' },
  ])
  w.para(`Excluded from billing: follow-on documents ${fmtNum(D.excluded.followOn)}, SAP-application traffic (SAP Passport) ${fmtNum(D.excluded.passport)}, internal batch ${fmtNum(D.excluded.batch)}, non-create operations ${fmtNum(D.excluded.nonCreate)}${D.duplicatesRemoved ? `; ${D.duplicatesRemoved} duplicate records removed` : ''}. Financial and material document line items count 0.2 per line; other document types count 1.0 per document.`)
  w.table(['Document type', 'Factor', 'Documents', 'Gross units', 'Billable units'], [0.38, 0.12, 0.16, 0.17, 0.17],
    [...D.byType.map(t => [t.label, String(t.multiplier), fmtNum(t.docs, 0), fmtNum(t.grossUnits), fmtNum(t.netUnits)]),
     ['Total', '', '', fmtNum(D.grossUnits), fmtNum(D.netUnits)]], { boldLast: true })
  w.h2('Interfaces creating the most billable documents')
  w.table(['Technical user', 'Partner system', 'Origin', 'Docs/day', 'Billable', 'Share'], [0.2, 0.32, 0.16, 0.1, 0.12, 0.1],
    D.interfaces.map(i => [i.techUser, i.partner, ORIGIN[i.origin] ?? i.origin, fmtNum(i.docsPerDay), fmtNum(i.netUnits), fmtNum(i.sharePct) + '%']), { small: true, text: [1, 2] })

  // ---- 5. Optimisation scope -----------------------------------------------------------
  w.section()
  w.h1('5. Optimisation scope')
  if (!F.scenarios.length) {
    w.para('No simulation scenario was included in this report. The optimisation potential shown in section 2 is the theoretical gap between assigned and used licences. Run a Manual or AI scenario in the Simulation Studio to quantify an executable plan.')
  } else {
    w.para('Each scenario was replayed through the simulation kernel against the same snapshot. Savings are exact for the actions listed; the Zero-Disruption check confirms that no user loses a transaction, service or display activity they executed in the usage window.')
    const baseFue = F.scenarios[0].baselineFue, baseDa = F.scenarios[0].baselineDa
    w.table(['Scenario', 'Mode', 'Actions', 'FUE after', 'FUE saved', 'DA saved', 'Risks'], [0.31, 0.14, 0.09, 0.12, 0.13, 0.12, 0.09],
      [['Baseline (today)', '–', '–', fmtNum(baseFue), '–', '–', '–'],
       ...F.scenarios.map(s => [(s.scenarioId === F.focusScenarioId ? '* ' : '') + s.name, s.mode === 'AI_AUTO' ? `AI ${s.profile ?? ''}`.trim() : 'Manual', String(s.actionCount), fmtNum(s.simulatedFue),
         `${neg(s.fueSaved)} (${fmtNum(s.fueSavedPct)}%)`, neg(s.daSaved, 0), String(s.disruptionRiskCount)])], { small: true, text: [1] })
    w.note(`* recommended plan. Baseline Digital Access: ${fmtNum(baseDa, 0)} billable units.`)
    if (focus) {
      w.h2(`Recommended plan: ${focus.name}`)
      if (focus.summary) w.para(focus.summary, { italic: true })
      w.kpis([
        { label: 'FUE today', value: fmtNum(focus.baselineFue) },
        { label: 'FUE after plan', value: fmtNum(focus.simulatedFue), tone: 'good' },
        { label: 'DA units saved', value: fmtNum(focus.daSaved, 0), tone: 'good' },
        { label: focus.indicativeAnnualValue !== null ? `Value / year (${F.meta.currency})` : 'Disruption risks', value: focus.indicativeAnnualValue !== null ? fmtNum(focus.indicativeAnnualValue, 0) : String(focus.disruptionRiskCount), tone: focus.disruptionRiskCount ? 'bad' : 'good' },
      ])
      w.bars('FUE by tier after the plan', focus.tierSimulated.map(t => ({ label: t.label, values: [F.tiers.find(x => x.tier === t.tier)?.assigned ?? 0, t.fue] })), ['Today', 'After plan'], [w.c.rose, w.c.emerald])
      w.table(['Lever', 'Actions', 'FUE saved', 'DA units saved'], [0.46, 0.14, 0.2, 0.2],
        focus.byActionType.map(t => [t.label, String(t.count), fmtNum(t.fueSaved, 2), fmtNum(t.daSaved)]))
      w.h2('Largest actions')
      w.table(['Action', 'Users', 'FUE saved', 'DA saved', 'Zero-Disruption'], [0.5, 0.1, 0.13, 0.12, 0.15],
        focus.actions.slice(0, 12).map(a => [a.title, String(a.affectedUsers), fmtNum(a.fueSaved, 2), fmtNum(a.daSaved, 0), a.zeroDisruption ? 'Passed' : 'Check']), { small: true, text: [4] })
      if (focus.indicativeAnnualValue !== null) w.note(`Indicative value uses ${fmtNum(F.meta.pricePerFuePerYear, 0)} ${F.meta.currency} per FUE per year as entered by the analyst; it is not an SAP price.`)
    }
  }

  // ---- 6. Recommendations & roadmap ----------------------------------------------------
  w.section()
  w.h1('6. Recommendations')
  N.recommendations.forEach((r, i) => {
    const sv = [r.estimatedFueSaving ? `${fmtNum(r.estimatedFueSaving, 1)} FUE` : '', r.estimatedDaSaving ? `${fmtNum(r.estimatedDaSaving, 0)} DA units` : ''].filter(Boolean).join(' · ')
    w.numbered(i + 1, `${r.title}`, r.detail, `${r.priority} priority${sv ? ' · ' + sv : ''}`, r.priority === 'HIGH' ? w.c.rose : r.priority === 'MEDIUM' ? w.c.amber : w.c.slate)
  })
  w.h1('7. Roadmap')
  for (const p of N.roadmap) {
    w.h3(`${p.phase}${p.timeframe ? ` (${p.timeframe})` : ''}`)
    w.bullets(p.actions)
  }

  // ---- 7. Risks, caveats, next steps ---------------------------------------------------
  w.h1('8. Risks and caveats')
  w.bullets(N.risks)
  w.h2('Method caveats')
  w.bullets(F.caveats, { small: true })
  w.h1('9. Next steps')
  N.nextSteps.forEach((s, i) => w.numbered(i + 1, s, ''))

  // ---- Appendix ------------------------------------------------------------------------
  if (opt.includeAppendix !== false) {
    w.newPage()
    w.h1('Appendix A. Detailed findings')
    w.table(['Ref', 'Severity', 'Area', 'Finding'], [0.12, 0.1, 0.14, 0.64],
      F.findings.map(x => [x.id, x.severity, AREA[x.area] ?? x.area, `${x.title}. ${x.detail}`]), { small: true, text: [1, 2, 3] })
    w.h1('Appendix B. Method and sources')
    w.bullets([
      `Snapshot #${F.meta.snapshotId} "${F.meta.snapshotName}", extracted ${F.meta.extractionDate}, usage window ${F.meta.usageWindowMonths} months${F.meta.sids.length ? `, systems ${F.meta.sids.join(', ')}` : ''}.`,
      `Contract: ${F.meta.contractName || 'n/a'}${F.meta.contractStart ? `, ${F.meta.contractStart} to ${F.meta.contractEnd}` : ''}.`,
      `Assigned tier: the highest tier reached by any authorization value in the user's valid roles (AGR_USERS, AGR_1251) according to ruleset ${F.meta.rulesetVersion}. Needed tier: the highest tier of the transactions, services and RFCs the user executed (SUSG / ST03N) according to their authorization check surface (USOBT_C).`,
      'Digital Access: documents created by non-SAP systems via technical users, weighted 1.0 per document (0.2 per line item for financial and material documents), excluding follow-on documents, SAP-application traffic, internal batch and non-create operations.',
      nr.source === 'ai'
        ? `Narrative sections (summary, findings, recommendations, roadmap, risks, next steps) were drafted by AI (${nr.provider ?? 'LLM'} ${nr.model ?? ''}) from the figures in this report. All tables and charts are computed directly from the SAP extracts.`
        : 'Narrative sections were generated by the suite\'s rule-based writer from the figures in this report. All tables and charts are computed directly from the SAP extracts.',
      `Generated ${F.meta.generatedAt.slice(0, 16).replace('T', ' ')} UTC by the RISE & S/4HANA License Optimization Suite, report format ${F.reportVersion}.`,
    ], { small: true })
  }

  w.footers(F)
  return doc.save()
}

const neg = (v: number, d = 1) => (Math.abs(v) < 1e-9 ? '0' : `-${fmtNum(Math.abs(v), d)}`)
const TL: Record<string, string> = { DEVELOPER: 'Developer', ADVANCED: 'Advanced', CORE: 'Core', SELF_SERVICE: 'Self-Service', NONE: 'None' }
const ORIGIN: Record<string, string> = { NON_SAP_3RD_PARTY: 'Third party', LICENSED_SAP_APP: 'SAP app', INTERNAL_BATCH: 'Internal batch', UNATTENDED_RPA: 'RPA bot', MIXED: 'Mixed' }
const AREA: Record<string, string> = { FUE: 'FUE', DIGITAL_ACCESS: 'Digital Access', GOVERNANCE: 'Governance', SIMULATION: 'Simulation' }

// ---------------------------------------------------------------------------
// Layout engine
// ---------------------------------------------------------------------------
const REPLACE: [RegExp, string][] = [[/[−‐‑]/g, '-'], [/→/g, '->'], [/←/g, '<-'], [/≥/g, '>='], [/≤/g, '<='], [/≈/g, '~'],
  [/[   ]/g, ' '], [/[✓✔]/g, 'v'], [/·/g, '·'], [/[\r\t]/g, ' ']]

export class Writer {
  page!: Page
  y = 0
  pages: Page[] = []
  readonly W = A4[0] - M.l - M.r
  c: Record<'navy' | 'sky' | 'slate' | 'light' | 'line' | 'text' | 'muted' | 'rose' | 'emerald' | 'amber' | 'white', RGB>
  private charset: Set<number>
  constructor(private lib: PDFLib, private doc: PDFLibNS.PDFDocument, readonly font: Font, readonly bold: Font, readonly italic: Font) {
    const h = (x: string) => lib.rgb(parseInt(x.slice(1, 3), 16) / 255, parseInt(x.slice(3, 5), 16) / 255, parseInt(x.slice(5, 7), 16) / 255)
    this.c = { navy: h('#0b1f3a'), sky: h('#0284c7'), slate: h('#94a3b8'), light: h('#f1f5f9'), line: h('#cbd5e1'), text: h('#1e293b'), muted: h('#64748b'),
      rose: h('#e11d48'), emerald: h('#059669'), amber: h('#d97706'), white: h('#ffffff') }
    this.charset = new Set(font.getCharacterSet())
  }
  /** Standard PDF fonts only cover WinAnsi; map common Unicode and drop the rest. */
  s(t: string): string {
    let x = String(t ?? '')
    for (const [re, v] of REPLACE) x = x.replace(re, v)
    let out = ''
    for (const ch of x) out += this.charset.has(ch.codePointAt(0)!) ? ch : (ch === '\n' ? '\n' : '?')
    return out
  }
  section() { if (this.y < A4[1] * 0.45) this.newPage(); else this.space(10) }
  newPage() { this.page = this.doc.addPage(A4); this.pages.push(this.page); this.y = A4[1] - M.t }
  space(h: number) { this.y -= h }
  ensure(h: number) { if (this.y - h < M.b) this.newPage() }
  wrap(text: string, f: Font, size: number, width: number): string[] {
    const lines: string[] = []
    for (const para of this.s(text).split('\n')) {
      let cur = ''
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const cand = cur ? cur + ' ' + word : word
        if (f.widthOfTextAtSize(cand, size) <= width) { cur = cand; continue }
        if (cur) lines.push(cur)
        // hard-break very long tokens
        let wv = word
        while (f.widthOfTextAtSize(wv, size) > width && wv.length > 1) {
          let i = wv.length - 1
          while (i > 1 && f.widthOfTextAtSize(wv.slice(0, i), size) > width) i--
          lines.push(wv.slice(0, i)); wv = wv.slice(i)
        }
        cur = wv
      }
      lines.push(cur)
    }
    return lines
  }
  text(t: string, x: number, y: number, size: number, f: Font = this.font, color: RGB = this.c.text) {
    this.page.drawText(this.s(t), { x, y, size, font: f, color })
  }
  h1(t: string) { this.ensure(60); this.space(8); this.text(t, M.l, this.y - 16, 16, this.bold, this.c.navy); this.y -= 22
    this.page.drawRectangle({ x: M.l, y: this.y - 2, width: 40, height: 2.5, color: this.c.sky }); this.y -= 14 }
  h2(t: string) { this.ensure(48); this.space(6); this.text(t, M.l, this.y - 12, 12, this.bold, this.c.navy); this.y -= 20 }
  h3(t: string) { this.ensure(36); this.text(t, M.l, this.y - 10, 10.5, this.bold, this.c.text); this.y -= 16 }
  para(t: string, o: { italic?: boolean; size?: number; color?: RGB } = {}) {
    const size = o.size ?? 10, lh = size * 1.42, f = o.italic ? this.italic : this.font
    for (const line of this.wrap(t, f, size, this.W)) { this.ensure(lh); this.text(line, M.l, this.y - size, size, f, o.color ?? this.c.text); this.y -= lh }
    this.y -= 6
  }
  note(t: string) { this.para(t, { italic: true, size: 8, color: this.c.muted }) }
  bullets(items: string[], o: { small?: boolean } = {}) {
    const size = o.small ? 8.5 : 10, lh = size * 1.4
    for (const it of items) {
      const lines = this.wrap(it, this.font, size, this.W - 14)
      this.ensure(lh * Math.min(lines.length, 3))
      this.page.drawCircle({ x: M.l + 4, y: this.y - size * 0.65, size: 1.6, color: this.c.sky })
      for (const line of lines) { this.ensure(lh); this.text(line, M.l + 14, this.y - size, size); this.y -= lh }
      this.y -= 3
    }
    this.y -= 4
  }
  numbered(n: number, title: string, detail: string, tag?: string, tagColor?: RGB) {
    const tl = this.wrap(title, this.bold, 10.5, this.W - 26), dl = detail ? this.wrap(detail, this.font, 9.5, this.W - 26) : []
    this.ensure(16 * tl.length + 13 * Math.min(dl.length, 3) + (tag ? 14 : 0) + 6)
    this.page.drawCircle({ x: M.l + 8, y: this.y - 7, size: 8, color: this.c.navy })
    const ns = String(n); this.text(ns, M.l + 8 - this.bold.widthOfTextAtSize(ns, 8.5) / 2, this.y - 10, 8.5, this.bold, this.c.white)
    for (const l of tl) { this.ensure(15); this.text(l, M.l + 26, this.y - 11, 10.5, this.bold, this.c.navy); this.y -= 15 }
    if (tag) { this.text(tag, M.l + 26, this.y - 9, 8, this.bold, tagColor ?? this.c.muted); this.y -= 13 }
    for (const l of dl) { this.ensure(13.5); this.text(l, M.l + 26, this.y - 9.5, 9.5); this.y -= 13.5 }
    this.y -= 7
  }
  kpis(items: { label: string; value: string; tone?: 'good' | 'bad' }[]) {
    const h = 54, gap = 8, wd = (this.W - gap * (items.length - 1)) / items.length
    this.ensure(h + 10)
    items.forEach((k, i) => {
      const x = M.l + i * (wd + gap)
      this.page.drawRectangle({ x, y: this.y - h, width: wd, height: h, color: this.c.light, borderColor: this.c.line, borderWidth: 0.5 })
      this.page.drawRectangle({ x, y: this.y - h, width: 3, height: h, color: k.tone === 'good' ? this.c.emerald : k.tone === 'bad' ? this.c.rose : this.c.sky })
      this.text(k.label.toUpperCase(), x + 10, this.y - 16, 7, this.bold, this.c.muted)
      let size = 17; while (size > 9 && this.bold.widthOfTextAtSize(this.s(k.value), size) > wd - 16) size--
      this.text(k.value, x + 10, this.y - 40, size, this.bold, k.tone === 'good' ? this.c.emerald : k.tone === 'bad' ? this.c.rose : this.c.navy)
    })
    this.y -= h + 14
  }
  table(head: string[], widths: number[], rows: string[][], o: { boldLast?: boolean; small?: boolean; text?: number[] } = {}) {
    if (!rows.length) { this.note('No data.'); return }
    const size = o.small ? 7.8 : 8.8, pad = 4, lh = size * 1.3
    const cw = widths.map(x => x * this.W)
    const drawHead = () => {
      const hl = head.map((h, i) => this.wrap(h, this.bold, size, cw[i] - pad * 2))
      const hh = Math.max(...hl.map(l => l.length)) * lh + pad * 2
      this.ensure(hh + lh + pad * 2)
      this.page.drawRectangle({ x: M.l, y: this.y - hh, width: this.W, height: hh, color: this.c.navy })
      let x = M.l
      hl.forEach((ls, i) => { const left = i === 0 || (o.text ?? []).includes(i); ls.forEach((l, j) => this.text(l, left ? x + pad : x + cw[i] - pad - this.bold.widthOfTextAtSize(l, size), this.y - pad - size - j * lh + 1.5, size, this.bold, this.c.white)); x += cw[i] })
      this.y -= hh
    }
    drawHead()
    rows.forEach((r, ri) => {
      const isBold = o.boldLast && ri === rows.length - 1
      const f = isBold ? this.bold : this.font
      const cl = r.map((v, i) => this.wrap(v ?? '', f, size, cw[i] - pad * 2))
      const rh = Math.max(...cl.map(l => l.length)) * lh + pad * 2
      if (this.y - rh < M.b) { this.newPage(); drawHead() }
      if (ri % 2 === 1 || isBold) this.page.drawRectangle({ x: M.l, y: this.y - rh, width: this.W, height: rh, color: this.c.light })
      let x = M.l
      cl.forEach((ls, i) => { ls.forEach((l, j) => {
        const numeric = i > 0 && !(o.text ?? []).includes(i)
        this.text(l, numeric ? x + cw[i] - pad - f.widthOfTextAtSize(this.s(l), size) : x + pad, this.y - pad - size - j * lh + 1.5, size, f)
      }); x += cw[i] })
      this.page.drawLine({ start: { x: M.l, y: this.y - rh }, end: { x: M.l + this.W, y: this.y - rh }, thickness: 0.4, color: this.c.line })
      this.y -= rh
    })
    this.y -= 12
  }
  bars(title: string, groups: { label: string; values: number[] }[], series: string[], colors: RGB[]) {
    const rowH = 11 * series.length + 10, h = 26 + groups.length * rowH + 16
    this.ensure(h)
    this.text(title, M.l, this.y - 10, 9.5, this.bold, this.c.text); this.y -= 22
    const labelW = 90, chartW = this.W - labelW - 60
    const max = Math.max(1, ...groups.flatMap(g => g.values))
    for (const g of groups) {
      this.text(g.label, M.l, this.y - 11 * series.length / 2 - 4, 8.5, this.bold, this.c.text)
      g.values.forEach((v, i) => {
        const bw = Math.max(0.5, v / max * chartW)
        this.page.drawRectangle({ x: M.l + labelW, y: this.y - 9 - i * 11, width: bw, height: 8, color: colors[i % colors.length] })
        this.text(fmtNum(v), M.l + labelW + bw + 4, this.y - 8 - i * 11, 7.5, this.font, this.c.muted)
      })
      this.y -= rowH
    }
    let x = M.l + labelW
    series.forEach((s, i) => { this.page.drawRectangle({ x, y: this.y - 7, width: 8, height: 8, color: colors[i % colors.length] }); this.text(s, x + 11, this.y - 6.5, 8, this.font, this.c.muted); x += this.font.widthOfTextAtSize(s, 8) + 26 })
    this.y -= 22
  }
  waterfall(steps: { key: string; label: string; value: number; users: number }[]) {
    if (!steps.length) return
    const rowH = 18, h = steps.length * rowH + 10
    this.ensure(h)
    const labelW = 160, chartW = this.W - labelW - 110
    const max = Math.max(1, ...steps.map(s => Math.abs(s.value)))
    let running = 0
    for (const s of steps) {
      const total = !s.key || s.key === 'BASELINE' || s.key === 'NET_ACTIVE'
      const from = total ? 0 : running + s.value, to = total ? s.value : running
      if (total) running = s.value; else running += s.value
      const x0 = M.l + labelW + Math.min(from, to) / max * chartW, bw = Math.max(0.5, Math.abs(to - from) / max * chartW)
      this.text(s.label, M.l, this.y - 11, 8.5, total ? this.bold : this.font, this.c.text)
      this.page.drawRectangle({ x: x0, y: this.y - 13, width: bw, height: 11, color: total ? this.c.navy : this.c.emerald })
      this.text(`${total ? '' : ''}${fmtNum(s.value)} FUE · ${s.users} users`, x0 + bw + 4, this.y - 11, 7.5, this.font, this.c.muted)
      this.y -= rowH
    }
    this.y -= 10
  }
  cover(F: ReportFacts, focus: ReportFacts['scenarios'][number] | null) {
    this.newPage()
    const [pw, ph] = A4
    this.page.drawRectangle({ x: 0, y: ph - 330, width: pw, height: 330, color: this.c.navy })
    this.page.drawRectangle({ x: M.l, y: ph - 120, width: 56, height: 4, color: this.c.sky })
    this.text('CONFIDENTIAL', M.l, ph - 100, 8, this.bold, this.c.slate)
    const tl = this.wrap(F.meta.title, this.bold, 28, pw - M.l - M.r)
    tl.forEach((l, i) => this.text(l, M.l, ph - 165 - i * 34, 28, this.bold, this.c.white))
    const yAfter = ph - 165 - tl.length * 34
    this.text(this.s(F.meta.clientName), M.l, yAfter - 8, 16, this.font, this.c.white)
    this.text('RISE with SAP / S/4HANA: Full Usage Equivalents and Digital Access', M.l, yAfter - 34, 10, this.font, this.c.slate)
    this.y = ph - 370
    const L = F.licence
    this.kpis([
      { label: 'Contracted FUE', value: fmtNum(L.contractedFue, 0) },
      { label: 'Assigned FUE', value: fmtNum(L.assignedFue), tone: L.assignedMinusContractFue > 0 ? 'bad' : undefined },
      { label: 'Needed by usage', value: fmtNum(L.activeFue), tone: 'good' },
      { label: 'Billable DA units', value: fmtNum(F.digitalAccess.netUnits, 0) },
    ])
    if (focus) {
      this.para(`Recommended plan "${focus.name}": ${neg(focus.fueSaved)} FUE (${fmtNum(focus.fueSavedPct)}%) and ${neg(focus.daSaved, 0)} Digital Access units, ${focus.disruptionRiskCount === 0 ? 'zero disruption risk' : `${focus.disruptionRiskCount} disruption risk(s)`}.`, { size: 11 })
    }
    const meta: [string, string][] = [
      ['Prepared for', F.meta.clientName], ['Prepared by', F.meta.preparedBy], ['Date', F.meta.generatedAt.slice(0, 10)],
      ['Data basis', `${F.meta.snapshotName} (extract ${F.meta.extractionDate}, ${F.meta.usageWindowMonths}-month usage window)`],
      ['Contract', F.meta.contractName || '–'], ['Ruleset', F.meta.rulesetVersion],
    ]
    this.y = 210
    for (const [k, v] of meta) {
      this.text(k.toUpperCase(), M.l, this.y, 7.5, this.bold, this.c.muted)
      const vl = this.wrap(v, this.font, 9.5, this.W - 110)
      vl.forEach((l, i) => this.text(l, M.l + 110, this.y - i * 12, 9.5))
      this.y -= 12 * vl.length + 8
    }
  }
  footers(F: ReportFacts) {
    const n = this.pages.length
    this.pages.forEach((p, i) => {
      if (i === 0) return
      p.drawLine({ start: { x: M.l, y: 44 }, end: { x: A4[0] - M.r, y: 44 }, thickness: 0.5, color: this.c.line })
      p.drawText(this.s(`${F.meta.clientName} · ${F.meta.title}`), { x: M.l, y: 30, size: 7.5, font: this.font, color: this.c.muted })
      const right = `Confidential · Page ${i + 1} of ${n}`
      p.drawText(right, { x: A4[0] - M.r - this.font.widthOfTextAtSize(right, 7.5), y: 30, size: 7.5, font: this.font, color: this.c.muted })
    })
  }
}
