import assert from 'node:assert/strict';
import type {Obj} from './client.js';
import type {Harness} from './harness.js';
import {archive,context,controlContext,record,relation} from './fixtures.js';
export function verifyStandInReceipt(r:Obj,code:string):void {
 assert.ok(r.status==='rejected'||r.status==='error'&&r.commit==='known_not_committed','CT-17 needs an explicit uncommitted refusal');
 if(Object.hasOwn(r,'retryable'))assert.equal(r.retryable,code==='BUSY','CT-17 retryable only for BUSY');
 assert.ok(typeof r.code==='string'&&r.code.length>0,'CT-17 error families must carry distinguishable diagnostic codes');
}
export async function runStandIn(h:Harness,cls:'original'|'relation'|'control',code:string):Promise<void> {
 const id='ct17-'+cls+'-'+code,label='CT17-'+cls+'-'+code;
 const target=cls==='original'?undefined:(await h.save(id+'-target')).eventId;
 if(cls!=='original')h.ok(typeof target==='string','CT-17 legal target prepared');
 const baseRows=h.authorityCount();
 const r=cls==='relation'?relation([target!]):record(),c=cls==='relation'?context('interpretation',['model-append'],'owner-test','actor-model'):archive();
 const plan=[{hookId:'FAIL-'+code,operationClass:cls,operationIdentity:id,occurrence:1}];
 const invoke=(fault:boolean)=>cls==='control'?h.control(id,'hold',[{type:'record',id:target}],{holdReason:'CT-17 substitute'},controlContext(),fault?plan:undefined):h.save(id,r,c,fault?plan:undefined);
 const before=await h.call('inspectStatus',context('diagnostic',['owner-inspect']),{scopeId:'owner-test',purpose:'diagnostic'});h.eq(before.status,'status','CT-17 pre-failure control watermark captured');
 const pending=invoke(true);const outcome=pending.catch(e=>({status:'process_exit',message:String(e)}));
 const hook=await h.client.nextHook();h.eq(hook.hookId,'FAIL-'+code,'CT-17 exact failure hook');h.eq(hook.operationClass,cls,'CT-17 class');h.eq(hook.operationIdentity,id,'CT-17 stable operation identity');
 // occurrence is mandatory in the PLAN; shared text does not require it to be echoed in the hook frame.
 if(Object.hasOwn(hook,'occurrence'))h.eq(hook.occurrence,1,'CT-17 occurrence when echoed');
 if(!hook.nativeHook)h.client.continue(hook); // Legacy Codex transport pauses; Claude CT-17 emits then throws by itself.
 const receipt=await outcome;h.assertions.push({label:'CT-17 explicit uncommitted failure receipt',expected:'rejected or error/known_not_committed; distinct nonempty code; retryable only BUSY',actual:receipt});verifyStandInReceipt(receipt,code);
 h.trace('ct17-standin-result',{clause:'CT-17',operationClass:cls,failure:code,operationIdentity:id,receipt,hook,baseRows,evidence:'EV1 substitute; SQLite restart evidence does not upgrade to physical failure'});
 const alive=await h.call('inspectStatus',context('diagnostic',['owner-inspect']),{scopeId:'owner-test',purpose:'diagnostic'});h.eq(alive.status,'status','CT-17 failed operation leaves the same process serving');h.eq(alive.coverage.controlHead,before.coverage.controlHead,'CT-17 rollback did not advance control head');
 if(before.coverage.logHead!==undefined)h.eq(alive.coverage.logHead,before.coverage.logHead,'CT-17 rollback did not advance log head');
 else h.trace('measurement-unavailable',{field:'logHead',reason:'implementation does not expose log head; authoritative row count checked instead'});
 h.eq(h.authorityCount(),baseRows,'CT-17 refusal leaves zero extra authoritative rows, regardless of allocated ID');
 h.snapshot(label+'-before-reopen');h.eq((await h.reopen()).status,'opened','CT-17 actual restart');h.snapshot(label+'-after-reopen');
 h.eq(h.authorityCount(),baseRows,'CT-17 restart proves zero failed-attempt rows');
 if(cls==='control'){
  const lookup=await h.call('inspectStatus',context('diagnostic',['owner-inspect']),{scopeId:'owner-test',purpose:'diagnostic',operationLookup:id});h.eq(lookup.operationResult.status,'not_found','CT-17 rejected control has no committed operation result');
  h.eq((await h.read(await h.pin(),target!)).effective.held,false,'CT-17 no control effect before retry');
 }
 const retry=await invoke(false);h.eq(retry.status,cls==='control'?'accepted':'saved','CT-17 normal retry uses unchanged request identity');
 const twice=await invoke(false);h.eq(twice.status,'duplicate','CT-17 stable second retry');h.eq(twice.controlId??twice.eventId,retry.controlId??retry.eventId,'CT-17 same durable identity');
 h.eq(h.authorityCount(),baseRows+1,'CT-17 exactly one new authority row after retries');h.eq(h.authorityCount(retry.controlId??retry.eventId),1,'CT-17 returned identity unique');
 if(cls==='control')h.eq((await h.read(await h.pin(),target!)).effective.held,true,'CT-17 legal retry reconstructs hold');
 else {const read=await h.read(await h.pin(),retry.eventId);h.eq(read.status,'record','CT-17 positive read after retry');h.recordEq(read.record,r,'CT-17 retry preserved payload and relation');}
 const final=await h.call('inspectStatus',context('diagnostic',['owner-inspect']),{scopeId:'owner-test',purpose:'diagnostic'});
 if(cls!=='control')h.eq(final.coverage.controlHead,before.coverage.controlHead,'CT-17 ordinary/relation retries do not affect controls');
 h.snapshot(label+'-after-retries');
}
export function standInCodeReview(resolved:Obj[]):Obj {
 const groups:Obj[]=[],badCaseIds=new Set<string>();
 for(const cls of ['original','relation','control']){
  const seen=resolved.flatMap(c=>c.steps.filter((s:Obj)=>s.kind==='ct17-standin-result'&&s.operationClass===cls).map((s:Obj)=>({caseId:c.caseId,failure:s.failure,code:s.receipt.code})));
  const complete=['BUSY','PERM','FULL'].every(k=>seen.some(s=>s.failure===k));
  const distinct=seen.every((s,i)=>seen.slice(i+1).every(t=>t.failure===s.failure||t.code!==s.code));
  if(!distinct)for(const s of seen)badCaseIds.add(s.caseId);
  groups.push({operationClass:cls,status:!distinct?'fail':complete?'pass':'not_run',observed:seen});
 }
 return {clause:'CT-17',status:groups.some(g=>g.status==='fail')?'fail':groups.every(g=>g.status==='pass')?'pass':'not_run',groups,badCaseIds:[...badCaseIds]};
}
