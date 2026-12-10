// Regression tests for the default FUE classification ruleset (run: npm test)
//  - re-tiering aligned to the SAP S/4HANA Cloud PE Service Description Guide v11 2024 (§5) capability lists
//  - RLS-SDG2024-2026.4: warehouse (LT*) and production orders (CO01/CO02) Self-Service, MM01/MM02 Core, SE37 Advanced
//  - delete (ACTVT 06) = max(CORE, highest non-display tier on the same object)
//  - TypeScript and Java build the same ruleset (golden parity/ruleset-parity.json, checked by RulesetParityTest.java)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildDefaultRuleset, ENTRY_CATALOG, RULESET_VERSION } from '../shared/catalog'
import { TIER_PRIORITY } from '../shared/types'

const rules = buildDefaultRuleset()
const tier = (obj: string, field: string, low: string) => rules.find(r => r.authObject === obj && r.authField === field && r.valLow === low && r.valHigh === '')?.tier

test('ruleset version is not presented as SAP STAR', () => {
  assert.equal(RULESET_VERSION, 'RLS-SDG2024-2026.4')
  assert.doesNotMatch(RULESET_VERSION, /STAR/)
})

test('SDG 2024 re-tiering ends at the intended tier', () => {
  assert.equal(tier('S_TCODE', 'TCD', 'ME29N'), 'SELF_SERVICE')
  assert.equal(tier('M_EINK_FRG', 'FRGCO', '01'), 'SELF_SERVICE')
  assert.equal(tier('M_MSEG_BWA', 'ACTVT', '01'), 'SELF_SERVICE')
  assert.equal(tier('M_MTDI_ORG', 'ACTVT', '01'), 'SELF_SERVICE')
  assert.equal(tier('F_PAYRQ', 'ACTVT', '43'), 'SELF_SERVICE')
  assert.equal(tier('P_ORGIN', 'AUTHC', 'M'), 'SELF_SERVICE')
  assert.equal(tier('V_VBAK_VKO', 'ACTVT', '01'), 'CORE')
  assert.equal(tier('V_VBAK_VKO', 'ACTVT', '02'), 'CORE')
  assert.equal(tier('S_RFC', 'RFC_NAME', 'BAPI_SALESORDER_CREATEFROMDAT2'), 'CORE')
  assert.equal(tier('V_VBRK_VKO', 'ACTVT', '01'), 'CORE')
  assert.equal(tier('V_KONH_VKO', 'ACTVT', '01'), 'CORE')
  assert.equal(tier('C_STUE_BER', 'ACTVT', '01'), 'CORE')
  assert.equal(tier('K_CSKS_PLA', 'ACTVT', '02'), 'ADVANCED')
  assert.equal(tier('F_BKPF_BUK', 'ACTVT', '02'), 'ADVANCED')
  assert.equal(tier('S_TCODE', 'TCD', 'FB02'), 'ADVANCED')
  // unchanged (pending contract review)
  assert.equal(tier('S_TCODE', 'TCD', 'PT60'), 'CORE')
  assert.equal(tier('S_TCODE', 'TCD', 'PA30'), 'ADVANCED')
  assert.equal(tier('S_TCODE', 'TCD', 'SU01'), 'ADVANCED')
  assert.equal(tier('S_TCODE', 'TCD', 'STMS'), 'ADVANCED')
  assert.equal(tier('S_TCODE', 'TCD', 'RSA1'), 'ADVANCED')
})

test('RLS-SDG2024-2026.4: warehouse, production control, material master and SE37 re-tiered', () => {
  // Warehouse Management is a Self-Service capability
  for (const t of ['LT01', 'LT10', 'LT03', 'LT12']) {
    assert.equal(tier('S_TCODE', 'TCD', t), 'SELF_SERVICE', t)
    assert.equal(tier('L_TCODE', 'TCD', t), 'SELF_SERVICE', t)
  }
  // Production Control is Self-Service; delete stays at the CORE floor
  assert.equal(tier('S_TCODE', 'TCD', 'CO01'), 'SELF_SERVICE')
  assert.equal(tier('S_TCODE', 'TCD', 'CO02'), 'SELF_SERVICE')
  assert.equal(tier('C_AFKO_AWK', 'ACTVT', '01'), 'SELF_SERVICE')
  assert.equal(tier('C_AFKO_AWK', 'ACTVT', '02'), 'SELF_SERVICE')
  assert.equal(tier('C_AFKO_AWK', 'ACTVT', '06'), 'CORE')
  // Master Data Maintenance is Core
  assert.equal(tier('S_TCODE', 'TCD', 'MM01'), 'CORE')
  assert.equal(tier('S_TCODE', 'TCD', 'MM02'), 'CORE')
  assert.equal(tier('M_MATE_STA', 'ACTVT', '01'), 'CORE')
  assert.equal(tier('M_MATE_STA', 'ACTVT', '02'), 'CORE')
  assert.equal(tier('M_MATE_STA', 'ACTVT', '06'), 'CORE')
  // executing / testing function modules is not add-on development
  assert.equal(tier('S_TCODE', 'TCD', 'SE37'), 'ADVANCED')
  assert.equal(tier('S_DEVELOP', 'ACTVT', '16'), 'ADVANCED')
  assert.equal(tier('S_DEVELOP', 'ACTVT', '01'), 'DEVELOPER')
  assert.equal(tier('S_DEVELOP', 'ACTVT', '02'), 'DEVELOPER')
  assert.equal(tier('S_DEVELOP', 'ACTVT', '06'), 'DEVELOPER')
})

test('delete (ACTVT 06) is never self-service and never below a non-display rule of the same object', () => {
  assert.notEqual(tier('S_RS_COMP', 'ACTVT', '06'), 'SELF_SERVICE')
  assert.equal(tier('S_RS_COMP', 'ACTVT', '06'), 'CORE')
  assert.equal(tier('S_RS_ADMWB', 'ACTVT', '06'), 'ADVANCED')
  assert.equal(tier('F_PAYRQ', 'ACTVT', '06'), 'CORE')
  assert.equal(tier('M_MSEG_BWA', 'ACTVT', '06'), 'CORE')
  assert.equal(tier('V_LIKP_VST', 'ACTVT', '06'), 'CORE')
  assert.equal(tier('S_DEVELOP', 'ACTVT', '06'), 'DEVELOPER')
  for (const d of rules.filter(r => r.authField === 'ACTVT' && r.valLow === '06')) {
    assert.ok(TIER_PRIORITY[d.tier] >= TIER_PRIORITY.CORE, `${d.authObject} 06 below CORE`)
    for (const o of rules.filter(r => r.authObject === d.authObject && r.authField === 'ACTVT' && r.valLow !== '03'))
      assert.ok(TIER_PRIORITY[d.tier] >= TIER_PRIORITY[o.tier], `${d.authObject} 06 (${d.tier}) below ${o.valLow} (${o.tier})`)
  }
})

test('every catalog check and start authorization keeps the tier of its highest entry', () => {
  for (const e of ENTRY_CATALOG) for (const c of e.checks)
    assert.ok(TIER_PRIORITY[tier(c.obj, c.field, c.val)!] >= TIER_PRIORITY[e.tier], `${e.id} ${c.obj}-${c.field}=${c.val}`)
})

test('TypeScript ruleset equals the TS↔Java parity golden (regenerate: npx tsx scripts/gen-ruleset-sql.ts)', () => {
  const golden = JSON.parse(readFileSync(new URL('../backend/src/test/resources/parity/ruleset-parity.json', import.meta.url), 'utf8'))
  assert.equal(golden.version, RULESET_VERSION)
  assert.deepEqual(golden.rules, rules.map(r => ({ authObject: r.authObject, authField: r.authField, valLow: r.valLow, valHigh: r.valHigh, tier: r.tier, description: r.description })))
})

test('V7 / D1 0004 seed migrations match the ruleset (regenerate: npx tsx scripts/gen-ruleset-sql.ts)', () => {
  for (const f of ['../database/migration/V7__seed_fue_ruleset_rls_sdg2024_4.sql', '../edge/migrations/0004_seed_fue_ruleset_rls_sdg2024_4.sql']) {
    const sql = readFileSync(new URL(f, import.meta.url), 'utf8')
    const rows = [...sql.matchAll(/^\s+\('([^']*)', '([^']*)', '([^']*)', '([^']*)', '([^']*)', '([A-Z_]+)'/gm)]
    assert.equal(rows.length, rules.length, f)
    for (const [i, m] of rows.entries()) {
      const r = rules[i]
      assert.deepEqual(m.slice(1, 7), [RULESET_VERSION, r.authObject, r.authField, r.valLow, r.valHigh, r.tier], f)
    }
  }
})

test('applied migrations V6 / D1 0003 stay frozen on RLS-SDG2024-2026.3 (Flyway checksum)', () => {
  for (const f of ['../database/migration/V6__seed_fue_ruleset_rls_sdg2024.sql', '../edge/migrations/0003_seed_fue_ruleset_rls_sdg2024.sql']) {
    const sql = readFileSync(new URL(f, import.meta.url), 'utf8')
    const rows = [...sql.matchAll(/^\s+\('([^']*)', '([^']*)', '([^']*)', '([^']*)', '([^']*)', '([A-Z_]+)'/gm)]
    assert.equal(rows.length, 191, f)
    assert.ok(rows.every(m => m[1] === 'RLS-SDG2024-2026.3'), f)
    assert.ok(rows.some(m => m[2] === 'S_TCODE' && m[4] === 'LT01' && m[6] === 'ADVANCED'), f)
  }
})
