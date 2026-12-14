# v1.7 — ECC → S/4HANA / RISE licence transition assessment (13 Dec 2026)

Built on v1.6. New menu option **ECC → S/4HANA / RISE**: an AS-IS of the customer's SAP ECC licences and a TO-BE FUE projection for S/4HANA on-premise or RISE with SAP. The FUE ruleset (RLS-SDG2024-2026.4), FUE and Digital Access engines and all v1.6 demo figures are unchanged.

## 1. What the feature does

**AS-IS (ECC)**
- Named-user licences per ECC type (Developer, Professional, Limited Professional, Employee, plus test / not counted / unclassified) from USR06 `LIC_TYPE`: licensed (optional `ECC_LICENSES` extract), valid named users, active, dormant, locked/expired, shelfware, over-use. Per-system account table.
- Classification check per user: the ECC type compared with the type the user's actual usage needs (right-sized FUE tier translated back through the conversion map): matches / above use / below use (ECC audit exposure) / dormant / unclassified.
- Indirect use: technical users (USR02 B/C/S) by origin, documents and billable Digital Access units from the existing DA engine.
- Engines and packages from `ECC_LICENSES` rows with `KIND=ENGINE` (licensed vs measured, S/4 target, status).

**TO-BE (S/4HANA on-premise or RISE with SAP)**
- Three scenarios: *Like-for-like* (ECC type → FUE category via an editable conversion map; default Developer→Developer, Professional→Advanced, Limited→Core, Employee→Self-Service), *Roles as-is* (assigned tier = the dashboard's Assigned FUE), *Right-sized* (dormant users removed, others at the trimmed/active tier).
- Recommended FUE = ceil(basis × (1 + buffer)), default basis right-sized, buffer 10 %. Usage floor and ECC entitlements in FUE shown for reference.
- ECC type → FUE category matrix, Digital Access in the target, engine transition list, delta per category.
- Optional commercial view with **user-entered** prices only (no SAP price list in the suite): ECC licence value and maintenance; S/4HANA on-premise licence value, conversion credit, net investment, maintenance; RISE subscription per FUE per year plus DA price per unit.
- Findings (E-OVERUSE, E-SHELF, E-UNDER, E-OVER, E-DORMANT, E-UNCLASS, E-CODES, E-TOBE, E-DA, E-ENGINES).
- Assessment report (PDF, cover, summary, AS-IS, TO-BE, commercial if priced, method and assumptions, optional user appendix) and user mapping (CSV).

**Assumptions (labelled as such in the UI, the PDF and the manual)**
- Default USR06 code table: `CA` Developer, `CB` Professional, `CC` Limited Professional, `CD` Employee, `11`/`91` test. Descriptive values ("Professional User" etc.) are also recognised. Codes vary by price list: editable in the UI (*Show mapping and code table*) and via the `codeMap` MCP argument.
- Users without a USR06 entry count as Professional by default (selectable).
- Assumptions are kept per browser in localStorage key `rise.ecc.params.v1`.

## 2. Design
- The server returns raw data only: `GET /api/ecc/{snapshotId}` (edge and Spring, identical JSON). The assessment is computed in `shared/ecc.ts`, used by the UI, the MCP server and the PDF renderer. No Java port of the assessment engine was needed; the edge and Java payloads for the demo produce identical assessments (verified).
- New table `ecc_user_accounts` keeps every USR02 account with its USR06 licence type and status (ACTIVE / LOCKED / EXPIRED / NOT_YET_VALID / REFERENCE_USER / TECHNICAL), so locked/expired accounts can be shown in the AS-IS even though the FUE engine excludes them.
- `ECC_LICENSES` entitlements are stored in the snapshot statistics (`stats.eccEntitlements`; counts in `stats.ecc`).

## 3. Files
New:
- `shared/ecc.ts` (assessment engine), `shared/eccPdf.ts` (PDF)
- `edge/src/routes/ecc.ts`, `backend/src/main/java/com/riseopt/api/EccController.java`
- `database/migration/V8__ecc_user_accounts.sql`, `edge/migrations/0005_ecc_user_accounts.sql`
- `frontend/src/pages/EccTransition.tsx`
- `tests/ecc.test.ts`, `tests/helpers/eccData.ts`
- `CHANGELOG_v1.7.md`

Changed:
- `shared/ingest.ts` (USR06 map, account collector, stats), `shared/parsers.ts` (`ECC_LICENSES` table + header signature), `shared/demo.ts` (deterministic demo USR06 codes and entitlements), `shared/reportPdf.ts` (exports `Writer`, `A4`, `M`)
- `edge/src/index.tsx`, `edge/src/openapi.ts`, `edge/src/repo/snapshotRepo.ts`, `edge/src/routes/snapshots.ts`
- `backend/.../engine/Ingestion.java`, `ExtractParsers.java`, `DemoLandscapeGenerator.java`, `persistence/SnapshotRepository.java`
- `frontend/src/App.tsx` (menu entry), `frontend/src/context.tsx` (route)
- `mcp/src/server.ts` (v1.7.0, tools `get_ecc_transition_assessment` and `generate_ecc_transition_report`, 22 tools), `mcp/package.json`, `mcp/README.md`, `mcp/test/mcp.test.ts`
- `scripts/gen-demo-spec.ts`, `scripts/gen-demo-pack.ts`; regenerated `demo-landscape-spec.json`, `demo-parity.json`, `database/seed/demo_enterprise_sap_extracts.zip` (now includes USR06 and ECC_LICENSES)
- Java tests: `EngineParityTest`, `FlywayPostgresMigrationTest` (8 migrations), `ApiIntegrationTest` (ECC endpoint)
- `README.md`, `docs/USER_MANUAL.md` + `.docx` + `.pdf` (v1.7 manual, Alphaxine template, new Section 7.6), `docs/img` (current screenshots)

Migrations: PostgreSQL **V8**, D1 **0005**. Next free: V9 / 0006.

## 4. Demo data
USR06 codes on the demo landscape are assigned deterministically from a hash of the user name (no random generator), after all other demo data is built, so every v1.6 figure stays the same (assigned 686.2, active 228.33, DA net 15,146.2). The demo `ECC_LICENSES` (CA 60, CB 820, CC 300, CD 600, six engines) is marked "Demo assumption".

Demo assessment with the defaults: 1,272 ECC named users vs 1,780 licensed; Professional 855 vs 820 licensed (35 over), 454 Employee licences unused; 51 users without a USR06 type; classification check 460 match / 455 above use / 139 below use / 146 dormant. TO-BE: like-for-like 902.3 FUE, roles as-is 686.2, right-sized 553.5, usage floor 228.3, **recommended 609 FUE** (−32.5 % vs like-for-like).

## 5. Tests
- `npm test`: **45/45** (36 existing + 9 new ECC tests: codes, demo determinism, AS-IS figures, TO-BE scenarios, parameters, commercial arithmetic, no-USR06 case, ZIP upload with ECC_LICENSES and header detection, PDF for both targets). Root and MCP `tsc` clean.
- `npm run test:mcp`: **7/7** (22-tool list, new ECC tools test).
- `mvn test`: **34/34** (32 + ECC parity + ECC API integration test; Flyway test expects 8 migrations).
- Frontend `tsc` and `vite build` clean.
- Edge: Wrangler local D1 with migrations 0001–0005, demo seeded, `/api/ecc/1` checked.
- Docker: PostgreSQL 16 + Spring Boot (Flyway V1–V8 applied, demo seeded) + nginx SPA, `/api/ecc/1` and the live MCP tools checked against it, Playwright screenshots of every tab in light and dark theme with 0 console errors. **Note:** in this test environment the images were built from the locally built jar and SPA (`mvn package`, `npm run build`) on the same base images, because the build stage needs registry/proxy access the sandbox does not have. The shipped `Dockerfile`s and `docker-compose.yml` are unchanged from v1.6.

## 6. Known limits
- USR06 codes, the conversion map and all prices are assumptions to be checked against the contract, LAW and the SAP offer. The suite is not SAP's measurement.
- Engines are taken from `ECC_LICENSES` as entered; the suite does not measure engine metrics itself.
- The ECC assessment is not part of the AI-written Client Report; it has its own rule-based PDF.
- Not deployed.
