# v1.6 — remaining rule changes (ruleset RLS-SDG2024-2026.4) and SAP Fiori Horizon UI

Built on v1.5. Merged from two change sets; full details below.

## Tests on the merged tree
- npm test: 36/36 pass; tsc clean; frontend tsc + build clean.
- mvn test: 32/32 pass on the rules tree (backend unchanged by the UI change, not re-run after merge).

---
# v1.6 rules2 — FUE ruleset RLS-SDG2024-2026.4 (10 Dec 2026)

Ruleset-only change on top of v1.5, done the same way as v1.4-rulefix. Engine code, the API, Digital Access and the UI are unchanged. Nothing under `frontend/` was edited.

Reference: SAP S/4HANA Cloud Private Edition, tailored option, Service Description Guide v11 2024, section 5 capability lists.

## 1. Re-tiered catalog entries (`shared/catalog.ts` and `Catalog.java`, kept identical)

| Entry | Check | Old | New | Reason |
|---|---|---|---|---|
| LT01, LT10 | L_TCODE TCD=LT01/LT10 | ADVANCED | SELF_SERVICE | "Warehouse Management" is a Self-Service capability |
| LT03, LT12 | L_TCODE TCD=LT03/LT12 | CORE | SELF_SERVICE | same |
| CO01, CO02 | C_AFKO_AWK ACTVT=01/02 | ADVANCED | SELF_SERVICE | "Production Control" is Self-Service |
| MM01, MM02 | M_MATE_STA ACTVT=01/02 | ADVANCED | CORE | "Master Data Maintenance" is a Core capability |
| SE37 | S_DEVELOP ACTVT=16 | DEVELOPER | ADVANCED | Executing or testing a function module is not ABAP add-on development. Developer Access covers people who use the development tools to build add-ons. |

The delete rule from rulefix is unchanged: tier(06) = max(CORE, highest tier of any non-display entry on the object). So C_AFKO_AWK 06 and M_MATE_STA 06 become CORE, and S_DEVELOP 06 stays DEVELOPER because SE38/SE80/SE11 check S_DEVELOP 02 as DEVELOPER. S_DEVELOP 01 (explicit rule) and S_DEVELOP 02 stay DEVELOPER.

The following were left unchanged on purpose and still wait for the contract review: PT60, HR (PA30, PA40, payroll, HCMFAB services), SU01, STMS and RSA1.

`RULESET_VERSION` is now `RLS-SDG2024-2026.4` in TS and Java.

## 2. Every rule whose tier changed (object|field|value: old → new)

```
C_AFKO_AWK|ACTVT|01 ADVANCED→SELF_SERVICE     S_TCODE|TCD|CO01 ADVANCED→SELF_SERVICE
C_AFKO_AWK|ACTVT|02 ADVANCED→SELF_SERVICE     S_TCODE|TCD|CO02 ADVANCED→SELF_SERVICE
C_AFKO_AWK|ACTVT|06 ADVANCED→CORE             S_TCODE|TCD|LT01 ADVANCED→SELF_SERVICE
L_TCODE|TCD|LT01 ADVANCED→SELF_SERVICE        S_TCODE|TCD|LT03 CORE→SELF_SERVICE
L_TCODE|TCD|LT03 CORE→SELF_SERVICE            S_TCODE|TCD|LT10 ADVANCED→SELF_SERVICE
L_TCODE|TCD|LT10 ADVANCED→SELF_SERVICE        S_TCODE|TCD|LT12 CORE→SELF_SERVICE
L_TCODE|TCD|LT12 CORE→SELF_SERVICE            S_TCODE|TCD|MM01 ADVANCED→CORE
M_MATE_STA|ACTVT|01 ADVANCED→CORE             S_TCODE|TCD|MM02 ADVANCED→CORE
M_MATE_STA|ACTVT|02 ADVANCED→CORE             S_TCODE|TCD|SE37 DEVELOPER→ADVANCED
M_MATE_STA|ACTVT|06 ADVANCED→CORE             S_DEVELOP|ACTVT|16 DEVELOPER→ADVANCED
```

20 rules changed. No rules were added or removed.

| Rules per tier | Developer | Advanced | Core | Self-Service | Total |
|---|---|---|---|---|---|
| RLS-SDG2024-2026.3 (v1.5) | 8 | 69 | 29 | 85 | 191 |
| RLS-SDG2024-2026.4 | 6 | 57 | 31 | 97 | 191 |

## 3. Migrations (no data deleted, applied migrations not edited)

- New: `database/migration/V7__seed_fue_ruleset_rls_sdg2024_4.sql` (PostgreSQL / Flyway) and `edge/migrations/0004_seed_fue_ruleset_rls_sdg2024_4.sql` (D1). They insert the 191 rows of `RLS-SDG2024-2026.4` next to the older versions, with `ON CONFLICT DO NOTHING` and exact weights (Self-Service = 1.0 / 30). V7 and 0004 were free.
- `V6__seed_fue_ruleset_rls_sdg2024.sql` and `0003_seed_fue_ruleset_rls_sdg2024.sql` are byte-identical to v1.5, so the Flyway checksums do not change. Snapshots classified with `RLS-SDG2024-2026.3` (or `SAM4U-STAR-2026.2`) keep loading their own rules. Re-ingest a landscape to apply 2026.4.
- `scripts/gen-ruleset-sql.ts` now writes V7, D1 0004 and `parity/ruleset-parity.json`. A header comment says that V6/0003 are frozen and that each ruleset change needs a new migration pair.
- D1 0001 to 0004 were applied to SQLite 3.53.1. Result: `RLS-SDG2024-2026.3` has 191 rows (85 SS) and `RLS-SDG2024-2026.4` has 191 rows (97 SS).

## 4. Client report caveats (`shared/report.ts`; the MCP `get_ruleset` tool uses the same function)

- `BUILT_IN_RULESET_VERSION` is now `RLS-SDG2024-2026.4`. The caveat text for the current ruleset says that LT*/CO01/CO02 are Self-Service, MM01/MM02 are Core and SE37 is Advanced. Its "await contract review" list now names only PT60, user and transport administration, and HR master data and payroll.
- New `PREVIOUS_RULESET_VERSION = 'RLS-SDG2024-2026.3'` with its own caveat. It says that warehouse, production order, material master and SE37 were classified above the SAP lists, that assigned FUE may be overstated, and that the analysis should be re-run. Without this, 2026.3 snapshots would have fallen through to the generic "unknown ruleset" caveat.
- The `SAM4U-STAR-2026.2` caveat is unchanged.
- No hard-coded ruleset version, 191 count or tier expectation was found in `mcp/` (its caveats come from `ruleCaveats()`). The narrative prompt (`gen-report-prompt.ts`) was regenerated and is unchanged.

## 5. Effect on the demo landscape (DEFAULT weights, 12-month window)

| | v1.5 (2026.3) | 2026.4 |
|---|---|---|
| Assigned FUE | 930.867 | 686.2 |
| Active FUE | 276.633 | 228.333 |
| Assigned tier users (Dev / Adv / Core / SS) | 45 / 779 / 296 / 80 | 42 / 522 / 354 / 282 |
| Active tier users (Dev / Adv / Core / SS / none) | 22 / 179 / 147 / 727 / 125 | 24 / 130 / 122 / 778 / 146 |
| Dormant users | 125 | 146 |
| DA documents / net DA units | 33,718 / 15,202.2 | 33,649 / 15,146.2 |
| AI CONSERVATIVE (actions, FUE saved) | 5, 263.1 | 4, 106.3 |
| AI BALANCED (actions, FUE, DA saved) | 14, 335.967, 4,618.99 | 12, 170.067, 4,606.84 |
| AI AGGRESSIVE (actions, FUE, DA saved) | 28, 396.134, 7,847.28 | 22, 226.1, 7,845.5 |
| BALANCED, target 150 (actions, FUE) | 6, 184.1 | 11, 158.467 |

As in rulefix, the demo generator (`shared/demo.ts`, `DemoLandscapeGenerator.java`) uses the catalog tiers to decide which transactions "display" and "core" users run. This changes the random draws, so the users themselves differ (dormant count, DA documents, assignments), not only their classification. The generator code was not changed. Its outputs were regenerated with the repo scripts:
- `npx tsx scripts/gen-ruleset-sql.ts`: V7, D1 0004 and `parity/ruleset-parity.json`
- `npx tsx scripts/gen-demo-pack.ts`: `database/seed/demo_enterprise_sap_extracts.zip` and `parity/demo-parity.json`
- `npx tsx scripts/gen-sam4u-fixture.ts`: `database/seed/sam4u/*`, `parity/sam4u/*` and `sam4u-parity.json` (SUSG and SAM4U paths give the same FUE: 686.2 / 228.333)
- `gen-demo-spec.ts` and `gen-report-prompt.ts` produce unchanged output.

## 6. Files

Changed:
- `shared/catalog.ts`, `backend/src/main/java/com/riseopt/engine/Catalog.java` (tiers, version; the TS doc comment adds master data maintenance = Core and SE37 = Advanced)
- `shared/report.ts`
- `scripts/gen-ruleset-sql.ts`
- `README.md` (demo results, V6/V7 lines)
- Tests:
  - `tests/ruleset.test.ts`
  - `tests/report.test.ts`
  - `backend/.../engine/RulesetParityTest.java`
  - `backend/.../engine/FlywayPostgresMigrationTest.java` (7 migrations; 2026.3 still has 191 rows; V7 tiers equal the Java ruleset)
  - `backend/.../api/ApiIntegrationTest.java` (new golden values)
- Regenerated:
  - `ruleset-parity.json`, `demo-parity.json`, `sam4u-parity.json`
  - `parity/sam4u/*.txt`, `database/seed/sam4u/*.txt`
  - `database/seed/demo_enterprise_sap_extracts.zip` (binary, not in the patch)

New: `database/migration/V7__seed_fue_ruleset_rls_sdg2024_4.sql`, `edge/migrations/0004_seed_fue_ruleset_rls_sdg2024_4.sql`, this file.

New test assertions (TS and Java):
- LT01/LT10/LT03/LT12 (S_TCODE and L_TCODE) are SELF_SERVICE.
- CO01 and C_AFKO_AWK 01/02 are SELF_SERVICE, and C_AFKO_AWK 06 is CORE.
- MM01 and M_MATE_STA 01/02/06 are CORE.
- SE37 and S_DEVELOP 16 are ADVANCED. S_DEVELOP 01/02/06 are DEVELOPER.
- PT60 is CORE, and PA30/SU01/STMS/RSA1 are ADVANCED (TS only).
- V7/0004 match the ruleset, and V6/0003 stay frozen on 2026.3 with 191 rows.
- The report caveat for 2026.3 exists.

## 7. Tests (all pass)

- `npm test`: tests 36, pass 36, fail 0 (34 + 2 new: the 2026.4 re-tiering test and the frozen V6/0003 test).
- `npm run test:mcp`: tests 6, pass 6, fail 0.
- `tsc -p tsconfig.json` (root) and `mcp` `tsc -p tsconfig.json`: clean. The frontend was not type-checked or built here because it is out of scope and being redesigned in parallel. It imports `shared/report.ts`, whose exports were only added to.
- `mvn test` (JDK 21, embedded PostgreSQL 16): 32 tests, 0 failures, 0 errors, 0 skipped (31 + 1 new in RulesetParityTest).

## 8. Frontend / merge notes

- `frontend/src/pages/Ruleset.tsx` shows the version from `/api/ruleset` (`data.version`) and a generic "aligned to the SAP S/4HANA Cloud PE Service Description Guide (v11 2024)" label. **No frontend label needs updating.** No frontend file hard-codes `2026.3`, 191, or demo figures.
- `rules2.patch` is a text `diff -ruN`, so it does not carry `database/seed/demo_enterprise_sap_extracts.zip`. After you apply it, run `npx tsx scripts/gen-demo-pack.ts` (deterministic apart from zip timestamps), or copy the file from `/tmp/rules2/src/database/seed/`.

## 9. Known limits

- The ruleset is still homemade (SDG v11 capability lists), not SAP's STAR list / Note 3113382.
- `docs/*` and the stale line 114 of `README.md` (v1.3 PostgreSQL golden values) were not updated. `README.md` still describes V2 as the "189-rule SAM4U/STAR ruleset", which remains true.
- No edge (wrangler) or docker compose run was done; the D1 migrations were applied to plain SQLite only.

---
# RISE License Suite — v1.6 UI refresh (SAP Fiori / Horizon look)

Presentation-only change. No API calls, data shapes or calculations were changed.
Scope: `frontend/` (+ `frontend/package.json` / `frontend/package-lock.json`), and the
UI-describing lines of `README.md` and `docs/USER_MANUAL.md`. Root package.json/lockfile unchanged.

## Approach
- **UI5 Web Components for React 2.29.0** (`@ui5/webcomponents-react`, `@ui5/webcomponents`,
  `@ui5/webcomponents-fiori`, `@ui5/webcomponents-icons`, `@ui5/webcomponents-base`, all `~2.29.0`)
  with theme **sap_horizon** and a **sap_horizon_dark** toggle (ShellBar button and user menu;
  stored in `localStorage["rise.theme"]`).
- **`@sap-theming/theming-base-content ~11.36.4`**: the "72" fonts are bundled locally (no CDN).
- Only theme assets are registered (no i18n bundles). Vite `manualChunks` splits `ui5` and `charts`
  chunks (no >1500 kB warning). Theme parameter bundles load lazily.
- Tailwind's palette is remapped onto SAP theming CSS variables (`--sap*`), so existing utility
  classes follow light/dark Horizon automatically. Recharts use `--sapChart_*` colours.
- `lucide-react` removed; `src/fiori/icons.tsx` maps the previously used icon names to UI5 icons.

## Shell and layout
- `NavigationLayout` + `ShellBar` ("RISE License Suite", own logo, snapshot selector, avatar →
  `UserMenu` with account, theme toggle and sign out) + `SideNavigation` for all routes, including
  **Client Reports**. Side navigation collapses to icons below 1280 px; usable at 1024 px.
- Every page uses a `DynamicPage` (`src/fiori/Page.tsx`) with title, subtitle, header KPIs
  and one emphasized action per page at most.
- Visible keyboard focus (`sapContent_FocusColor`), focusable KPI tiles, heat-map rows and table
  rows (Enter opens the drill-down).

## Pages changed
- **Login**: ShellBar, card with primary "Enter Demo Enterprise workspace", UI5 inputs, same API calls.
- **Dashboard**: contract line + 8 KPI tiles in the page header (assigned FUE, active FUE, saving,
  DA units, …); charts and heat map in Horizon chart colours; SegmentedButton toggles.
- **Explorer**: UI5 Breadcrumbs in the title; entry points as toolbar buttons.
- **Drill-down drawer**: UI5 Bar header with Breadcrumbs, "Full page" and close; Esc closes.
- **Simulation Studio**: live-impact KPIs in a pinned page header; modes as `TabContainer` tabs;
  the v1.5 report buttons kept (Client report / comparison report; the comparison report is the
  emphasized one); runbook buttons restyled.
- **Client Reports** (v1.5): one primary "Generate report" with BusyIndicator step text; AI config
  and warnings shown as MessageStrips; PDF preview/download unchanged.
- **Snapshots**: demo-landscape card, keyboard-accessible drop zone, status badges, result MessageStrip.
- **Ruleset**: KPI header; the ruleset caveat (not SAP's STAR / Note 3113382 classification) is
  an Information MessageStrip.
- Shared components: `ObjectStatus` badges for tiers (Developer, Advanced, Core, Self-Service),
  cohorts, origin and exclusions; `BusyIndicator` for spinners; `MessageStrip` for errors;
  `IllustratedMessage` for empty states; DataTable keeps TanStack sorting/filtering/paging/export
  with UI5 search, filter toggle, pagination and Horizon table styling (`aria-sort`).

## Docs
- README: frontend stack line, live-impact header line, new "SAP Fiori look (v1.6)" bullet.
- USER_MANUAL.md: "Screen layout (v1.6)" paragraph in §7; §7.3 and §7.4 wording for the new
  header/tabs and the "Generate report" button.

## Verification
- `frontend`: `npx tsc --noEmit` passes; `npm run build` passes (`✓ built in 7.57s`; index 247 kB,
  charts 458 kB, ui5 1,474 kB).
- Root `npm test`: `# tests 34  # pass 34  # fail 0`.
- Ran before/after builds with `wrangler pages dev` + local D1 and drove them with Playwright
  (system Chrome) at 1440x900: no console or page errors. Checked: demo login, all routes,
  drill-down drawer and row click, Studio AI run and scenario comparison, Client report PDF
  download from Studio, Reports "Generate report" with PDF preview, dark theme, 1024 px width,
  keyboard focus.

## Screenshots (1440x900, `before-*.png` / `after-*.png`)
login, dashboard, drilldrawer, drilldrawer-user, explorer, studio, studio-ai, studio-ai-result,
studio-compare, studio-compare-result, reports, snapshots, ruleset.

## Known gaps
- Data tables remain TanStack/native tables with Horizon styling (not UI5 `AnalyticalTable`), to keep
  the existing server paging, sorting and CSV/Excel export behaviour unchanged.
- A few native selects, inputs and checkboxes remain inside pages (styled with Horizon field variables).
- The drill-down drawer is a custom overlay, not a UI5 `Dialog`/`FlexibleColumnLayout`.
- `docs/img` screenshots and the .docx/.pdf manuals were not regenerated.
- The ShellBar secondary title is hidden below ~1300 px; Dashboard KPI labels wrap to two lines at
  1440 px with the navigation expanded.
- Built `dist/assets` grows to about 5.6 MB (fonts and theme bundles, loaded lazily).
- The Self-Service weight is shown as "1/30" in the Dashboard header (display only).
