// v1.7: ECC licence AS-IS assessment and S/4HANA / RISE TO-BE projection (shared/ecc.ts, demo ECC data, PDF).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as PDFLib from 'pdf-lib'
import { unzipSync, zipSync, strToU8 } from 'fflate'
import { DEMO_EXTRACTION_DATE, generateDemoLandscape, tableToCsv, fnv1a } from '../shared/demo'
import { ingestTables } from '../shared/ingest'
import { parseUploads } from '../shared/parsers'
import { DEFAULT_WEIGHTS } from '../shared/types'
import { assessEcc, eccUsersCsv, eccSummary, resolveEccCode, withDefaults, DEFAULT_CONVERSION_MAP, FUE_TIERS, type EccData } from '../shared/ecc'
import { renderEccPdf } from '../shared/eccPdf'
import { eccDataFromIngest } from './helpers/eccData'

const demo = generateDemoLandscape()
const ingested = ingestTables(demo.tables, { extractionDate: DEMO_EXTRACTION_DATE, windowMonths: 12, weights: DEFAULT_WEIGHTS })
const data = eccDataFromIngest(ingested, DEFAULT_WEIGHTS)
const base = assessEcc(data)

test('USR06 licence codes: default table, descriptive text, custom map, unknown codes', () => {
  assert.deepEqual(resolveEccCode('CB'), { type: 'PROFESSIONAL', source: 'default' })
  assert.equal(resolveEccCode('ca').type, 'DEVELOPER')
  assert.equal(resolveEccCode('CC').type, 'LIMITED')
  assert.equal(resolveEccCode('CD').type, 'EMPLOYEE')
  assert.equal(resolveEccCode('91').type, 'TEST')
  assert.equal(resolveEccCode('').type, 'UNCLASSIFIED')
  assert.deepEqual(resolveEccCode('mySAP Limited Professional'), { type: 'LIMITED', source: 'text' })
  assert.equal(resolveEccCode('Employee Self-Service').type, 'EMPLOYEE')
  assert.deepEqual(resolveEccCode('ZX'), { type: 'UNCLASSIFIED', source: 'unknown' })
  assert.deepEqual(resolveEccCode('ZX', { ZX: 'LIMITED' }), { type: 'LIMITED', source: 'custom' })
  assert.equal(resolveEccCode('CB', { CB: 'LIMITED' }).type, 'LIMITED', 'custom map overrides the default table')
})

test('demo ECC data is deterministic and leaves every v1.6 figure unchanged', () => {
  assert.equal(fnv1a('STHOMPSON'), fnv1a('STHOMPSON'))
  assert.equal(fnv1a(''), 0x811c9dc5)
  assert.equal(ingested.model.users.length, 1200)
  assert.ok(Math.abs(ingested.model.users.reduce((s, u) => s + u.assignedWeight, 0) - 686.2) < 1e-6)
  assert.ok(Math.abs(ingested.model.users.reduce((s, u) => s + u.activeWeight, 0) - 228.3333333) < 1e-4)
  assert.equal(ingested.eccAccounts.length, 1533)
  assert.equal(ingested.eccAccounts.filter(a => a.status === 'TECHNICAL').length, 14)
  assert.equal(ingested.eccAccounts.filter(a => a.status === 'LOCKED' || a.status === 'EXPIRED').length, 72)
  assert.equal(ingested.eccAccounts.filter(a => a.userId != null).length, 1447)
  assert.equal(ingested.stats.ecc.entitlements, 10)
  assert.ok(ingested.eccAccounts.filter(a => a.sid === 'S4_DEV').every(a => a.licType === 'CA'))
})

test('AS-IS: named users per ECC type, entitlement vs use, classification check', () => {
  const by = Object.fromEntries(base.asIs.byType.map(b => [b.type, b]))
  assert.equal(by.DEVELOPER.namedUsers, 25)
  assert.equal(by.PROFESSIONAL.namedUsers, 855, '802 valid (incl. 51 unclassified counted as Professional) + 53 locked/expired')
  assert.equal(by.PROFESSIONAL.licensed, 820)
  assert.equal(by.PROFESSIONAL.overUse, 35)
  assert.equal(by.EMPLOYEE.shelfware, 454)
  assert.equal(base.asIs.unclassifiedUsers, 51)
  assert.equal(base.asIs.inactiveAccounts, 72)
  assert.equal(base.asIs.chargeableUsers, 1272)
  assert.equal(base.asIs.licensedTotal, 1780)
  const c = base.asIs.check
  assert.equal(c.match + c.overClassified + c.underClassified + c.dormant, 1200)
  assert.equal(c.dormant, 146)
  assert.ok(c.underClassified > 0 && c.overClassified > c.underClassified)
  assert.equal(base.asIs.indirect.technicalUsers, 14)
  assert.equal(base.asIs.indirect.billableInterfaces, 9)
  assert.ok(Math.abs(base.asIs.indirect.daNetUnits - 15146.2) < 0.01)
  assert.equal(base.asIs.engines.length, 6)
  assert.ok(base.findings.some(f => f.id === 'E-OVERUSE') && base.findings.some(f => f.id === 'E-SHELF') && base.findings.some(f => f.id === 'E-TOBE'))
})

test('TO-BE: three scenarios, roles-as-is equals the dashboard assigned FUE, recommended quantity with buffer', () => {
  const [lfl, auth, rs] = base.toBe.scenarios
  assert.deepEqual(base.toBe.scenarios.map(s => s.key), ['LIKE_FOR_LIKE', 'AUTHORIZATION', 'RIGHT_SIZED'])
  assert.ok(Math.abs(auth.fue - 686.2) < 1e-3, 'roles-as-is = assigned FUE of the dashboard')
  assert.ok(Math.abs(lfl.fue - 902.267) < 1e-3)
  assert.ok(Math.abs(rs.fue - 553.467) < 1e-3)
  assert.equal(rs.unlicensedUsers, 146, 'dormant users need no FUE')
  for (const s of base.toBe.scenarios) assert.ok(Math.abs(FUE_TIERS.reduce((x, t) => x + s.byTier[t].fue, 0) - s.fue) < 1e-6)
  assert.ok(Math.abs(base.toBe.activeFloorFue - 228.333) < 1e-3)
  assert.ok(base.toBe.activeFloorFue <= rs.fue && rs.fue <= auth.fue && auth.fue <= lfl.fue)
  assert.equal(base.toBe.recommended.basis, 'RIGHT_SIZED')
  assert.equal(base.toBe.recommended.contractFue, Math.ceil(553.467 * 1.1))
  assert.equal(base.delta.recommendedFue, 609)
  assert.ok(Math.abs(base.delta.savingVsLikeForLikeFue - (lfl.fue - 609)) < 1e-6)
  assert.equal(base.matrix.reduce((s, m) => s + m.total, 0), 1200)
  assert.equal(base.toBe.entitlementFue, 60 * 2 + 820 + 300 * 0.2 + 600 / 30)
  assert.equal(base.users.length, 1200)
  assert.ok(eccUsersCsv(base).split('\n').length === 1201)
  assert.equal((eccSummary(base) as any).users, undefined)
})

test('parameters: conversion map, unclassified default, basis, buffer, target notes', () => {
  const alt = assessEcc(data, { conversionMap: { ...DEFAULT_CONVERSION_MAP, LIMITED: 'ADVANCED' }, unclassifiedAs: 'LIMITED', basis: 'AUTHORIZATION', bufferPct: 0, target: 'S4HANA_ONPREM' })
  assert.ok(alt.toBe.scenarios[0].fue > base.toBe.scenarios[0].fue, 'Limited → Advanced raises like-for-like')
  assert.equal(alt.asIs.byType.find(b => b.type === 'LIMITED')!.namedUsers, 246 + 51)
  assert.equal(alt.toBe.recommended.contractFue, Math.ceil(686.2))
  assert.match(alt.toBe.notes[0], /on-premise/)
  assert.match(base.toBe.notes[0], /RISE/)
  const noInactive = assessEcc(data, { countInactiveInAsIs: false })
  assert.equal(noInactive.asIs.chargeableUsers, 1200)
  assert.equal(withDefaults({ bufferPct: 500 }).bufferPct, 100)
  // custom code map: treat CD as Limited
  const cd = assessEcc(data, { codeMap: { CD: 'LIMITED' } })
  assert.equal(cd.asIs.byType.find(b => b.type === 'EMPLOYEE')?.namedUsers ?? 0, 0)
  assert.equal(cd.asIs.codes.find(c => c.code === 'CD')!.source, 'custom')
})

test('commercial view: on-premise credit arithmetic and RISE subscription', () => {
  const prices = { currency: 'EUR', eccUserPrice: { DEVELOPER: 5000, PROFESSIONAL: 3000, LIMITED: 1500, EMPLOYEE: 150 }, eccMaintenancePct: 22, s4FuePrice: 3500, s4MaintenancePct: 22, conversionCreditPct: 70, riseFuePerYear: 1800, daUnitPerYear: 0.5 }
  const on = assessEcc(data, { target: 'S4HANA_ONPREM', prices })
  const eccValue = 60 * 5000 + 820 * 3000 + 300 * 1500 + 600 * 150 // entitlements present → licensed quantities
  assert.equal(on.commercial!.eccLicenceValue, eccValue)
  assert.equal(on.commercial!.eccAnnualMaintenance, eccValue * 0.22)
  assert.equal(on.commercial!.targetLicenceValue, 609 * 3500)
  assert.equal(on.commercial!.conversionCredit, eccValue * 0.7)
  assert.equal(on.commercial!.oneOffNet, Math.max(0, 609 * 3500 - eccValue * 0.7))
  const rise = assessEcc(data, { target: 'RISE', prices })
  assert.ok(Math.abs(rise.commercial!.targetAnnualCost - (609 * 1800 + 15146.2 * 0.5)) < 0.01)
  assert.equal(rise.commercial!.oneOffNet, null)
  assert.equal(assessEcc(data).commercial, null, 'no prices → no cost view')
})

test('landscape without USR06 or entitlements still assesses (all unclassified → Professional)', () => {
  const bare: EccData = { ...data, accounts: data.accounts.map(a => ({ ...a, licType: '' })), entitlements: [] }
  const a = assessEcc(bare)
  assert.equal(a.asIs.usr06Coverage, 0)
  assert.equal(a.asIs.licensedTotal, null)
  assert.equal(a.asIs.unclassifiedUsers, 1200)
  assert.ok(a.asIs.byType.every(b => b.licensed === null && b.shelfware === null))
  assert.ok(a.findings.some(f => f.id === 'E-UNCLASS'))
  assert.equal(a.toBe.entitlementFue, null)
})

test('upload path: demo extract pack (per-SID USR06 files + ECC_LICENSES.csv) gives the same ECC data', () => {
  const files: Record<string, Uint8Array> = {}
  for (const [t, rows] of Object.entries(demo.tables)) {
    if (!rows.length) continue
    if (['USR02', 'USR06', 'AGR_USERS', 'SUSG'].includes(t)) {
      const g = new Map<string, any[]>()
      for (const row of rows) { const { SID, ...rest } = row; (g.get(SID) ?? g.set(SID, []).get(SID)!).push(rest) }
      for (const [s, rs] of g) files[`${s}__${t}.csv`] = strToU8(tableToCsv(rs))
    } else files[`${t}.csv`] = strToU8(tableToCsv(rows))
  }
  const zip = zipSync(files)
  assert.ok(Object.keys(unzipSync(zip)).includes('ECC_LICENSES.csv'))
  const parsed = parseUploads([{ name: 'pack.zip', data: zip }])
  assert.equal(parsed.tables.ECC_LICENSES?.length, 10)
  const up = ingestTables(parsed.tables as any, { extractionDate: DEMO_EXTRACTION_DATE, windowMonths: 12, weights: DEFAULT_WEIGHTS })
  const a = assessEcc(eccDataFromIngest(up, DEFAULT_WEIGHTS))
  assert.deepEqual(a.asIs.byType, base.asIs.byType)
  assert.deepEqual(a.toBe.scenarios.map(s => s.fue), base.toBe.scenarios.map(s => s.fue))
  // header-only detection of an entitlement file with another name
  const p2 = parseUploads([{ name: 'contract_entitlements.csv', data: strToU8('KIND,CODE,NAME,LICENSED_QTY\nUSER,CB,Professional,10\n') }])
  assert.equal(p2.tables.ECC_LICENSES?.length, 1)
})

test('ECC transition PDF renders for both targets', async () => {
  for (const target of ['RISE', 'S4HANA_ONPREM'] as const) {
    const a = assessEcc(data, { target, prices: { currency: 'EUR', eccUserPrice: { PROFESSIONAL: 3000 }, eccMaintenancePct: 22, s4FuePrice: 3500, s4MaintenancePct: 22, conversionCreditPct: 70, riseFuePerYear: 1800, daUnitPerYear: 0 } })
    const bytes = await renderEccPdf(PDFLib, a, { clientName: 'Demo Enterprise AG', generatedAt: '2026-12-13T10:00:00.000Z', includeUserAppendix: true })
    const doc = await PDFLib.PDFDocument.load(bytes)
    assert.ok(doc.getPageCount() >= 5, `pages ${doc.getPageCount()}`)
    assert.match(doc.getTitle() ?? '', target === 'RISE' ? /RISE with SAP/ : /S\/4HANA/)
  }
})
