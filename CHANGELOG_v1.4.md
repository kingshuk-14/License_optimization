# v1.4 — Digital Access double-counting fixes (10 Dec 2026)

## What changed

**1. BKPF reference key (AWKEY) is now resolved by document type.**
In v1.3 the engine cut AWKEY to 20 characters and compared it with plain document numbers. For goods movements (AWKEY = MBLNR + MJAHR) and logistics vendor invoices (AWKEY = BELNR + GJAHR) the 14-character key never equals the 10-character document number, so their FI postings were never recognised as follow-ons and were billed a second time (0.2× per line).
v1.4 reads AWTYP and splits AWKEY into its parts:

| AWTYP | AWKEY layout | Matches |
|---|---|---|
| VBRK | VBELN | SD billing document |
| MKPF | MBLNR + MJAHR | goods movement (MKPF) |
| RMRP | BELNR + GJAHR | vendor invoice (RBKP) |
| BKPF / BKPFF | BELNR + BUKRS + GJAHR | FI-native document (self reference, stays billable) |

If AWTYP is missing from the extract, the layout is inferred from the length of AWKEY. Leading zeros are ignored on both sides.

**2. Duplicate check across VBAK, EKKO, BKPF and CDHDR.**
A document that appears both in its primary table and as a CDHDR change-document insert (CHANGE_IND = I) is now counted once. The primary-table row is kept, and its audit trail says "also extracted from CDHDR". The same rule removes a BKPF row exported twice. The new statistic `daStats.duplicates` shows how many records were dropped.
Merged CDHDR object classes are VERKBELEG (sales orders), EINKBELEG (purchase orders) and BELEG (FI documents, OBJECTID = MANDT + BUKRS + BELNR + GJAHR). Other classes are left as they were.

**3. FI documents are identified by company code, fiscal year and number.**
The same BELNR in two company codes or two fiscal years is now two documents. Follow-on matching also never crosses SIDs.

**4. Self-Service FUE weight is exactly 1/30.**
The weight was 0.0333 before. It is now 1/30 in the TypeScript and Java engines, in the API defaults, and in the UI label. New database migrations:
- PostgreSQL `V5__self_service_weight_exact.sql` widens the FUE weight columns from NUMERIC(8,4) to NUMERIC(20,16), so 1/30 is no longer rounded to 0.0333 when stored. It also replaces the stored 0.0333 values.
- D1 `0002_self_service_weight_exact.sql` replaces the stored 0.0333 values.
On the demo landscape, assigned FUE goes from 1,080.364 to 1,080.367 and active FUE from 347.78 to 347.80.

## Files
- New: `shared/dakeys.ts`, `backend/.../engine/DaKeys.java`, `database/migration/V5__self_service_weight_exact.sql`, `edge/migrations/0002_self_service_weight_exact.sql`, `tests/digital-access.test.ts`, `backend/.../engine/DigitalAccessDedupTest.java`
- Changed: `shared/da.ts`, `shared/ingest.ts`, `shared/types.ts`, `DigitalAccessEngine.java`, `Ingestion.java`, `Model.java`, `IngestionService.java`, `SnapshotController.java`, `edge/src/routes/snapshots.ts`, `frontend/src/pages/Ruleset.tsx`, `package.json` (`npm test`), parity golden files, `ApiIntegrationTest.java` (new FUE golden values), `FlywayPostgresMigrationTest.java` (5 migrations), README, USER_MANUAL.md

## Tests
- `npm test`: 18 TypeScript tests, all pass
- `mvn test`: 26 JUnit tests (17 existing + 9 new), all pass, including TypeScript↔Java parity and Flyway on embedded PostgreSQL 16
- `tsc`: clean
- Demo landscape Digital Access numbers are unchanged (15,279.2 net units, 0 duplicates). The demo data has no CDHDR inserts and no MKPF/RBKP AWKEYs, so the new rules are covered only by the new tests.

## Known limits
- If the extract has no GJAHR or MJAHR column, the fiscal year is taken from the calendar year of the entry date. This can be wrong for non-calendar fiscal years, so include GJAHR, MJAHR and AWTYP in the BKPF, MKPF and RBKP extracts.
- The AWKEY and CDHDR OBJECTID layouts are the standard SAP layouts. They have not been checked against a live system.
- `docs/RISE_License_Suite_User_Manual.docx` and `.pdf` still show 0.0333. Only `USER_MANUAL.md` was updated.
