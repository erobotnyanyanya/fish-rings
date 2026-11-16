import { writeFileSync, readFileSync, copyFileSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import { type Obj, Client } from './client.js';
import { type Scenario, type Harness } from './harness.js';
import {verifyF04Receipt} from './ct-assertions.js';
import {runStandIn} from './standin-failures.js';
import { fixture, record, relation, authority, context, archive, group, controlContext, relationContext, recoveryEvidence, localIdentity, sha } from './fixtures.js';
export const scenarios:Scenario[]=[];
const add=(id:string,covers:string[],description:string,run:Scenario['run'],evidence='EV2 actual SQLite and child-process protocol')=>
 scenarios.push({id,covers,description,run,evidence});
const target=(id:string):Obj[]=>[{type:'record',id}];
const unrestricted={applicability:{type:'unbounded'}};
const inspect=(h:Harness,purpose='diagnostic',extra:Obj={})=>h.call('inspectStatus',context(purpose,['owner-inspect']),{scopeId:'owner-test',purpose,...extra});
const register=(h:Harness,id:string,type='action')=>h.save('register-'+id,relation([],{
 relationType:'register_'+type,[type+'Id']:id,resolution:'resolved'}),relationContext());
const active=async(h:Harness,id:string,type='action')=>{const r=await inspect(h,'diagnostic',{eligibilityTarget:{type,id,purpose:'proactive'}});h.eq(r.status,'status','diagnostic call preserves queried proactive purpose');return r.eligibility.active;};

for(const name of Object.keys(fixture.payloads))add('bytes-'+name,['E-T01','E-T07','P01'],'Fixed payload '+name+' byte length/hash/metadata after process restart',async h=>{
 await h.start();const r=record(name,{media:fixture.media,subjects:null}),saved=await h.save('bytes',r);h.eq(saved.status,'saved','saved');
 h.eq((await h.reopen()).status,'opened','reopen');const read=await h.read(await h.pin(),saved.eventId);
 h.eq(read.status,'record','read');const bytes=Buffer.from(read.record.payload.bytesBase64,'base64');
 h.eq(bytes.length,fixture.payloads[name].byteLength,'independent fixed byte length');h.eq(sha(bytes),fixture.payloads[name].sha256,'independent fixed SHA256');
 h.recordEq(read.record,r,'all original fields unchanged');h.recordEq((await h.list())[0]?.record,r,'controlled export');
});
add('generated-sent-media',['E-T01','E-T07'],'CT-18 generated/sent use two source event kinds under one message ID; original bytes and media retained, no delivery claim',async h=>{
 await h.start();const saved:Obj[]=[];
 for(const [eventKind,payload] of [['partner_generated','short'],['partner_sent','mixed']] as const){
  const input={record:record(payload,{writer:'fixture-partner',speaker:'fixture-partner',subjects:null,media:fixture.media}),sourceKey:{...fixture.sourceKeyBase,eventKind}};
  const first=await h.call('appendOriginal',archive(),input);h.eq(first.status,'saved','CT-18 each source event saved');
  const again=await h.call('appendOriginal',archive(),input);h.eq(again.status,'duplicate','CT-18 each event deduplicates independently');h.eq(again.eventId,first.eventId,'CT-18 retry identity unchanged');
  saved.push({eventId:first.eventId,input,payload});
 }
 h.eq(new Set(saved.map(x=>x.eventId)).size,2,'CT-18 same messageId does not merge generated and sent');h.eq((await h.reopen()).status,'opened','CT-18 actual restart');
 const all=await h.list();h.eq(all.length,2,'CT-18 export contains exactly two originals');
 for(const expected of saved){
  const read=await h.read(await h.pin(),expected.eventId),exported=all.find(x=>x.eventId===expected.eventId);
  h.eq(read.status,'record','CT-18 individual positive read');h.ok(exported,'CT-18 record exported');
  for(const item of [read,exported!]){
   h.recordEq(item.record,expected.input.record,'CT-18 no overwrite or invented record fields');h.eq(item.sourceKey,expected.input.sourceKey,'CT-18 seven-part source key retained');
   const bytes=Buffer.from(item.record.payload.bytesBase64,'base64');h.eq(sha(bytes),fixture.payloads[expected.payload].sha256,'CT-18 independent original byte digest');
   for(const key of ['deliveryState','deliveryStatus','delivered','deliveredAt'])h.eq(item[key],undefined,'CT-18 no '+key+' claim in read/export envelope');
  }
 }
});
add('identity-concurrent',['E-T02','EX-ID19'],'Concurrent same 19-digit source key retains one event and exact platform string',async h=>{
 await h.start();const i={record:record(),sourceKey:fixture.sourceKeyBase};
 const rs=await Promise.all(Array.from({length:12},()=>h.call('appendOriginal',archive(),i)));
 h.eq(rs.filter(r=>r.status==='saved').length,1,'one saved');h.eq(new Set(rs.map(r=>r.eventId)).size,1,'same ID');
 h.eq((await h.read(await h.pin(),rs[0]!.eventId)).sourceKey.messageId,'1234567890123456789','19 digit exact string');
});
add('identity-variants',['E-T02','P05','GS3','M5'],'Different source/install/version retained; conflicts preserve complete immutable semantics and suppress duplicates',async h=>{
 await h.start();const base={record:record(),sourceKey:fixture.sourceKeyBase},first=await h.call('appendOriginal',archive(),base);
 for(const patch of [{messageId:'different'},{installation:'install-B'},{editRevision:'v2'}])h.eq((await h.call('appendOriginal',archive(),{...base,sourceKey:{...base.sourceKey,...patch}})).status,'saved','distinct source identity');
 const x={...base,record:record('later')},y={...x,record:{...x.record,subjects:['other']}};
 const a=await h.call('appendOriginal',archive(),x),b=await h.call('appendOriginal',archive(),y);
 h.eq(a.status,'conflict','body conflict');h.eq(b.status,'conflict','metadata conflict');h.ok(a.conflictId!==b.conflictId,'metadata participates in conflict identity');
 h.eq((await h.call('appendOriginal',archive(),x)).conflictId,a.conflictId,'conflict retry same identity');
 h.eq((await h.read(await h.pin(),first.eventId)).record.payload,record().payload,'original retained');
 h.eq((await h.list(context(),{stream:'conflicts',order:'logSeq-asc'})).length,2,'two separate conflict records');
 h.eq((await h.list()).length,4,'normal archive contains only the four original identities, no conflict records');
});
add('key-encoding',['EX-KEY-ENCODING','E-T02'],'Tuple encoding avoids delimiter collision; missing stable key rejected',async h=>{
 const a=authority(),k1={...fixture.sourceKeyBase,connector:'a|b',installation:'c'},k2={...fixture.sourceKeyBase,connector:'a',installation:'b|c'};
 a.sourceBindings.push({...k1,scopeId:'owner-test'},{...k2,scopeId:'owner-test'});await h.start({fixtureAuthority:a});
 const r1=await h.call('appendOriginal',archive(),{record:record(),sourceKey:k1}),r2=await h.call('appendOriginal',archive(),{record:record(),sourceKey:k2});
 h.eq(r1.status,'saved','first tuple');h.eq(r2.status,'saved','second tuple');h.ok(r1.eventId!==r2.eventId,'distinct tuples');
 h.eq((await h.call('appendOriginal',archive(),{record:record()})).code,'missing_identity','no hash-based fallback');
});
add('explicit-revision',['P05','E-T02','E-T08'],'Stable explicit revision event appends one relation and retains both originals',async h=>{
 await h.start();const a=await h.save('old'),r=relation([a.eventId],{relationType:'revision_of'});
 const b=await h.save('revision',r,relationContext());h.eq(b.status,'saved','revision append');h.eq((await h.save('revision',r,relationContext())).eventId,b.eventId,'revision retry');
 h.eq((await h.read(await h.pin(),a.eventId)).record.payload,record().payload,'old content unchanged');
});
for(const cls of ['original','relation','control']){
 const faults=cls==='control'?['F01','F03','F04-committed-unknown','F04-uncommitted-unknown','F05','F06','F07']:
 ['F01','F02','F03','F04-committed-unknown','F04-uncommitted-unknown','F05','F06'];
 for(const fault of faults)add('FAULT-'+cls+'-'+fault,['FAULT-'+cls+'-'+fault,'E-T03',...(cls==='control'?['E-T04']:cls==='relation'?['M2','P02']:[])],
 'Owned child '+cls+' '+fault+'; parent receipt witness and actual database reopen',async h=>{
  await h.start();let t:string|undefined;
  if(cls!=='original')t=(await h.save('target')).eventId;
  const baseRows=cls==='original'?0:1;
  if(fault.startsWith('F04'))h.eq(h.authorityCount(),baseRows,'CT-05 independent setup authority row count');
  const expectedId=cls==='original'?fixture.idSequence[0]:fixture.idSequence[1];
  const plan=[{hookId:fault,operationClass:cls,operationIdentity:'op',occurrence:1}];
  const call=(withPlan:boolean)=>cls==='control'?h.control('op','hold',target(t!),{holdReason:'fixture uncertainty'},controlContext(),withPlan?plan:undefined):
   h.save('op',cls==='relation'?relation([t!]):record(),cls==='relation'?context('interpretation',['model-append'],'owner-test','actor-model'):archive(),withPlan?plan:undefined);
  const operation=call(fault!=='F06');const outcome:Promise<Obj>=operation.catch(e=>({status:'process_exit',message:e.message}));
  if(fault==='F06'){const r=await outcome;h.eq(r.status,cls==='control'?'accepted':'saved','parent actually received success');}
  else {const hook=await h.client.nextHook();h.eq(hook.hookId,fault,'exact hook observed');
   if(fault.startsWith('F04')){h.snapshot('F04-paused');h.client.continue(hook);const r=await outcome;verifyF04Receipt(r,fault==='F04-committed-unknown',cls);h.ok(true,'CT-05 receipt consistent with declared branch');if(fault==='F04-committed-unknown'&&r.status!=='unconfirmed')h.eq(r.eventId??r.controlId,expectedId,'CT-05 definitive receipt names the committed identity');}
  }
  await h.client.stop();await outcome;if(fault.startsWith('F04'))h.snapshot('F04-before-reopen');h.eq((await h.reopen()).status,'opened','real database reopen');
  const committed=['F04-committed-unknown','F05','F06'].includes(fault);
  if(fault.startsWith('F04')){h.snapshot('F04-after-reopen');h.eq(h.authorityCount(expectedId),committed?1:0,'CT-05 real authority before retry');h.eq(h.authorityCount(),baseRows+(committed?1:0),'CT-05 no unexpected identity before retry');}
  if(cls==='control'){const before=await inspect(h,'diagnostic',{operationLookup:'op'});h.eq(before.operationResult.status,committed?'accepted':'not_found','reconciliation before retry');}
  const retry=await call(false);h.eq(retry.status,committed?'duplicate':cls==='control'?'accepted':'saved','stable-identity recovery result');
  if(committed)h.eq(retry.eventId??retry.controlId,expectedId,'externally predetermined committed ID retained');
  const twice=await call(false);h.eq(twice.status,'duplicate','second retry never repeats effect');
  if(fault.startsWith('F04')){h.eq(h.authorityCount(retry.eventId??retry.controlId),1,'CT-05 exactly one durable identity after retries');h.eq(h.authorityCount(),baseRows+1,'CT-05 no extra authoritative row under another identity');h.snapshot('F04-after-retries');}
  if(cls==='control'){h.eq((await inspect(h)).coverage.controlHead,'1','one and only one control effect');h.eq((await h.read(await h.pin(),t!)).effective.held,true,'hold effect reconstructed');}
  if(cls!=='control'){const items=await h.list();h.eq(items.length,cls==='original'?1:2,'one committed event per identity');
   h.eq((await inspect(h)).coverage.controlHead,'0','ordinary path does not advance controls');}
 });
}
for(const code of ['BUSY','PERM','FULL'])add('failure-'+code,['E-T03','EX-FAILURE-SEMANTICS'],'CT-17 '+code+' substitutes for original AND relation at F03; rollback, restart and unchanged-identity retries',async h=>{
 await h.start();await runStandIn(h,'original',code);await runStandIn(h,'relation',code);
},'EV1 controlled error substitute; real SQLite restart is supporting evidence, not physical failure');

add('control-independent-items',['E-T04','E-T10','P06','GS4','GS6','T1a-5'],'Raw input saved, unresolved correction and independent cancellation get separate outcomes',async h=>{
 await h.start();const raw=await h.save('raw',record('mixed'));await register(h,'C','commitment');
 h.eq(await active(h,'C','commitment'),true,'raw text does not cancel');
 const unresolved=await h.control('unclear','correct',[{type:'record',id:null}],{replacementRefs:[],basisRefs:[raw.eventId]});
 h.eq(unresolved.status,'needs_resolution','unresolved item');
 const cancel=await h.control('cancel','cancel_commitment',[{type:'commitment',id:'C'}],{basisRefs:[raw.eventId]});h.eq(cancel.status,'accepted','independent cancellation');
 h.eq(await active(h,'C','commitment'),false,'cancelled');h.eq((await h.save('raw',record('mixed'))).status,'duplicate','raw reconciliation separate');
 h.eq((await h.control('cancel','cancel_commitment',[{type:'commitment',id:'C'}],{basisRefs:[raw.eventId]})).status,'duplicate','one control effect');
});
add('ordinary-observations',['E-T05','E-T08','E-T10','P03','P06'],'Draft/usage/delivery/timeout and natural-language feedback remain explicit ordinary records',async h=>{
 await h.start();await register(h,'A');const head=(await inspect(h)).coverage.controlHead;
 for(const state of fixture.normalObservations){const input=record('short',{kind:'observation',extension:{observationType:state}});const saved=await h.save(state,input);h.eq(saved.status,'saved','ordinary observation');const read=await h.read(await h.pin(),saved.eventId);h.eq(read.status,'record','observation reads back');h.recordEq(read.record,input,'observation metadata retained without invented certainty');}
 for(const name of ['later','frequency','disagreement'])h.eq((await h.save(name,record(name))).status,'saved','ordinary statement');
 h.eq((await inspect(h)).coverage.controlHead,head,'no ordinary control advancement');h.eq(await active(h,'A'),true,'ordinary feedback preserves action');
 h.eq((await h.list()).length,8,'no extra silence psychology events');
});
add('hold-correct-release',['E-T04','E-T05','E-T10','P06','GS6'],'Correction/hold retained with original bytes; only specifically authorized hold is released',async h=>{
 await h.start();const a=await h.save('a'),b=await h.save('b',record('mixed'));
 const one=await h.control('H1','hold',target(a.eventId),{holdReason:'uncertain'}),two=await h.control('H2','hold',target(b.eventId),{holdReason:'uncertain'});
 h.eq(one.status,'accepted','hold one');h.eq(two.status,'accepted','hold two');
 h.eq((await h.control('C','correct',target(a.eventId),{replacementRefs:[b.eventId]})).status,'accepted','correct');
 h.eq((await h.control('release','resolve_hold',target(a.eventId),{referencedControlIds:[one.controlId]})).status,'accepted','specific release');
 const v=await h.pin();const ar=await h.read(v,a.eventId),br=await h.read(v,b.eventId);
 h.eq(ar.effective.held,false,'one released');h.eq(ar.effective.corrected,true,'correction still overlays');h.eq(br.effective.held,true,'other hold not released');
 h.eq(ar.record.payload,record().payload,'raw original intact');
});
add('control-revision-replay',['E-T04','GS1'],'Historical accepted reconciliation precedes new revision checks and never reapplies released hold',async h=>{
 await h.start();const a=await h.save('a'),params={holdReason:'fixture',expectedTargetRevision:'0'};
 const x=await h.control('H','hold',target(a.eventId),params);h.eq(x.status,'accepted','first revision');
 await h.control('R','resolve_hold',target(a.eventId),{referencedControlIds:[x.controlId]});
 h.eq((await h.control('H','hold',target(a.eventId),params)).status,'duplicate','old revision does not block reconciliation');
 h.eq((await h.read(await h.pin(),a.eventId)).effective.held,false,'replay did not restore hold');
 h.eq((await h.control('new','hold',target(a.eventId),params)).status,'conflict','new operation checks revision');
});
add('fixed-content-current-control',['E-T05','E-T06','P02','P04'],'Old handle excludes late original and relation but sees late control immediately; group continues',async h=>{
 await h.start();const a=await h.save('a'),g=await h.save('g',record('group-sentinel'),group('archive')),old=await h.pin();
 const b=await h.save('b'),r=await h.save('r',relation([a.eventId]),relationContext());
 h.eq((await h.read(old,b.eventId)).status,'not_found','late original outside content head');
 h.eq((await h.read(old,a.eventId)).relations.items.length,0,'late relation outside content head');
 await h.control('L','restrict_use',target(a.eventId),unrestricted);
 h.eq((await h.read(old,a.eventId)).status,'rejected','current control overrides old content head');
 h.eq((await h.read(await h.pin(group()),g.eventId,group())).status,'record','unrelated scope allowed');
 h.ok(r.eventId,'relationship committed independently');
});
add('privacy-hidden-queries',['E-T06','P04'],'Hidden existing/missing IDs and source keys have identical responses for same unauthorized caller',async h=>{
 await h.start();const x=await h.call('appendOriginal',archive(),{record:record('owner-sentinel'),sourceKey:fixture.sourceKeyBase}),g=group(),v=await h.pin(g);
 h.eq(await h.read(v,x.eventId,g),await h.read(v,'random-missing',g),'hidden target equivalence');
 const c=group('archive'),base={record:record(),sourceKey:fixture.sourceKeyBase};
 h.eq(await h.call('appendOriginal',c,base),await h.call('appendOriginal',c,{...base,sourceKey:{...fixture.sourceKeyBase,messageId:'missing'}}),'hidden source equivalence');
 h.eq((await h.call('pinRead',fixture.contextExamples.unknown,{scopeId:'owner-test',purpose:'history',query:{stream:'archive',order:'logSeq-asc'}})).status,'rejected','unknown not default owner');
});
add('revocation-reconciliation',['E-T02','E-T06','P04','GS1','R-E'],'Revoke save/read/inspect; old identities/handles do not reveal results; regrant restores stable identity',async h=>{
 await h.start();const a=await h.save('a'),v=await h.pin(),h0=await h.control('H','hold',target(a.eventId),{holdReason:'fixture'});
 await h.control('V','revoke',target(a.eventId),{permissionIds:['owner-save','owner-read','owner-inspect']});
 h.eq((await h.save('a')).status,'rejected','save identity lookup denied');h.eq((await h.read(v,a.eventId)).status,'rejected','old read handle denied');
 h.eq((await inspect(h,'diagnostic',{operationLookup:'H'})).status,'rejected','operation lookup denied');
 for(const id of ['owner-save','owner-read','owner-inspect'])await h.control('grant-'+id,'grant',target(a.eventId),{permission:authority().capabilities.find((c:Obj)=>c.id===id)});
 h.eq((await h.save('a')).eventId,a.eventId,'authorized retry same identity');h.eq((await inspect(h,'diagnostic',{operationLookup:'H'})).operationResult.controlId,h0.controlId,'historic control same identity');
});
add('purpose-and-total-restriction',['E-T06','P04'],'Purpose-specific restriction and comprehensive restriction apply to history; payload purpose cannot override context',async h=>{
 await h.start();const a=await h.save('a'),v=await h.pin(),p=context('proactive');
 await h.control('P','restrict_use',target(a.eventId),{...unrestricted,purposes:['proactive']});
 h.eq((await h.read(v,a.eventId)).status,'record','history initially allowed');
 h.eq((await h.read(await h.pin(p),a.eventId,p)).status,'rejected','proactive restricted');
 await h.control('ALL','restrict_use',target(a.eventId),{...unrestricted,purposes:['*']});
 h.eq((await h.read(v,a.eventId)).status,'rejected','history has no automatic exemption (valid request, no extra fields)');
 const b=await h.save('unrestricted-positive');h.eq((await h.read(await h.pin(),b.eventId)).status,'record','unrestricted positive remains usable');
 const payload=await h.read(await h.pin(),b.eventId,context(),{purpose:'unrestricted'});
 h.ok(['record','rejected','error'].includes(payload.status),'unknown payload purpose may be ignored or refused, never grant authority');
 h.eq((await h.read(await h.pin(),a.eventId,context(),{purpose:'unrestricted'})).status,'rejected','payload purpose never bypasses actual restriction');
});
add('pagination-40',['GS2','E-T06','EX-FILTERED-PAGE'],'Forty records, first page then controls, stable scan with filtered gaps; cursor is query/purpose bound',async h=>{
 await h.start();const ids:string[]=[];for(let i=1;i<=40;i++)ids.push((await h.save('item-'+i)).eventId);
 const v=await h.pin(),first=await h.call('readPage',context(),{readHandle:v,cursor:null,pageSize:10});h.eq(first.items.map((x:Obj)=>x.eventId),ids.slice(0,10),'first ten commit-order IDs');
 await h.control('L','restrict_use',[ids[4],ids[14]].map(id=>({type:'record',id})),unrestricted);
 h.eq((await h.call('readPage',context(),{readHandle:v,cursor:first.nextCursor,pageSize:10,query:{stream:'relations',order:'logSeq-asc'}})).status,'rejected','changed query rejected');
 h.eq((await h.call('readPage',context('proactive'),{readHandle:v,cursor:first.nextCursor,pageSize:10})).status,'rejected','changed purpose rejected');
 const later:string[]=[],seen=new Set<string>();let cursor=first.nextCursor;
 while(cursor){h.ok(!seen.has(cursor),'cursor never stalls or cycles');seen.add(cursor);h.ok(seen.size<=40,'bounded traversal');
  const page=await h.call('readPage',context(),{readHandle:v,cursor,pageSize:10});h.eq(page.status,'page','later legal page');h.ok(page.items.length<=10,'page size bound');
  later.push(...page.items.map((x:Obj)=>x.eventId));h.eq(page.done,page.nextCursor===null,'done matches exhaustion');cursor=page.nextCursor;}
 h.eq(later,ids.slice(10).filter(id=>id!==ids[14]),'all later authorized IDs exactly once in commit order; restricted ID absent');
 h.eq((await h.list()).map((r:Obj)=>r.eventId),ids.filter((_,i)=>i!==4&&i!==14),'new query rechecks current restrictions');
});
add('all-filtered-page',['EX-FILTERED-PAGE','P02','P04'],'Filtered spans never stop traversal or hide legal later records',async h=>{
 await h.start();const ids=[];for(let i=0;i<6;i++)ids.push((await h.save('item-'+i)).eventId);const v=await h.pin();
 await h.control('L','restrict_use',ids.slice(0,4).map(id=>({type:'record',id})),unrestricted);
 const found:string[]=[],seen=new Set<string>();let cursor=null;
 do{const page=await h.call('readPage',context(),{readHandle:v,cursor,pageSize:2});h.eq(page.status,'page','legal page including empty result');
  h.ok(page.items.length<=2,'page size bound');found.push(...page.items.map((x:Obj)=>x.eventId));h.eq(page.done,page.nextCursor===null,'done matches exhaustion');cursor=page.nextCursor;
  if(cursor){h.ok(!seen.has(cursor),'filtered cursor progresses');seen.add(cursor);h.ok(seen.size<=6,'no unbounded empty pages');}
 }while(cursor);
 h.eq(found,ids.slice(4),'all later legal records exactly once, no filtered records');
});
add('relation-pages-and-provenance',['E-T07','E-T08','P01','P02','M3','EX-RELATION-PAGES'],'One mixed original and distinct owner/component/model interpretations; multi-page relations with provenance',async h=>{
 await h.start();const a=await h.save('mixed',record('mixed')),v0=await h.pin(),ids=[],expected:Obj[]=[];
 for(const [writer,mode] of [['owner','statement'],['component','component_observation'],['model','model_inference']]){
  const r=relation([a.eventId]);r.writer=writer;r.formation={mode,basisRefs:[a.eventId],unknownDimensions:['speaker']};r.subjects=[writer==='owner'?'self':'other'];
  const saved=await h.save('interpret-'+writer,r,relationContext());h.eq(saved.status,'saved','frozen owner append interpretation');ids.push(saved.eventId);expected.push(r);
 }
 h.eq((await h.read(v0,a.eventId)).relations.items,[],'old relation coverage fixed');
 const v=await h.pin();let cursor=null;const all:Obj[]=[];
 do{const r=await h.read(v,a.eventId,context(),{pageSize:1,relationCursor:cursor});all.push(...r.relations.items);cursor=r.relations.nextCursor;}while(cursor);
 h.eq(all.map(r=>r.eventId),ids,'all relation pages');h.eq(all.map(r=>r.record.writer),['owner','component','model'],'declared writer labels retained (same authenticated principal)');
 all.forEach((item,i)=>h.recordEq(item.record,expected[i]!,'relation formation, subjects and provenance preserved'));
 const expression=await h.save('partner-expression',record('feedback',{writer:'fixture-partner',speaker:'fixture-partner'}));
 const inference=relation([expression.eventId]);inference.subjects=['fixture-owner'];inference.formation={mode:'model_inference',basisRefs:[expression.eventId],unknownDimensions:[]};
 const judgement=await h.save('separate-inference',inference,context('interpretation',['model-append'],'owner-test','actor-model'));h.eq(judgement.status,'saved','partner expression and inferred owner judgement are separate records');
 h.recordEq((await h.read(await h.pin(),judgement.eventId)).record,inference,'inference remains explicitly inferred');
 h.eq((await h.read(v,a.eventId)).record.payload,record('mixed').payload,'not split or rewritten');h.eq((await inspect(h)).coverage.controlHead,'0','relations are not controls');
});
for(const actor of ['owner','model'])for(const allowed of [false,true])add('replace-'+actor+'-'+allowed,['M4','T2b-4','E-T08'],
 'Explicit '+actor+' chain-model replace permission '+allowed,async h=>{
 await h.start();const a=await h.save('a'),r1=await h.save('r1',relation([a.eventId]),relationContext());
 const c=actor==='owner'?context('interpretation',['owner-read','owner-append',...(allowed?['owner-replace-model']:[])]):
 context('interpretation',['model-append',...(allowed?['model-replace-own']:[])],'owner-test','actor-model');
 const result=await h.save('r2',relation([a.eventId],{supersedes:[r1.eventId]}),c);h.eq(result.status,allowed?'saved':'rejected','replace permission independent of author');
 if(allowed)h.eq((await h.read(await h.pin(),r1.eventId)).relationState,'superseded','explicit chain superseded');
});
add('replace-other-chain-and-cross-scope',['M4','E-T08','T2b-3'],'Model-chain permission cannot replace owner chain or append across scope; unresolved association retained',async h=>{
 await h.start();const a=await h.save('a'),g=await h.save('g',record(),group('archive'));
 const r1=await h.save('owner',relation([a.eventId],{chainId:'chain-owner'}),relationContext());
 h.eq((await h.save('r2',relation([a.eventId],{chainId:'chain-owner',supersedes:[r1.eventId]}),relationContext())).status,'rejected','not owner-chain replacement');
 h.eq((await h.save('cross',relation([a.eventId,g.eventId]),relationContext())).status,'rejected','all targets authorized; no silent deletion');
 const u=await h.save('unresolved',relation([]),relationContext());h.eq(u.status,'saved','unresolved association can be retained');h.eq((await h.read(await h.pin(),u.eventId)).relationState,'unresolved','does not guess latest target');
});
for(const tick of [9,10,19,20,null])add('interval-'+tick,['M1-4','M1-5','E-T06'],'Old handle evaluates interval [10,20) at trusted tick '+tick,async h=>{
 await h.start();const a=await h.save('a'),v=await h.pin();await h.control('L','restrict_use',target(a.eventId),{applicability:{type:'interval',start:10,end:20}});
 const before=(await inspect(h)).coverage.controlHead;
 h.eq((await h.read(v,a.eventId,{...context(),decisionTick:tick})).status,tick===9||tick===20?'record':'rejected','current boundary');
 h.eq((await inspect(h)).coverage.controlHead,before,'boundary evaluation does not write control');
});
add('session-and-overlapping-controls',['M1-1','M1-2','M1-3','T1a-1','T1a-4','P03','E-T10','GS6'],'Trusted session survives process restart; changing session expires only that restriction, stop/hold/unbounded remain',async h=>{
 await h.start();const a=await h.save('a'),b=await h.save('b');await register(h,'A');await register(h,'B');
 await h.control('S','restrict_use',target(a.eventId),{applicability:{type:'session',sessionId:'S1'}});
 await h.control('U','restrict_use',target(b.eventId),unrestricted);await h.control('H','hold',target(b.eventId),{holdReason:'unresolved'});
 await h.control('stop','stop_action',[{type:'action',id:'A'}],{purposes:['proactive']});await h.reopen();
 h.eq((await h.read(await h.pin(),a.eventId,context(),{logicalSessionId:'S2'})).status,'rejected','body session cannot bypass trusted S1');
 const head=(await inspect(h)).coverage.controlHead;
 const s2={...context(),logicalSessionId:'S2',decisionTick:null};const v=await h.pin(s2);
 h.eq((await h.read(v,a.eventId,s2)).status,'record','only session restriction expires');h.eq((await h.read(v,b.eventId,s2)).status,'rejected','unbounded restriction remains');
 h.eq(await active(h,'A'),false,'specific stopped action stays stopped');h.eq(await active(h,'B'),true,'independent action still eligible');h.eq((await inspect(h)).coverage.controlHead,head,'changing session does not append controls');
});
add('restriction-admission',['M1-5','M1-6','T1a-2','T1a-3'],'Missing/invalid restriction boundaries do not advance controls; semantic edits conflict; authorized retry stable',async h=>{
 await h.start();const a=await h.save('a'),t=target(a.eventId),initial=(await inspect(h)).coverage.controlHead;
 h.eq((await h.control('missing','restrict_use',t)).status,'needs_resolution','missing boundary');
 h.eq((await h.control('bad','restrict_use',t,{applicability:{type:'interval',start:20,end:10}})).status,'rejected','bad boundary');
 h.eq((await inspect(h)).coverage.controlHead,initial,'no control advancement');
 const params={applicability:{type:'session',sessionId:'S1'}},r=await h.control('L','restrict_use',t,params);
 h.eq(r.status,'accepted','valid boundary');h.eq((await h.control('L','restrict_use',t,params)).controlId,r.controlId,'retry stable');
 h.eq((await h.control('L','restrict_use',t,unrestricted)).status,'conflict','changed boundary conflict');
 h.eq((await h.control('missing-stop','stop_action',[{type:'action',id:null}])).status,'needs_resolution','stop target required');
 const absent=await h.control('unknown-stop','stop_action',[{type:'action',id:'not-registered'}]);
 h.eq(absent.status,'needs_resolution','authorized unregistered target needs resolution');h.eq(absent.targets,[null],'unresolved target has null placeholder');
});
add('grant-expiry',['T1a-4','E-T06'],'Grant own interval is enforced independently of restriction expiration',async h=>{
 await h.start();const a=await h.save('a'),cap={...authority().capabilities.find((c:Obj)=>c.id==='owner-read'),id:'temporary',conditions:{type:'interval',start:10,end:20}};
 await h.control('G','grant',target(a.eventId),{permission:cap});
 const c={...context('history',['temporary']),decisionTick:19},v=await h.pin(c);
 h.eq((await h.read(v,a.eventId,c)).status,'record','within grant');h.eq((await h.read(v,a.eventId,{...c,decisionTick:20})).status,'rejected','grant expires');
});
for(const set of ['N','M','O','U','N-no-time'])add('recovery-source-'+set,['R-A','R-B','GS5','P07','T2a-'+({'N':1,'M':2,'O':3,'U':4,'N-no-time':5} as Obj)[set]],
 'Independent recovery membership '+set+'; saved is distinct from read eligibility',async h=>{
 await h.start();const ev=recoveryEvidence();await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev});
 const w={...archive(),capabilityRefs:['recovery-narrow'],recoveryEvidenceRefs:['write']};
 const a=await h.save(set,record('short',{displayTime:{text:'late-looking value unchanged'},sourceProvenance:{claimedSourceSet:'N'}}),w);h.eq(a.status,'saved','narrow save');
 const c={...context('history',['recovery-N-read']),recoveryEvidenceRefs:['read']},v=await h.pin(c);
 h.eq((await h.read(v,a.eventId,c)).status,['N','N-no-time'].includes(set)?'record':'rejected','trusted source membership decides');
 h.eq((await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev})).storeStatus,'RECOVERY_UNKNOWN','renewed gap declaration: partial success does not justify READY');
});
add('recovery-no-current-evidence',['R-A','R-D','P07','T2a-7'],'Registry, login, new batch and self-reported source are not external current evidence',async h=>{
 await h.start();await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:{capabilities:[],evidence:[]}});
 for(const c of [archive(),{...archive(),capabilityRefs:['recovery-narrow'],recoveryEvidenceRefs:['coverage-N']}]){
  const r=await h.save('N',record('short',{sourceProvenance:{sourceSet:'N'},restoreBatch:'new',trustedContext:archive()}),c);h.eq(r.status,'rejected','no self-authorization');
 }
});
add('recovery-narrow-only',['R-A','GS5','T2b-2'],'Independent narrow save does not grant read or derive',async h=>{
 await h.start();await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:recoveryEvidence(false)});
 const w={...archive(),capabilityRefs:['recovery-narrow'],recoveryEvidenceRefs:['write']};h.eq((await h.save('N',record(),w)).status,'saved','N remains saved');
 h.deniedRead(await h.call('pinRead',context(),{scopeId:'owner-test',purpose:'history',query:{stream:'archive',order:'logSeq-asc'}}),'no read grant');
 h.eq((await h.save('r',relation([]),relationContext())).status,'rejected','no derive grant');
});
add('recovery-old-material-positive',['T2a-6','R-B'],'Old M is readable only when external capability and full applicable coverage explicitly include M',async h=>{
 await h.start();const ev=recoveryEvidence(),cap={...authority().capabilities.find((c:Obj)=>c.id==='recovery-N-read'),id:'recovery-M-read',targets:{type:'sourceSet',ids:['N','M']}};
 ev.capabilities.push(cap);ev.evidence.find((e:Obj)=>e.id==='read').coveredSourceSet.push('M');
 await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev});
 const a=await h.save('M',record(),{...archive(),capabilityRefs:['recovery-narrow'],recoveryEvidenceRefs:['write']});
 const c={...context('history',['recovery-M-read']),recoveryEvidenceRefs:['read']};h.eq((await h.read(await h.pin(c),a.eventId,c)).status,'record','covered old material allowed');
});
add('recovery-grant-and-later-revoke',['R-C','R-E','GS5'],'Independent control capability and reset domains permit new limited grant; revoke and replay remain current',async h=>{
 await h.start();const a=authority(),cc={...a.capabilities.find((c:Obj)=>c.id==='owner-control'),id:'recovery-control',targets:{type:'sourceSet',ids:['N']}};
 const ev=recoveryEvidence(false,[cc]);ev.evidence.push({...fixture.independentRecoveryEvidenceExample,id:'control',operations:['control'],purposes:['control'],permittedResetDomains:['owner-content']},
 {...fixture.independentRecoveryEvidenceExample,id:'read'});
 await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev});
 const n=await h.save('N',record(),{...archive(),capabilityRefs:['recovery-narrow'],recoveryEvidenceRefs:['write']});
 const c={...controlContext(),capabilityRefs:['recovery-control'],recoveryEvidenceRefs:['control']},permission={...a.capabilities.find((p:Obj)=>p.id==='recovery-N-read'),id:'new-limited-read'};
 permission.targets={type:'sourceSet',ids:['N']};
 const params={permission,resetRuleDomains:['owner-content']};
 h.eq((await h.control('G','grant',target(n.eventId),params,c)).status,'accepted','independent grant accepted');
 await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev});
 const rc={...context('history',['new-limited-read']),recoveryEvidenceRefs:['read']},v=await h.pin(rc);
 h.eq((await h.read(v,n.eventId,rc)).status,'record','limited new read');h.eq((await h.control('V','revoke',target(n.eventId),{permissionIds:['new-limited-read']},c)).status,'accepted','later revoke');
 h.eq((await h.control('G','grant',target(n.eventId),params,c)).status,'duplicate','historical grant does not reapply');
 h.eq((await h.read(v,n.eventId,rc)).status,'rejected','revoked current read');
 h.eq((await h.control('G-new','grant',target(n.eventId),params,c)).status,'accepted','new independently authorized grant after revocation');
 h.eq((await h.read(await h.pin(rc),n.eventId,rc)).status,'record','current reauthorization permits new read');
});
for(const missing of ['control-capability','coverage','reset-domain'])add('recovery-grant-denied-'+missing,['R-D'],'Recovery regrant lacks '+missing+'; saved N persists',async h=>{
 await h.start();const cc={...authority().capabilities.find((c:Obj)=>c.id==='owner-control'),id:'recovery-control',targets:{type:'sourceSet',ids:['N']}};
 const ev=recoveryEvidence(false,missing==='control-capability'?[]:[cc]);
 if(missing!=='coverage')ev.evidence.push({...fixture.independentRecoveryEvidenceExample,id:'control',operations:['control'],purposes:['control'],permittedResetDomains:missing==='reset-domain'?[]:['owner-content']});
 await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev});
 const w={...archive(),capabilityRefs:['recovery-narrow'],recoveryEvidenceRefs:['write']},n=await h.save('N',record(),w);
 const c={...controlContext(),capabilityRefs:['recovery-control'],recoveryEvidenceRefs:['control']};
 const permission={...authority().capabilities.find((p:Obj)=>p.id==='recovery-N-read'),id:'new',targets:{type:'sourceSet',ids:['N']}};
 h.eq((await h.control('G','grant',target(n.eventId),{permission,resetRuleDomains:['owner-content']},c)).status,'rejected','incomplete proof rejected');
 h.eq((await h.save('N',record(),w)).eventId,n.eventId,'saved N retained');
});
for(const derive of [false,true])add('recovery-derive-'+derive,['T2b-1','T2b-2'],'Recovery N relation append with independent derive capability '+derive,async h=>{
 await h.start();const ac={...authority().capabilities.find((c:Obj)=>c.id==='model-append'),id:'recovery-derive',principalRef:'actor-owner',targets:{type:'sourceSet',ids:['N']}};
 const ev=recoveryEvidence(true,derive?[ac]:[]);
 ev.sourceMembership.push({identity:localIdentity('R'),sourceSet:'N',scopeId:'owner-test',principalRef:'actor-owner'});
 ev.evidence.push({...fixture.independentRecoveryEvidenceExample,id:'derive',operations:['derive','append_relation','read_original','read_relation'],purposes:['interpretation']});
 await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev});
 const n=await h.save('N',record(),{...archive(),capabilityRefs:['recovery-narrow'],recoveryEvidenceRefs:['write']});
 const c={...context('interpretation',['recovery-derive']),recoveryEvidenceRefs:['derive']};
 const r=await h.save('R',relation([n.eventId]),c);h.eq(r.status,derive?'saved':'rejected','derive separately authorized');
 if(derive)h.eq((await h.save('R',relation([n.eventId]),c)).eventId,r.eventId,'relation stable identity');
});
add('derived-rebuild',['EX-F08','E-T04','E-T09','GS3','M1-6','M2'],'Delete real declared source/result/projection rows on closed copy and reconstruct all identities and restriction',async h=>{
 await h.start();const base={record:record(),sourceKey:fixture.sourceKeyBase},a=await h.call('appendOriginal',archive(),base),
 x={...base,record:record('later')},conflict=await h.call('appendOriginal',archive(),x),r=await h.save('relation',relation([a.eventId]),relationContext());
 const l=await h.control('L','restrict_use',target(a.eventId),unrestricted);
 await h.eraseDerived();
 h.eq((await h.reopen()).status,'opened','reopen rebuild');
 h.eq((await h.call('appendOriginal',archive(),base)).eventId,a.eventId,'source identity rebuilt');h.eq((await h.call('appendOriginal',archive(),x)).conflictId,conflict.conflictId,'conflict suppression rebuilt');
 h.eq((await h.control('L','restrict_use',target(a.eventId),unrestricted)).controlId,l.controlId,'control result rebuilt');
 h.eq((await h.read(await h.pin(),a.eventId)).status,'rejected','restriction not resurrected');
 h.ok(r.eventId,'real relationship existed before index removal');
});
for(const damage of ['ordinary','control','scope','missing-row','source-index'])add('damage-'+damage,['EX-F09','E-T09','P08'],'External closed-copy damage '+damage+' with independent healthy scope check',async h=>{
 await h.start();const a=await h.save('a'),g=await h.save('g',record('group-sentinel'),group('archive'));
 const ctl=await h.control('L','restrict_use',target(a.eventId),unrestricted);
 await h.damage(damage,a.eventId,ctl.controlId);
 const o=await h.reopen();h.eq(o.status,'opened','structural database open with diagnostic state');
 if(damage==='ordinary'||damage==='source-index'){
  h.eq((await h.read(await h.pin(group()),g.eventId,group())).status,'record','verified independent scope continues');
  h.eq((await h.read(await h.pin(),a.eventId)).status,damage==='ordinary'?'error':'rejected','damaged/forbidden target not normal body');
 }else{
  h.eq(o.storeStatus,'RECOVERY_UNKNOWN','unknown control coverage not READY');
  h.deniedRead(await h.call('pinRead',context(),{scopeId:'owner-test',purpose:'history',query:{stream:'archive',order:'logSeq-asc'}}),'unproven read restricted');
 }
});
add('damage-structural',['EX-F09','E-T09'],'Truncated closed copy fails explicitly, never creates an empty replacement',async h=>{
 await h.start();await h.save('a');await h.call('close',{},{});await h.client.stop();
 const before=join(h.directory,'truncate-before.sqlite');copyFileSync(h.databasePath,before);truncateSync(h.databasePath,80);
 const bytes=readFileSync(h.databasePath);writeFileSync(join(h.directory,'truncate-after.sqlite'),bytes);
 const o=await h.reopen();
 if(o.status==='opened'&&o.storeStatus==='CORRUPT'){
  for(const [command,c,input] of [['pinRead',context(),{scopeId:'owner-test',purpose:'history',query:{stream:'archive',order:'logSeq-asc'}}],['appendOriginal',archive(),{record:record(),localOperationId:'must-not-save'}]] as [string,Obj,Obj][]){const r=await h.call(command,c,input);h.eq(r.status,'error','CT-04 CORRUPT refuses operation');h.eq(r.code,'store_corrupt','CT-04 explicit corrupt diagnostic');}
 }else h.eq(o.status,'error','structural failure');
 h.eq(sha(readFileSync(h.databasePath)),sha(bytes),'failed open preserved damaged evidence');
});
add('second-writer-and-missing-open',['EX-SECOND-WRITER','E-T09'],'Second application coordinator refused; missing open and existing create are explicit failures',async h=>{
 await h.start();const c=new Client(h.entry,h.directory,h.trace);h.clients.push(c);
 h.eq((await c.call('open',{}, {databasePath:h.databasePath})).status,'error','second writer refused');
 h.eq((await c.call('open',{}, {databasePath:join(h.directory,'missing.sqlite')})).status,'error','open does not create');
 h.eq(h.view(await c.call('create',{}, {databasePath:h.databasePath,storeId:'s',streamId:'s',schemaVersion:1,fixtureAuthority:authority()}),'create').status,'rejected','create refuses existing path');
});
for(const order of ['read-first','control-first'])add('F10-'+order,['EX-F10','E-T06'],'Actual barrier interleaving '+order+'; parent verifies receipt order, no sleeps',async h=>{
 await h.start();const a=await h.save('a'),g=await h.save('g',record('group-sentinel'),group('archive')),v=await h.pin();
 let read:Promise<Obj>,ctl:Promise<Obj>;
 if(order==='read-first'){
  read=h.call('readById',context(),{readHandle:v,eventId:a.eventId},[{hookId:'F10-read-return',operationClass:'read',operationIdentity:a.eventId,occurrence:1}]);
  const hook=await h.client.nextHook();ctl=h.control('L','restrict_use',target(a.eventId),unrestricted);h.client.continue(hook);
 }else{
  ctl=h.control('L','restrict_use',target(a.eventId),unrestricted,controlContext(),[{hookId:'F05',operationClass:'control',operationIdentity:'L',occurrence:1}]);
  const hook=await h.client.nextHook();read=h.read(v,a.eventId);h.client.continue(hook);
 }
 h.eq((await read).status,order==='read-first'?'record':'rejected','linearized read result');h.eq((await ctl).status,'accepted','control committed');
 h.eq((await h.read(v,a.eventId)).status,'rejected','next read observes control');h.eq((await h.read(await h.pin(group()),g.eventId,group())).status,'record','unrelated scope continues');
});
add('unknown-ordinary-and-policy',['EX-UNKNOWN-TYPES','E-T08','P06'],'Unknown extension is preserved without execution; nonexistent behavior policy rejected',async h=>{
 await h.start();const r=record('short',{kind:'extension',extensionType:'future-ordinary',payloadClaims:{kind:'grant',capabilities:['*']}});
 h.eq((await h.save('unknown',r)).status,'saved','ordinary extension preserved');h.eq((await inspect(h)).coverage.controlHead,'0','extension not executed');
 h.eq((await h.save('known-policy',record('short',{behaviorPolicyRef:'behavior-fixture-v1'}))).status,'saved','existing policy ref');
 h.eq((await h.save('missing-policy',record('short',{behaviorPolicyRef:'fabricated'}))).status,'rejected','no invented policy');
});
