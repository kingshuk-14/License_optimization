// Regression tests for the v1.4 Digital Access fixes (run: npm test)
//  - BKPF AWTYP/AWKEY resolution (goods movements, vendor invoices, billing docs)
//  - duplicate check across VBAK / EKKO / BKPF and CDHDR change-document inserts
//  - FI documents identified by company code + number + fiscal year
//  - exact 1/30 Self-Service FUE weight
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ingestTables } from '../shared/ingest'
import { scoreDigitalAccess, RawDaDoc } from '../shared/da'
import { awkeyRefs, cdhdrKey, fiKey, mkpfKey, rbkpKey, sdKey } from '../shared/dakeys'
import { DEFAULT_WEIGHTS, InterfaceUser } from '../shared/types'

const SID = 'PRD'
const IFACE = 'SFDC_RFC'
const base = () => ({
  USR02: [{ SID, BNAME: IFACE, USTYP: 'B', UFLAG: '0' }],
  INTERFACE_REGISTRY: [{ SID, BNAME: IFACE, PARTNER_SYSTEM: 'Salesforce', ORIGIN_CATEGORY: 'NON_SAP_3RD_PARTY' }]
} as Record<string, any[]>)
const run = (tables: Record<string, any[]>) => {
  const r = ingestTables({ ...base(), ...tables } as any, { extractionDate: '2026-11-30', windowMonths: 12, weights: DEFAULT_WEIGHTS })
  return { docs: r.daDocs, stats: r.stats.daStats as Record<string, number> }
}
const bkpf = (o: Record<string, string>) => ({ SID, BUKRS: '1000', GJAHR: '2026', CPUDT: '20260315', USNAM: IFACE, LINE_ITEMS: '2', ...o })
const fi = (docs: any[], belnr: string) => docs.filter(d => d.sourceTable === 'BKPF' && d.sapDocNumber === belnr)

// ---------------------------------------------------------------- AWKEY resolution
test('AWKEY layouts resolve to the originating document key', () => {
  assert.deepEqual(awkeyRefs(SID, 'MKPF', '49000001232026'), [mkpfKey(SID, '4900000123', '2026')])
  assert.deepEqual(awkeyRefs(SID, 'RMRP', '51056000012026'), [rbkpKey(SID, '5105600001', '2026')])
  assert.deepEqual(awkeyRefs(SID, 'VBRK', '0090000123'), [sdKey(SID, '90000123')])
  assert.deepEqual(awkeyRefs(SID, 'BKPF', '010000000110002026'), [fiKey(SID, '1000', '0100000001', '2026')])
  assert.deepEqual(awkeyRefs(SID, '', '49000001232026'), [mkpfKey(SID, '4900000123', '2026'), rbkpKey(SID, '4900000123', '2026')])
  assert.deepEqual(awkeyRefs(SID, 'VBRK', '   '), [])
})

test('FI posting of an interface goods movement (AWTYP MKPF) is suppressed as follow-on', () => {
  const { docs } = run({
    MKPF: [{ SID, MBLNR: '4900000123', MJAHR: '2026', CPUDT: '20260315', USNAM: IFACE, LINE_ITEMS: '3' }],
    BKPF: [bkpf({ BELNR: '5000000001', AWTYP: 'MKPF', AWKEY: '49000001232026' })]
  })
  assert.equal(fi(docs, '5000000001')[0].excludedReason, 'DOWNSTREAM_FOLLOW_ON')
  assert.equal(docs.find(d => d.sourceTable === 'MKPF')!.excludedReason, null)
})

test('FI posting of an interface vendor invoice (AWTYP RMRP) is suppressed as follow-on', () => {
  const { docs } = run({
    RBKP: [{ SID, BELNR: '5105600001', GJAHR: '2026', CPUDT: '20260315', USNAM: IFACE }],
    BKPF: [bkpf({ BELNR: '5100000001', AWTYP: 'RMRP', AWKEY: '51056000012026' })]
  })
  assert.equal(fi(docs, '5100000001')[0].excludedReason, 'DOWNSTREAM_FOLLOW_ON')
})

test('AWKEY without AWTYP (14 chars) still matches the goods movement', () => {
  const { docs } = run({
    MKPF: [{ SID, MBLNR: '4900000123', MJAHR: '2026', CPUDT: '20260315', USNAM: IFACE }],
    BKPF: [bkpf({ BELNR: '5000000002', AWKEY: '49000001232026' })]
  })
  assert.equal(fi(docs, '5000000002')[0].excludedReason, 'DOWNSTREAM_FOLLOW_ON')
})

test('AWKEY pointing to a goods movement of another year is not a follow-on', () => {
  const { docs } = run({
    MKPF: [{ SID, MBLNR: '4900000123', MJAHR: '2026', CPUDT: '20260315', USNAM: IFACE }],
    BKPF: [bkpf({ BELNR: '5000000003', AWTYP: 'MKPF', AWKEY: '49000001232025' })]
  })
  assert.equal(fi(docs, '5000000003')[0].excludedReason, null)
})

test('billing-document AWKEY with leading zeros matches VBRK without them', () => {
  const { docs } = run({
    VBRK: [{ SID, VBELN: '90000123', FKART: 'F2', ERDAT: '20260315', ERNAM: IFACE }],
    BKPF: [bkpf({ BELNR: '5000000004', AWTYP: 'VBRK', AWKEY: '0090000123' })]
  })
  assert.equal(fi(docs, '5000000004')[0].excludedReason, 'DOWNSTREAM_FOLLOW_ON')
})

test('FI-native document (AWTYP BKPF self reference) stays billable', () => {
  const { docs } = run({ BKPF: [bkpf({ BELNR: '0100000001', AWTYP: 'BKPF', AWKEY: '010000000110002026' })] })
  const d = fi(docs, '0100000001')[0]
  assert.equal(d.excludedReason, null)
  assert.equal(d.weightedUnits, 2 * 0.2)
})

test('follow-on matching never crosses SIDs', () => {
  const { docs } = run({
    MKPF: [{ SID: 'QAS', MBLNR: '4900000123', MJAHR: '2026', CPUDT: '20260315', USNAM: IFACE }],
    BKPF: [bkpf({ BELNR: '5000000005', AWTYP: 'MKPF', AWKEY: '49000001232026' })]
  })
  assert.equal(fi(docs, '5000000005')[0].excludedReason, null)
})

// ---------------------------------------------------------------- duplicates across VBAK / CDHDR
test('sales order in VBAK and as CDHDR insert is counted once', () => {
  const { docs, stats } = run({
    VBAK: [{ SID, VBELN: '0000012345', AUART: 'ZSF', ERDAT: '20260315', ERNAM: IFACE }],
    CDHDR: [{ SID, OBJECTCLAS: 'VERKBELEG', OBJECTID: '0000012345', USERNAME: IFACE, UDATE: '20260315', CHANGE_IND: 'I' }]
  })
  const creates = docs.filter(d => d.operation === 'CREATE')
  assert.equal(creates.length, 1)
  assert.equal(creates[0].sourceTable, 'VBAK')
  assert.equal(creates.reduce((s, d) => s + d.weightedUnits, 0), 1)
  assert.equal(stats.duplicates, 1)
  assert.match(creates[0].auditTrail, /also extracted from CDHDR/)
})

test('primary table wins even when the CDHDR insert comes first', () => {
  const iface: InterfaceUser = { id: 1, userName: IFACE, userType: 'B', sid: SID, partnerSystem: 'Salesforce', origin: 'NON_SAP_3RD_PARTY', hasSapPassport: false, passportTrafficPct: 0, isBillable: true }
  const mk = (src: string): RawDaDoc => ({ docType: 'SALES', sapDocNumber: '12345', sid: SID, createdDate: '2026-03-15', createdBy: IFACE, operation: 'CREATE', sourceTable: src, precedingDoc: null, rawUnitCount: 1, passport: false, docKey: sdKey(SID, '12345') })
  const r = scoreDigitalAccess([mk('CDHDR'), mk('VBAK')], [iface], '2025-11-30', '2026-11-30')
  assert.equal(r.docs.length, 1)
  assert.equal(r.docs[0].sourceTable, 'VBAK')
  assert.equal(r.stats.duplicates, 1)
})

test('CDHDR update records remain non-create and are not treated as duplicates', () => {
  const { docs, stats } = run({
    VBAK: [{ SID, VBELN: '12345', AUART: 'ZSF', ERDAT: '20260315', ERNAM: IFACE }],
    CDHDR: [{ SID, OBJECTCLAS: 'VERKBELEG', OBJECTID: '12345', USERNAME: IFACE, UDATE: '20260316', CHANGE_IND: 'U' }]
  })
  assert.equal(stats.duplicates, 0)
  assert.equal(docs.find(d => d.sourceTable === 'CDHDR')!.excludedReason, 'NON_CREATE_OPERATION')
})

test('purchase order in EKKO and as CDHDR EINKBELEG insert is counted once', () => {
  const { docs, stats } = run({
    EKKO: [{ SID, EBELN: '4500000001', AEDAT: '20260315', ERNAM: IFACE }],
    CDHDR: [{ SID, OBJECTCLAS: 'EINKBELEG', OBJECTID: '4500000001', USERNAME: IFACE, UDATE: '20260315', CHANGE_IND: 'I' }]
  })
  assert.equal(docs.filter(d => d.operation === 'CREATE').length, 1)
  assert.equal(stats.duplicates, 1)
})

// ---------------------------------------------------------------- FI identity = company code + number + year
test('same FI document number in two company codes counts twice', () => {
  const { docs } = run({ BKPF: [bkpf({ BELNR: '0100000001', BUKRS: '1000' }), bkpf({ BELNR: '0100000001', BUKRS: '2000' })] })
  assert.equal(fi(docs, '0100000001').length, 2)
  assert.ok(fi(docs, '0100000001').every(d => d.excludedReason === null))
})

test('same FI document number and company code in two fiscal years counts twice', () => {
  const { docs } = run({ BKPF: [bkpf({ BELNR: '0100000001', GJAHR: '2025', CPUDT: '20251215' }), bkpf({ BELNR: '0100000001', GJAHR: '2026' })] })
  assert.equal(fi(docs, '0100000001').length, 2)
})

test('same FI document extracted twice is counted once', () => {
  const { docs, stats } = run({ BKPF: [bkpf({ BELNR: '0100000001' }), bkpf({ BELNR: '100000001' })] })
  assert.equal(fi(docs, '0100000001').length + fi(docs, '100000001').length, 1)
  assert.equal(stats.duplicates, 1)
})

test('BKPF and CDHDR BELEG insert (MANDT+BUKRS+BELNR+GJAHR) are counted once', () => {
  assert.equal(cdhdrKey(SID, 'BELEG', '800' + '1000' + '0100000001' + '2026'), fiKey(SID, '1000', '0100000001', '2026'))
  const { docs, stats } = run({
    BKPF: [bkpf({ BELNR: '0100000001' })],
    CDHDR: [{ SID, OBJECTCLAS: 'BELEG', OBJECTID: '800100001000000012026', USERNAME: IFACE, UDATE: '20260315', CHANGE_IND: 'I' }]
  })
  assert.equal(docs.filter(d => d.operation === 'CREATE').length, 1)
  assert.equal(stats.duplicates, 1)
})

test('CDHDR BELEG insert of another company code is not merged', () => {
  const { stats } = run({
    BKPF: [bkpf({ BELNR: '0100000001' })],
    CDHDR: [{ SID, OBJECTCLAS: 'BELEG', OBJECTID: '800200001000000012026', USERNAME: IFACE, UDATE: '20260315', CHANGE_IND: 'I' }]
  })
  assert.equal(stats.duplicates, 0)
})

// ---------------------------------------------------------------- Self-Service weight
test('Self-Service FUE weight is exactly 1/30', () => {
  assert.equal(DEFAULT_WEIGHTS.SELF_SERVICE, 1 / 30)
  let sum = 0
  for (let i = 0; i < 30; i++) sum += DEFAULT_WEIGHTS.SELF_SERVICE
  assert.ok(Math.abs(sum - 1) < 1e-12)
  // 1,000 Self-Service users: 33.333… FUE, not 33.3
  assert.ok(Math.abs(1000 * DEFAULT_WEIGHTS.SELF_SERVICE - 33.3333333333) < 1e-9)
})
