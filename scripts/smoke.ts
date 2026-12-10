import { generateDemoLandscape, DEMO_EXTRACTION_DATE } from '../shared/demo'
import { ingestTables } from '../shared/ingest'
import { DEFAULT_WEIGHTS } from '../shared/types'
import { LicenseModel } from '../shared/engine'
import { runAiOptimizer } from '../shared/ai'
let t=Date.now()
const d = generateDemoLandscape()
console.log('gen ms', Date.now()-t, Object.fromEntries(Object.entries(d.tables).map(([k,v])=>[k,v.length])))
t=Date.now()
const r = ingestTables(d.tables, { extractionDate: DEMO_EXTRACTION_DATE, windowMonths: 12, weights: DEFAULT_WEIGHTS })
console.log('ingest ms', Date.now()-t, JSON.stringify(r.stats))
const u=r.model.users
const sum=(f:(x:any)=>number)=>u.reduce((s,x)=>s+f(x),0)
console.log('users',u.length,'assigned',sum(x=>x.assignedWeight).toFixed(1),'active',sum(x=>x.activeWeight).toFixed(1),'dormant',u.filter(x=>x.dormant).length)
const tiers:any={};for(const x of u){tiers[x.assignedTier]=(tiers[x.assignedTier]||0)+1};console.log('assignedTiers',tiers)
const at:any={};for(const x of u){at[x.activeTier]=(at[x.activeTier]||0)+1};console.log('activeTiers',at)
const co:any={};for(const x of u){co[x.cohort]=(co[x.cohort]||0)+1};console.log('cohorts',co)
const tr=(r.model as any).trimmed as Map<number,any>; let tw=0; for(const x of u) tw+= x.dormant?0:tr.get(x.id).trimmedWeight; console.log('trimmed non-dormant', tw.toFixed(1))
let da=0; for(const a of r.model.daAgg) da+=a.weightedUnits; console.log('DA net',da.toFixed(1))
const unauth=[...tr.values()].filter(x=>x.unauthorized.length).length; console.log('users w/ unauthorized exec', unauth)
const lm=new LicenseModel(r.model)
for (const p of ['CONSERVATIVE','BALANCED','AGGRESSIVE'] as const){ t=Date.now(); const plan=runAiOptimizer(lm,p,null,DEMO_EXTRACTION_DATE); console.log(p,'ms',Date.now()-t, plan.summary, plan.actions.length, 'risk',plan.impact.disruptionRiskCount); if(p==='BALANCED') plan.actions.slice(0,40).forEach(a=>console.log('  ',a.title, a.confidence))}
