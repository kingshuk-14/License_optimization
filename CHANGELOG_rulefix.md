# v1.4-rulefix — FUE classification ruleset aligned to the SAP SDG v11 2024 (10 Dec 2026)

This is a ruleset-only fix on top of v1.4. Engine code, the API, Digital Access and the UI are unchanged. The one exception is the descriptive label on the Ruleset page.

Reference: SAP S/4HANA Cloud Private Edition, tailored option, Service Description Guide v11 2024, section 5.
- **Self-Service** covers goods movement, physical inventory, warehouse management, delivery management, MRP, production control and execution, time sheet, self-service requisitioning and others. It also covers display and approval use for all capabilities.
- **Core** covers sales order management, billing, price management, production BOM and others.
- **Advanced** covers everything in neither list, such as finance postings, purchasing and cost center planning.

## 1. Re-tiered catalog entries (`shared/catalog.ts` and `Catalog.java`, kept identical)

| Entry | Check | Old | New |
|---|---|---|---|
| ME29N, ME54N | M_EINK_FRG FRGCO=01 | CORE | SELF_SERVICE |
| FAP_APPROVEBANKPAYMENTS_SRV | F_PAYRQ ACTVT=43 | CORE | SELF_SERVICE |
| HCMFAB_APPROVE_LEAVE_SRV | P_ORGIN AUTHC=M | CORE | SELF_SERVICE |
| MIGO, BAPI_GOODSMVT_CREATE | M_MSEG_BWA ACTVT=01 | CORE | SELF_SERVICE |
| MI04 | M_ISEG_WIB ACTVT=01 | CORE | SELF_SERVICE |
| LI11N | L_TCODE TCD=LI11N | CORE | SELF_SERVICE |
| VL01N, VL02N | V_LIKP_VST ACTVT=01/02 | CORE | SELF_SERVICE |
| CAT2 | P_TCODE TCD=CAT2 | CORE | SELF_SERVICE |
| CO11N | C_AFRU_AWK ACTVT=01 | CORE | SELF_SERVICE |
| MD01 | M_MTDI_ORG ACTVT=01 | ADVANCED | SELF_SERVICE |
| VA01, VA02, BAPI_SALESORDER_CREATEFROMDAT2 | V_VBAK_VKO ACTVT=01/02 | ADVANCED | CORE |
| (explicit rule) | S_RFC RFC_NAME=BAPI_SALESORDER_CREATEFROMDAT2 | ADVANCED | CORE |
| VF01 | V_VBRK_VKO ACTVT=01 | ADVANCED | CORE |
| VK11 | V_KONH_VKO ACTVT=01 | ADVANCED | CORE |
| CS01 | C_STUE_BER ACTVT=01 | ADVANCED | CORE |
| KP06 | K_CSKS_PLA ACTVT=02 | CORE | ADVANCED |
| **new** FB02 Change Accounting Document | F_BKPF_BUK ACTVT=02 | — | ADVANCED |

The following entries were **not changed**. Their tiers are guesses that wait for the contract review: LT01, LT10, LT03, LT12, CO01, CO02 (C_AFKO_AWK), MM01, MM02, SE37 / S_DEVELOP 16, PT60, SU01, STMS, RSA1, and HR PA30/PA40/payroll.

## 2. Delete activity (ACTVT 06)

The old generator took the tier of the *first* catalog entry with 01/02/16/43 on the object. As a result, S_RS_COMP 06 became SELF_SERVICE (from RSRT 16), and S_RS_ADMWB 06 became CORE while its ACTVT 23 rule was ADVANCED.

New rule, the same in TS and Java: **tier(06) = max(CORE, highest tier of any catalog entry that checks a non-display ACTVT (not 03 and not 06) on the same object)**.
- Delete is never SELF_SERVICE, even when every create or change entry on the object is now Self-Service. Examples: M_MSEG_BWA, V_LIKP_VST, M_ISEG_WIB, C_AFRU_AWK and M_MTDI_ORG all get CORE.
- Approvals (F_PAYRQ 43, now SELF_SERVICE) give F_PAYRQ 06 = CORE.
- An object that has only display or execute-type entries gets CORE. Example: S_RS_COMP 06 changes from SELF_SERVICE to CORE.
- Delete is never below a create, change or maintain rule. Examples: S_RS_ADMWB 06 changes from CORE to ADVANCED, and S_DEVELOP 06 stays DEVELOPER.
- Display (03) is still SELF_SERVICE.

## 3. Every rule whose tier changed (object|field|value: old → new)

```
C_AFRU_AWK|ACTVT|01 CORE→SELF_SERVICE        S_SERVICE|SRV_NAME|FAP_APPROVEBANKPAYMENTS_SRV CORE→SELF_SERVICE
C_STUE_BER|ACTVT|01 ADVANCED→CORE            S_SERVICE|SRV_NAME|HCMFAB_APPROVE_LEAVE_SRV CORE→SELF_SERVICE
C_STUE_BER|ACTVT|06 ADVANCED→CORE            S_TCODE|TCD|CAT2 CORE→SELF_SERVICE
F_PAYRQ|ACTVT|43 CORE→SELF_SERVICE           S_TCODE|TCD|CO11N CORE→SELF_SERVICE
K_CSKS_PLA|ACTVT|02 CORE→ADVANCED            S_TCODE|TCD|CS01 ADVANCED→CORE
K_CSKS_PLA|ACTVT|06 CORE→ADVANCED            S_TCODE|TCD|KP06 CORE→ADVANCED
L_TCODE|TCD|LI11N CORE→SELF_SERVICE          S_TCODE|TCD|LI11N CORE→SELF_SERVICE
M_EINK_FRG|FRGCO|01 CORE→SELF_SERVICE        S_TCODE|TCD|MD01 ADVANCED→SELF_SERVICE
M_ISEG_WIB|ACTVT|01 CORE→SELF_SERVICE        S_TCODE|TCD|ME29N CORE→SELF_SERVICE
M_MSEG_BWA|ACTVT|01 CORE→SELF_SERVICE        S_TCODE|TCD|ME54N CORE→SELF_SERVICE
M_MTDI_ORG|ACTVT|01 ADVANCED→SELF_SERVICE    S_TCODE|TCD|MI04 CORE→SELF_SERVICE
M_MTDI_ORG|ACTVT|06 ADVANCED→CORE            S_TCODE|TCD|MIGO CORE→SELF_SERVICE
P_ORGIN|AUTHC|M CORE→SELF_SERVICE            S_TCODE|TCD|VA01 ADVANCED→CORE
P_TCODE|TCD|CAT2 CORE→SELF_SERVICE           S_TCODE|TCD|VA02 ADVANCED→CORE
S_RFC|RFC_NAME|BAPI_SALESORDER_CREATEFROMDAT2 ADVANCED→CORE   S_TCODE|TCD|VF01 ADVANCED→CORE
S_RS_ADMWB|ACTVT|06 CORE→ADVANCED            S_TCODE|TCD|VK11 ADVANCED→CORE
S_RS_COMP|ACTVT|06 SELF_SERVICE→CORE         S_TCODE|TCD|VL01N CORE→SELF_SERVICE
V_KONH_VKO|ACTVT|01 ADVANCED→CORE            S_TCODE|TCD|VL02N CORE→SELF_SERVICE
V_KONH_VKO|ACTVT|06 ADVANCED→CORE            V_LIKP_VST|ACTVT|01 CORE→SELF_SERVICE
V_VBAK_VKO|ACTVT|01 ADVANCED→CORE            V_LIKP_VST|ACTVT|02 CORE→SELF_SERVICE
V_VBAK_VKO|ACTVT|02 ADVANCED→CORE            V_VBRK_VKO|ACTVT|01 ADVANCED→CORE
V_VBAK_VKO|ACTVT|06 ADVANCED→CORE            V_VBRK_VKO|ACTVT|06 ADVANCED→CORE
added: F_BKPF_BUK|ACTVT|02 ADVANCED, S_TCODE|TCD|FB02 ADVANCED
```

Rule count per tier:

| | Developer | Advanced | Core | Self-Service | Total |
|---|---|---|---|---|---|
| before (SAM4U-STAR-2026.2) | 8 | 81 | 37 | 63 | 189 |
| after (RLS-SDG2024-2026.3) | 8 | 69 | 29 | 85 | 191 |

## 4. Version rename: `SAM4U-STAR-2026.2` → `RLS-SDG2024-2026.3`

The old name suggested SAP's STAR list. This ruleset is homemade: it is aligned to the SDG v11 2024 capability lists and is **not** SAP's STAR list or the SAP Note 3113382 classification. This is stated in code comments in `catalog.ts` and `Catalog.java`, in the seed migration header and on the Ruleset page.

Migration approach (no data is deleted):
- `fue_classification_ruleset` is keyed by `ruleset_version`, and every snapshot stores the version it was classified with (`sap_snapshots.ruleset_version`). Snapshot models are rebuilt with `loadRules(snapshot.ruleset_version)` in both stacks. New ingestions, `/api/ruleset` and `ensureRuleset()` use the current `RULESET_VERSION`.
- So the least disruptive correct option is to **insert the new version's rows next to the old ones**:
  - PostgreSQL: new `database/migration/V6__seed_fue_ruleset_rls_sdg2024.sql`
  - D1: new `edge/migrations/0003_seed_fue_ruleset_rls_sdg2024.sql`
  - Both use `ON CONFLICT DO NOTHING` and exact weights (Self-Service = 1.0/30).
- Existing snapshots keep loading the `SAM4U-STAR-2026.2` rows (V2), so their results do not change. Snapshots created after the upgrade use the new rules. Re-ingest an old landscape if you want it re-classified.
- `V2__seed_fue_ruleset.sql` is an applied Flyway migration and was **not** edited, so its checksum is unchanged.
- `scripts/gen-ruleset-sql.ts` now generates V6, D1 0003 and the TS↔Java ruleset golden `backend/src/test/resources/parity/ruleset-parity.json`. Even without the migration, `ensureRuleset()` in both stacks would have seeded the new version lazily. The migrations make the seed explicit and consistent.

## 5. Effect on the demo landscape (DEFAULT weights, 12-month window)

| | before | after |
|---|---|---|
| Assigned FUE | 1,080.367 | 930.867 |
| Active FUE | 347.80 | 276.633 |
| Assigned tier users (Dev / Adv / Core / SS) | 43 / 971 / 103 / 83 | 45 / 779 / 296 / 80 |
| Active tier users (Dev / Adv / Core / SS / none) | 28 / 235 / 182 / 612 / 143 | 22 / 179 / 147 / 727 / 125 |
| Dormant users | 143 | 125 |
| DA documents / net DA units | 33,842 / 15,279.2 | 33,718 / 15,202.2 |
| AI plan CONSERVATIVE / BALANCED / AGGRESSIVE (actions, FUE saved) | 5, 253.367 / 15, 332.334 / 31, 430.2 | 5, 263.1 / 14, 335.967 / 28, 396.134 |

**Important:** the demo generator (`shared/demo.ts`, `DemoLandscapeGenerator.java`) uses the catalog tiers to decide which transactions "display" and "core" users run. This changes how many random draws are made, so the demo users after the first few differ: dormant count, DA documents and DA units move as well, not only the FUE classification. The generator code was not changed. Its outputs were regenerated with the repository's own scripts:
- `gen-demo-pack.ts`: `database/seed/demo_enterprise_sap_extracts.zip` and `parity/demo-parity.json`
- `gen-sam4u-fixture.ts`: the `database/seed/sam4u/*` and `parity/sam4u/*` exports, and `sam4u-parity.json`
- `gen-demo-spec.ts` produces unchanged output.

## Files
- Changed:
  - `shared/catalog.ts`
  - `backend/.../engine/Catalog.java`
  - `backend/.../engine/Rulesets.java`
  - `scripts/gen-ruleset-sql.ts`
  - `frontend/src/pages/Ruleset.tsx` (label only)
  - `backend/src/test/java/com/riseopt/api/ApiIntegrationTest.java` (new golden values)
  - `backend/src/test/java/com/riseopt/engine/FlywayPostgresMigrationTest.java` (6 migrations, counts per version, V6 tiers equal the Java ruleset)
  - regenerated fixtures: `demo-parity.json`, `sam4u-parity.json`, `parity/sam4u/*.txt`, `database/seed/sam4u/*.txt`, `database/seed/demo_enterprise_sap_extracts.zip`
- New:
  - `database/migration/V6__seed_fue_ruleset_rls_sdg2024.sql`
  - `edge/migrations/0003_seed_fue_ruleset_rls_sdg2024.sql`
  - `backend/src/test/resources/parity/ruleset-parity.json`
  - `tests/ruleset.test.ts`
  - `backend/src/test/java/com/riseopt/engine/RulesetParityTest.java`
  - this file

## Tests
- `npm test`: 24 tests (18 existing + 6 new), all pass.
- `tsc -p tsconfig.json`: clean. `frontend` `tsc --noEmit`: clean.
- `mvn test` (JDK 21, embedded PostgreSQL 16): 28 tests (26 existing + 2 new), 0 failures, 0 errors.
- D1 migrations 0001 to 0003 were applied to SQLite 3.53: 191 rows for `RLS-SDG2024-2026.3`.

## Known limits
- `README.md` (line 28) and `docs/*` still describe V2 as the "189-rule SAM4U/STAR ruleset". That is still true for V2, but they do not mention V6. Documentation is outside the scope of this fix.
- The V1 schema comment still says "versioned SAM4U / STAR ruleset". It was not edited because changing it would change the Flyway checksum.
- The tiers of the entries listed as unchanged in section 1 still need the contract review.
- `rulefix.patch` is a text `diff -ruN`, so it cannot carry the binary `database/seed/demo_enterprise_sap_extracts.zip`. After you apply the patch, take that file from the rulefix zip, or regenerate it with `npx tsx scripts/gen-demo-pack.ts`. The output is deterministic apart from zip timestamps.
