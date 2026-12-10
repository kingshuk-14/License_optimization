// Exports the client-report narrative prompt and JSON schema (shared/report.ts) for the Spring Boot backend,
// so both backends send Claude exactly the same instructions. Run: npx tsx scripts/gen-report-prompt.ts
import { mkdirSync, writeFileSync } from 'node:fs'
import { DEFAULT_REPORT_MODEL, NARRATIVE_JSON_SCHEMA, NARRATIVE_SYSTEM_PROMPT, REPORT_VERSION, buildNarrativeUserMessage } from '../shared/report'

const userTemplate = buildNarrativeUserMessage({ __facts__: true } as any).replace(JSON.stringify({ __facts__: true }), '{{FACTS}}')
const out = { reportVersion: REPORT_VERSION, defaultModel: DEFAULT_REPORT_MODEL, system: NARRATIVE_SYSTEM_PROMPT, userTemplate, schema: NARRATIVE_JSON_SCHEMA }
const dir = new URL('../backend/src/main/resources/report/', import.meta.url)
mkdirSync(dir, { recursive: true })
writeFileSync(new URL('narrative-prompt.json', dir), JSON.stringify(out, null, 2) + '\n')
console.log('wrote backend/src/main/resources/report/narrative-prompt.json')
