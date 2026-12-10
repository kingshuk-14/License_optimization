# v1.5 — Client PDF reports, Studio report download, MCP server (2026-12-10)

Built on v1.4 with the ruleset fix (v1.4-rulefix) merged. Earlier packages are unchanged.

## New
1. **Client Reports** (menu → Client Reports). Generates a client-ready PDF on the full findings and optimisation scope: cover with KPIs, executive summary, licence position, gap by module/department/role, Digital Access, optimisation scope (scenarios, recommended plan, largest actions), recommendations, roadmap, risks and ruleset caveats, next steps, appendices (findings, method). Preview in the page, edit the executive summary, download the PDF or the facts JSON.
2. **Report download in Simulation Studio.** "Client report (PDF)" next to the runbook buttons after an AI or manual run; "Download comparison report (PDF)" in Comparison mode.
3. **AI narrative.** The server calls Claude (default `claude-opus-5-5`, set by `REPORT_AI_MODEL`) with the computed facts and a JSON schema; the model writes prose only, every table and figure comes from the engines. A number guard flags any figure in the prose that is not in the facts. With no `ANTHROPIC_API_KEY`, or on failure, a rule-based narrative is used and the report says which one it is. Endpoints `GET /api/reports/config`, `POST /api/reports/narrative` on both the edge (TS SDK) and Spring (Java SDK) back ends.
4. **MCP server** (`mcp/`). 20 tools, resources and prompts for Claude Desktop / Claude Code / claude.ai connectors and SAP-side MCP agents; stdio or Streamable HTTP (bearer token, origin allow-list, read-only switch, upload sandbox). `generate_client_report` produces the same PDF. `docker compose --profile mcp up`. See `mcp/README.md`.

## Merged / fixed
- Ruleset fix RLS-SDG2024-2026.3 (191 rules, V6 / D1 0003) merged; generated files rebuilt with the repo scripts and byte-identical to the rulefix package. No new migrations in v1.5.
- Edge: the demo contract picked up the D1 column default 0.0333 for Self-Service; it now writes the exact 1/30 weight.

## Tests (all pass)
- `npm test`: 34 (18 v1.4 + 6 ruleset + 10 report).
- `npm run test:mcp`: 6. Typecheck clean (root, frontend, mcp); frontend build OK.
- `mvn test`: 31 (incl. Flyway 6 migrations, API integration with report endpoints, Claude narrative service against a mock).
- Edge run (wrangler + D1) and `docker compose up` (postgres, backend, frontend, mcp): demo assigned 930.87 / active 276.63 FUE; AI plans −263.1 / −335.97 / −396.13 FUE. Report generated in the browser (Client Reports page) and over MCP HTTP; unauthenticated MCP call rejected (401).

## Limits
- The Claude call was tested only against a local mock of the Messages API (no API key in the build environment). Set `ANTHROPIC_API_KEY` and generate one report to confirm the live path.
- The Studio report button was checked for rendering; the full click-through was tested on the Client Reports page, which uses the same code.
- PDF uses the standard PDF fonts: Latin-1 text only (other characters are replaced).
- The MCP server uses one suite service account (single tenant per MCP instance). The direct SAP RFC connector (manual §6.1–6.7) is still planned; SAP data still enters by upload.
- Docker builds in the build environment needed proxy certificate workarounds outside the project files; the shipped Dockerfiles are standard.
- Nothing was deployed.
