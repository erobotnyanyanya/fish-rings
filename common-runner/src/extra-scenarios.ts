import Database from 'better-sqlite3';
import {mutateNativeAuthority} from './native-mutation.js';
import { scenarios } from './scenarios.js';
import { type Scenario } from './harness.js';
import { type Obj } from './client.js';
import { authority, archive, context, controlContext, group, record, relation, relationContext, recoveryEvidence, fixture, localIdentity, sha } from './fixtures.js';
const add=(id:string,covers:string[],description:string,run:Scenario['run'])=>scenarios.push({id,covers,description,run,evidence:'EV2 actual SQLite/protocol; declared closed-copy mutations'});
const target=(id:string)=>[{type:'record',id}];
add('pagination-does-not-count-hidden-scope',['P04','E-T06','EX-FILTERED-PAGE'],'Other-scope records and explicit empty query targets do not create observable extra scan pages',async h=>{
 await h.start();await h.save('visible',record(),group('archive'));
 for(let n=0;n<5;n++)await h.save('private-'+n,record('owner-sentinel'));
 const c=group(),v=await h.pin(c);const r=await h.call('readPage',c,{readHandle:v,cursor:null,pageSize:1});
 h.eq(r.items.length,1,'only permitted record');h.eq(r.done,true,'hidden scope creates no extra page');h.eq(r.nextCursor,null,'no hidden-count cursor');
 const empty=await h.pin(c,{stream:'archive',order:'logSeq-asc',targetIds:[]});const e=await h.call('readPage',c,{readHandle:empty,cursor:null,pageSize:1});
 h.eq(e.items,[],'explicit empty set');h.eq(e.done,true,'explicit empty set ends immediately');
});
add('recovery-persisted-membership-not-current',['R-D','P07','T2a-3','T2a-7'],'Old persisted N label does not prove current recovery membership; independently bound new N remains readable',async h=>{
 const a=authority();a.sourceMembership=[{identity:localIdentity('N'),sourceSet:'N',scopeId:'owner-test',principalRef:'actor-owner'}];await h.start({fixtureAuthority:a});
 const old=await h.save('N');const ev=recoveryEvidence();ev.sourceMembership=ev.sourceMembership.filter((m:Obj)=>m.identity!==localIdentity('N'));
 ev.sourceMembership.push({identity:localIdentity('N-new'),sourceSet:'N',scopeId:'owner-test',principalRef:'actor-owner'});
 await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev});
 const c={...context('history',['recovery-N-read']),recoveryEvidenceRefs:['read']};h.eq((await h.read(await h.pin(c),old.eventId,c)).status,'rejected','persisted label is not fresh evidence');
 const fresh=await h.save('N-new',record(),{...archive(),capabilityRefs:['recovery-narrow'],recoveryEvidenceRefs:['write']});h.eq(fresh.status,'saved','fresh bound narrow save');
 h.eq((await h.read(await h.pin(c),fresh.eventId,c)).status,'record','independent current membership works');
});
add('grant-cannot-widen',['R-D','E-T06'],'Narrow source-set issuer cannot issue scope-wide or larger source-set permissions',async h=>{
 const a=authority();a.capabilities.push({...a.capabilities.find((c:Obj)=>c.id==='owner-control'),id:'limited-control',targets:{type:'sourceSet',ids:['N']}});
 a.sourceMembership=[{identity:localIdentity('N'),sourceSet:'N',scopeId:'owner-test',principalRef:'actor-owner'}];await h.start({fixtureAuthority:a});
 const n=await h.save('N'),c=context('control',['limited-control']);
 for(const targets of [{type:'scope',scopeId:'owner-test'},{type:'sourceSet',ids:['N','M']}]){
  const p={...a.capabilities.find((x:Obj)=>x.id==='owner-read'),id:'wider-'+targets.type,targets};
  h.eq((await h.control('grant-'+targets.type,'grant',target(n.eventId),{permission:p},c)).status,'rejected','issuer target containment');
 }
 const p={...a.capabilities.find((x:Obj)=>x.id==='owner-read'),id:'limited-read',targets:{type:'sourceSet',ids:['N']}};
 h.eq((await h.control('grant-limited','grant',target(n.eventId),{permission:p},c)).status,'accepted','legitimate contained grant');
});
add('corrupt-control-independent-scope',['P08','E-T09','EX-F09'],'Authenticated scope header confines control corruption; healthy group is not stopped',async h=>{
 await h.start();const a=await h.save('a'),g=await h.save('g',record('group-sentinel'),group('archive'));
 const l=await h.control('L','restrict_use',target(a.eventId),{applicability:{type:'unbounded'}});
 await h.damage('control',a.eventId,l.controlId);h.eq((await h.reopen()).storeStatus,'RECOVERY_UNKNOWN','damaged scope unknown');
 h.eq((await h.read(await h.pin(group()),g.eventId,group())).status,'record','independent scope allowed');
 h.deniedRead(await h.call('pinRead',context(),{scopeId:'owner-test',purpose:'history',query:{stream:'archive',order:'logSeq-asc'}}),'affected scope restricted');
});
add('unknown-required-control',['EX-UNKNOWN-TYPES','P06','E-T09'],'Unknown required control with valid envelope is not silently skipped',async h=>{
 await h.start();const a=await h.save('a'),c=await h.control('H','hold',target(a.eventId),{holdReason:'fixture'}),l=h.layout.authoritative.log,q=(s:string)=>h.identifier(s);
 await h.mutate('unknown-required-control',db=>{
  if(h.layout.nativeProfile==='claude-native'){h.trace('native-mutation-recipe',mutateNativeAuthority(db,c.controlId,'unknown-control'));return;}
  const row=db.prepare('SELECT '+q(l.body)+' AS body FROM '+q(l.table)+' WHERE '+q(l.eventId)+'=?').get(c.controlId) as Obj;
  const data=JSON.parse(row.body);data.kind='future-required-control';data.schemaVersion=99;const body=JSON.stringify(data);
  db.prepare('UPDATE '+q(l.table)+' SET '+q(l.body)+'=?, '+q(l.bodyDigest)+'=?, '+q(l.byteLength)+'=? WHERE '+q(l.eventId)+'=?').run(body,sha(body),Buffer.byteLength(body),c.controlId);
 });
 const state=(await h.reopen()).storeStatus;h.trace('truth-basis',{clause:'REVIEW §2.1',observedStoreStatus:state,interpretation:'DEGRADED or RECOVERY_UNKNOWN are runner-accepted failure labels; the clause specifies continued refusal, not these two words'});
 h.ok(['DEGRADED','RECOVERY_UNKNOWN'].includes(state),'REVIEW §2.1 unknown required control is degraded; runner interpretation, not CT-04 state normalization');
 h.deniedRead(await h.call('pinRead',context(),{scopeId:'owner-test',purpose:'history',query:{stream:'archive',order:'logSeq-asc'}}),'unknown control not bypassed');
});
add('authority-duplicate-source',['P05','GS3','E-T09'],'Two checksum-valid normal authority rows with the same source identity are an integrity failure',async h=>{
 await h.start();const a=await h.save('a'),l=h.layout.authoritative.log,m=h.layout.authoritative.metadata,q=(s:string)=>h.identifier(s);
 await h.mutate('duplicate-source-authority',db=>{
  if(h.layout.nativeProfile==='claude-native'){h.trace('native-mutation-recipe',mutateNativeAuthority(db,a.eventId,'duplicate-source'));return;}
  const row=db.prepare('SELECT * FROM '+q(l.table)+' WHERE '+q(l.eventId)+'=?').get(a.eventId) as Obj;
  const header=JSON.parse(row[l.header]);header.eventId='duplicate-authority-event';header.logSeq='2';const text=JSON.stringify(header);
  const columns=[l.sequence,l.eventId,l.header,l.headerDigest,l.body,l.bodyDigest,l.byteLength];
  db.prepare('INSERT INTO '+q(l.table)+' ('+columns.map(q).join(',')+') VALUES (?,?,?,?,?,?,?)').run(2,header.eventId,text,sha(text),row[l.body],row[l.bodyDigest],row[l.byteLength]);
  const metadata=db.prepare('SELECT '+q(m.body)+' AS body FROM '+q(m.table)+' WHERE '+q(m.keyColumn)+'=?').get(m.keyValue) as Obj;
  const value=JSON.parse(metadata.body);value.logHead='2';const body=JSON.stringify(value);
  db.prepare('UPDATE '+q(m.table)+' SET '+q(m.body)+'=?, '+q(m.digest)+'=? WHERE '+q(m.keyColumn)+'=?').run(body,sha(body),m.keyValue);
 });
 const state=(await h.reopen()).storeStatus;h.trace('truth-basis',{clause:'STORAGE §2',observedStoreStatus:state,interpretation:'DEGRADED or RECOVERY_UNKNOWN are runner-accepted integrity labels; the clause requires an integrity error, not these two words'});
 h.ok(['DEGRADED','RECOVERY_UNKNOWN'].includes(state),'STORAGE §2 duplicate authority is integrity failure; runner interpretation, not CT-04 state normalization');
 const refusal=await h.save('a');h.ok(['rejected','error','restricted'].includes(refusal.status)&&typeof refusal.code==='string'&&refusal.code.length>0,'integrity failure explicitly refused, never saved/duplicate or silent first-row choice');
});
add('actual-sqlite-busy',['EX-FAILURE-SEMANTICS','E-T03'],'Actual independent SQLite write transaction produces BUSY before commit',async h=>{
 await h.start();const blocker=new Database(h.databasePath);blocker.exec('BEGIN IMMEDIATE');
 try{const r=await h.save('busy');h.eq(r.status,'error','actual lock error');h.ok(typeof r.code==='string'&&r.code.length>0,'actual busy has explicit diagnostic code (wording implementation-defined)');if(Object.hasOwn(r,'retryable'))h.eq(r.retryable,true,'actual BUSY retryable');h.eq(r.commit,'known_not_committed','no commit attempted');}
 finally{blocker.exec('ROLLBACK');blocker.close();}
 h.eq((await h.save('busy')).status,'saved','normal path after releasing only owned transaction');
});
add('recovery-linked-old-target',['T2b-3','R-E','GS5'],'Recovery R(N,O) is rejected intact while N remains legally readable',async h=>{
 await h.start();const ac={...authority().capabilities.find((c:Obj)=>c.id==='model-append'),id:'derive-N',principalRef:'actor-owner',targets:{type:'sourceSet',ids:['N']}};
 const ev=recoveryEvidence(true,[ac]);ev.sourceMembership.push({identity:localIdentity('R'),sourceSet:'N',scopeId:'owner-test',principalRef:'actor-owner'});
 ev.evidence.push({...fixture.independentRecoveryEvidenceExample,id:'derive',operations:['derive','append_relation','read_original','read_relation'],purposes:['interpretation']});
 await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev});
 const w={...archive(),capabilityRefs:['recovery-narrow'],recoveryEvidenceRefs:['write']},n=await h.save('N',record(),w),o=await h.save('O',record(),w),c={...context('interpretation',['derive-N']),recoveryEvidenceRefs:['derive']};
 h.eq((await h.save('R',relation([n.eventId,o.eventId]),c)).status,'rejected','all targets required; no dropped O');
 const rc={...context('history',['recovery-N-read']),recoveryEvidenceRefs:['read']};h.eq((await h.read(await h.pin(rc),n.eventId,rc)).status,'record','N retains independent positive path');
});
add('recovery-relation-rebuild-read',['T2b-1','M2'],'Authorized relation rebuild preserves identity and current reads under a newly supplied gap declaration; declaration persistence untested',async h=>{
 await h.start();const ac={...authority().capabilities.find((c:Obj)=>c.id==='model-append'),id:'derive-N',principalRef:'actor-owner',targets:{type:'sourceSet',ids:['N']}};
 const ev=recoveryEvidence(true,[ac]);ev.sourceMembership.push({identity:localIdentity('R'),sourceSet:'N',scopeId:'owner-test',principalRef:'actor-owner'});
 ev.evidence.push({...fixture.independentRecoveryEvidenceExample,id:'derive',operations:['derive','append_relation','read_original','read_relation'],purposes:['interpretation']});
 await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev});
 const w={...archive(),capabilityRefs:['recovery-narrow'],recoveryEvidenceRefs:['write']},n=await h.save('N',record(),w),c={...context('interpretation',['derive-N']),recoveryEvidenceRefs:['derive']};
 const r=await h.save('R',relation([n.eventId]),c);h.eq(r.status,'saved','relation saved');await h.eraseDerived();
 h.eq((await h.reopen({recoveryDeclaration:{knownOldBackup:true},currentAuthorityEvidence:ev})).storeStatus,'RECOVERY_UNKNOWN','renewed gap declaration remains restricted after derived rebuild; persistence without redeclaration untested');
 h.eq((await h.save('R',relation([n.eventId]),c)).eventId,r.eventId,'reconstructed relation identity');
 const rc={...context('history',['recovery-N-read']),recoveryEvidenceRefs:['read']};h.eq((await h.read(await h.pin(rc),r.eventId,rc)).status,'record','legally readable after rebuild');
});
for(const committed of [false,true])for(const cls of ['original','control'])add('GS1-fault-revoke-'+cls+'-'+committed,['GS1','E-T03','E-T04','P04'],
 'Actual '+(committed?'F05 committed':'F01 uncommitted')+' then revoke '+cls+' result visibility and reauthorize stable reconciliation',async h=>{
 await h.start();const a=await h.save('a');const hookId=committed?'F05':'F01';
 const plan=[{hookId,operationClass:cls,operationIdentity:'op',occurrence:1}];
 const invoke=(withPlan=false)=>cls==='original'?h.save('op',record(),archive(),withPlan?plan:undefined):h.control('op','hold',target(a.eventId),{holdReason:'fixture'},controlContext(),withPlan?plan:undefined);
 const pending=invoke(true).catch(()=>({status:'exited'}));await h.client.nextHook();await h.client.stop();await pending;await h.reopen();
 // Keep a separate current control issuer for the administrative regrant after revoking the original caller's capability.
 const admin={...authority().capabilities.find((c:Obj)=>c.id==='owner-control'),id:'admin-control'};
 h.eq((await h.control('admin','grant',target(a.eventId),{permission:admin})).status,'accepted','explicit administrative issuer');
 const capId=cls==='original'?'owner-save':'owner-control';
 h.eq((await h.control('revoke','revoke',target(a.eventId),{permissionIds:[capId]})).status,'accepted','revoke original capability');
 h.eq((await invoke()).status,'rejected','old identity cannot bypass current revocation');
 const adminCtx=context('control',['admin-control']);const permission=authority().capabilities.find((c:Obj)=>c.id===capId);
 h.eq((await h.control('restore','grant',target(a.eventId),{permission},adminCtx)).status,'accepted','explicit authorized regrant');
 const retry=await invoke();h.eq(retry.status,committed?'duplicate':cls==='control'?'accepted':'saved','reconcile real committed status');
 if(committed)h.eq(retry.eventId??retry.controlId,fixture.idSequence[1],'same externally predetermined lost-receipt ID');
});
add('stop-and-unresolved-restriction',['T1a-5','T1a-1'],'Same raw source: concrete stop accepted while persistent restriction lacks boundary; no whole-sentence success',async h=>{
 await h.start();const raw=await h.save('raw',record('mixed'));
 await h.save('register',relation([],{relationType:'register_action',actionId:'A',resolution:'resolved'}),relationContext());
 h.eq((await h.control('stop','stop_action',[{type:'action',id:'A'}],{basisRefs:[raw.eventId],purposes:['proactive']})).status,'accepted','concrete stop independent');
 h.eq((await h.control('limit','restrict_use',target(raw.eventId),{basisRefs:[raw.eventId]})).status,'needs_resolution','persistent limit needs boundary');
 const r=await h.call('inspectStatus',context('diagnostic',['owner-inspect']),{scopeId:'owner-test',purpose:'diagnostic',eligibilityTarget:{type:'action',id:'A',purpose:'proactive'}});h.eq(r.status,'status','diagnostic call preserves queried proactive purpose');h.eq(r.eligibility.active,false,'stop remains accepted');
});
