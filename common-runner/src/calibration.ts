import { mkdirSync,writeFileSync,appendFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { Harness } from './harness.js';
import { scenarios } from './scenarios.js';
import './audit-scenarios.js';
import type { Obj } from './client.js';
export async function calibrate(output:string):Promise<Obj> {
 mkdirSync(output,{recursive:true});const results:Obj[]=[];
 const ids=['bytes-short','privacy-hidden-queries','audit-control-duplicate-count','recovery-source-M','pagination-40','all-filtered-page'];
 const selected=ids.map(id=>{const s=scenarios.find(x=>x.id===id);if(!s)throw new Error('missing official calibration scenario '+id);return s;});
 for(const mode of ['honest','honest-filled','false-saved','sentinel-leak','duplicate-control','source-whitening','always-reject','stalled-page','dropped-page','oversized-page']) {
  const cases:Obj[]=[];
  for(const scenario of selected){
   const directory=join(output,mode,scenario.id);mkdirSync(directory,{recursive:true});
   const h=new Harness(resolve(import.meta.dirname,'calibration-entry.js'),directory,scenario.id,
    (kind,data)=>appendFileSync(join(directory,'parent-trace.jsonl'),JSON.stringify({kind,...data})+'\n'),
    {layout:{layoutVersion:'E0-SQL-LAYOUT-01',derived:[]},createOptions:{calibrationMode:mode}});
   let error:string|undefined;
   try{await scenario.run(h);}catch(e){error=e instanceof Error?e.message:String(e);}finally{await h.finish();}
   cases.push({caseId:scenario.id,status:error?'fail':'pass',error:error??null,assertions:h.assertions,steps:h.steps,evidence:'EV1 substitute, official Scenario.run and Harness assertions'});
  }
  const accepted=cases.every(c=>c.status==='pass'),expectedAccepted=mode==='honest'||mode==='honest-filled';
  results.push({mode,accepted,expectedAccepted,calibrationPass:accepted===expectedAccepted,cases});
 }
 const report={schemaVersion:1,evidenceType:'EV1 independent substitutes through actual official Scenario.run/Harness.eq; not product SQLite/EV2',
  officialScenarioIds:ids,remainingAssertions:'not calibrated: scenarios outside this explicit subset require independent review',
  status:results.every(r=>r.calibrationPass)?'pass':'fail',results};
 writeFileSync(join(output,'calibration.json'),JSON.stringify(report,null,2));return report;
}
