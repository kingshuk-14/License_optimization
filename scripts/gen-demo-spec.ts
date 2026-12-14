// Exports the static Demo Enterprise Landscape spec (roles, composites, departments, names,
// org values, interfaces) to a JSON resource consumed by the Java DemoLandscapeGenerator,
// guaranteeing both stacks generate byte-identical SAP extracts.
import { writeFileSync, mkdirSync } from 'node:fs'
import { COMPOSITES, DEPTS, FIRST, IFACES, LAST, ORG, ROLE_SPECS, DEMO_EXTRACTION_DATE, DEMO_WINDOW_START, DEMO_ECC_LICENSES } from '../shared/demo'
mkdirSync('backend/src/main/resources/demo', { recursive: true })
writeFileSync('backend/src/main/resources/demo/demo-landscape-spec.json', JSON.stringify({
  extractionDate: DEMO_EXTRACTION_DATE, windowStart: DEMO_WINDOW_START, seed: 20261130,
  roleSpecs: ROLE_SPECS, composites: COMPOSITES, departments: DEPTS, firstNames: FIRST, lastNames: LAST, org: ORG, interfaces: IFACES,
  // v1.7: ECC entitlements of the demo (ECC_LICENSES extract)
  eccLicenses: DEMO_ECC_LICENSES
}, null, 1))
console.log('spec written')
