// OpenAPI 3.1 description of the edge API (served at /api/openapi.json, UI at /api/docs).
// The Spring Boot backend exposes the identical contract via springdoc-openapi.
const bearer = [{ bearerAuth: [] }]
const p = (name: string, where: 'path' | 'query' = 'path', type = 'string', required = where === 'path') => ({ name, in: where, required, schema: { type } })
const page = [p('page', 'query', 'integer'), p('size', 'query', 'integer'), p('sort', 'query'), p('dir', 'query'), p('q', 'query')]
const ok = { '200': { description: 'OK' } }
const op = (tag: string, summary: string, parameters: any[] = [], body?: any) => ({
  tags: [tag], summary, security: bearer, parameters, responses: ok,
  ...(body ? { requestBody: { required: true, content: { 'application/json': { schema: body } } } } : {})
})
const obj = (props: Record<string, string>) => ({ type: 'object', properties: Object.fromEntries(Object.entries(props).map(([k, t]) => [k, { type: t }])) })

export const openApiSpec = {
  openapi: '3.1.0',
  info: { title: 'RISE & S/4HANA License Optimization Suite API', version: '1.0.0', description: 'Direct FUE + SAP Digital Access optimization: ingestion, drill-down analytics, manual & AI simulation.' },
  components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
  paths: {
    '/api/auth/register': { post: { tags: ['Auth'], summary: 'Register tenant + admin', responses: ok, requestBody: { content: { 'application/json': { schema: obj({ tenantName: 'string', email: 'string', password: 'string', fullName: 'string' }) } } } } },
    '/api/auth/login': { post: { tags: ['Auth'], summary: 'Login (returns JWT)', responses: ok, requestBody: { content: { 'application/json': { schema: obj({ email: 'string', password: 'string' }) } } } } },
    '/api/auth/demo': { post: { tags: ['Auth'], summary: 'One-click demo tenant login', responses: ok } },
    '/api/auth/me': { get: op('Auth', 'Current principal') },
    '/api/ruleset': { get: op('Contracts', 'Active FUE classification ruleset') },
    '/api/contracts': { get: op('Contracts', 'List contracts'), post: op('Contracts', 'Create contract', [], obj({ contractName: 'string', contractedFue: 'number', contractedDigitalDocs: 'number', contractStartDate: 'string', contractEndDate: 'string' })) },
    '/api/contracts/{id}': { put: op('Contracts', 'Update contract', [p('id')], obj({ contractedFue: 'number' })) },
    '/api/snapshots': { get: op('Snapshots', 'List snapshots') },
    '/api/snapshots/{id}': { delete: op('Snapshots', 'Delete snapshot', [p('id')]) },
    '/api/snapshots/demo': { post: op('Snapshots', 'Seed Enterprise Demo Landscape (1,200 users / 3 SIDs / 45 roles)') },
    '/api/snapshots/demo/extract-pack': { get: op('Snapshots', 'Download demo SAP extract pack (ZIP of CSV)') },
    '/api/snapshots/upload': { post: { tags: ['Snapshots'], summary: 'Upload SAP extracts (CSV/TSV/XML/ZIP)', security: bearer, responses: ok, requestBody: { content: { 'multipart/form-data': { schema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string', format: 'binary' } }, snapshotName: { type: 'string' }, extractionDate: { type: 'string' }, windowMonths: { type: 'integer' }, contractId: { type: 'integer' } } } } } } } },
    '/api/analytics/{snapshotId}/overview': { get: op('Analytics', 'Contract overview (KPIs, tiers, waterfall, modules, DA)', [p('snapshotId')]) },
    '/api/analytics/drilldown/{snapshotId}/modules': { get: op('Drill-Down', 'Level 1: modules or departments', [p('snapshotId'), p('by', 'query')]) },
    '/api/analytics/drilldown/{snapshotId}/roles': { get: op('Drill-Down', 'Level 2: roles', [p('snapshotId'), p('module', 'query'), p('department', 'query'), p('tier', 'query'), p('q', 'query')]) },
    '/api/analytics/drilldown/{snapshotId}/roles/{role}': { get: op('Drill-Down', 'Role detail: AGR_1251 rows, trim proposals, members', [p('snapshotId'), p('role')]) },
    '/api/analytics/drilldown/{snapshotId}/cohorts': { get: op('Drill-Down', 'Level 3: behavioral cohorts', [p('snapshotId'), p('module', 'query'), p('role', 'query'), p('department', 'query')]) },
    '/api/analytics/drilldown/{snapshotId}/users': { get: op('Drill-Down', 'Level 4: consolidated users (paginated)', [p('snapshotId'), ...page, p('module', 'query'), p('department', 'query'), p('role', 'query'), p('cohort', 'query'), p('assignedTier', 'query'), p('activeTier', 'query'), p('waterfall', 'query'), p('ids', 'query')]) },
    '/api/analytics/drilldown/{snapshotId}/users/{userId}': { get: op('Drill-Down', 'Level 5: user detail — promoting auths + executed T-Codes', [p('snapshotId'), p('userId')]) },
    '/api/analytics/drilldown/{snapshotId}/excluded': { get: op('Drill-Down', 'Locked / expired accounts excluded from FUE', [p('snapshotId')]) },
    '/api/analytics/drilldown/{snapshotId}/da/interfaces': { get: op('Digital Access', 'Technical users / partner systems', [p('snapshotId'), p('docType', 'query')]) },
    '/api/analytics/drilldown/{snapshotId}/da/monthly': { get: op('Digital Access', 'Monthly gross vs net units', [p('snapshotId'), p('docType', 'query'), p('interfaceId', 'query')]) },
    '/api/analytics/drilldown/{snapshotId}/da/documents': { get: op('Digital Access', 'Individual SAP documents (paginated)', [p('snapshotId'), ...page, p('docType', 'query'), p('interfaceId', 'query'), p('excluded', 'query'), p('month', 'query')]) },
    '/api/analytics/drilldown/{snapshotId}/da/documents/{docNumber}': { get: op('Digital Access', 'Document deduplication audit trail + VBFA chain', [p('snapshotId'), p('docNumber')]) },
    '/api/simulations/workbench/{snapshotId}': { get: op('Simulation', 'Manual workbench data (roles, cohorts, dormant users, interfaces)', [p('snapshotId')]) },
    '/api/simulations/preview/{snapshotId}': { post: op('Simulation', 'Stateless what-if evaluation', [p('snapshotId')], obj({ actions: 'array' })) },
    '/api/simulations/scenarios': { get: op('Simulation', 'List scenarios', [p('snapshotId', 'query')]), post: op('Simulation', 'Create manual sandbox', [], obj({ snapshotId: 'integer', scenarioName: 'string' })) },
    '/api/simulations/scenarios/{id}': { get: op('Simulation', 'Scenario with live impact', [p('id')]), patch: op('Simulation', 'Rename', [p('id')], obj({ scenarioName: 'string' })), delete: op('Simulation', 'Delete', [p('id')]) },
    '/api/simulations/scenarios/{id}/actions': { post: op('Simulation', 'Add action(s)', [p('id')], obj({ actionType: 'string', params: 'object', enabled: 'boolean' })) },
    '/api/simulations/scenarios/{id}/actions/{actionId}': { patch: op('Simulation', 'Toggle / edit action', [p('id'), p('actionId')], obj({ enabled: 'boolean', params: 'object' })), delete: op('Simulation', 'Remove action', [p('id'), p('actionId')]) },
    '/api/simulations/ai/run': { post: op('Simulation', 'Run AI optimizer', [], obj({ snapshotId: 'integer', profile: 'string', targetFueReduction: 'number' })) },
    '/api/simulations/scenarios/{id}/clone': { post: op('Simulation', 'Clone (AI) plan to manual sandbox', [p('id')]) },
    '/api/simulations/compare': { get: op('Simulation', 'Baseline vs scenarios', [p('ids', 'query')]) },
    '/api/simulations/scenarios/{id}/runbook': { get: op('Simulation', 'PFCG / SU10 runbook (md|csv)', [p('id'), p('format', 'query')]) },
    '/api/reports/config': { get: op('Reports', 'AI narrative availability (provider, model; never the key)') },
    '/api/reports/narrative': { post: op('Reports', 'AI-written narrative for a client report (Claude). Returns narrative=null with a reason when no API key is configured; the client then uses the deterministic writer.', [], obj({ facts: 'object' })) },
    '/api/ecc/{snapshotId}': { get: op('ECC transition', 'ECC licence AS-IS data (v1.7): consolidated users with FUE tiers, every SAP account with its USR06 licence type, technical users, Digital Access per document type and ECC entitlements. The AS-IS / TO-BE assessment is computed from it by shared/ecc.ts.', [p('snapshotId')]) },
  }
}
