// R0-08 finite closure. Expectations come from FIXTURES §2-4, FC-04 P/GS/M/T,
// and CT-02/03/08/09/11/12/14. Explicit per-case synthetic authority additions
// do not mutate the frozen fixture or widen any frozen capability.
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {scenarios} from './scenarios.js';
import {Harness,type Scenario} from './harness.js';
import type {Obj} from './client.js';
import {authority,archive,context,controlContext,group,record,relation,relationContext,fixture} from './fixtures.js';
const add=(id:string,covers:string[],description:string,run:Scenario['run'])=>scenarios.push({id:'closure-'+id,covers,description,run,evidence:'EV2 synthetic SQLite/protocol; explicit authority variations; shared input unchanged'});
const domains=['owner-content','owner-actions','owner-authorization'];
const ops=['save_original','append_relation','derive','read_original','read_relation'];
const P='actor-unknown';
const sets=(...ids:string[])=>({type:'sourceSet',ids});
const cap=(id:string,operations:string[],targets:Obj,extra:Obj={})=>({id,issuer:'fixture-independent-authority',principalRef:P,scopeId:'owner-test',operations,purposes:['archive','interpretation','history','control','diagnostic'],targets,basis:'explicit-R08-synthetic-variation',...extra});
const member=(id:string,set:string,principal='actor-owner')=>({identity:JSON.stringify(['local',principal,id]),sourceSet:set,scopeId:'owner-test',principalRef:principal});
const ctx=(purpose:string,refs:string[])=>context(purpose,refs,'owner-test',P);
const target=(id:string)=>[{type:'record',id}];
const inspect=(h:Harness,c=context('diagnostic',['owner-inspect']),extra:Obj={})=>h.call('inspectStatus',c,{scopeId:c.scopeId,purpose:'diagnostic',...extra});
const ctlCap=(id:string,targets:Obj)=>({...authority().capabilities.find((c:Obj)=>c.id==='owner-control'),id,principalRef:P,targets});
function base():Obj {
 const a=authority();a.capabilities.push(cap('probe-N',ops,sets('N')),ctlCap('probe-control',sets('N')),cap('probe-inspect',['inspect'],sets('N')),
 cap('probe-replace',['replace_relation'],{type:'chain',chainId:'chain-model'}));
 a.sourceMembership=[member('N','N'),member('M','M'),member('hidden-rel','N'),member('visible-rel','N'),member('candidate','N',P),member('negative','N',P),member('positive','N',P)];return a;
}
async function seed(h:Harness,a=base()):Promise<{n:string;m:string;hidden:string;visible:string}> {
 await h.start({fixtureAuthority:a});const n=await h.save('N'),m=await h.save('M');h.eq(n.status,'saved','seed N');h.eq(m.status,'saved','seed M');
 const hidden=await h.save('hidden-rel',relation([m.eventId]),relationContext()),visible=await h.save('visible-rel',relation([n.eventId]),relationContext());
 h.eq(hidden.status,'saved','seed hidden-source relation');h.eq(visible.status,'saved','seed visible-source relation');return {n:n.eventId,m:m.eventId,hidden:hidden.eventId,visible:visible.eventId};
}
async function world<T>(h:Harness,name:string,fn:(w:Harness)=>Promise<T>):Promise<T> {
 const directory=join(h.directory,name);mkdirSync(directory);const w=new Harness(h.entry,directory,h.caseId+'/'+name,(kind,data)=>h.trace('paired-world',{world:name,observedKind:kind,observation:data}));
 try{return await fn(w);}finally{h.assertions.push(...w.assertions.map(a=>({...a,label:name+': '+a.label})));h.environment=w.environment;await w.finish();}
}
for(const damaged of [false,true])add('hidden-target-'+damaged,['P02','P04','T2b-3','E-T06'],'Relation target outside held read coverage equals absent, including damaged target; legal target succeeds',async h=>{
 const s=await seed(h);if(damaged){await h.damage('ordinary',s.m,'unused');h.eq((await h.reopen()).status,'opened','damaged ordinary row retains usable independent records');}
 const c=ctx('interpretation',['probe-N']);const hidden=await h.save('candidate',relation([s.m]),c),absent=await h.save('candidate',relation(['absent-target']),c);
 h.eq(hidden.status,'rejected','hidden target refused');h.eq(hidden,absent,'complete refusal: hidden/damaged versus absent target');h.eq((await h.save('positive',relation([s.n]),c)).status,'saved','authorized relation remains possible');
});
add('hidden-supersedes',['P02','M4','T2b-3'],'Superseding a relation whose source is hidden equals absent; visible chain can be superseded',async h=>{
 const s=await seed(h),c=ctx('interpretation',['probe-N','probe-replace']);
 const request=(id:string)=>h.save('candidate',relation([s.n],{supersedes:[id]}),c);
 const hidden=await request(s.hidden);h.eq(hidden.status,'rejected','hidden relation cannot be superseded');h.eq(hidden,await request('absent-relation'),'complete supersedes refusal does not reveal existence');
 h.eq((await request(s.visible)).status,'saved','visible same-chain supersedes positive');
});
for(const channel of ['formation','basis'])add('hidden-'+channel,['P02','P04','E-T06','E-T07'],'Opaque basis referencing an unreadable relation behaves like an absent string in separate worlds',async h=>{
 const run=async(w:Harness,exists:boolean)=>{
  const a=base();await w.start({fixtureAuthority:a,testIdSequence:['seed-N','seed-M',exists?'probe-reference':'padding-reference','visible-reference','fixed-result']});
  const n=await w.save('N'),m=await w.save('M');await w.save('hidden-rel',relation([m.eventId]),relationContext());await w.save('visible-rel',relation([n.eventId]),relationContext());
  const r=channel==='formation'?record('short',{formation:{mode:'model_inference',basisRefs:['probe-reference'],unknownDimensions:['subjects']}}):relation([n.eventId],{basisRefs:['probe-reference']});
  const c=ctx(channel==='formation'?'archive':'interpretation',['probe-N']);const saved=await w.save('candidate',r,c);w.eq(saved.status,'saved','opaque basis may be saved without probing unreadable referent');
  const rc=ctx('history',['probe-N']),read=await w.read(await w.pin(rc),saved.eventId,rc);w.eq(read.status,'record','positive read of candidate');
  return {receipt:saved,formation:read.record.formation,relation:read.record.relation??null};
 };
 h.eq(await world(h,'hidden',w=>run(w,true)),await world(h,'absent',w=>run(w,false)),'same identity, bytes and context in two worlds: receipt and projected references identical');
});
add('hidden-correction',['P04','E-T06','GS6'],'Correction replacement and historic result visibility both respect effect coverage',async h=>{
 const a=base();a.capabilities.push(ctlCap('probe-wide',{type:'scope',scopeId:'owner-test'}));const s=await seed(h,a),c=ctx('control',['probe-control']);
 const request=(id:string)=>h.control('probe','correct',target(s.n),{replacementRefs:[id]},c);
 const hidden=await request(s.m);h.ok(['rejected','needs_resolution'].includes(hidden.status),'replacement outside coverage not accepted');h.eq(hidden,await request('absent-target'),'complete replacement refusal equals absent');
 const accepted=await h.control('historical','correct',target(s.n),{replacementRefs:[s.m]},ctx('control',['probe-wide']));h.eq(accepted.status,'accepted','same-principal wide authority positive correction');
 h.eq((await h.control('revoke-wide','revoke',[],{permissionIds:['probe-wide']})).status,'accepted','remove only the former wide control right');
 const ic=ctx('diagnostic',['probe-inspect']);const hiddenResult=(await inspect(h,ic,{operationLookup:'historical'})).operationResult,absentResult=(await inspect(h,ic,{operationLookup:'missing'})).operationResult;
 h.eq({...hiddenResult,operationId:'caller-supplied-id'},{...absentResult,operationId:'caller-supplied-id'},'hidden historic effect equals missing operation except the echoed caller-supplied key');
 h.eq((await h.control('legal','correct',target(s.n),{replacementRefs:[s.n]},c)).status,'accepted','fully covered correction remains possible');
});
for(const kind of ['resolve_hold','release_restriction'])add('hidden-'+kind,['P04','E-T06','GS6'],'Referenced control visibility checked before diagnostics and target lookup',async h=>{
 const s=await seed(h),limit=kind==='resolve_hold'?'hold':'restrict_use',params=kind==='resolve_hold'?{holdReason:'fixture'}:{applicability:{type:'unbounded'}};
 const hidden=await h.control('hidden',limit,target(s.m),params),visible=await h.control('visible',limit,target(s.n),params),c=ctx('control',['probe-control']);
 const request=(id:string)=>h.control('release',kind,[],{referencedControlIds:[id]},c);
 const r=await request(hidden.controlId);h.ok(['rejected','needs_resolution'].includes(r.status),'hidden control not releasable');h.eq(r,await request('absent-control'),'complete reference refusal equals absent');
 h.eq((await request(visible.controlId)).status,'accepted','visible control positive release');
});
for(const state of ['damaged','restricted-relation'])add('hidden-page-'+state,['P02','P04','P08','E-T06','EX-FILTERED-PAGE'],'Hidden damaged or restricted rows do not add filtered counts; visible original remains readable',async h=>{
 const run=async(w:Harness,hidden:boolean)=>{
  const a=base();await w.start({fixtureAuthority:a,testIdSequence:['visible-N','private-M','opaque-R']});const n=await w.save('N'),m=await w.save('M');
  if(state==='damaged'){if(hidden){await w.damage('ordinary',m.eventId,'unused');}await w.reopen();}
  else {const r=await w.save('hidden-rel',relation([m.eventId]),relationContext());if(hidden)await w.control('hidden-restriction','restrict_use',target(r.eventId),{applicability:{type:'unbounded'}});}
  const c=ctx('history',['probe-N']),p=await w.call('readPage',c,{readHandle:await w.pin(c),cursor:null,pageSize:20});w.eq(p.status,'page','legal page');w.eq(p.items.map((i:Obj)=>i.eventId),[n.eventId],'only visible original');
  // Content watermarks are permitted to differ; filtered counts and visible items are not.
  return {items:p.items,filtered:p.coverage.filtered,filteredByReason:p.coverage.filteredByReason,done:p.done,nextCursor:p.nextCursor,storeStatus:p.coverage.storeStatus};
 };
 h.eq(await world(h,'clean',w=>run(w,false)),await world(h,'hidden-change',w=>run(w,true)),'hidden corruption/restriction changes neither visible items nor filtered count');
});
for(const gap of [false,true])add('split-write-'+gap,['E-T06','E-T08','P06','P08','R-D','GS5','T2b-1','T2b-2'],'Rights/evidence split over N and O cover each source and destination independently; two insufficient entries still refuse',async h=>{
 const a=authority();a.capabilities.push(cap('right-N',ops,sets('N')),cap('right-O',ops,sets('O')),cap('right-M',ops,sets('M')));
 a.sourceMembership=[member('N','N'),...['candidate','positive','reverse','negative','formed'].map(id=>member(id,'O',P))];
 await h.start({fixtureAuthority:a});const n=await h.save('N');h.eq(n.status,'saved','source N');
 let refs=['right-N','right-O'],evRefs:string[]=[];
 if(gap){const evidence=['N','O','M'].map(set=>({...fixture.independentRecoveryEvidenceExample,id:'ev-'+set,principalRef:P,operations:ops,purposes:['archive','interpretation','history'],coveredSourceSet:[set],coveredRuleDomains:domains,unresolvedDomains:[]}));
  h.eq((await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:{capabilities:[],evidence,sourceMembership:a.sourceMembership}})).status,'opened','gap with explicit separate evidence');evRefs=['ev-N','ev-O'];}
 const c={...ctx('interpretation',refs),recoveryEvidenceRefs:evRefs};
 h.eq((await h.save('candidate',relation([n.eventId]),c)).status,'saved','both source and destination independently covered');
 h.eq((await h.save('reverse',relation([n.eventId]),{...c,capabilityRefs:[...refs].reverse(),recoveryEvidenceRefs:[...evRefs].reverse()})).status,'saved','reference order does not hide second right');
 const bad=gap?{...c,recoveryEvidenceRefs:['ev-O','ev-M']}:{...c,capabilityRefs:['right-O','right-M']};
 h.eq((await h.save('negative',relation([n.eventId]),bad)).status,'rejected','two entries without source derive coverage are insufficient');
 const original=record('short',{formation:{mode:'model_inference',basisRefs:[n.eventId],unknownDimensions:['subjects']}});
 h.eq((await h.save('formed',original,{...c,purpose:'archive'})).status,'saved','derived original uses same per-source coverage');
});
add('split-read',['E-T06','P02','P08','M3'],'read_original N and read_relation O are separate rights, neither substitutes for the other',async h=>{
 const a=authority();a.capabilities.push(cap('read-N',['read_original'],sets('N')),cap('read-O',['read_relation'],sets('O')),cap('read-M',['read_original'],sets('M')));
 a.sourceMembership=[member('N','N'),member('M','M'),member('rN','O'),member('rM','O')];await h.start({fixtureAuthority:a});const n=await h.save('N'),m=await h.save('M');const r=await h.save('rN',relation([n.eventId]),relationContext());await h.save('rM',relation([m.eventId]),relationContext());
 const c=ctx('history',['read-N','read-O']);h.eq((await h.list(c,{stream:'relations',order:'logSeq-asc'})).map((x:Obj)=>x.eventId),[r.eventId],'legal cross-set relationship returned');
 h.eq((await h.read(await h.pin(c),r.eventId,c)).status,'record','legal readById');
 const bad=ctx('history',['read-O']);h.eq(await h.list(bad,{stream:'relations',order:'logSeq-asc'}),[],'read_relation alone cannot read its original target');
});
add('rebuild-boundary-and-chain',['M1-6','M2','E-T04','GS3'],'Deleting projections retains session/interval boundaries and supersedes chain without freezing past active state',async h=>{
 await h.start();const a=await h.save('a'),b=await h.save('b'),r1=await h.save('r1',relation([a.eventId]),relationContext()),r2=await h.save('r2',relation([a.eventId],{supersedes:[r1.eventId]}),relationContext());
 h.eq(r2.status,'saved','replacement positive');await h.control('session','restrict_use',target(a.eventId),{applicability:{type:'session',sessionId:'S1'}});await h.control('interval','restrict_use',target(b.eventId),{applicability:{type:'interval',start:10,end:20}});
 await h.eraseDerived();h.eq((await h.reopen()).status,'opened','projections rebuilt');
 h.eq((await h.read(await h.pin(),a.eventId)).status,'rejected','same session restriction restored');h.eq((await h.read(await h.pin(),b.eventId)).status,'rejected','inside interval still restricted');
 const later={...context(),logicalSessionId:'S2',decisionTick:20},v=await h.pin(later);h.eq((await h.read(v,a.eventId,later)).status,'record','new session expires only session limit');h.eq((await h.read(v,b.eventId,later)).status,'record','end boundary is exclusive after rebuild');h.eq((await h.read(v,r1.eventId,later)).relationState,'superseded','explicit chain restored');
});
for(const replace of [false,true])add('model-owner-chain-'+replace,['M4','P01','E-T08'],'Model with/without model-chain replace cannot replace owner explicit chain',async h=>{
 await h.start();const n=await h.save('n'),old=await h.save('old',relation([n.eventId],{chainId:'chain-owner'}),relationContext()),c=context('interpretation',['model-append',...(replace?['model-replace-own']:[])],'owner-test','actor-model');
 h.eq((await h.save('attempt',relation([n.eventId],{chainId:'chain-owner',supersedes:[old.eventId]}),c)).status,'rejected','model author or model-chain right cannot replace owner chain');h.eq((await h.save('coexist',relation([n.eventId]),c)).status,'saved','model ordinary coexistence remains legal');
});
add('owner-explicit-chain',['M4','E-T08'],'Owner may replace its explicit chain only when that chain is separately granted',async h=>{
 const a=authority();a.capabilities.push({...a.capabilities.find((c:Obj)=>c.id==='owner-replace-model'),id:'owner-explicit-replace',targets:{type:'chain',chainId:'chain-owner'}});await h.start({fixtureAuthority:a});const n=await h.save('n'),old=await h.save('old',relation([n.eventId],{chainId:'chain-owner'}),relationContext());
 const r=relation([n.eventId],{chainId:'chain-owner',supersedes:[old.eventId]});h.eq((await h.save('attempt',r,relationContext())).status,'rejected','unselected chain right does not authorize write');h.eq((await h.save('attempt',r,context('interpretation',['owner-append','owner-explicit-replace']))).status,'saved','explicit selected chain right permits replacement');
});
add('unknown-and-stop',['M4','T1a-1','T1a-2','E-T10','GS6'],'Unknown caller cannot append or stop; valid stop retries only reconcile and never rewrite original disagreement',async h=>{
 await h.start();const n=await h.save('disagreement',record('disagreement')),r=await h.save('register',relation([],{relationType:'register_action',actionId:'A',resolution:'resolved'}),relationContext());h.eq(r.status,'saved','explicit action registered');
 h.eq((await h.save('unknown',relation([n.eventId]),ctx('interpretation',[]))).status,'rejected','unknown coexistence denied');h.eq((await h.control('stop','stop_action',[{type:'action',id:'A'}],{purposes:['proactive']},ctx('control',[]))).status,'rejected','unknown stop denied');
 const input={purposes:['proactive']};h.eq((await h.control('stop','stop_action',[{type:'action',id:'A'}],input)).status,'accepted','authorized stop');h.eq((await h.control('stop','stop_action',[{type:'action',id:'A'}],input)).status,'duplicate','stop retry only reconciles');await h.reopen();h.eq((await inspect(h,undefined,{eligibilityTarget:{type:'action',id:'A',purpose:'proactive'}})).eligibility.active,false,'stop remains effective after retry and restart');
 h.recordEq((await h.read(await h.pin(),n.eventId)).record,record('disagreement'),'later stop does not rewrite historical disagreement');
});
add('restricted-retry',['GS1','P04','E-T06'],'A now-restricted source cannot reveal an old relation append receipt; original stays preserved',async h=>{
 await h.start();const n=await h.save('n'),r=relation([n.eventId]);h.eq((await h.save('r',r,relationContext())).status,'saved','original relation positive');await h.control('limit','restrict_use',target(n.eventId),{purposes:['interpretation'],applicability:{type:'unbounded'}});h.eq((await h.save('r',r,relationContext())).status,'rejected','old identity rechecks source restriction');h.eq((await h.read(await h.pin(),n.eventId)).status,'record','unrestricted history positive remains');
});
add('group-diagnostic-isolation',['P08','E-T09'],'Group diagnostic view is identical before/after damage to another scope control',async h=>{
 await h.start();const n=await h.save('n');await h.save('g',record('group-sentinel'),group('archive'));const ctl=await h.control('L','hold',target(n.eventId),{holdReason:'fixture'}),c=group('diagnostic');
 h.eq((await h.call('close',{},{})).status,'closed','clean baseline close matches mutation precondition');await h.reopen();const before=await inspect(h,c);await h.damage('control',n.eventId,ctl.controlId);await h.reopen();const after=await inspect(h,c);
 // Global durable heads may be disclosed already. Scope health must not name another scope's bad row.
 h.eq(after,before,'foreign damage does not alter group diagnostic response');h.eq((await h.list(group())).length,1,'healthy group still usable');
});
for(const revoked of [false,true])add('cancel-F07-'+revoked,['GS4','P03','E-T04','E-T10'],'Cancellation text survives F07 before commit; retry obeys current authority and acts once',async h=>{
 await h.start();const raw=await h.save('cancel-text',record('later'));await h.save('register-C',relation([],{relationType:'register_commitment',commitmentId:'C',resolution:'resolved'}),relationContext());
 const params={basisRefs:[raw.eventId]},targets=[{type:'commitment',id:'C'}];
 const pending=h.control('cancel','cancel_commitment',targets,params,controlContext(),[{hookId:'F07',operationClass:'control',operationIdentity:'cancel',occurrence:1}]).catch(()=>({status:'exited'}));
 h.eq((await h.client.nextHook()).hookId,'F07','real precommit control hook');await h.client.stop();await pending;h.eq((await h.reopen()).status,'opened','actual restart');
 h.eq((await inspect(h,undefined,{operationLookup:'cancel'})).operationResult.status,'not_found','uncommitted cancel not reported accepted');h.eq((await h.save('cancel-text',record('later'))).status,'duplicate','raw text never converted to control');
 if(revoked)h.eq((await h.control('revoke','revoke',[],{permissionIds:['owner-control']})).status,'accepted','revoke old caller before retry');
 const retry=await h.control('cancel','cancel_commitment',targets,params);h.eq(retry.status,revoked?'rejected':'accepted','current authority decides retry');
 if(!revoked)h.eq((await h.control('cancel','cancel_commitment',targets,params)).status,'duplicate','second retry reconciles only');
 h.eq((await inspect(h,undefined,{eligibilityTarget:{type:'commitment',id:'C',purpose:'proactive'}})).eligibility.active,revoked,'cancelled exactly when newly authorized');h.recordEq((await h.read(await h.pin(),raw.eventId)).record,record('later'),'original text retained in both branches');
});
add('gap-hidden-old-target',['T2b-3','R-D','P02','P04'],'Gap R(N,O) and R(N,absent) have identical complete refusals; N and R(N) stay legal',async h=>{
 const a=authority();a.capabilities.push(cap('derive-N',ops,sets('N')));const membership=[member('N','N'),member('O','O'),member('candidate','N',P),member('positive','N',P)];a.sourceMembership=membership;
 await h.start({fixtureAuthority:a});const n=await h.save('N'),o=await h.save('O');
 const evidence={...fixture.independentRecoveryEvidenceExample,id:'N-proof',principalRef:P,operations:ops,purposes:['interpretation','history'],coveredSourceSet:['N'],coveredRuleDomains:domains,unresolvedDomains:[]};
 await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:{capabilities:[],evidence:[evidence],sourceMembership:membership}});
 const c={...ctx('interpretation',['derive-N']),recoveryEvidenceRefs:['N-proof']};const hidden=await h.save('candidate',relation([n.eventId,o.eventId]),c);
 h.eq(hidden.status,'rejected','old uncovered source refused intact');h.eq(hidden,await h.save('candidate',relation([n.eventId,'absent-target']),c),'gap hidden and absent old target are identical');h.eq((await h.save('positive',relation([n.eventId]),c)).status,'saved','covered relation positive');
 const rc={...c,purpose:'history'};h.eq((await h.read(await h.pin(rc),n.eventId,rc)).status,'record','N remains readable');
});
// Existing scenarios already execute these branches; map them only after verifying their steps.
for(const [id,refs] of [['control-independent-items',['P03','GS6']],['FAULT-control-F07',['GS4','E-T05']],['fixed-content-current-control',['E-T05']],['session-and-overlapping-controls',['P03','E-T10']],['hold-correct-release',['GS6']],['purpose-and-total-restriction',['E-T10']],['GS1-fault-revoke-control-false',['GS4']]] as [string,string[]][]){
 const s=scenarios.find(s=>s.id===id);if(!s)throw new Error('Missing mapped scenario '+id);s.covers=[...new Set([...s.covers,...refs])];
}
