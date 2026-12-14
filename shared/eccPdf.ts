// ============================================================================
// ECC → S/4HANA / RISE transition report — PDF renderer (v1.7)
// Same layout engine as the client report (shared/reportPdf.ts Writer); pdf-lib is injected
// by the caller (browser or MCP server). Every figure comes from EccAssessment.
// ============================================================================
import type * as PDFLibNS from 'pdf-lib'
import { A4, M, Writer } from './reportPdf'
import { BASIS_LABEL, ECC_TYPE_LABEL, FUE_LABEL, FUE_TIERS, fmtEcc as f, type EccAssessment } from './ecc'

type PDFLib = typeof PDFLibNS

export interface EccPdfOptions { clientName?: string; preparedBy?: string; generatedAt?: string; includeUserAppendix?: boolean }

const ORIGIN: Record<string, string> = { NON_SAP_3RD_PARTY: 'Third party', LICENSED_SAP_APP: 'SAP application', INTERNAL_BATCH: 'Internal batch', UNATTENDED_RPA: 'RPA bot', MIXED: 'Mixed' }
const STATUS: Record<string, string> = { CONVERT: 'Convert', INCLUDED: 'Included', RETIRE: 'Retire', REVIEW: 'Review' }

export async function renderEccPdf(lib: PDFLib, a: EccAssessment, o: EccPdfOptions = {}): Promise<Uint8Array> {
  const client = o.clientName || 'Client', by = o.preparedBy || 'SAP Licence Advisory', at = o.generatedAt ?? new Date().toISOString()
  const target = a.toBe.target === 'RISE' ? 'RISE with SAP' : 'SAP S/4HANA'
  const title = `ECC licence assessment and ${target} projection`
  const doc = await lib.PDFDocument.create()
  doc.setTitle(`${title} – ${client}`); doc.setAuthor(by); doc.setCreator(`RISE & S/4HANA License Optimization Suite v${a.version}`); doc.setProducer('pdf-lib')
  doc.setCreationDate(new Date(at))
  const w = new Writer(lib, doc, await doc.embedFont(lib.StandardFonts.Helvetica), await doc.embedFont(lib.StandardFonts.HelveticaBold), await doc.embedFont(lib.StandardFonts.HelveticaOblique))
  const S = a.asIs, T = a.toBe, D = a.delta, R = T.recommended

  // ---- cover
  w.newPage()
  const [pw, ph] = A4
  w.page.drawRectangle({ x: 0, y: ph - 330, width: pw, height: 330, color: w.c.navy })
  w.page.drawRectangle({ x: M.l, y: ph - 120, width: 56, height: 4, color: w.c.sky })
  w.text('CONFIDENTIAL', M.l, ph - 100, 8, w.bold, w.c.slate)
  const tl = w.wrap(title, w.bold, 26, pw - M.l - M.r)
  tl.forEach((l, i) => w.text(l, M.l, ph - 160 - i * 32, 26, w.bold, w.c.white))
  const yA = ph - 160 - tl.length * 32
  w.text(client, M.l, yA - 8, 16, w.font, w.c.white)
  w.text(`AS-IS: SAP ECC named users, engines, indirect use · TO-BE: ${T.targetLabel}`, M.l, yA - 34, 9, w.font, w.c.slate)
  w.y = ph - 370
  w.kpis([
    { label: 'ECC named users', value: f(D.eccNamedUsers, 0) },
    { label: 'Like-for-like FUE', value: f(D.likeForLikeFue) },
    { label: 'Recommended FUE', value: f(R.contractFue, 0), tone: 'good' },
    { label: 'vs like-for-like', value: `${D.savingVsLikeForLikeFue >= 0 ? '-' : '+'}${f(Math.abs(D.savingVsLikeForLikePct))}%`, tone: D.savingVsLikeForLikeFue >= 0 ? 'good' : 'bad' },
  ])
  w.para(`The ${f(D.eccNamedUsers, 0)} chargeable ECC named users translate into ${f(D.likeForLikeFue)} FUE on a like-for-like basis. After removing dormant accounts and trimming roles to the authorisations actually used, ${f(D.rightSizedFue)} FUE are needed; with a ${R.bufferPct}% buffer we recommend contracting ${f(R.contractFue, 0)} FUE for ${target}.`, { size: 10.5 })
  w.y = 210
  for (const [k, v] of [['Prepared for', client], ['Prepared by', by], ['Date', at.slice(0, 10)],
    ['Data basis', `${a.snapshot.name} (extract ${a.snapshot.extractionDate}, ${a.snapshot.windowMonths}-month usage window, systems ${a.snapshot.sids.join(', ') || '–'})`],
    ['Target', T.targetLabel], ['FUE ruleset', a.snapshot.rulesetVersion]] as [string, string][]) {
    w.text(k.toUpperCase(), M.l, w.y, 7.5, w.bold, w.c.muted)
    const vl = w.wrap(v, w.font, 9.5, w.W - 110)
    vl.forEach((l, i) => w.text(l, M.l + 110, w.y - i * 12, 9.5))
    w.y -= 12 * vl.length + 8
  }

  // ---- 1 summary
  w.newPage()
  w.h1('1. Summary')
  a.findings.forEach((x, i) => w.numbered(i + 1, x.title, x.detail, x.severity, x.severity === 'HIGH' ? w.c.rose : x.severity === 'MEDIUM' ? w.c.amber : w.c.muted))

  // ---- 2 AS-IS
  w.section()
  w.h1('2. AS-IS: SAP ECC named-user licences')
  w.para(`USR06 licence types were read for ${f(S.usr06Coverage)}% of dialog accounts across ${S.bySid.length} systems. Each person is counted once with the highest type of their accounts (consolidation as in LAW); users without a type count as ${ECC_TYPE_LABEL[a.params.unclassifiedAs]}.${a.params.countInactiveInAsIs ? ' Locked and expired accounts are included in the ECC count, as in system measurement.' : ''}`)
  w.table(['ECC licence type', 'Licensed', 'Named users', 'Active', 'Dormant', 'Locked/expired', 'Shelfware', 'Over use'], [0.24, 0.1, 0.11, 0.1, 0.1, 0.13, 0.11, 0.11],
    [...S.byType.map(b => [b.label, b.licensed == null ? '–' : f(b.licensed, 0), f(b.namedUsers, 0), f(b.activeUsers, 0), f(b.dormantUsers, 0), f(b.inactiveAccounts, 0), b.shelfware == null ? '–' : f(b.shelfware, 0), b.overUse == null ? '–' : f(b.overUse, 0)]),
     ['Total', S.licensedTotal == null ? '–' : f(S.licensedTotal, 0), f(S.namedUsersTotal, 0), '', f(S.dormantUsers, 0), f(S.inactiveAccounts, 0), '', '']], { boldLast: true })
  w.h2('Classification check against actual use')
  w.para(`${f(S.check.match, 0)} users hold the ECC type their use needs, ${f(S.check.overClassified, 0)} hold a higher type than needed and ${f(S.check.underClassified, 0)} a lower one (audit exposure); ${f(S.check.dormant, 0)} valid users were dormant.`)
  w.h2('Licence type codes found (USR06-LIC_TYPE)')
  w.table(['Code', 'Mapped to', 'Source', 'Accounts'], [0.2, 0.35, 0.25, 0.2], S.codes.map(c => [c.code, ECC_TYPE_LABEL[c.type], c.source, f(c.accounts, 0)]), { text: [1, 2] })
  w.h2('Indirect use (technical users)')
  w.table(['Origin', 'Technical users', 'Creates billable documents'], [0.45, 0.25, 0.3], S.indirect.byOrigin.map(x => [ORIGIN[x.origin] ?? x.origin, String(x.users), x.billable ? 'Yes' : 'No']), { text: [2] })
  w.para(`${f(S.indirect.daDocs, 0)} documents created by technical users in the window: ${f(S.indirect.daGrossUnits, 0)} gross and ${f(S.indirect.daNetUnits, 0)} billable Digital Access units.`)
  if (S.engines.length) {
    w.h2('Engines and packages')
    w.table(['Engine', 'Metric', 'Licensed', 'Measured', 'Use %'], [0.36, 0.25, 0.13, 0.13, 0.13], S.engines.map(e => [e.name, e.metric, e.licensedQty == null ? '–' : f(e.licensedQty, 0), e.measuredQty == null ? '–' : f(e.measuredQty, 0), e.utilisationPct == null ? '–' : f(e.utilisationPct) + '%']), { text: [1], small: true })
  }

  // ---- 3 TO-BE
  w.section()
  w.h1(`3. TO-BE: ${T.targetLabel}`)
  w.table(['Scenario', ...FUE_TIERS.map(t => `${FUE_LABEL[t]} users`), 'No licence', 'FUE', 'vs like-for-like'], [0.26, 0.1, 0.1, 0.09, 0.11, 0.1, 0.11, 0.13],
    T.scenarios.map(s => [s.label, ...FUE_TIERS.map(t => f(s.byTier[t].users, 0)), f(s.unlicensedUsers, 0), f(s.fue), s.key === 'LIKE_FOR_LIKE' ? '–' : f(s.deltaVsLikeForLikeFue)]), { small: true })
  T.scenarios.forEach(s => w.bullets([`${s.label}: ${s.description}`], { small: true }))
  w.bars('FUE by category per scenario', FUE_TIERS.map(t => ({ label: FUE_LABEL[t], values: T.scenarios.map(s => s.byTier[t].fue) })), T.scenarios.map(s => s.label), [w.c.slate, w.c.rose, w.c.emerald])
  w.h2('Recommended FUE quantity')
  w.kpis([
    { label: 'Basis', value: BASIS_LABEL[R.basis].split(' (')[0] },
    { label: 'Needed FUE', value: f(R.fue) },
    { label: `Buffer ${R.bufferPct}%`, value: `+${f(R.contractFue - R.fue)}` },
    { label: 'Contract FUE', value: f(R.contractFue, 0), tone: 'good' },
  ])
  w.table(['FUE category', 'FUE incl. buffer'], [0.6, 0.4], FUE_TIERS.map(t => [FUE_LABEL[t], f(R.byTier[t])]))
  w.para(`Usage floor (every user at the tier of the functions actually executed): ${f(T.activeFloorFue)} FUE.${T.entitlementFue != null ? ` The purchased ECC entitlements correspond to ${f(T.entitlementFue)} FUE under the conversion map.` : ''}`)
  w.h2('ECC type to TO-BE FUE category (right-sized)')
  w.table(['ECC type', ...FUE_TIERS.map(t => FUE_LABEL[t]), 'No licence', 'Users'], [0.25, 0.12, 0.12, 0.12, 0.13, 0.13, 0.13],
    a.matrix.map(m => [m.label, ...FUE_TIERS.map(t => f(m.counts[t], 0)), f(m.counts.NONE, 0), f(m.total, 0)]))
  w.h2('Digital Access and engines in the target')
  w.para(`${T.digitalAccess.note} Billable volume today: ${f(T.digitalAccess.netUnits, 0)} units from ${f(T.digitalAccess.docs, 0)} documents.`)
  if (T.engines.length) w.table(['Engine', 'Target', 'Status', 'Action'], [0.24, 0.3, 0.1, 0.36], T.engines.map(e => [e.name, e.s4Target, STATUS[e.status] ?? e.status, e.action]), { small: true, text: [1, 2, 3] })
  w.bullets(T.notes, { small: true })

  // ---- 4 commercial
  if (a.commercial) {
    const C = a.commercial, cur = C.currency
    w.section()
    w.h1('4. Indicative commercial view')
    const rows: string[][] = [['ECC licence value (basis for credit)', `${f(C.eccLicenceValue, 0)} ${cur}`], ['ECC annual maintenance', `${f(C.eccAnnualMaintenance, 0)} ${cur}`]]
    if (C.target === 'S4HANA_ONPREM') rows.push(['S/4HANA FUE licence value', `${f(C.targetLicenceValue ?? 0, 0)} ${cur}`], ['Conversion credit', `-${f(C.conversionCredit ?? 0, 0)} ${cur}`], ['One-off net investment', `${f(C.oneOffNet ?? 0, 0)} ${cur}`])
    rows.push([C.target === 'RISE' ? 'RISE subscription per year (FUE + DA)' : 'S/4HANA annual maintenance (+ DA)', `${f(C.targetAnnualCost, 0)} ${cur}`], ['Annual delta vs ECC maintenance', `${C.annualDelta >= 0 ? '+' : ''}${f(C.annualDelta, 0)} ${cur}`])
    w.table(['Item', 'Amount'], [0.65, 0.35], rows)
    w.bullets(C.notes, { small: true })
  }

  // ---- 5 method
  w.section()
  w.h1(`${a.commercial ? '5' : '4'}. Method and assumptions`)
  w.bullets([
    `Conversion map (like-for-like): ${Object.entries(a.params.conversionMap).map(([k, v]) => `${ECC_TYPE_LABEL[k as keyof typeof ECC_TYPE_LABEL]} -> ${FUE_LABEL[v]}`).join(', ')}.`,
    `FUE weights of the contract: ${FUE_TIERS.map(t => `${FUE_LABEL[t]} ${f(a.weights[t], 4)}`).join(', ')}.`,
    `Roles-as-is tier: highest FUE tier of any authorisation value in the user's valid roles (ruleset ${a.snapshot.rulesetVersion}). Right-sized tier: tier after trimming roles to the values used in the ${a.snapshot.windowMonths}-month window; dormant users need no licence.`,
    'Licence type codes differ by price list. Unknown codes are listed in section 2 and should be mapped in the code table before the figures are shared.',
    'This assessment is not an SAP measurement (USMM/LAW) and not a quote. Confirm entitlements, engine successors and the conversion credit with SAP.',
  ], { small: true })

  if (o.includeUserAppendix) {
    w.newPage()
    w.h1('Appendix: users needing attention')
    const att = a.users.filter(u => u.check === 'UNDER_CLASSIFIED' || u.check === 'DORMANT').slice(0, 250)
    w.table(['User', 'Department', 'ECC type', 'Right-sized', 'Finding'], [0.14, 0.18, 0.16, 0.13, 0.39],
      att.map(u => [u.userName, u.department, ECC_TYPE_LABEL[u.eccType], FUE_LABEL[u.rightSizedTier], u.finding]), { small: true, text: [1, 2, 3, 4] })
  }

  // footers
  const n = w.pages.length
  w.pages.forEach((p, i) => {
    if (i === 0) return
    p.drawLine({ start: { x: M.l, y: 44 }, end: { x: A4[0] - M.r, y: 44 }, thickness: 0.5, color: w.c.line })
    p.drawText(w.s(`${client} · ${title}`), { x: M.l, y: 30, size: 7.5, font: w.font, color: w.c.muted })
    const right = `Confidential · Page ${i + 1} of ${n}`
    p.drawText(right, { x: A4[0] - M.r - w.font.widthOfTextAtSize(right, 7.5), y: 30, size: 7.5, font: w.font, color: w.c.muted })
  })
  return doc.save()
}
