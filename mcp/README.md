# RISE Licence Suite MCP server (v1.7)

A Model Context Protocol server that lets Claude (Claude Desktop, Claude Code, claude.ai custom connectors) or an SAP-side agent (for example SAP Joule / BTP AI Core agents that speak MCP) work with the suite: read the licence position, drill into roles, users and Digital Access, run the AI optimiser, compare scenarios, export runbooks and produce the client PDF report.

It talks to the suite's REST API (edge or Spring Boot) with a service account. It does **not** open an RFC connection to SAP; SAP data still enters the suite through upload (manual, API, or the `upload_sap_extracts` tool). A direct SAP RFC connector remains a planned item (User Manual §6).

## Tools
Read-only: `list_snapshots`, `get_licence_overview`, `list_roles`, `get_role`, `list_users`, `get_user`, `list_da_interfaces`, `list_da_documents`, `get_ruleset`, `list_scenarios`, `get_scenario`, `compare_scenarios`, `get_runbook`, `preview_actions`, `get_report_facts`.
Write (hidden when `MCP_READ_ONLY=true`): `run_ai_optimization`, `create_manual_scenario`, `upload_sap_extracts`, `load_demo_landscape`.
Report: `generate_client_report` writes the PDF to `MCP_REPORT_DIR` and returns it as an embedded resource. The narrative comes from (1) text the calling assistant passes in, else (2) the suite's server-side Claude call, else (3) the rule-based narrative. Numbers in the prose are checked against the facts and mismatches are returned as warnings.
ECC → S/4HANA / RISE (v1.7): `get_ecc_transition_assessment` (read-only) returns the AS-IS ECC named-user position (USR06 licence types consolidated per person, entitlements vs use, classification check, technical users, Digital Access, engines) and the TO-BE FUE projection for RISE with SAP or S/4HANA on-premise (like-for-like, roles as-is, right-sized), the recommended FUE quantity and the delta. Parameters: `target`, `basis`, `bufferPct`, `unclassifiedAs`, `codeMap`, `conversionMap`, `countInactiveInAsIs`, optional `prices`; `includeUsers` appends the per-user CSV. `generate_ecc_transition_report` renders the same assessment as a PDF into `MCP_REPORT_DIR`. 22 tools in total.
Resources: `rise://snapshots`, `rise://snapshots/{id}/overview`, `rise://ruleset`, `rise://reports/{file}`. Prompts: `client_report`, `licence_review`.

## Environment
| Variable | Meaning |
|---|---|
| `SUITE_API_URL` | Suite base URL (default `http://localhost:8080`) |
| `SUITE_EMAIL` / `SUITE_PASSWORD` | Service account (recommended: an ANALYST user) |
| `SUITE_TOKEN` | Alternative: a ready JWT |
| `SUITE_DEMO=true` | Evaluation only: use the demo workspace login |
| `MCP_READ_ONLY` | `true` hides the write tools |
| `MCP_REPORT_DIR` | Where PDFs are written (default `./mcp-reports`) |
| `MCP_UPLOAD_DIR` | If set, `upload_sap_extracts` may read `path` files only inside this folder |
| `MCP_AUTH_TOKEN` | HTTP mode: required bearer token, at least 24 characters |
| `MCP_PORT` / `MCP_HOST` | HTTP mode listen address (default `127.0.0.1:8765`) |
| `MCP_ALLOWED_ORIGINS` | HTTP mode: comma-separated browser origins allowed (none by default) |

## Claude Desktop / Claude Code (stdio)
```bash
cd mcp && npm install
```
`claude_desktop_config.json`:
```json
{
  "mcpServers": {
    "rise-licence-suite": {
      "command": "npx",
      "args": ["tsx", "/path/to/suite/mcp/src/server.ts"],
      "env": { "SUITE_API_URL": "http://localhost:8080", "SUITE_EMAIL": "analyst@example.com", "SUITE_PASSWORD": "…", "MCP_READ_ONLY": "true" }
    }
  }
}
```
Claude Code: `claude mcp add rise-licence-suite -e SUITE_API_URL=http://localhost:8080 -e SUITE_DEMO=true -- npx tsx /path/to/suite/mcp/src/server.ts`

## Remote (Streamable HTTP) for SAP-side agents and claude.ai connectors
```bash
MCP_AUTH_TOKEN=$(openssl rand -hex 24) docker compose --profile mcp up -d   # → http://<host>:8765/mcp, /healthz
```
Clients send `Authorization: Bearer <MCP_AUTH_TOKEN>`. Put it behind TLS (reverse proxy) before exposing it beyond localhost. The service is stateless; each request is authenticated.

## Tests
`npm test` (6 tests against a fake suite), `npm run typecheck`.
