---
title: "RISE & S/4HANA License Optimization Suite — User Manual"
subtitle: "Prerequisites, data loading (manual upload, API upload, MCP direct connection) and day-to-day use"
date: "Version 1.7 · December 2026"
---

# 1. About this manual

This manual explains how to prepare, load and analyse SAP landscape data in the RISE & S/4HANA License Optimization Suite. It covers:

- the prerequisites on the platform side and on the SAP side (Section 2),
- first login and contract setup (Section 3),
- the three ways to get SAP data into the suite (Sections 4–6),
- how to use the dashboard, drill-downs and Simulation Studio once data is loaded (Section 7),
- how to produce the client PDF report (Section 7.4) and connect Claude or SAP agents through MCP (Section 6.0),
- how FUE tiers are classified and how to read the FUE Ruleset page (Section 7.5),
- how to assess an ECC licence position (AS-IS) and project it to S/4HANA or RISE (TO-BE) on the **ECC → S/4HANA / RISE** page (Section 7.6),
- troubleshooting and checklists (Sections 8–10).

Screenshots in this edition were taken from version 1.6 (Sections 3–7.5) and version 1.7 (Section 7.6), running the Enterprise Demo Landscape (ruleset RLS-SDG2024-2026.4). Version 1.7 did not change the screens shown in Sections 3–7.5 apart from the new menu entry.

## 1.1 Which version of the suite this manual applies to

| Version | Status | Use it for |
|---|---|---|
| **Edge version** (Hono on Cloudflare + D1 + React) | **Working.** Everything in this manual applies. | Evaluation, pilots, demo landscapes, small and mid-size customer snapshots |
| **Enterprise version** (Spring Boot 3 / Java 21 + PostgreSQL 16) | **Working.** Same REST API and the same UI as the edge version; tested end to end on PostgreSQL 16. Docker Compose packaging was run end to end in v1.5. | Larger landscapes and on-premise/private-cloud installations. Everything in this manual applies unchanged. |

## 1.2 What changed since version 1.3

| Version | Change | Where in this manual |
|------|------------------------------|--------|
| 1.4 | **Digital Access double counting fixed.** BKPF `AWKEY` is resolved by `AWTYP` (billing, goods movement, vendor invoice, FI-native), so FI postings that follow a goods movement or a logistics invoice are recognised as follow-ons. Documents extracted twice (VBAK / EKKO / BKPF and a CDHDR insert) count once. FI documents are identified by SID + company code + number + fiscal year. | 4.2.4, 4.4 Step 8 |
| 1.4 | **Self-Service weight is exactly 1/30** (was 0.0333). | 2.2.5, 10 |
| 1.4 / 1.6 | **FUE ruleset aligned to the SAP RISE Service Description Guide (v11 2024).** Approvals, goods movements, inventory, delivery, warehouse, production execution, MRP and time sheets are Self-Service; sales orders, billing, pricing, BOM and material master maintenance are Core; executing function modules (SE37) is Advanced. Current version: **RLS-SDG2024-2026.4** (191 rules). | 7.5 |
| 1.5 | **Client Reports**: client-ready PDF with an AI-written narrative (Claude) or a rule-based fallback; report buttons in Simulation Studio. | 7.3, 7.4 |
| 1.5 | **Suite MCP server**: 20 tools for Claude or SAP-side agents (stdio or HTTP). | 6.0 |
| 1.7 | **ECC → S/4HANA / RISE** page: ECC named-user licence AS-IS (Professional, Limited, Employee, Developer from USR06), engines and indirect access, TO-BE in FUE for S/4HANA on-premise or RISE with three projection bases, classification check, delta and optional cost comparison, PDF assessment report and CSV user mapping. New optional extract `ECC_LICENSES`. Two new MCP tools (22 in total). | 4.2.1, 4.4 Step 9, 6.0, 7.6 |
| 1.6 | **SAP Fiori (Horizon) user interface** built with UI5 Web Components, with a light and a dark theme. Pages, functions and calculations are unchanged; only the look and the position of some buttons changed. | 3, 7 |

> **Results change with the ruleset.** On the demo landscape, assigned FUE falls from 930.9 (ruleset 2026.3, v1.5) to **686.2** (2026.4), and active FUE from 276.6 to **228.3**. Snapshots loaded before an upgrade keep the ruleset they were classified with. Load the extract again as a new snapshot to apply the current ruleset (Section 7.5).

## 1.3 How the three data-loading options compare

| Option | How data gets in | Status |
|---|---|---|
| **A. Manual upload** (Section 4) | Export SAP tables with SE16N / SE16H / ST03N, then drag and drop the files into the suite | ✅ Available |
| **B. Scripted API upload** (Section 5) | A script posts the same extract files to the upload API | ✅ Available |
| **C. MCP-enabled direct connection** (Section 6) | A connector inside your network reads SAP over RFC and hands the extract to the suite | ⚠️ **Not yet implemented.** Section 6 is the reference design and planned operating procedure. |

All three options end in the same ingestion pipeline. A snapshot loaded by any route is analysed identically.

> **Zero-footprint principle.** The suite never installs anything in SAP and never writes to SAP. Options A and B need only read access to tables. Option C, once built, will also be read-only.
>
> **Exception you may choose:** if your company already licenses the third-party **SAM4U extractor** add-on, its usage table `/SAM4U/BEXDUSE` can be uploaded directly (Section 4.4, Step 5, Method C). The add-on is installed by its vendor, not by this suite.

\newpage

# 2. Prerequisites

## 2.1 Platform prerequisites

**To use a hosted instance** you need only a modern browser (Chrome, Edge, Firefox or Safari, current version) and a user account (Section 3).

**To run the edge version on your own machine:**

| Component | Version | Notes |
|---|---|---|
| Node.js | 20 or newer | Includes npm |
| Disk | ~1 GB free | For `node_modules` and the local database |
| OS | Linux, macOS or Windows | |

Start-up commands, from the unzipped project folder:

```bash
npm install
cd frontend && npm install && cd ..
cp .dev.vars.example .dev.vars        # Windows: copy .dev.vars.example .dev.vars
npm run build
npx wrangler d1 migrations apply webapp-production --local
npx wrangler pages dev dist --d1=webapp-production --local --port 3000
```

Then open `http://localhost:3000`.

**For the enterprise version:** Docker with Docker Compose (`docker compose up -d` starts PostgreSQL 16, the Spring Boot backend and the web frontend; add `--profile mcp` for the MCP server, Section 6.0). To build and test from source you also need JDK 21 and Maven 3.9; `cd backend && mvn test` runs the engine and database tests.

## 2.2 SAP-side prerequisites

### 2.2.1 Systems in scope

List every **productive** SAP system whose named users count against your RISE contract (for example `PRD_ECC`, `PRD_BW`, `S4_PRD`). Development and test systems are optional; the demo landscape includes `S4_DEV` to show developer-tier detection.

Use a **short, unique system label (SID)** per system. You will put it in the file names (Section 4.3). The suite uses it to merge the same person across systems.

### 2.2.2 Extraction user and authorizations

Ask your SAP Basis / security team for a dialog or service user with **read-only** access to the tables in Section 4.2. Typical authorizations:

| Authorization object | Purpose | Example values |
|---|---|---|
| `S_TCODE` | Start the extraction transactions | `SE16N` or `SE16H`, `ST03N`, `SUSG`, `SUIM` |
| `S_TABU_NAM` (preferred) or `S_TABU_DIS` | Display access to the specific tables | `ACTVT 03`; the table names in Section 4.2 |
| `S_TOOLS_EX` | Read workload statistics of other users in ST03N | `AUTH = S_TOOLS_EX_A` |
| `S_RFC` | Only for Option C (MCP connector) | Read-only table function, see Section 6.4 |

> **Security: never export password hashes.** USR02 also holds password hash fields such as `BCODE`, `PASSCODE` and `PWDSALTEDHASH`. Select only the columns listed in Section 4.2. The suite does not need them and does not store them.

### 2.2.3 Usage-history prerequisite (12 months)

The suite compares each user's **assigned ceiling** (what their roles allow) with their **active usage footprint** (what they actually ran in the last 12 months). That needs **per-user** usage history for at least 12 months.

> **Which SAP source provides per-user usage.** The per-user footprint comes from the **workload statistics (ST03N)**. These store monthly aggregates per user × transaction / report / RFC / HTTP service.
> **SUSG / SCMON (Usage Data) does not record which user ran something.** It aggregates usage per code object (program, function, class). It is still useful to show that custom transactions were used at all, but it cannot drive the per-user FUE footprint. STAD keeps only single records for a short time (typically 48 hours), so it cannot cover 12 months either.

Before the first extraction, check with Basis:

- **ST03N monthly aggregates are retained for at least 12 months** in every productive system. Default retention is usually shorter. Path in ST03N (expert mode): *Collector & Perf. Database → Performance Database → Workload Collector Database → Reorganization → Control Data*, then set the retention of monthly aggregates (per task type) to 13 months or more.
- The workload collector job (`SAP_COLLECTOR_PERFMON` / `SWNC_TCOLL_STARTER`) runs hourly without errors.
- **SUSG** is installed and active (SAP Notes in Section 2.3.2), if you also want object-level evidence for custom code.
- If less than 12 months of history exists, set the **usage window** at upload (1–24 months) to the history you actually have, and start collecting now. Treat results with care: users whose activity is seasonal (for example year-end closing) can look dormant on a short window.

### 2.2.4 Digital Access prerequisites

- Know which **technical users** (user types B, C, S) belong to which **partner system** (Salesforce, Shopify, MES, EDI provider, Ariba and so on). You will describe them in the optional `INTERFACE_REGISTRY` file (Section 4.2.4).
- Only documents **created by technical users** are scored for Digital Access. Documents created by human dialog users are covered by named-user FUE licensing. **Filter the document tables by technical users** (`ERNAM` / `USNAM` in your list of B/C/S users) to keep extracts small.
- If licensed SAP cloud applications (Ariba, SuccessFactors, Concur and similar) send **SAP Passport** headers, prepare the `SAP_PASSPORT` evidence file so those documents can be exempted.

### 2.2.5 Contract information

Have this to hand from your RISE contract:

- contracted FUE, and the planned split by tier if known (Developer / Advanced / Core / Self-Service),
- contracted Digital Access documents,
- contract start and end dates,
- FUE weights, if they differ from the defaults (Developer 2.0, Advanced 1.0, Core 0.2, Self-Service 1/30 (0.0333…)).

### 2.2.6 Data protection

Extracts contain personal data: user IDs, names, e-mail addresses and departments. Before you export:

- confirm the legal basis with your data-protection officer, and agree retention for the uploaded snapshots;
- **pseudonymise consistently if required.** You may replace `BNAME` with a pseudonym, as long as the same user gets the same pseudonym in *every* file and every system. `USER_ADDR` is optional: without it, users are merged by user ID instead of e-mail, and names show as the user ID.

\newpage

## 2.3 SAP Notes to implement before extraction

> **Read this first.**
> - The note numbers below were checked against SAP Community and public SAP sources in December 2026. SAP updates notes regularly. **Before implementing, open each note in SAP for Me (me.sap.com/notes), check that it applies to your release and support package, and always use its latest version.** Use transaction **SNOTE**, or the TCI procedure where the note says so.
> - Implement and test in **DEV → QAS → PRD** through your normal transport process. Most notes deliver reports only, but they still change the repository.
> - **No SAP Note is required for the core FUE extract.** Tables USR02, AGR_*, USOBT_C and the ST03N workload statistics are standard. The notes below enable usage collection, give Digital Access figures you can reconcile against, and keep tools current.
> - **Notes are needed only in systems you analyse:** every productive ERP / S/4HANA system that is in scope.

### 2.3.1 Overview

| # | SAP Note | Title (short) | Purpose for this tool | Needed for |
|---|---|---|---|---|
| 1 | **2643357** | Installation of Transaction SUSG | Installs SUSG (Usage Data aggregation, based on SCMON). TCI-based note. | Custom-code usage evidence (optional) |
| 2 | **2701371** | Recommendations for aggregating usage data using transaction SUSG | Recommended SUSG / SCMON settings and follow-up corrections | Same as #1 |
| 3 | **2738406** | Digital Access: Central Technical Guidelines | Master note listing the technical prerequisites and current notes for Digital Access measurement, including SAP Passport | Digital Access (start here) |
| 4 | **3004348** | What is counted as digital access? | Defines what counts as a Digital Access document | Digital Access (reading) |
| 5a | **2957647** + **2992090** | Completely revised digital access estimation report (1 and 2) for **ECC** | Delivers report `DAC_ECC_COUNT_DOCTYP_ITEM`: document counts per document type for given users and period | Digital Access reconciliation, ECC |
| 5b | **2957649** + **2999672** | Completely revised digital access estimation report (1 and 2) for **S/4HANA** | Delivers report `DAC_S4_COUNT_DOCTYP_ITEM` | Digital Access reconciliation, S/4HANA |
| 6 | **2837612** | Measurement report for Digital Access: RSUVM_DAC | Explains transaction `RSUVM_DAC` (Digital Access measurement report) | Digital Access, where available |
| 7 | 2644139 (ECC) / 2644172 (S/4HANA) | Original Digital Access estimation tool | Predecessors of #5 (reports `DAC_*_COUNT_DOCUMENTTYP_ITEM`). **Use #5 instead**, unless SAP asks for the old report. | Legacy only |

**Corrections for the estimation reports.** Check whether these apply to your release and implement them with #5:

| SAP Note | Fix |
|---|---|
| 2832580 | Estimation reports: improvements in selection and output |
| 2907772 | Estimation report improvements |
| 2934404 | `DAC_ECC_COUNT_DOCUMENTTYP_ITEM` performance improvement |
| 2933979 | Report returns no documents (user selection) |
| 2948267 | Incorrect item count for service and maintenance confirmations |
| 3246620 | Wrong number of Digital Access documents for inspection lots |

**Useful SAP Knowledge Base Articles:**
- **3723471**: best practice for activating SCMON and SUSG.
- **2981993**: "Users per instance" data not showing in ST03N. Relevant if ST03N user data is missing.

### 2.3.2 Usage collection (Notes 2643357, 2701371)

These notes are **optional** for FUE: the per-user footprint comes from ST03N (Section 2.2.3). Implement them if you want object-level evidence that custom code is used, for example for Z transactions.

1. In **SNOTE**, download Note **2643357**. It is TCI-based: follow its attached PDF to import the TCI package, then implement the note.
2. Implement Note **2701371** and the corrections it lists.
3. In **SCMON**, activate the ABAP Call Monitor: choose *Activate*, select all relevant objects, and set it to run without an end date or for at least 12 months. Note the activation date.
4. In **SUSG**, choose *Activate aggregation*. A daily job, by default at 02:30, aggregates the previous day's SCMON data. Check in SM37 that the job runs.
5. Record the start date. Usage is collected from now on, not backwards.

### 2.3.3 Digital Access notes (2738406, 2957647/2992090 or 2957649/2999672)

1. Read Note **2738406** and check the prerequisite list for your release, including the SAP Passport technical setup if licensed SAP cloud applications post into your system.
2. Read Note **3004348** with your licensing team so everyone uses the same document definitions.
3. ECC: implement **2957647**, then **2992090**. S/4HANA: implement **2957649**, then **2999672**. Then implement the applicable corrections from the table above.
4. Check that the report exists in **SE38**: `DAC_ECC_COUNT_DOCTYP_ITEM` (ECC) or `DAC_S4_COUNT_DOCTYP_ITEM` (S/4HANA).
5. Optional: if `RSUVM_DAC` is available in your release (Note 2837612), check that it runs.

### 2.3.4 RISE / FUE metering (no customer note needed by this tool)

In RISE with SAP S/4HANA Cloud, private edition, SAP measures FUE through **SAP Private Cloud Metering**. User classification happens in **USMM** with price list 06 (SAP S/4HANA Private Cloud Edition) or 07 (SAP ERP Private Cloud Edition). SAP lists the prerequisite notes for this in the **SAP Private Cloud User Metering Guideline** on the SAP Support Portal page *SAP Private Cloud Metering*. This tool does **not** need those notes, because it computes FUE independently from the authorization and usage extracts. Use the Private Cloud Metering result in SAP for Me as an **official reference figure** to compare with the tool's *Assigned FUE*.

\newpage

# 3. First login and contract setup

![Sign-in page](img/01_login.png)

1. Open the suite and either:
   - click **Enter Demo Enterprise workspace** to explore with sample data, or
   - sign in with e-mail and password, or
   - click **Create a tenant**, enter company name, your name, e-mail and a password (at least 8 characters). You become the tenant **ADMIN**.
   The moon / sun button at the top right switches between the light and the dark theme, also before you sign in.
2. Each tenant is isolated: users of one tenant never see another tenant's snapshots.
3. Roles: **ADMIN** and **ANALYST** can upload data, edit contracts and run simulations; **VIEWER** can only read.
4. **Contract parameters.** On your first upload the suite creates a contract called "RISE with SAP Contract" with zero values. After the upload, go to **Landscape Upload → Edit RISE contract parameters…** and enter the contracted FUE, planned tier split, Digital Access documents and contract dates (Section 2.2.5). Dashboard utilisation figures and reference lines use these values.

## 3.1 Try it first with the demo landscape (recommended)

**Landscape Upload → Load demo landscape** creates a realistic snapshot in a few seconds: 1,200 users across 3 systems, 45 roles, dormant users, and Salesforce, Shopify, MES, EDI, UiPath, Ariba and shared middleware integrations. Every chart, drill-down and simulation works immediately.

**Download demo extract pack (ZIP)** gives you the same data as SAP-style CSV files. Open them to see exactly what the uploader expects, or re-upload them to practise Option A.

![Landscape Upload after loading the demo landscape: the result card shows the ingestion counts, and the new snapshot is listed and selected in the shell bar](img/02_snapshots.png)

\newpage

# 4. Option A — Manual upload of SAP extracts

## 4.1 Overview

1. Implement the SAP Notes (Section 2.3), then export the tables in Section 4.2 from each SAP system, following the step-by-step procedure in Section 4.4.
2. Name the files with the system label (Section 4.3).
3. Optionally pack them into one ZIP.
4. In **Landscape Upload**, drag and drop the files, enter snapshot name, extraction date and usage window, and click **Ingest & analyse**.
5. Check the ingestion report, then open the Executive Dashboard.

**Only `USR02` is mandatory.** Each additional table makes the analysis deeper:

| What you upload | What you get |
|---|---|
| USR02 (+ USER_ADDR) | User counts, merging across systems, locked/expired exclusion, dormancy by last logon |
| + AGR_USERS, AGR_1251, AGR_AGRS, AGR_DEFINE | **Assigned FUE ceiling** per user and role, role drill-downs |
| + usage file (from ST03N, Section 4.4 Step 5) | **Active usage FUE**, dormant candidates, behavioural cohorts, trim proposals, simulations |
| + USOBT_C / TSTCA | Precise authorization-check surfaces for **your** transactions and services (otherwise a built-in catalog of about 80 standard ones is used) |
| + document tables, INTERFACE_REGISTRY, SAP_PASSPORT | **Digital Access** analysis with deduplication |

## 4.2 Table reference: required columns

Column names must appear in the first line of each file. Upper or lower case and extra columns are fine. Columns marked *(opt.)* may be left out.

### 4.2.1 Users

| File / table | Columns | Notes |
|---|---|---|
| **USR02** *(mandatory)* | `BNAME`, `USTYP`, `UFLAG`, `GLTGV`, `GLTGB`, `TRDAT`, `CLASS` *(opt.)*, `SID` *(opt., or use file prefix)* | Type A = dialog (counted for FUE); B/C/S = technical (Digital Access); L = reference (excluded). `UFLAG` > 0 = locked → excluded. `GLTGB` before extraction date = expired → excluded. **Do not export the password hash columns.** |
| **USER_ADDR** *(opt.)* | `BNAME`, `NAME_TEXTC`, `DEPARTMENT`, `SMTP_ADDR` | The e-mail address merges the same person across systems. Without it, merging is by user ID. Can come from SUIM or a join of USR21 / ADRP / ADR6. |
| USR06 *(opt., needed for the ECC assessment)* | `BNAME`, `LIC_TYPE`, `SID` *(opt.)* | ECC named-user licence type per user (USMM classification). Used only by the **ECC → S/4HANA / RISE** page (Section 7.6); it does not change FUE figures. Without it every user is "unclassified". |
| ECC_LICENSES *(opt.)* | `KIND` (USER or ENGINE), `CODE`, `NAME`, `METRIC`, `LICENSED_QTY`, `MEASURED_QTY` *(opt.)*, `S4_TARGET` *(opt.)*, `STATUS` *(opt.)*, `UNIT_PRICE` *(opt.)*, `NOTES` *(opt.)* | Your ECC licence entitlements from the contract or the LAW / USMM result: one row per named-user type (CODE = the USR06 code, e.g. `CB`) and per engine. Not an SAP table: prepare it as a CSV. Used by Section 7.6 only. |

### 4.2.2 Roles and authorizations

| File / table | Columns | Notes |
|---|---|---|
| **AGR_USERS** | `AGR_NAME`, `UNAME`, `FROM_DAT`, `TO_DAT`, `SID` *(opt.)* | Assignments outside their validity on the extraction date are ignored. |
| **AGR_1251** | `AGR_NAME`, `OBJECT`, `FIELD`, `LOW`, `HIGH`, `DELETED` *(opt.)* | Rows with `DELETED = X` are skipped. Wildcards (`*`, `VA*`) and LOW–HIGH ranges are evaluated. |
| **AGR_AGRS** | `AGR_NAME`, `CHILD_AGR` | Maps composite roles to their single roles. |
| **AGR_DEFINE** | `AGR_NAME`, `TEXT` *(opt.)*, `MODULE` *(opt.)*, `COMPOSITE` *(opt., X)* | `TEXT` is the role description (from AGR_TEXTS, line 00000). `MODULE` is optional; otherwise it is derived from names like `Z_MM_…`, else "OTHER". Composites are also recognised from AGR_AGRS. |
| AGR_1252 *(opt.)* | as AGR_1251 | Accepted, but only rows that carry an `OBJECT` column are evaluated. In generated roles, organisational values already appear in AGR_1251. |

### 4.2.3 Authorization-check surfaces and usage

| File / table | Columns | Notes |
|---|---|---|
| **USOBT_C** *(recommended)* | `NAME`, `TYPE` (TR = transaction, HT = OData/Fiori service, FU = RFC function), `OBJECT`, `FIELD`, `LOW`, `OKFLAG` *(opt.)* | Rows with `OKFLAG` other than empty/Y/X are ignored. |
| TSTCA *(opt.)* | `TCODE`, `OBJCT`, `FIELD`, `VALUE` | Transaction start-authorization checks. |
| **Usage file** — name it `SUSG`, `ST03N` or `STAD` | `ACCOUNT` (or `UNAME` / `BNAME`), `ENTRY_ID` (or `TCODE`), `ENTRY_TYPE` (TCODE / ODATA / RFC), `COUNTER` (or `EXECUTIONS` / `COUNT`), `LAST_USED`, `SID` *(opt.)* | **One row per user × transaction/service per system**, with the total execution count in the window. ST03N does not export directly in this layout: use the extraction report or the manual method in Section 4.4 Step 5. SUSG data has no user dimension and cannot be used for this file. Rows whose `LAST_USED` falls before the window start are ignored. |
| **SAM4U usage file** — SE16N export of `/SAM4U/BEXDUSE` *(alternative to the usage file)* | `BNAME`, `PROGRAM_NAME`, `TYP` (or `TYPE`), `LASTUSEDDATE`, `OBJECT_TYPE`, `OBJECT_NAME`; `MANDT`, `TASK`, `UNCLASSIFIED`, `SOURCE` are read but not needed | Recognised automatically from the name (`BEXDUSE`) or from the headers `BNAME` + `PROGRAM_NAME` + `LASTUSEDDATE`. Each row counts as **1 execution** (the table has no counter). `LASTUSEDDATE` (`YYYYMM`) becomes the last day of that month. See Section 4.4 Step 5 Method C for the mapping. |

> **Important.** If you do not upload USOBT_C / TSTCA, only transactions in the built-in catalog get detailed check surfaces. Custom (Z) transactions are then checked on `S_TCODE` only, which can understate their tier. Upload USOBT_C for accurate results.

### 4.2.4 Digital Access documents and evidence

| File / table | Columns | Document category |
|---|---|---|
| VBAK | `VBELN`, `ERDAT`, `ERNAM` | Sales |
| VBRK | `VBELN`, `ERDAT`, `ERNAM` | Invoice |
| VBFA | `VBELV`, `VBELN` | Document flow, used to suppress follow-on documents |
| RBKP | `BELNR`, `GJAHR`, `CPUDT`, `USNAM` | Invoice (supplier invoices). `GJAHR` identifies the invoice in the BKPF `AWKEY`. |
| EKKO | `EBELN`, `AEDAT` (or `BEDAT`), `ERNAM` | Purchase |
| AUFK | `AUFNR`, `ERDAT`, `ERNAM` | Manufacturing |
| QALS | `PRUEFLOS`, `ENSTEHDAT`, `ERSTELLER` | Quality management |
| QMEL | `QMNUM`, `ERDAT`, `ERNAM`, `QMART` | `QMART` starting with M → Service & maintenance, otherwise QM |
| CATSDB | `COUNTER`, `ERSDA`, `ERNAM` | Time management |
| BKPF | `BUKRS`, `BELNR`, `GJAHR`, `CPUDT` (or `BLDAT`), `USNAM`, `AWTYP`, `AWKEY`, `LINE_ITEMS` | Financial (0.2 per line item). A document is identified by company code + number + fiscal year, so the same `BELNR` in two company codes or years is two documents. `AWTYP` + `AWKEY` link to the source document (see below). **`LINE_ITEMS` is not a BKPF field:** add the line count per document (from BSEG / ACDOCA). If missing, 1 is assumed. |
| MKPF | `MBLNR`, `MJAHR`, `CPUDT` (or `BLDAT`), `USNAM`, `REF_DOC`, `LINE_ITEMS` | Material (0.2 per line item). `REF_DOC` = preceding document (for example the production order); `LINE_ITEMS` from MSEG. |
| CDHDR *(opt.)* | `OBJECTCLAS`, `OBJECTID`, `USERNAME`, `UDATE`, `CHANGE_IND` | Change documents. Only `CHANGE_IND = I` counts as a create. Inserts of sales orders (`VERKBELEG`), purchase orders (`EINKBELEG`) and FI documents (`BELEG`) that are also in VBAK / EKKO / BKPF are counted once. |
| EDIDC *(opt.)* | `DOCNUM`, `MESTYP`, `REF_DOC` | Marks IDoc-created documents in the audit trail. `REF_DOC` = the SAP document the IDoc created. |
| **INTERFACE_REGISTRY** *(custom, recommended)* | `BNAME`, `PARTNER_SYSTEM`, `PARTNER_ID` *(opt.)*, `ORIGIN_CATEGORY`, `SID` *(opt.)* | `ORIGIN_CATEGORY` is one of `NON_SAP_3RD_PARTY`, `LICENSED_SAP_APP`, `INTERNAL_BATCH`, `UNATTENDED_RPA`, `MIXED`. Without this file the origin is guessed from the user name. |
| **SAP_PASSPORT** *(custom, opt.)* | `DOC_NUMBER`, `PASSPORT_COMPONENT` | Evidence that a document was created by a licensed SAP application. |

**How `AWKEY` is read (v1.4).** The suite splits `AWKEY` according to `AWTYP`:

| AWTYP | AWKEY layout | Points to |
|---|---|---|
| `VBRK` | billing document number | SD invoice (VBRK): the FI posting is a follow-on |
| `MKPF` | material document + year (`MBLNR` + `MJAHR`) | goods movement (MKPF): follow-on |
| `RMRP` | invoice number + year (`BELNR` + `GJAHR`) | supplier invoice (RBKP): follow-on |
| `BKPF` / `BKPFF` | FI document + company code + year | FI-native document: stays billable |

If `AWTYP` is missing, the layout is inferred from the length of `AWKEY`. Leading zeros are ignored. Include `GJAHR`, `MJAHR` and `AWTYP` in your extracts: without them the fiscal year is taken from the calendar year of the entry date, which can be wrong for non-calendar fiscal years.

The suite applies these deduplication rules automatically:

1. only initial CREATE operations count;
2. follow-on documents reached via VBFA / AWKEY / REF_DOC chains are suppressed (follow-on matching never crosses systems);
3. licensed SAP applications with SAP Passport evidence are exempt;
4. traffic of `MIXED` shared technical users stays billable and is flagged so you can isolate the user;
5. a document that appears twice (in its own table and as a CDHDR insert, or as a duplicated BKPF row) counts once. The kept row's audit trail says "also extracted from CDHDR", and the snapshot statistic `daStats.duplicates` shows how many records were dropped.

Every document keeps an audit trail you can open in the drill-down.

## 4.3 File naming, formats and packaging

- **System label prefix.** Put the SID before the table name, separated by `_`, `__`, `-` or `.`:
  `PRD_ECC__USR02.csv`, `PRD_BW-AGR_USERS.tsv`, `S4_PRD.SUSG.csv`, `PRD_ECC__SAM4U_BEXDUSE.txt` (the `SAM4U` namespace token is not treated as part of the label).
  The suite adds that label as the `SID` column. Alternatively include a `SID` column yourself. Files without either get the label `PRD`.
- **Table recognition.** The table is recognised from the file name. If the name contains no table name, it is recognised from the column headers.
- **Formats:**
  - CSV with comma or semicolon, TSV, and SE16N text export with `|` separators (separator lines `----` are ignored);
  - XML in record form, for example `<item><BNAME>JDOE</BNAME>…</item>`;
  - ZIP archives containing any of the above (sub-folders allowed).
- **Encoding:** UTF-8.
- **Dates:** `YYYYMMDD`, `YYYY-MM-DD` or `DD.MM.YYYY`. For `/SAM4U/BEXDUSE` only, month dates `YYYYMM`, `YYYY-MM` or `MM.YYYY` are also accepted.
- **Volume.** On the edge version keep a single upload below about 100 MB and below a few hundred thousand document rows. Filter document tables to technical users and to the usage window. Very large landscapes (millions of documents) should wait for the enterprise version, or be split by system.

## 4.4 Step-by-step extraction after implementing the SAP Notes

Repeat Steps 1–9 for **each productive system** in scope. Use the same **extraction date** for every system in one run, normally the last day of the previous month. Allow about half a day per system for the first run; later runs take under an hour once the variants are saved.

**Before you start:**
- The SAP Notes from Section 2.3 are in production and the usage history check from Section 2.2.3 is done.
- You are logged on to the **productive client** with the extraction user (Section 2.2.2).
- Create a working folder named after the run, for example `C:\licopt\2026-11-30\`.
- Save each SE16N selection as a **variant** (*Goto → Variants → Save as variant*) so the next run is a few clicks.

**How to export from SE16N / SE16H (applies to every table step below):**
1. Enter the table name and press *Enter*.
2. Open *Fields for selection* / *Technical settings* and keep **only** the columns listed in the step.
3. Set *Maximum no. of hits* to empty (unlimited) and execute (*F8*).
4. Use *List → Export → Spreadsheet* (or *Local file → Text with tabs*). Choose **UTF-8**.
5. Save as `<SID>__<TABLE>.csv` or `.txt`, for example `PRD_ECC__USR02.txt`.

> For very large tables (for example BKPF, MKPF, VBAK in large systems), run SE16N in the background (*Program → Execute in Background*), or split the selection by month.

### Step 1 — Users: USR02 (mandatory)

1. SE16N → table `USR02`.
2. Columns: `BNAME`, `USTYP`, `UFLAG`, `GLTGV`, `GLTGB`, `TRDAT`, `CLASS`.
   **Do not select** `BCODE`, `PASSCODE`, `PWDSALTEDHASH` or any other password field.
3. No row filter: all users of the client.
4. Save as `<SID>__USR02.txt`.

**Check:** the row count equals the number of users in SU01 / SUIM for the client.

### Step 2 — User details: USER_ADDR (recommended)

1. Transaction **SUIM** → *User → Users by Address Data* → execute for all users.
2. In the ALV list, keep the columns *User*, *Full name*, *Department*, *E-mail address*.
3. Export, then rename the column headers to `BNAME`, `NAME_TEXTC`, `DEPARTMENT`, `SMTP_ADDR`.
4. Save as `<SID>__USER_ADDR.csv`.

The e-mail address must be the same for one person in every system; it is how the suite merges users across systems.

### Step 3 — Roles: AGR_USERS, AGR_1251, AGR_AGRS, AGR_DEFINE

Export each of these with SE16N:

| Table | Columns | Filter |
|---|---|---|
| `AGR_USERS` | `AGR_NAME`, `UNAME`, `FROM_DAT`, `TO_DAT` | none (or `TO_DAT` ≥ extraction date) |
| `AGR_1251` | `AGR_NAME`, `OBJECT`, `FIELD`, `LOW`, `HIGH`, `DELETED` | none; optionally only roles that appear in AGR_USERS |
| `AGR_AGRS` | `AGR_NAME`, `CHILD_AGR` | none |
| `AGR_TEXTS` | `AGR_NAME`, `TEXT` | `SPRAS` = your logon language, `LINE` = `00000` |

Save `AGR_TEXTS` as `<SID>__AGR_DEFINE.csv` (the suite reads it as AGR_DEFINE). Optionally add a `MODULE` column (FI, MM, SD, …) if your role names don't follow the `Z_<MODULE>_…` pattern.

**Check:** the AGR_1251 file is usually the largest of the role files. Its row count should match *SE16N → AGR_1251 → Number of entries*.

### Step 4 — Authorization-check surfaces: USOBT_C and TSTCA

1. SE16N → `USOBT_C`. Columns: `NAME`, `TYPE`, `OBJECT`, `FIELD`, `LOW`, `HIGH`, `OKFLAG`.
   Filter: `TYPE` in `TR`, `HT`, `FU` (transactions, HTTP/OData services, RFC functions).
2. SE16N → `TSTCA`. Columns: `TCODE`, `OBJCT`, `FIELD`, `VALUE`.
3. Save as `<SID>__USOBT_C.txt` and `<SID>__TSTCA.txt`.

Run SU24 maintenance for your custom (Z) transactions first, so they have check values.

### Step 5 — 12-month per-user usage (ST03N)

This file drives the *Active usage FUE*. Choose **one** of the three methods.

| | Method A — extraction report | Method B — manual ST03N | Method C — SAM4U extractor |
|---|---|---|---|
| Custom code in SAP | One read-only Z report (template) | None | Third-party add-on `/SAM4U/` (only if already licensed) |
| History available on day one | Up to the ST03N retention (often 3–14 months) | Same | About 3 months (ST03N); web access only from the first daily job onwards |
| Transactions and RFC | ✅ with execution counts | ✅ with counts | ✅ without counts (1 per user × object) |
| Fiori / OData and WebDynpro per user | Partly (depends on task-type mapping) | Partly | ✅ from STAD (best coverage) |
| ABAP reports (`SE38` / `SA38` calls) | ✗ | ✗ | ✅ (reported, not tier-relevant) |
| Effort | Low after transport | High | Low after the daily job runs |

**Method A — extraction report (recommended for 12 months).** The project contains a template report, `docs/abap/Z_LICOPT_USAGE_EXTRACT.abap`. It reads the monthly ST03N aggregates through the standard function module `SWNC_COLLECTOR_GET_AGGREGATES` (table `USERTCODE`) and writes the file in exactly the layout the suite expects.

> **The template has not been tested in an SAP system.** An ABAP developer must review it before use, in particular the task-type codes for RFC and HTTP in your release. It only reads data.

1. Have it reviewed and transported to production (create it in SE38 in DEV, test in QAS).
2. Run `Z_LICOPT_USAGE_EXTRACT` in production with:
   - `P_SID` = system label (for example `PRD_ECC`);
   - `P_MONTHS` = 12;
   - background steps off;
   - output file `<SID>__SUSG.csv`.
3. Check the row count written in the log.

**Method B — manual ST03N export (no custom code).**
1. **ST03N** → switch to *Expert mode* → *Workload* → *Total* → *Month*. Choose the oldest month of the window.
2. Analysis view *User and Settlement Statistics → User Profile*, then double-click the user list to get transactions per user. Alternatively use *Transaction Profile* and drill down to users.
3. Export the list to a spreadsheet. Repeat for all 12 months.
4. In Excel, combine the months and sum the steps per **user × transaction**. Fill the columns `ACCOUNT`, `ENTRY_ID`, `ENTRY_TYPE` (TCODE / ODATA / RFC), `COUNTER` (sum of dialog steps), and `LAST_USED` (last day of the latest month with usage).
5. Save as `<SID>__SUSG.csv`.

Method B takes much longer for 12 months; use it only if custom code is not allowed.

**Method C — SAM4U extractor (`/SAM4U/BEX_ACTIVE_USE_ANALYSIS` + table `/SAM4U/BEXDUSE`).**

Use this method only if the **SAM4U_EXTRACTOR** package is already installed in your systems. It is a licensed third-party add-on transported by its vendor; this suite does not supply it. Follow the vendor's *User Guide for SAM4U_EXTRACTOR package* for Step 1 below, with the settings shown here.

> **Do not use the SAM4U encrypted archive.** The vendor report `/SAM4U/BEX_EXTRACTOR` (the vendor guide's "Step 2") packs data into **encrypted** packages that only the SAM4U tool can read. This suite cannot read that ZIP. Export the table `/SAM4U/BEXDUSE` instead, as described below. Keep using Steps 1–4 and 6–9 of this section for users, roles, check surfaces and Digital Access.

*C1 — Collect usage (in each productive system, once per system):*

1. **Initial ST03N load (optional, recommended).** Run `/SAM4U/BEX_ACTIVE_USE_ANALYSIS` for the MONI (ST03N) source with a logs timeframe of **3 months**. Run it first in *test mode* to check the result in the ALV list, then run it again without test mode so the records are saved.
2. **Leave the option "only records classified by USOBT / USOBT_C" switched off.** The suite classifies every object itself; with the option on, unclassified custom objects are lost.
3. **Daily background job.** Schedule the report daily (SM36) with the STAD source, *Date* = system date minus 1 day and an analysis step of **10 minutes**, as the vendor guide recommends. STAD keeps records only for 48–99 hours, so web access (Fiori, OData, WebDynpro) is only collected from the first job run onwards. A full 12-month picture of web usage therefore needs 12 months of daily runs.
4. After the first job, check the run time in SM37 and the number of records in `/SAM4U/BEXDUSE` (SE16N → *Number of entries*).

*C2 — Export the table (each time you load a snapshot):*

1. **SE16N** → table `/SAM4U/BEXDUSE` → no selection (or `LASTUSEDDATE` ≥ first month of the window) → set *Maximum no. of hits* to blank → execute.
2. Make sure the columns `BNAME`, `PROGRAM_NAME`, `TYP`, `LASTUSEDDATE`, `OBJECT_TYPE` and `OBJECT_NAME` are visible (*Choose layout* if needed).
3. Export as **text with tabs** (*List → Export → Local file → Text with tabs*) or as a spreadsheet saved as CSV.
4. Name the file `<SID>__SAM4U_BEXDUSE.txt`, for example `PRD_ECC__SAM4U_BEXDUSE.txt`. Use the same system label as for USR02.
5. Upload it **instead of** the `<SID>__SUSG.csv` usage file. If you upload both for the same system, both are counted.
6. **Never tick "Delete Active Usage Data"** when running the vendor's `/SAM4U/BEX_EXTRACTOR`. It empties `/SAM4U/BEXDUSE`, and the history cannot be rebuilt for STAD data.

*How the suite maps `/SAM4U/BEXDUSE`:*

| `TYP` | `OBJECT_TYPE` | Loaded as | Entry used | Effect on FUE |
|---|---|---|---|---|
| `TR` (dialog transaction) | – | `TCODE` | `PROGRAM_NAME` | Checked on `S_TCODE` + USOBT_C / TSTCA, like Methods A/B |
| `RF` (RFC function module) | – | `RFC` | `PROGRAM_NAME` | Checked on `S_RFC` + USOBT_C |
| `HT` (HTTP) | `IWSV` (OData service) | `FIORI_ODATA` | `PROGRAM_NAME` (SU24 hash) if your roles or USOBT_C contain that hash value in `S_SERVICE`; otherwise the readable `OBJECT_NAME` | Checked on `S_SERVICE` + USOBT_C |
| `HT` (HTTP) | `WDYA` (WebDynpro app) | `WEBDYNPRO` | same rule as above | Shown in the user's 12-month list; tier only through USOBT_C entries for that application |
| `RE` (ABAP report) | – | `REPORT` | `PROGRAM_NAME` | Shown in the user's 12-month list; no tier effect (reports are licensed through the transaction or RFC that starts them) |

Rows are **skipped** (and counted in the upload statistics `sam4u`) when the user is not in USR02 for that system (`unknownUser`), when `LASTUSEDDATE` is before the window start (`outOfWindow`), when `PROGRAM_NAME` is a placeholder such as `<HANDLE RFC>` (`placeholder`), or when an `HT` row has neither `OBJECT_TYPE` nor `OBJECT_NAME` (`unresolvedHttp`).

*Limits of Method C you must accept:*

- **No execution counts.** `/SAM4U/BEXDUSE` keeps one row per user × object, so each row is loaded with count 1. Tier results (assigned versus active, cohorts, trimming, Zero-Disruption Check) are not affected, because they depend only on *whether* an object was used. Rankings by execution volume in the drill-down are less meaningful.
- **Only the month of last use.** `LASTUSEDDATE` is overwritten every month, so earlier months are not kept. The suite uses the last day of that month as the last-use date (capped at the extraction date).
- **Not zero-footprint.** The add-on must be installed in each system. If you do not have it already, use Method A or B.

The project contains sample SAM4U exports in `database/seed/sam4u/` (generated from the demo landscape). Download the demo extract pack (Section 3.1), remove its three `__SUSG.csv` files and upload these three files instead to see Method C working: the FUE results are identical to the SUSG-based demo.

> **SUSG data (Notes 2643357 / 2701371)** has no user dimension, so it cannot replace this file. You can export a SUSG snapshot (*SUSG → Create Snapshot*) as separate evidence that custom transactions were used at all, but do not upload it as the usage file.

**Check:** spot-check 2–3 users. For Methods A and B, their transaction counts should match ST03N for the same month. For Method C, the list of transactions and services in the user drill-down should match SE16N `/SAM4U/BEXDUSE` for that `BNAME`, and the upload statistics `sam4u.accepted` should be close to the number of exported rows.

### Step 6 — Technical users and partner mapping: INTERFACE_REGISTRY

1. SUIM → *Users by complex selection criteria*, filter **User type** = B, C or S, and export the list.
2. In a spreadsheet, add for every technical user:
   - `PARTNER_SYSTEM` (for example "Salesforce Sales Cloud");
   - `ORIGIN_CATEGORY`: one of `NON_SAP_3RD_PARTY`, `LICENSED_SAP_APP`, `INTERNAL_BATCH`, `UNATTENDED_RPA`, `MIXED`.
   Use SM59 (RFC destinations), SICF / SOAMANAGER service users and the integration team's interface list.
3. Save as `<SID>__INTERFACE_REGISTRY.csv` with columns `BNAME`, `PARTNER_SYSTEM`, `PARTNER_ID`, `ORIGIN_CATEGORY`.
4. Keep this list: you need it as the user filter in Steps 7 and 8.

### Step 7 — Digital Access document counts with the SAP estimation report (Notes 2957647/2992090 or 2957649/2999672)

The SAP report gives the **official document counts per document type**. Use them to reconcile the suite's results (Step 9).

1. SE38 → `DAC_ECC_COUNT_DOCTYP_ITEM` (ECC) or `DAC_S4_COUNT_DOCTYP_ITEM` (S/4HANA).
2. Selection:
   - period = the usage window (the 12 months ending on the extraction date);
   - user IDs = the technical users from Step 6, excluding `INTERNAL_BATCH` users.
3. Execute (in the background for long periods) and export the result list.
4. Save it as `<SID>__DA_ESTIMATION_REPORT.xlsx`.

**Do not upload this file to the suite.** It is a reference for reconciliation only. It contains counts, not the individual documents the suite needs for deduplication.

> The estimation report counts documents with standard SAP document types. If you use custom document types (for example a copy of PO type F named Z), the report may undercount. Your own table extracts in Step 8 include them.

### Step 8 — Digital Access document tables

Export every table in the next table with SE16N. Filter all of them on:
- **creation date** within the usage window, and
- **creator** in the technical-user list from Step 6. Use *Multiple selection → Import from text file* to paste the user list.

| Table | Columns | Date field / user field | Notes |
|---|---|---|---|
| VBAK | `VBELN`, `ERDAT`, `ERNAM` | `ERDAT` / `ERNAM` | Sales |
| VBRK | `VBELN`, `ERDAT`, `ERNAM` | `ERDAT` / `ERNAM` | Invoice |
| VBFA | `VBELV`, `VBELN` | filter `VBELN` = invoice numbers from VBRK (or `ERDAT` in window) | Document flow |
| RBKP | `BELNR`, `GJAHR`, `CPUDT`, `USNAM` | `CPUDT` / `USNAM` | Supplier invoices |
| EKKO | `EBELN`, `AEDAT`, `ERNAM` | `AEDAT` / `ERNAM` | Purchase |
| AUFK | `AUFNR`, `ERDAT`, `ERNAM` | `ERDAT` / `ERNAM` | Manufacturing |
| QALS | `PRUEFLOS`, `ENSTEHDAT`, `ERSTELLER` | `ENSTEHDAT` / `ERSTELLER` | Inspection lots |
| QMEL | `QMNUM`, `ERDAT`, `ERNAM`, `QMART` | `ERDAT` / `ERNAM` | Notifications |
| CATSDB | `COUNTER`, `ERSDA`, `ERNAM` | `ERSDA` / `ERNAM` | Time sheets |
| BKPF | `BUKRS`, `BELNR`, `GJAHR`, `CPUDT`, `USNAM`, `AWTYP`, `AWKEY` | `CPUDT` / `USNAM` | Financial, then add `LINE_ITEMS` (below) |
| MKPF | `MBLNR`, `MJAHR`, `CPUDT`, `USNAM` | `CPUDT` / `USNAM` | Material, then add `REF_DOC` and `LINE_ITEMS` (below) |
| CDHDR *(opt.)* | `OBJECTCLAS`, `OBJECTID`, `USERNAME`, `UDATE`, `CHANGE_IND` | `UDATE` / `USERNAME` | Change documents |
| EDIDC *(opt.)* | `DOCNUM`, `CREDAT`, `MESTYP`, `SNDPRN`, `DIRECT` | `CREDAT`, `DIRECT` = 2 (inbound) | Add `REF_DOC` = the document created by the IDoc (from WE02 / status records) |

**Adding `LINE_ITEMS` to BKPF and MKPF.** The suite counts Financial and Material documents per line item (0.2 each).
1. Export the matching line-item counts:
   - Financial: from `BSEG` (ECC) or `ACDOCA` (S/4HANA) — `BUKRS`, `BELNR`, `GJAHR` for the documents in your BKPF extract;
   - Material: from `MSEG` — `MBLNR`, `MJAHR`.
2. In a spreadsheet, count the lines per document (a pivot table) and add the count to the BKPF / MKPF file as column `LINE_ITEMS`.
3. For MKPF, add `REF_DOC` with the reference document, for example the production order (`MSEG-AUFNR`), so follow-on goods movements can be suppressed.
4. If you skip this, each document counts as one line item. Digital Access units for these two types are then understated.

**SAP Passport evidence (optional): `SAP_PASSPORT`.** If licensed SAP applications forward SAP Passport headers (see Note 2738406), list the document numbers they created, with columns `DOC_NUMBER`, `PASSPORT_COMPONENT`. Take them from the passport-based measurement described in Note 2738406, or from the integration middleware logs. Save as `<SID>__SAP_PASSPORT.csv`.

### Step 9 — Package, upload and reconcile

1. Check that the folder contains, per system: USR02, USER_ADDR, AGR_USERS, AGR_1251, AGR_AGRS, AGR_DEFINE, USOBT_C, TSTCA, SUSG (usage), INTERFACE_REGISTRY and the document tables. For an ECC → S/4HANA / RISE assessment also add USR06 (SE16N, columns `BNAME`, `LIC_TYPE`) and one `ECC_LICENSES.csv` with the contracted quantities (Section 4.2.1).
2. Zip the folder, for example `licopt_2026-11-30.zip`.
3. Upload it as in Section 4.5, with the same extraction date and a 12-month window.
4. **Reconcile:**
   - **Digital Access:** compare *Gross units* per document type in the suite (Dashboard → Chart 4 → *By category*) with the SAP estimation report from Step 7. Differences are usually explained by custom document types, the user filter or the date window. Then review the suite's deduplication (follow-on, SAP Passport, batch) to explain the gap between gross and net.
   - **FUE (RISE customers):** compare the suite's *Assigned FUE* with the Private Cloud Metering figure in SAP for Me (Section 2.3.4). Differences usually come from ruleset differences or users classified manually in USMM.
5. Record the reconciliation result and keep the zip file for audit purposes, according to your retention policy.

### Summary: SAP Note → extraction step

| SAP Note(s) | Used in step | Output |
|---|---|---|
| 2643357, 2701371 (SUSG / SCMON) | Step 5 (supporting evidence only) | SUSG snapshot: custom-code usage per object |
| 2738406 (central guidelines) | Steps 6–8 | Prerequisites, SAP Passport evidence |
| 3004348 (what counts) | Steps 6–8 | Common document definitions |
| 2957647 + 2992090 (ECC) / 2957649 + 2999672 (S/4HANA) + corrections | Step 7 | Official Digital Access counts for reconciliation |
| 2837612 (RSUVM_DAC) | Step 7 (alternative, where available) | Digital Access measurement report |
| none (standard tables / ST03N) | Steps 1–5, 8 | Files uploaded to the suite |
| none (third-party SAM4U_EXTRACTOR package, if licensed) | Step 5, Method C | `/SAM4U/BEXDUSE` SE16N export |

## 4.5 Uploading in the application

1. Go to **Landscape Upload**.
2. Drag and drop the files or ZIP onto the drop zone, or click it to browse. Files appear in the staged list; remove any with ✕.
3. Enter:
   - **Snapshot name**, for example "Q4 2026 true-up";
   - **Extraction date**: the date the data was exported. It defines "today" for lock and validity checks and the end of the usage window;
   - **Usage window (months)**: normally 12.
4. Click **Ingest & analyse**.
5. Read the result panel:
   - each file shows the table it was recognised as and the system label (unrecognised files are red);
   - counts show systems, consolidated users, excluded (locked/expired) accounts, technical users, roles, authorization rows, usage rows and Digital Access documents.
6. Click **Open Executive Dashboard**. The new snapshot is selected in the **Snapshot** selector of the shell bar.

![Result of uploading the demo extract pack: each file shows the table and system it was recognised as, with its row count](img/19_upload_result.png)

Snapshots never change once loaded. To refresh, upload a new extraction as a new snapshot and compare. Delete old snapshots with the red delete button in the snapshot list; this also deletes their simulation scenarios. **Edit RISE contract parameters…** below the list opens the contract editor (Section 3).

\newpage

# 5. Option B — Scripted upload through the API

Use this to automate periodic extractions, for example a scheduled job that exports the tables and pushes them. It uses the same files as Option A.

```bash
# 1) Log in and obtain a token (valid 12 hours)
TOKEN=$(curl -s -X POST https://<your-instance>/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"analyst@company.com","password":"********"}' | jq -r .token)

# 2) Upload one or more extract files / ZIPs
curl -X POST https://<your-instance>/api/snapshots/upload \
  -H "Authorization: Bearer $TOKEN" \
  -F "files=@extract_2026-11-30.zip" \
  -F "snapshotName=Monthly extract 2026-11" \
  -F "extractionDate=2026-11-30" \
  -F "windowMonths=12"
```

- The response contains `snapshotId`, `status` (`READY`) and the same statistics and file report as the UI.
- Optional form field: `contractId`, to attach the snapshot to a specific contract (list contracts with `GET /api/contracts`).
- If `extractionDate` is omitted, today's date is used.
- Use a dedicated ANALYST account for automation. Store its password in your scheduler's secret store, never in scripts.
- The full API is documented at `/api/docs` (Swagger UI) on your instance.

\newpage

# 6. Option C — MCP-enabled direct connection to SAP

> **Status in v1.7.** The **suite MCP server** (Section 6.0) is built and tested: Claude or an SAP-side agent can connect to the suite and use its data, simulations and reports. The **direct SAP RFC connector** described in Sections 6.1–6.7 is **still planned**; until it is released, SAP data enters the suite through Option A or B (or the `upload_sap_extracts` MCP tool, which takes extract files).

## 6.0 Suite MCP server (available since v1.5)

The `mcp/` folder contains an MCP server that sits in front of the suite's REST API. Connect it to Claude Desktop, Claude Code or a claude.ai custom connector, or to an SAP-side agent that speaks MCP (for example on SAP BTP).

**What it offers.** 22 tools: list snapshots, licence overview with findings, roles, users, Digital Access interfaces and documents, the FUE ruleset, scenarios, comparison, runbook, what-if preview, the AI optimiser, manual scenarios, extract upload, demo seeding, report facts and **generate_client_report** (writes the same PDF as the Client Reports page). Since v1.7, **get_ecc_transition_assessment** returns the ECC AS-IS / TO-BE assessment (same parameters as the page: target, basis, buffer, code table, conversion map, prices) and **generate_ecc_transition_report** writes the ECC assessment PDF. Resources (`rise://…`) and two prompts (`client_report`, `licence_review`) are included.

**How to connect.**

1. Create an ANALYST service account in the suite.
2. Local (stdio): `cd mcp && npm install`, then add the server to Claude Desktop / Claude Code with `SUITE_API_URL`, `SUITE_EMAIL`, `SUITE_PASSWORD` (example in `mcp/README.md`).
3. Remote (HTTP): set `MCP_AUTH_TOKEN` (24+ characters) and run `docker compose --profile mcp up -d`. The endpoint is `http://<host>:8765/mcp`; clients send `Authorization: Bearer <token>`. Put TLS in front before exposing it outside the host.

**Classification.** Tools that return FUE figures or the ruleset (for example `get_ruleset`) use the same ruleset and caveat text as the suite, currently RLS-SDG2024-2026.4.

**Security.** `MCP_READ_ONLY=true` hides all write tools. File uploads by path are confined to `MCP_UPLOAD_DIR`. Browser origins are blocked unless listed in `MCP_ALLOWED_ORIGINS`. The server uses one service account, so everyone who can reach it sees that account's tenant.

## 6.1 What MCP is and why it is used here

The **Model Context Protocol (MCP)** is an open protocol that lets an application or AI assistant call well-defined "tools" on a server. Here, a small **SAP MCP connector** would run inside your network, close to SAP. It would expose a fixed set of **read-only extraction tools**. The suite, or an AI assistant you authorise, calls those tools to pull exactly the tables from Section 4.2, without anyone exporting files by hand.

## 6.2 Architecture

![MCP direct-connection architecture (planned)](img/mcp_architecture.png)

Design principles:

1. **The connector runs on your side.** SAP RFC connections cannot be opened from the cloud edge runtime, and SAP should not be exposed to the internet. The connector makes outbound HTTPS calls only; no inbound firewall opening is needed.
2. **Read-only by construction.** The connector offers only read tools. There are no write, update or function-execution tools.
3. **Same pipeline.** The connector produces the same table set as a manual extraction and submits it to the existing upload API. Results are therefore identical to Options A and B and can be audited the same way.
4. **No Digital Access impact.** Reading tables with a technical user creates no SAP documents, so it does not consume Digital Access documents.

## 6.3 Planned MCP tools

| Tool | Purpose |
|---|---|
| `sap_list_systems` | List configured systems (label, host alias, client) and connection status |
| `sap_test_connection(system)` | Check logon and authorizations; report missing objects |
| `sap_read_table(system, table, columns, where, max_rows)` | Read one allow-listed table with allow-listed columns, in pages |
| `sap_extract_usage(system, months)` | Read and aggregate the per-user usage history into the flat usage layout |
| `sap_extract_package(systems, window_months, tech_users_only=true)` | Run the full extraction from Section 4.4 for the listed systems and return a ZIP |
| `suite_submit_snapshot(package, snapshot_name, extraction_date)` | Upload the package to the suite and return the snapshot ID and ingestion report |

The table and column **allow-list** is the same as Section 4.2. `USR02` password hash columns are permanently blocked.

## 6.4 Prerequisites (planned)

**On the SAP side, per system:**

- A **technical user** (type B or S), used only by the connector.
- Read authorizations: `S_RFC` for the table-read function module and RFC function groups needed, `S_TABU_NAM` with `ACTVT 03` for the allow-listed tables only, and `S_TOOLS_EX` for usage statistics.
- **SNC** encryption for RFC connections, recommended.
- **A note on the read method:** `RFC_READ_TABLE` is widely used but is not released by SAP for customer use, and it limits row width. Basis teams may prefer a released alternative or a small read-only custom function module. This will be decided in the connector's security review.

**On your network side:**

- a container host or VM (2 vCPU, 4 GB RAM) with network access to the SAP application servers;
- outbound HTTPS access to the suite;
- a secret store for SAP and suite credentials.

**In the suite:** an ANALYST account, or an API credential, for the connector.

## 6.5 Planned configuration (illustrative)

```json
{
  "suite": { "url": "https://<your-instance>", "credentialRef": "vault://rise/connector" },
  "systems": [
    { "label": "PRD_ECC", "ashost": "sap-ecc.internal", "sysnr": "00", "client": "100",
      "user": "RFC_LICOPT", "passwordRef": "vault://sap/prd_ecc", "snc": true },
    { "label": "PRD_BW",  "ashost": "sap-bw.internal",  "sysnr": "00", "client": "100",
      "user": "RFC_LICOPT", "passwordRef": "vault://sap/prd_bw",  "snc": true }
  ],
  "extraction": { "windowMonths": 12, "technicalUsersOnly": true, "maxRowsPerTable": 2000000 },
  "audit": { "logFile": "/var/log/licopt-connector/audit.jsonl" }
}
```

## 6.6 Intended operating procedure (once released)

1. Basis creates the technical user and authorizations (Section 6.4) in each system.
2. IT deploys the connector and enters the configuration (Section 6.5).
3. In the suite, an administrator registers the connector and runs **Test connection**. Missing authorizations are listed per system.
4. Start an extraction: choose systems, usage window and snapshot name. The connector reads the tables, builds the package and submits it.
5. The snapshot appears in **Landscape Upload** with the same ingestion report as a manual upload.
6. Optionally schedule monthly extractions to track trends.

## 6.7 Security controls (planned)

- read-only tools only, with fixed table and column allow-lists;
- sensitive columns blocked, for example password hashes;
- row limits and paging, to protect SAP performance (schedule extractions outside peak hours);
- an audit log of every tool call: who, what, which system, how many rows;
- credentials held only in your secret store, never in the suite;
- the connector can be stopped at any time, after which Options A and B remain available.

\newpage

# 7. Working with loaded data

**Screen layout (v1.6, menu extended in v1.7).** The suite uses the SAP Fiori layout. The **shell bar** at the top shows the product name, the **Snapshot** selector (the snapshot every page works on), the light/dark theme switch and your initials; click the initials for your account, the theme setting and **Sign out**. The menu on the left lists the pages (Executive Dashboard, Drill-Down Explorer, Simulation Studio, ECC → S/4HANA / RISE, Client Reports, Landscape Upload, FUE Ruleset); the ☰ button collapses it to icons, which happens automatically on screens narrower than 1280 px. Each page has a title bar and a header with its key figures; the header collapses when you scroll and can be pinned with the pin button below it (the arrow button next to it collapses or expands it by hand).

**Light and dark theme.** The moon / sun button in the shell bar, or the theme entry in the user menu, switches between SAP Horizon light and dark. The choice is stored in the browser. Charts, tier colours and tables follow the theme.

![Executive Dashboard in the dark theme](img/17_dark.png)

**Tier colours.** Wherever a tier is shown it uses the same badge: **Developer** (purple), **Advanced** (red), **Core** (orange), **Self-Service** (green), **None** (grey). Cohort badges (Right-Sized, Core-Only, Self-Service-Only, Dormant) use the same idea.

## 7.1 Executive Dashboard

The page header shows the snapshot, extraction date, usage window and **ruleset version**, then the contract line (contract name, term and FUE weights) and eight headline tiles: contracted FUE, assigned FUE (ceiling), active FUE (12 months), optimisation potential, consolidated users, dormant users, net billable Digital Access documents and excluded accounts. Below the header are four interactive charts:

1. **FUE Tier Breakdown**: contracted vs assigned vs active usage per tier. Switch between grouped and stacked, FUE and users.
2. **FUE Optimization Waterfall**: assigned baseline → dormant users → unused advanced authorizations → role reassignments → net active FUE.
3. **FUE Bloat by Module & Department**: as a bar chart or heatmap.
4. **Digital Access**: the 9 document categories, and a deduplication waterfall from gross to net billable.

**Click any bar, step, cell or headline figure** to open the underlying records. The buttons at the top right of each chart (for example *FUE / Users*, *Grouped / Stacked*, *Bar / Heatmap*) switch the view.

![Executive Dashboard: header with contract line and KPI tiles (demo landscape, ruleset 2026.4)](img/03_dashboard.png)

![The four dashboard charts](img/03b_dashboard_charts.png)

## 7.2 Drill-down drawer and explorer

The drill-down opens as a side panel over the current page, with breadcrumbs, for example `Landscape > Module: MM > Role: Z_MM_BUYER > Cohort: Core-Only > User: JDOE`. Click any breadcrumb to step back. **Full page** opens the same view in the Drill-Down Explorer with a shareable link. Close the panel with ✕ or *Esc*. Rows can also be opened with the keyboard (*Tab* to the row, then *Enter*).

![Drill-down panel: all users with their assigned and active tier, FUE difference and cohort](img/04a_drawer_users.png)

- **Named-user path:** module or department → roles (AGR_1251 rows, which values were actually used, trim proposals) → behavioural cohorts → users → one user's promoting authorization objects and 12-month executed T-Codes with their check surface.
- **Digital Access path:** document category → partner system / technical user → individual documents → audit trail and preceding / follow-on documents.

Every table supports search, sorting, column filters, paging, and **CSV / Excel** export of all matching rows.

![User drill-down: assigned ceiling vs active footprint, savings potential and the authorization that drives the ceiling](img/05_user.png)

**Drill-Down Explorer page.** Menu → **Drill-Down Explorer** shows the same views full page. The buttons in the title bar are the entry points: *Direct FUE: Modules → Roles → Users*, *All consolidated users*, *All roles* and *Digital Access summary*. The breadcrumbs sit above the title.

![Drill-Down Explorer: assigned vs active FUE by module](img/06_explorer.png)

![Role view: tier, members, cohorts, AGR_1251 rows with usage and trim proposals](img/07_role.png)

![Digital Access summary: gross units, follow-on, SAP Passport and batch deductions, net billable per document category](img/08_da.png)

## 7.3 Simulation Studio

The live-impact figures in the page header (pinned, so they stay visible while you scroll) always show baseline vs simulated FUE, FUE saved, net Digital Access documents and the disruption-risk count. Switch between the three modes with the tabs below the header (*Mode A — Manual Simulator*, *Mode B — AI Simulator*, *Mode C — Scenario Comparison*).

**Mode A — Manual Simulator.** Choose a sandbox scenario in the **Sandbox scenario** list (a new sandbox is created with the first change, or click **New sandbox**). Then pick changes in four tabs:

- *Role authorizations*: untick promoting AGR_1251 rows; usage-proven narrowing keeps ACTVT 03 display;
- *Reassign cohorts*: move a group of users to a lower-tier role;
- *Dormant accounts*: select accounts to lock;
- *Digital Access interfaces*: batching slider, isolate a shared user, or reclassify origin.

Each change is added to the **Scenario action list** on the right. It can be switched on and off with its toggle, deleted, and is checked by the **Zero-Disruption Check**: every T-Code executed in the last 12 months must stay authorized, and display access must stay intact.

![Manual Simulator: two changes in the sandbox (an unused authorization removed, 146 dormant accounts locked), with the live impact in the header](img/10_studio_manual.png)

**Mode B — AI Simulator.** Choose *Conservative*, *Balanced* or *Aggressive*, optionally set a target FUE saving, and click **Run AI Simulation**. Each recommendation card shows the explanation, confidence, exact savings and its Zero-Disruption result. Use **Inspect affected users** to drill in, or **Clone AI Plan to Manual Sandbox** to fine-tune the plan.

**Mode C — Scenario Comparison.** Compares Baseline vs a manual and an AI scenario side by side, with charts and a table of savings by action type.

![AI Simulator: Balanced plan with 12 zero-disruption actions, baseline vs simulated charts and the explainable recommendation cards](img/12c_ai_cards.png)

![Scenario Comparison: baseline, manual and AI scenarios side by side, with the comparison report button](img/13_studio_compare.png)

**Runbook export.** **PFCG/SU10 Runbook** downloads step-by-step remediation instructions (Markdown, or CSV with one line per user or authorization row) to execute DEV → QAS → PRD. After go-live, load a new snapshot and compare to confirm realised savings.

**Client report from the Studio.** After an AI run or a manual scenario, **Client report (PDF)** next to the runbook buttons produces the client PDF with that scenario as the recommended plan. In Comparison mode, **Download comparison report (PDF)** includes all compared scenarios.

## 7.4 Client Reports

Menu → **Client Reports** produces a client-ready PDF on the whole finding set and optimisation scope.

1. Fill in client name, prepared by, title, and optionally a price per FUE per year and currency (used for the indicative annual value).
2. Tick the scenarios to include (default: the newest scenario per AI strategy and the newest manual scenario) and pick the recommended plan.
3. Leave **Write narrative with AI** on to have Claude write the executive summary, findings, recommendations, roadmap, risks and next steps. The status card shows whether AI is configured (model, default `claude-opus-5-5`). Without an API key, or if the call fails, the report uses a rule-based narrative and says so.
4. Click **Generate report**. A progress indicator shows each step. Check the warnings (shown as message strips): any number in the AI text that does not match the computed facts is listed. Edit the executive summary if needed and click **Apply edits to PDF**.
5. **Download PDF**, or **Facts** for the raw figures (JSON). The PDF preview on the right shows the finished report.

![Client Reports after Generate report: report details, AI status (here without an API key, so the rule-based narrative is used), narrative and PDF preview](img/15c_reports.png)

All tables, charts and figures in the PDF are computed by the engines; the AI writes prose only. The report always includes the ruleset caveat (which FUE classification ruleset was used and its known limits), so the client sees that tier assignments are an estimate until checked against the contract. For ruleset 2026.4 the caveat lists the classifications that still wait for a contract review (Section 7.5). A report on a snapshot classified with the older 2026.3 ruleset says that warehouse, production order, material master and SE37 were classified above the SAP lists, so assigned FUE may be overstated, and recommends re-running the analysis.

**Administrator setup.** Set `ANTHROPIC_API_KEY` on the server (Wrangler secret for the edge version, environment variable for the enterprise version). Optional: `REPORT_AI_MODEL`, `REPORT_AI_EFFORT`, `REPORT_AI_ENABLED=false`, `ANTHROPIC_BASE_URL`. The key is never sent to the browser. Only aggregated figures are sent to the model: no named (dialog) users, but role names and the top interface technical-user and partner-system names are included. Use **Facts** to see exactly what is sent.

## 7.5 FUE Ruleset

Menu → **FUE Ruleset** shows the classification rules the suite uses to give every AGR_1251 value a tier. The header shows the number of rules per tier; the table lists every rule (authorization object, field, value or range, tier, priority, weight, description) and can be searched, filtered and exported.

![FUE Ruleset page: ruleset RLS-SDG2024-2026.4 with 191 rules (6 Developer, 57 Advanced, 31 Core, 97 Self-Service)](img/16_ruleset.png)

**How a user's tier is set.** Each role's AGR_1251 values (including wildcards such as `*` or `VA*`, and LOW–HIGH ranges) are matched against the rules. A role's tier is the highest tier any of its values hits, and a user's **assigned** tier is the highest tier across all their roles. The **active** tier uses only what the user actually executed in the usage window. Display activity (ACTVT 03) is Self-Service; delete (ACTVT 06) is at least Core and never below the create or change rules on the same object.

**Current ruleset: RLS-SDG2024-2026.4.** It follows the capability lists of the SAP S/4HANA Cloud, private edition (tailored option) Service Description Guide v11 2024, section 5:

| Tier (FUE weight) | Typical activities in this ruleset |
|--------|------------------------------|
| Developer (2.0) | ABAP development tools: SE11, SE38, SE80, creating and changing repository objects |
| Advanced (1.0) | Finance postings, purchasing, cost center planning (KP06), executing function modules (SE37), and everything not in the Core or Self-Service lists |
| Core (0.2) | Sales orders, billing, price maintenance, production BOM, material master maintenance (MM01 / MM02) |
| Self-Service (1/30) | Display and approvals for all capabilities, goods movements, physical inventory, warehouse management (LT01, LT03, LT10, LT12), deliveries, MRP, production orders and confirmations (CO01, CO02, CO11N), time sheets, employee self-services |

> **This is not SAP's official classification.** The ruleset is derived from the published capability lists; it is not SAP's STAR list or the classification of SAP Note 3113382. The following rules are still estimates and should be checked against your contract: PT60 (time evaluation), user and transport administration (SU01, STMS), BW administration (RSA1), and HR master data and payroll (PA30, PA40). Compare the suite's assigned FUE with the SAP Private Cloud Metering figure (Section 2.3.4).

**Ruleset versions and old snapshots.** Every snapshot records the ruleset it was classified with (shown in the dashboard header). Snapshots loaded with an earlier version (`RLS-SDG2024-2026.3` from v1.4–v1.5, or `SAM4U-STAR-2026.2` from v1.3) keep their results. To see a landscape under the current ruleset, load the same extract again as a new snapshot.

## 7.6 ECC → S/4HANA / RISE (new in v1.7)

Menu → **ECC → S/4HANA / RISE** answers two questions for a customer who still runs SAP ECC:

- **AS-IS.** What does the customer own today and how is it used? This covers classic named-user licences (Developer, Professional, Limited Professional, Employee), engines and packages, and indirect use by technical users.
- **TO-BE.** How many FUE would the same landscape need after a move to **S/4HANA on-premise** (perpetual FUE licences) or to **RISE with SAP** (S/4HANA Cloud, private edition, FUE subscription)? What is the difference to a like-for-like conversion?

The page works on the snapshot selected in the shell bar. It uses the data already loaded (USR02, roles, usage, Digital Access) plus two optional inputs: **USR06** (the licence type of each user) and **ECC_LICENSES** (the contracted quantities). See Section 4.2.1. All calculations run in the browser, so changing an assumption updates the page immediately. Your assumptions are remembered in this browser.

> **Everything on this page is an estimate for planning and negotiation.** The suite does not know your contract. The USR06 code table, the conversion map and all prices are assumptions you can and should change. SAP's own figures (LAW for ECC, Private Cloud Metering for RISE) and the contract always take precedence.

### 7.6.1 Page header

The header shows six figures for the selected target:

| Tile | Meaning |
|------|------------------------------|
| ECC named users | Valid users with an ECC licence type today, and below it the licensed quantity from ECC_LICENSES |
| Like-for-like FUE | FUE if every valid ECC user keeps an equivalent licence (ECC type → FUE category through the conversion map) |
| Roles as-is FUE | FUE if roles move unchanged: each user needs the highest FUE category any authorisation in their roles reaches. This equals *Assigned FUE* on the Executive Dashboard. |
| Right-sized FUE | FUE after a clean-up before the move: dormant users get no licence and every other user gets the tier their actual usage needs (zero-disruption basis). Below it, the usage floor (active FUE). |
| Recommended | FUE to contract: the chosen basis plus the buffer, rounded up to a whole FUE |
| vs like-for-like | Saving of the recommendation against like-for-like, in FUE and percent |

The toolbar has **Assessment report (PDF)**, **User mapping (CSV)** and **Reset assumptions** (back to the defaults).

### 7.6.2 Target and assumptions

![ECC → S/4HANA / RISE: header tiles, assumptions card and the TO-BE view for RISE with SAP (demo landscape)](img/22_ecc_tobe.png)

| Setting | Default | Effect |
|------|------|------------------------------|
| **Target** | RISE with SAP | RISE with SAP or S/4HANA on-premise. Changes the wording, the commercial view and the engine notes. The FUE calculation is the same for both, because both use the same FUE weights (Developer 2, Advanced 1, Core 0.2, Self-Service 1/30). |
| **Recommendation basis** | Right-sized | Which TO-BE scenario the recommendation is based on: Like-for-like, Roles as-is or Right-sized |
| **Buffer %** | 10 | Headroom for growth and project users, added on top of the basis before rounding up |
| **Users without licence type** | Professional | How users without a USR06 entry are counted in the AS-IS and in like-for-like. SAP counts unclassified users as Professional in the measurement, so the default is conservative. |
| **Count locked / expired accounts in AS-IS** | on | Shows locked and expired accounts in the AS-IS table. They are never carried into the TO-BE. |

**Show mapping and code table** opens two more tables:

![Conversion map and USR06 code table (both editable)](img/21_ecc_assumptions.png)

- **Conversion map**: which FUE category each ECC type becomes in a like-for-like conversion. Default: Developer → Developer, Professional → Advanced, Limited Professional → Core, Employee → Self-Service.
- **USR06 code table**: which `LIC_TYPE` code means which ECC type. The default is **an assumption** that matches many customer systems: `CA` Developer, `CB` Professional, `CC` Limited Professional, `CD` Employee, `11` and `91` test users (no productive licence in ECC). Descriptive values such as "Professional User" are also recognised. **Check the codes in USMM (*Goto → User types*) of each system** and change the table if your contract uses other codes, for example country-specific or industry user types.

### 7.6.3 AS-IS (ECC)

The **AS-IS (ECC)** tab compares what is licensed with what is used.

![AS-IS: licensed vs named vs active users per ECC type, classification check, indirect use, accounts per system and engines](img/20_ecc_asis.png)

- **Named-user licences** table: per ECC type, the licensed quantity (ECC_LICENSES), valid named users, active users (used in the window), dormant users, locked / expired accounts, **shelfware** (licensed but not used) and **over-use** (more named users than licensed). The chart shows licensed, named and active users side by side.
- **Classification check**: compares each user's ECC type with the type their actual usage needs (the right-sized FUE tier translated back through the conversion map).
  - *Matches use*: correctly classified.
  - *Above use*: the user is classified higher than needed. The move is a chance to licence them cheaper.
  - *Below use*: the user does more than their type allows. This is **an audit exposure in ECC today**, and a like-for-like conversion would carry the gap into the target.
  - *Dormant*: valid users with no activity in the window.
  - *Without type*: users with no USR06 entry, counted as chosen in the assumptions.
- **Indirect use (technical users)**: communication, system and service users (USR02 types B, C, S) by origin, with the documents they created in the window and the billable Digital Access units from the Digital Access engine (Section 7.1).
- **Accounts per system**: USR06 licence types per system label, one row per account, to find systems where USR06 was not maintained.
- **Engines and packages** (from ECC_LICENSES rows with `KIND` = ENGINE): licensed and measured volume and the usage percentage.

### 7.6.4 TO-BE (S/4HANA on-premise or RISE)

The **TO-BE** tab shows the three scenarios side by side, each with users and FUE per category. The card of the scenario used as the recommendation basis is highlighted.

| Scenario | What it assumes | Demo landscape |
|------|------------------------------|------|
| Like-for-like conversion | Every valid ECC user keeps an equivalent licence (conversion map) | 902.3 FUE |
| Authorisation-based (roles as-is) | Roles move unchanged; tier from the FUE ruleset (Section 7.5) | 686.2 FUE |
| Right-sized (clean-up first) | Dormant users removed, roles trimmed to what was used | 553.5 FUE |

Below the cards:

- **Recommended FUE**: users, FUE needed and FUE including the buffer per category, and the contract quantity. On the demo landscape: 553.5 × 1.10 → **609 FUE**. The line under the table shows the usage floor (228.3 FUE, what the users actually executed) and the ECC entitlements expressed in FUE through the conversion map (1,020 FUE).
- **ECC licence type → TO-BE FUE category** matrix: how each ECC type lands after right-sizing. The diagonal is a like-for-like move. Numbers to the right of the diagonal are users who can be licensed lower; numbers to the left are users whose usage needs more than their ECC type.
- **Indirect use in the target**: billable Digital Access units per year and the documents behind them. For S/4HANA and RISE, indirect use is licensed by documents (Digital Access), not by named users.
- **Engines in the target**: for each ECC engine, the S4_TARGET and STATUS from ECC_LICENSES (for example *convert*, *included*, *review*, *retire*), with a note.

![TO-BE for S/4HANA on-premise](img/26_ecc_tobe_onprem.png)

![Engines in the target with their transition status](img/28_ecc_engines_target.png)

### 7.6.5 Delta and cost

The **Delta & cost** tab sets the AS-IS against the recommended TO-BE per category: ECC users, ECC licensed quantity, TO-BE users and FUE, and the difference.

![Delta & cost for RISE with SAP](img/23_ecc_delta_rise.png)

The **commercial view** appears once you enter prices. The suite contains no SAP price list. Enter your contract and offer figures:

- **ECC side**: licence value per Developer, Professional, Limited Professional and Employee user, and the annual maintenance rate. The suite computes the ECC licence value and today's annual maintenance.
- **S/4HANA on-premise**: price per FUE and the **conversion credit** (the share of the ECC licence value SAP credits against the new licences). The suite shows the S/4HANA licence value, the credit, the net additional investment and the new annual maintenance.
- **RISE with SAP**: subscription price per FUE per year and the price per Digital Access unit. The suite shows the annual subscription, including Digital Access, next to today's ECC maintenance.

![Commercial view for RISE with SAP (illustrative prices)](img/23b_ecc_cost_rise.png)

![Commercial view for S/4HANA on-premise with conversion credit (illustrative prices)](img/25_ecc_cost_onprem.png)

> The prices in these screenshots are **illustrative values chosen for the demo**, not SAP list prices. Leave the price fields empty for a volume-only assessment.

### 7.6.6 User mapping

The **User mapping** tab lists every consolidated user: user ID, name, department, ECC type, USR06 code(s), the FUE category under each scenario (like-for-like, roles as-is, right-sized), the classification check result and a one-line finding. It can be searched, filtered and sorted. **User mapping (CSV)** in the toolbar exports the full list for the customer's user-administration team.

![User mapping: one row per user with the ECC type and the TO-BE category](img/24_ecc_users.png)

### 7.6.7 Assessment report (PDF) and MCP

**Assessment report (PDF)** produces a client-ready PDF in the same style as the Client Reports (Section 7.4): summary with the recommendation, AS-IS, TO-BE scenarios and matrix, delta, the commercial view (only if prices were entered), findings, the assumptions and method, and optionally an appendix with the user mapping. The report uses the assumptions currently set on the page.

Claude or an SAP-side agent can run the same assessment through the MCP server (Section 6.0): `get_ecc_transition_assessment` returns the figures and findings, and `generate_ecc_transition_report` writes the PDF. Both accept the same assumptions as the page.

### 7.6.8 Findings and how to use them

The page lists findings automatically, for example: more Professional users than licensed (over-use), licensed but unused Employee licences (shelfware), users classified below their use, dormant users to remove before the move, unclassified users, missing or unknown USR06 codes, the FUE saving of the recommended basis, the Digital Access volume and engines that need a decision.

A typical sequence with a customer:

1. Load the ECC extract with USR06 and ECC_LICENSES. Check the *Accounts per system* table and the *Without type* figure, and fix the code table first.
2. Review the AS-IS with the licence manager: over-use, shelfware and *below use* users are worth settling before the move.
3. Agree the basis. Right-sized is the usual negotiation position, while roles as-is shows what happens without a role clean-up.
4. Enter the contract prices and the SAP offer, then export the PDF and the user mapping.
5. After the move, compare with SAP Private Cloud Metering (RISE) or the S/4HANA measurement (Section 2.3.4).

![The ECC → S/4HANA / RISE page in the dark theme](img/27_ecc_dark.png)

\newpage

# 8. Troubleshooting

| Symptom | Cause | What to do |
|---|---|---|
| "USR02 extract missing" | No file recognised as USR02 | Check the file name contains `USR02`, or that the headers include `BNAME` and `USTYP` |
| File shown red / "unrecognised" in the report | Neither the name nor the headers match a known table | Rename it with the table name (Section 4.3) |
| All users appear dormant | No usage file, wrong system labels, or `LAST_USED` before the window start | Upload the usage file. Use the same system label as in USR02 for that system. Check the extraction date and window. |
| A user appears twice | Different e-mail addresses in different systems, or no USER_ADDR | Align `SMTP_ADDR`, or provide USER_ADDR for every system |
| Roles show tier "None" | AGR_1251 missing for that role, or values not in the ruleset | Upload AGR_1251 for all assigned roles. Upload USOBT_C for custom transactions. |
| Digital Access is zero | Document creators are not B/C/S users in USR02, or documents fall outside the window | Include technical users in USR02. Check `ERNAM` / `USNAM` and the dates. |
| Financial / Material units look too low | `LINE_ITEMS` column missing (1 assumed per document) | Add the line count from BSEG / ACDOCA or MSEG |
| "Ingestion failed" with a message | Data problem reported by the pipeline | Read the message. The snapshot is marked FAILED in the list; fix the files and upload again. |
| Upload is very slow or times out | Very large document extracts | Filter to technical users and the window, or split the upload by system |
| Estimation report (DAC_*) shows no documents | Users entered one by one, or a known bug | Check Note 2933979 and the corrections in Section 2.3.1 |
| ST03N has fewer than 12 months | Retention of monthly aggregates too short | Increase retention (Section 2.2.3). Use a shorter usage window until enough history exists. |
| SAM4U file shown as unrecognised | Name has no `BEXDUSE` and the headers were renamed (for example column texts instead of field names) | Name the file `<SID>__SAM4U_BEXDUSE.txt`, or export with technical field names (SE16N: *Settings → User parameters → Field name*) |
| Many `unknownUser` rows in `sam4u` statistics | Different system label for USR02 and the BEXDUSE file, or the user is locked/excluded | Use the same `<SID>__` prefix for both files. Locked and reference users are skipped on purpose. |
| Fiori users show only transactions after a SAM4U upload | Daily STAD job has not run yet or ran with a too-short step | Check SM37 for the job. Only the ST03N part (`SOURCE` = M) is available until STAD runs have accumulated. |
| Fiori services appear "not authorized" after a SAM4U upload | Roles contain `S_SERVICE` hash values but neither AGR_1251 nor USOBT_C were uploaded with them | Upload AGR_1251 and USOBT_C for the same system, so hash values can be matched |
| Assigned FUE differs from an earlier run of the same data | The snapshot was classified with an older ruleset (see the dashboard header) | Load the extract again as a new snapshot to use RLS-SDG2024-2026.4 (Section 7.5) |
| Fewer Digital Access documents than rows in the extract | The same document was in two tables (for example VBAK and a CDHDR insert) or exported twice | Expected: duplicates count once. See `daStats.duplicates` in the snapshot statistics. |
| FI postings after goods movements or supplier invoices still billed | `AWTYP`, `MJAHR` or `GJAHR` missing, so the `AWKEY` link could not be resolved | Include `AWTYP` and `GJAHR` in BKPF, `MJAHR` in MKPF and `GJAHR` in RBKP (Section 4.2.4) |
| ECC page shows many "unclassified" users | USR06 not uploaded, uploaded with another system label, or `LIC_TYPE` codes not in the code table | Upload USR06 with the same `<SID>__` prefix as USR02. Open *Assumptions → USR06 code table* and add your codes (Section 7.6.2). |
| ECC page says "No ECC_LICENSES extract in this snapshot" | `ECC_LICENSES` not uploaded | Add `ECC_LICENSES.csv` to the upload (Section 4.2.1). The AS-IS still shows measured users, without the licensed comparison. |
| Cost tab shows no money values | No prices entered | Enter the prices from your contract and the SAP offer in *Delta & cost* (Section 7.6.5). The suite has no price list. |
| Page looks dark, or charts hard to read in a printout | Dark theme is switched on | Switch back with the sun button in the shell bar |
| Logged out unexpectedly | Session token expired (12 hours) | Sign in again |

# 9. Pre-load checklist

- [ ] SAP Notes from Section 2.3 checked for your release and implemented (DEV → QAS → PRD)
- [ ] Productive systems and their labels agreed (Section 2.2.1)
- [ ] Read-only extraction user with authorizations; password hash columns excluded (2.2.2)
- [ ] 12 months of usage history confirmed, or usage window adjusted (2.2.3)
- [ ] Technical users mapped to partner systems and origin categories (2.2.4)
- [ ] Contract values to hand (2.2.5)
- [ ] Data-protection approval; pseudonymisation applied consistently if required (2.2.6)
- [ ] Files named `<SID>__<TABLE>.csv`, UTF-8, required columns present (4.2, 4.3)
- [ ] `LINE_ITEMS` added to BKPF and MKPF; `BUKRS`, `GJAHR`, `AWTYP` in BKPF, `MJAHR` in MKPF, `GJAHR` in RBKP (4.2.4)
- [ ] Usage method chosen (4.4 Step 5: A, B or C). For Method C: daily `/SAM4U/BEX_ACTIVE_USE_ANALYSIS` job running, "only classified records" option off, and "Delete Active Usage Data" never ticked
- [ ] Test run with the demo extract pack done (3.1)
- [ ] SAP Digital Access estimation report run for reconciliation (4.4 Step 7)
- [ ] For an ECC transition assessment: USR06 exported and `ECC_LICENSES.csv` prepared from the contract / LAW (4.2.1)

# 10. Glossary

| Term | Meaning |
|---|---|
| **FUE** | Full Use Equivalent, the RISE licence metric. Weights: Developer 2.0, Advanced 1.0, Core 0.2, Self-Service 1/30 (0.0333…) per user. |
| **Assigned ceiling** | The highest tier a user's assigned roles allow |
| **Active usage footprint** | The highest tier actually needed by what the user executed in the usage window |
| **Promoting authorization** | An AGR_1251 value that raises a role to Core tier or above |
| **Dormant candidate** | A dialog user with zero executions in the usage window |
| **Cohort** | A group of users by how their usage compares with their ceiling (Right-Sized, Core-Only, Self-Service-Only, Dormant, …) |
| **Digital Access** | SAP licensing of documents created indirectly by third-party systems, across 9 document categories |
| **SAP Passport** | Trace header identifying the calling SAP application; used as exemption evidence |
| **Zero-Disruption Check** | Verification that a change keeps every executed T-Code authorized and display access intact |
| **Snapshot** | One immutable, tenant-isolated load of SAP data |
| **ECC named-user types** | Classic SAP Business Suite user licences: Developer, Professional, Limited Professional, Employee (ESS). Recorded per user in USR06 `LIC_TYPE` by USMM. |
| **Like-for-like** | TO-BE basis that converts each ECC licence type to an FUE category through the conversion map, without looking at roles |
| **Right-sized** | TO-BE basis that gives dormant users no licence and every other user the tier their actual usage needs |
| **Conversion credit** | The share of the ECC licence value SAP credits against new S/4HANA licences in a contract conversion. A negotiated value: enter your own. |
| **LAW** | SAP License Administration Workbench, which consolidates USMM results across systems for the annual measurement |
| **Ruleset** | The versioned table of rules that gives every authorization value an FUE tier. Current version RLS-SDG2024-2026.4 (Section 7.5). |
| **AWTYP / AWKEY** | Reference transaction and reference key in BKPF; together they point to the document that created an FI posting |
| **MCP** | Model Context Protocol. Used by the suite MCP server (Section 6.0) and by the planned direct-connection connector (Sections 6.1–6.7) |
| **SAM4U / `/SAM4U/BEXDUSE`** | Third-party extractor add-on and its table of active usage per user × object (transactions, RFC, reports, OData, WebDynpro), filled from ST03N and STAD. Accepted as usage input (Section 4.4 Step 5, Method C). |
