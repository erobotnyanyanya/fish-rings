import {randomBytes,randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';

const plugin=resolve(import.meta.dirname,'../../../integrations/dsh-cognition-plugin');
export function createCognitionLink(db,root){
 db.exec('CREATE TABLE IF NOT EXISTS cognition_link(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL)');
 const get=()=>{const r=db.prepare('SELECT data FROM cognition_link WHERE slot=1').get();return r?JSON.parse(r.data):null;};
 const save=v=>db.prepare('INSERT INTO cognition_link VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET data=excluded.data').run(JSON.stringify(v));
 function state(){const c=get();return c?{prepared:true,installPath:c.installPath,port:c.port,route:c.route??null}:{prepared:false};}
 async function request(path,b,signal){
  const c=get();if(!c)throw Error('link_not_ready');
  try{const r=await fetch('http://127.0.0.1:'+c.port+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+c.pairCode},body:JSON.stringify(b),redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(path==='/call'?70000:10000)]):AbortSignal.timeout(10000)});
   const bytes=await r.text();if(bytes.length>150000)throw Error('link_failed');const result=JSON.parse(bytes);if(!r.ok)throw Error('link_failed');return result;
  }catch{throw Error('link_unavailable');}
 }
 return {state,prepare({port=49177}={}){
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('cognition_invalid');
  if(get())return state();
  const pairCode=randomBytes(32).toString('hex'),dir=join(root,'dsh-link-'+randomUUID());mkdirSync(dir);
  for(const f of ['package.json','index.mjs','README.md'])writeFileSync(join(dir,f),readFileSync(join(plugin,f)),{flag:'wx'});
  writeFileSync(join(dir,'cordis.patch.yml'),'- insert:\n    - id: fish-rings-link\n      name: dsh-fish-rings-link\n      config:\n        port: '+port+'\n        pairCode: "'+pairCode+'"\n        timeoutMs: 60000\n',{flag:'wx'});
  save({port,pairCode,installPath:dir});return state();
 },async models(){const r=await request('/models',{});if(!r.ok||!Array.isArray(r.routes))throw Error('link_unavailable');return r;},
 async choose(b){const routes=(await this.models()).routes;if(!routes.some(r=>r.provider===b.provider&&r.model===b.model))throw Error('link_route_missing');
  if(b.reasoningEffort!==undefined&&(typeof b.reasoningEffort!=='string'||b.reasoningEffort.length>60))throw Error('cognition_invalid');
  const c=get();c.route={provider:b.provider,model:b.model,...(b.reasoningEffort?{reasoningEffort:b.reasoningEffort}:{})};save(c);return state();},
 lookupBackground:({id,receiptKey})=>request('/receipt',{attemptId:id,receiptKey}),
 async callBackground(a,signal){
  const c=get();if(!c?.route||!['journal','high','max'].includes(a.effort))throw Error('link_route_missing');
  const reasoningEffort=a.effort==='journal'?(c.route.reasoningEffort??'high'):a.effort;
  return request('/call',{attemptId:a.id,receiptKey:a.receiptKey,...c.route,reasoningEffort,maxTokens:2048,messages:a.wire.messages,tools:[]},signal);
 },
 async call(a,signal){const c=get();if(!c?.route)throw Error('link_route_missing');
  if(JSON.stringify(c.route)!==JSON.stringify(a.route))throw Error('link_route_changed');
  const cancel=()=>{request('/cancel',{attemptId:a.id}).catch(()=>{});};signal?.addEventListener('abort',cancel,{once:true});
  try{return await request('/call',{attemptId:a.id,...a.route,maxTokens:1024,messages:a.wire.messages,tools:[]},signal);}finally{signal?.removeEventListener('abort',cancel);}
 }};
}
