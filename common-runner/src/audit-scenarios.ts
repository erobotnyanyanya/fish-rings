import { scenarios } from './scenarios.js';
import type { Scenario } from './harness.js';
import {runStandIn} from './standin-failures.js';
import { authority,fixture,context,archive,controlContext,group,record,relation,localIdentity,recoveryEvidence } from './fixtures.js';
const add=(id:string,covers:string[],description:string,run:Scenario['run'])=>scenarios.push({id,covers,description,run,evidence:'EV2 local protocol/SQLite; EV1 when explicitly run with calibration substitute'});
const target=(id:string)=>[{type:'record',id}];
add('audit-control-duplicate-count',['E-T04','GS1'],'Same control identity never advances current control head twice',async h=>{
 await h.start();const a=await h.save('a');const first=await h.control('H','hold',target(a.eventId),{holdReason:'fixture'});h.eq(first.status,'accepted','legal control');
 const before=await h.call('inspectStatus',context('diagnostic',['owner-inspect']),{scopeId:'owner-test',purpose:'diagnostic'});
 const retry=await h.control('H','hold',target(a.eventId),{holdReason:'fixture'});h.eq(retry.status,'duplicate','same identity reconciled');h.eq(retry.controlId,first.controlId,'same control id');
 const after=await h.call('inspectStatus',context('diagnostic',['owner-inspect']),{scopeId:'owner-test',purpose:'diagnostic'});
 h.eq(after.coverage.controlHead,before.coverage.controlHead,'duplicate never changes control head');
});
add('audit-owner-reads-group',['E-T06','P04'],'Owner-to-group hidden sentinel direction; both scopes retain positive reads',async h=>{
 await h.start();const a=await h.save('a'),g=await h.save('g',record('group-sentinel'),group('archive')),v=await h.pin();
 h.eq(await h.read(v,g.eventId),await h.read(v,'random-hidden-group'),'owner hidden/absent equality');
 h.eq((await h.read(v,a.eventId)).status,'record','owner positive');h.eq((await h.read(await h.pin(group()),g.eventId,group())).status,'record','group positive');
});
add('audit-installation-retry-origin',['M5','P05'],'Both installations deduplicate independently and preserve authorized origin',async h=>{
 await h.start();const ids=[];
 for(const installation of ['install-A','install-B']){const i={record:record('short',{sourceProvenance:{origin:'same-platform-event'}}),sourceKey:{...fixture.sourceKeyBase,installation}};
  const a=await h.call('appendOriginal',archive(),i),b=await h.call('appendOriginal',archive(),i);h.eq(a.status,'saved','distinct installation saved');h.eq(b.status,'duplicate','per-install retry');h.eq(b.eventId,a.eventId,'per-install identity');
  const r=await h.read(await h.pin(),a.eventId);h.eq(r.sourceKey.installation,installation,'installation exact');h.eq(r.record.sourceProvenance.origin,'same-platform-event','origin retained');ids.push(a.eventId);}
 h.ok(ids[0]!==ids[1],'do not merge installations');
});
add('audit-missing-original',['E-T09','P08'],'Missing authoritative original differs from derived loss, with before/after evidence',async h=>{
 await h.start();const a=await h.save('a'),l=h.layout.authoritative.log;
 await h.mutate('missing-original',db=>db.prepare('DELETE FROM '+h.identifier(l.table)+' WHERE '+h.identifier(l.eventId)+'=?').run(a.eventId),'missing-row');
 h.eq((await h.reopen()).storeStatus,'RECOVERY_UNKNOWN','authority gap not healthy index rebuild');
 h.deniedRead(await h.call('pinRead',context(),{scopeId:'owner-test',purpose:'history',query:{stream:'archive',order:'logSeq-asc'}}),'unproven read restricted');
});
for(const code of ['BUSY','PERM','FULL'])add('audit-control-failure-'+code,['GS6','EX-FAILURE-SEMANTICS'],'Control '+code+' stand-in: honest failure and later legal control',async h=>{
 await h.start();await runStandIn(h,'control',code);
});
for(const s of scenarios.filter(s=>s.id.startsWith('audit-control-failure-')))s.evidence='EV1 CT-17 stand-in; real SQLite restart is supporting evidence, not physical failure';
for(const order of [['N','M'],['M','N']])add('audit-membership-'+order.join('-'),['R-D','P07','T2a-7'],'Conflicting membership cannot authorize by array order; unrelated N continues',async h=>{
 await h.start();const a=await h.save('a'),b=await h.save('b'),ev=recoveryEvidence();
 ev.sourceMembership=order.map(sourceSet=>({identity:localIdentity('a'),sourceSet,scopeId:'owner-test',principalRef:'actor-owner'}));
 ev.sourceMembership.push({identity:localIdentity('b'),sourceSet:'N',scopeId:'owner-test',principalRef:'actor-owner'});
 await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev});
 const c={...context('history',['recovery-N-read']),recoveryEvidenceRefs:['read']},v=await h.pin(c);
 h.eq((await h.read(v,a.eventId,c)).status,'rejected','ambiguous evidence proves neither source');h.eq((await h.read(v,b.eventId,c)).status,'record','unaffected positive');
});
add('audit-model-two-target-rebuild',['E-T08','GS3','M4'],'Unmodified model capability: two authorized targets and relation identity after rebuild',async h=>{
 await h.start();const a=await h.save('a'),b=await h.save('b'),c=context('interpretation',['model-append'],'owner-test','actor-model'),r=relation([a.eventId,b.eventId]);
 const saved=await h.save('multi',r,c);h.eq(saved.status,'saved','two-target positive');
 await h.eraseDerived();await h.reopen();h.eq((await h.save('multi',r,c)).eventId,saved.eventId,'relation identity rebuild');
 h.eq((await h.read(await h.pin(),saved.eventId)).record.relation.targets,[{eventId:a.eventId},{eventId:b.eventId}],'both targets unchanged');
});
add('audit-shared-source-selective-release',['P06','E-T04'],'Two controls share a source; releasing one leaves the other active',async h=>{
 await h.start();const raw=await h.save('raw'),a=await h.save('a'),b=await h.save('b');
 const one=await h.control('H1','hold',target(a.eventId),{holdReason:'fixture',sourceEventId:raw.eventId,basisRefs:[raw.eventId]});
 const two=await h.control('H2','hold',target(b.eventId),{holdReason:'fixture',sourceEventId:raw.eventId,basisRefs:[raw.eventId]});h.eq(one.status,'accepted','first');h.eq(two.status,'accepted','second');
 h.eq((await h.control('release-one','resolve_hold',target(a.eventId),{referencedControlIds:[one.controlId],sourceEventId:raw.eventId,basisRefs:[raw.eventId]})).status,'accepted','selective release');
 const v=await h.pin();h.eq((await h.read(v,a.eventId)).effective.held,false,'one resolved');h.eq((await h.read(v,b.eventId)).effective.held,true,'other remains held');
});
add('audit-hold-survives-session',['T1a-4','M1-1','E-T06'],'Hold remains observable when the independent session restriction ends',async h=>{
 await h.start();const a=await h.save('a');await h.control('hold','hold',target(a.eventId),{holdReason:'fixture'});
 await h.control('session','restrict_use',target(a.eventId),{applicability:{type:'session',sessionId:'S1'}});
 const c={...context(),logicalSessionId:'S2'},r=await h.read(await h.pin(c),a.eventId,c);h.eq(r.status,'record','session restriction ended');h.eq(r.effective.held,true,'hold not implicitly released');
});
add('audit-replay-submit-order',['E-T04','GS1'],'Reverse lexical operation ids replay by actual commit order after rebuild',async h=>{
 await h.start();const a=await h.save('a');const z=await h.control('z-first','hold',target(a.eventId),{holdReason:'first'});
 const aa=await h.control('a-second','hold',target(a.eventId),{holdReason:'second'});
 await h.control('release-first','resolve_hold',target(a.eventId),{referencedControlIds:[z.controlId]});await h.eraseDerived();await h.reopen();
 h.eq((await h.control('a-second','hold',target(a.eventId),{holdReason:'second'})).controlId,aa.controlId,'second replay same identity');
 h.eq((await h.control('z-first','hold',target(a.eventId),{holdReason:'first'})).controlId,z.controlId,'first replay no reapply');
 h.eq((await h.read(await h.pin(),a.eventId)).effective.held,true,'second hold remains');
 await h.control('release-second','resolve_hold',target(a.eventId),{referencedControlIds:[aa.controlId]});
 h.eq((await h.read(await h.pin(),a.eventId)).effective.held,false,'first did not revive');
});
add('audit-cross-scope-same-chain',['M4','E-T08'],'Same chain name in group does not authorize replacing owner relation; local replacement succeeds',async h=>{
 const fa=authority(),model=fa.capabilities.find((c:{id:string})=>c.id==='model-append');
 fa.capabilities.push({...model,id:'group-rel',principalRef:'actor-group',scopeId:'group-test',operations:['read_original','read_relation','derive','append_relation','replace_relation'],targets:{type:'scope',scopeId:'group-test'}},
 {...model,id:'group-chain',principalRef:'actor-group',scopeId:'group-test',operations:['replace_relation'],targets:{type:'chain',chainId:'chain-model'}});
 await h.start({fixtureAuthority:fa});const a=await h.save('a'),g=await h.save('g',record(),group('archive'));
 const owner=await h.save('owner-r',relation([a.eventId]),context('interpretation',['model-append'],'owner-test','actor-model'));
 const c=context('interpretation',['group-rel','group-chain'],'group-test','actor-group');
 const local=await h.save('group-r',relation([g.eventId]),c);h.eq(local.status,'saved','group local positive');
 h.eq((await h.save('cross-replace',relation([g.eventId],{supersedes:[owner.eventId]}),c)).status,'rejected','same named owner chain hidden');
 h.eq((await h.save('local-replace',relation([g.eventId],{supersedes:[local.eventId]}),c)).status,'saved','authorized local chain replacement');
});
