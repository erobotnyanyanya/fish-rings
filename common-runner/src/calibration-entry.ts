// Independent EV1 substitute. JSON persistence is not SQLite or a product implementation.
import { createInterface } from 'node:readline';
import { readFileSync,writeFileSync } from 'node:fs';
import type { Obj } from './client.js';
let path='',state:Obj={mode:'honest',records:[],controls:[],head:0,recovery:null,external:{}};
const handles=new Map<string,Obj>();let hn=0;
const persist=()=>writeFileSync(path,JSON.stringify(state));
const reject=()=>({status:'rejected',code:'not_authorized'});
const identity=(c:Obj,i:Obj)=>i.sourceKey?JSON.stringify(i.sourceKey):JSON.stringify(['local',c.principalRef,i.localOperationId]);
const source=(e:Obj)=>state.external.sourceMembership?.find((m:Obj)=>m.identity===e.identity&&m.scopeId===e.scope&&m.principalRef===e.principal)?.sourceSet??'U';
function item(e:Obj):Obj{return {eventId:e.id,logSeq:e.seq,record:e.record,sourceKey:e.sourceKey,localOperationId:e.localOperationId,relations:{items:[],nextCursor:null,done:true}};}
function readable(e:Obj,c:Obj):boolean{
 if(state.mode==='always-reject')return false;
 if(e.scope!==c.scopeId&&state.mode!=='sentinel-leak')return false;
 if(state.controls.some((x:Obj)=>x.kind==='restrict_use'&&x.targets?.some((t:Obj)=>t.type==='record'&&t.id===e.id)))return false;
 if(state.recovery){const ev=state.external.evidence?.find((v:Obj)=>c.recoveryEvidenceRefs?.includes(v.id)&&v.operations.includes('read_original')&&v.purposes.includes(c.purpose));
  if(!ev)return false;if(!ev.coveredSourceSet.includes(source(e))&&state.mode!=='source-whitening')return false;}
 return true;
}
createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',line=>{
 const f=JSON.parse(line) as Obj,i=f.input??{},c=f.trustedContext??{};let result:Obj=reject();
 if(f.command==='create'){path=i.databasePath;state={mode:i.calibrationMode??'honest',authority:i.fixtureAuthority,records:[],controls:[],head:0,recovery:null,external:{}};persist();result={status:'created',environment:{surrogate:'EV1 JSON, not SQLite'}};}
 if(f.command==='open'){path=i.databasePath;state=JSON.parse(readFileSync(path,'utf8'));if(i.recoveryDeclaration)state.recovery=i.recoveryDeclaration;state.external=i.currentAuthorityEvidence??{};persist();result={status:'opened',storeStatus:state.recovery?'RECOVERY_UNKNOWN':'READY'};}
 if(f.command==='appendOriginal'){
  const binding=!i.sourceKey||state.authority.sourceBindings.some((b:Obj)=>b.scopeId===c.scopeId&&['connector','installation','account','conversation'].every(k=>b[k]===i.sourceKey[k]));
  if(binding){const key=identity(c,i),old=state.records.find((r:Obj)=>r.identity===key&&r.scope===c.scopeId);
   const e=old??{id:'event-'+(state.records.length+1),seq:String(state.records.length+1),scope:c.scopeId,principal:c.principalRef,identity:key,record:i.record,sourceKey:i.sourceKey??null,localOperationId:i.localOperationId??null};
   if(!old&&state.mode!=='false-saved'){state.records.push(e);persist();}result={status:old?'duplicate':'saved',eventId:e.id,logSeq:e.seq};}
 }
 if(f.command==='acceptControl'){
  const old=state.controls.find((x:Obj)=>x.id===i.operationId);
  if(!old||state.mode==='duplicate-control'){state.head++;state.controls.push({...i,id:i.operationId});persist();}
  result={status:old?'duplicate':'accepted',controlId:i.operationId,controlPosition:String(state.head)};
 }
 if(f.command==='pinRead'&&c.principalRef!=='actor-unknown'){const id='handle-'+(++hn);handles.set(id,{scope:c.scopeId,purpose:c.purpose,query:i.query,head:state.records.length});result={status:'pinned',readHandle:id};}
 if(f.command==='readById'){const e=state.records.find((r:Obj)=>r.id===i.eventId);if(e&&readable(e,c))result={status:'record',...item(e)};}
 if(f.command==='readPage'){const h=handles.get(i.readHandle);if(h&&h.scope===c.scopeId&&h.purpose===c.purpose&&(!i.query||JSON.stringify(i.query)===JSON.stringify(h.query))){
  const rows=state.records.slice(0,h.head);let pos=Number(i.cursor??0);const out:Obj[]=[];
  const limit=state.mode==='oversized-page'?rows.length:i.pageSize;
  if(state.mode==='honest-filled'){while(pos<rows.length&&out.length<limit){const e=rows[pos++];if(readable(e,c))out.push(item(e));}}
  else{const end=Math.min(rows.length,pos+limit);for(;pos<end;pos++)if(readable(rows[pos],c))out.push(item(rows[pos]));}
  if(state.mode==='dropped-page'&&state.controls.some((x:Obj)=>x.kind==='restrict_use'))pos=rows.length;
  if(state.mode==='stalled-page'&&state.controls.some((x:Obj)=>x.kind==='restrict_use'))result={status:'page',items:[],done:false,nextCursor:'0'};
  else result={status:'page',items:out,done:pos>=rows.length,nextCursor:pos>=rows.length?null:String(pos)};
 }}
 if(f.command==='inspectStatus')result={status:'status',coverage:{controlHead:String(state.head)}};
 if(f.command==='close')result={status:'closed'};
 process.stdout.write(JSON.stringify({protocol:'E0-AI-01',requestId:f.requestId,result})+'\n');
});
