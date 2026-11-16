// Independently expanded from common-input CT-01..CT-14 and the public appendix B, not implementation outputs.
import {scenarios} from './scenarios.js';import type {Harness,Scenario} from './harness.js';import type {Obj} from './client.js';
import {authority,context,archive,controlContext,group,record,relation,localIdentity} from './fixtures.js';
const add=(id:string,covers:string[],description:string,run:Scenario['run'])=>scenarios.push({id,covers,description,run,evidence:'EV2 synthetic child protocol/SQLite; common-input CT-2026-11-05'});
const SCOPE={type:'scope',scopeId:'owner-test'},sets=(...ids:string[])=>({type:'sourceSet',ids});
const domains=['owner-content','owner-actions','owner-authorization'];
const DECL={kind:'restored_from_old_backup',affectedScopes:['owner-test'],independentScopes:['group-test'],basis:'common CT synthetic declared gap'};
const member=(id:string,set:string)=>({identity:localIdentity(id),sourceSet:set,scopeId:'owner-test',principalRef:'actor-owner'});
const cap=(id:string,operations:string[],purposes:string[],targets:Obj=SCOPE,extra:Obj={}):Obj=>({id,issuer:'fixture-independent-authority',principalRef:'actor-owner',scopeId:'owner-test',operations,purposes,targets,basis:'explicit common CT variation',...extra});
const ev=(id:string,operations:string[],purposes:string[],coveredSourceSet=['N'],extra:Obj={}):Obj=>({id,issuer:'fixture-independent-authority',principalRef:'actor-owner',scopeId:'owner-test',validatedOutsideGap:true,basis:'independent synthetic authority',operations,purposes,coveredSourceSet,coveredRuleDomains:domains,unresolvedDomains:[],permittedResetDomains:[],...extra});
const diag=(h:Harness,op:string,c=context('diagnostic',['owner-inspect']))=>h.call('inspectStatus',c,{scopeId:c.scopeId,purpose:c.purpose,operationLookup:{operationId:op}});
const lookup=async(h:Harness,op:string,c=context('diagnostic',['owner-inspect']))=>{const r=await diag(h,op,c);h.eq(r.status,'status','CT lookup invocation is authorized by inspect');h.ok(r.operationResult&&typeof r.operationResult==='object','CT lookup result must be present');return r.operationResult;};
const grant=(h:Harness,op:string,permission:Obj,c=controlContext())=>h.control(op,'grant',[],{purposes:[],permission},c);
const revoke=(h:Harness,op:string,ids:string[],c=controlContext())=>h.control(op,'revoke',[],{purposes:[],permissionIds:ids},c);
const ctlCap=(id:string,targets:Obj=SCOPE,extra:Obj={})=>({...authority().capabilities.find((x:Obj)=>x.id==='owner-control'),id,targets,...extra});
const target=(id:string)=>[{type:'record',id}];
const outcome=(r:Obj)=>({status:r.status,code:r.code??null});

for(const evidence of [true,false])add('CT-01-external-derive-'+evidence,['E-T09','R-B','GS5','T2a-6'],'External N derive requires evidence on each call; external capability not persisted',async h=>{
 const fa=authority();fa.sourceMembership=[member('N','N')];await h.start({fixtureAuthority:fa});const n=await h.save('N');h.eq(n.status,'saved','seed');
 const ext=cap('ct-ext-derive',['append_relation','derive','read_original','read_relation'],['interpretation'],sets('N'));
 const proof={capabilities:[ext],evidence:[ev('derive',['append_relation','derive','read_original','read_relation'],['interpretation'])],sourceMembership:[member('N','N'),member('R','N')]};
 h.eq((await h.reopen({recoveryDeclaration:DECL,currentAuthorityEvidence:proof})).status,'opened','external open');
 const c={...context('interpretation',[ext.id]),recoveryEvidenceRefs:evidence?['derive']:[]};const r=await h.save('R',relation([n.eventId]),c);h.eq(r.status,evidence?'saved':'rejected','CT-01 evidence gate');
 if(evidence){h.eq((await h.reopen({recoveryDeclaration:DECL,currentAuthorityEvidence:{...proof,capabilities:[]}})).status,'opened','later open');h.eq((await h.save('R2',relation([n.eventId]),c)).status,'rejected','external cap not persisted');}
});
for(const mode of ['no-declaration','known-id'])add('CT-01-open-'+mode,['E-T09','R-D'],'Refuse external capability without declaration or shadowing ANY known ID',async h=>{
 h.trace('truth-basis',{clause:'CT-01',required:'open refuses external authority in this case',runnerInterpretation:'error or rejected both mean refusal; subsequent ordinary reopen checks original-store recoverability, not an exact CT-01 quoted result'});
 await h.start();const ext=cap(mode==='known-id'?'owner-read':'ct-ext-read',['read_original'],['history'],sets('N'));
 const r=await h.reopen({...(mode==='known-id'?{recoveryDeclaration:DECL}:{}),currentAuthorityEvidence:{capabilities:[ext],evidence:[],sourceMembership:[]}});
 h.ok(['error','rejected'].includes(r.status),'CT-01 open must refuse, never open a second authority channel');
 h.eq((await h.reopen()).status,'opened','refusal leaves original store recoverable');
});
add('CT-01-independent-scope',['E-T09','R-D','GS5'],'External group capability has no force in independent scope; existing group capability remains legal',async h=>{
 h.trace('truth-basis',{clause:'CT-01 and E0-AI-01 §2 generic unauthorized refusal',interpretation:'rejected spelling is read from the generic interface, not from CT-01 alone'});
 await h.start();const ext=cap('ct-ext-group',['read_original'],['history'],{type:'scope',scopeId:'group-test'},{scopeId:'group-test',principalRef:'actor-group'});
 h.eq((await h.reopen({recoveryDeclaration:DECL,currentAuthorityEvidence:{capabilities:[ext],evidence:[],sourceMembership:[]}})).status,'opened','declaration opens');
 const query={scopeId:'group-test',purpose:'history',query:{stream:'archive',order:'logSeq-asc'}};
 const a=await h.call('pinRead',context('history',[ext.id],'group-test','actor-group'),query),b=await h.call('pinRead',context('history',['ct-ghost'],'group-test','actor-group'),query);
 h.eq(outcome(a),outcome(b),'external independent-scope capability equals nonexistent');h.eq(a.status,'rejected','not authorized');await h.pin(group());
});
add('CT-01-existing-restriction',['E-T09','GS5','P04'],'External read cannot wash committed restrictions; unrestricted purpose remains readable',async h=>{
 const fa=authority();fa.sourceMembership=[member('N','N')];await h.start({fixtureAuthority:fa});const n=await h.save('N');
 h.eq((await h.control('L','restrict_use',target(n.eventId),{purposes:['history'],applicability:{type:'unbounded'}})).status,'accepted','restriction');
 const ext=cap('ct-ext-read',['read_original','read_relation'],['history','conversation'],sets('N'));
 await h.reopen({recoveryDeclaration:DECL,currentAuthorityEvidence:{capabilities:[ext],evidence:[ev('read',['read_original','read_relation'],['history','conversation'])],sourceMembership:[member('N','N')]}});
 for(const purpose of ['history','conversation']){const c={...context(purpose,[ext.id]),recoveryEvidenceRefs:['read']};h.eq((await h.read(await h.pin(c),n.eventId,c)).status,purpose==='history'?'rejected':'record','current purpose control still applies');}
});

for(const mode of ['held','control-revoked','inspect-revoked','other-principal'])add('CT-02-lookup-'+mode,['E-T06','P04','GS1'],'Inspect call gate and held control visibility: '+mode,async h=>{
 h.trace('truth-basis',{clauses:mode==='other-principal'?['CT-02','CT-06 principal namespace']:['CT-02','E0-AI-01 general authorization refusal']});
 const fa=authority();fa.capabilities.push(cap('ct-model-inspect',['inspect'],['diagnostic'],SCOPE,{principalRef:'actor-model'}),ctlCap('ct-model-control',SCOPE,{principalRef:'actor-model'}));
 await h.start({fixtureAuthority:fa});const a=await h.save('a'),held=await h.control('H','hold',target(a.eventId),{holdReason:'fixture'});h.eq(held.status,'accepted','hold');
 if(mode==='control-revoked')h.eq((await revoke(h,'V',['owner-control'])).status,'accepted','revoke control');
 if(mode==='inspect-revoked')h.eq((await revoke(h,'V',['owner-inspect'])).status,'accepted','revoke inspect');
 const c=mode==='other-principal'?context('diagnostic',['ct-model-inspect'],'owner-test','actor-model'):context('diagnostic',['owner-inspect']);
 const r=await diag(h,'H',c);
 if(mode==='inspect-revoked')h.eq(r.status,'rejected','inspect invocation needs referenced active inspect');
 else {h.eq(r.status,'status','legal inspect');h.eq(r.operationResult.status,mode==='held'?'accepted':'not_found','held control governs historical visibility');if(mode==='held')h.eq(r.operationResult.controlId,held.controlId,'original identity');else h.eq(r.operationResult.status,(await diag(h,'never-existed',c)).operationResult.status,'hidden and absent lookup same');}
});

for(const hidden of [false,true])add('CT-03-scope-grant-world-'+hidden,['E-T06','R-D','P04'],'N issuer rejects scope permission independently of unseen O existence',async h=>{
 const fa=authority();fa.capabilities.push(ctlCap('ct-N-control',sets('N')));fa.sourceMembership=[member('N','N'),member('O','O')];await h.start({fixtureAuthority:fa});await h.save('N');if(hidden)await h.save('O');
 const c=context('control',['ct-N-control']);h.eq((await grant(h,'scope',cap('ct-issued',['read_original'],['history']),c)).status,'rejected','CT-03 static containment excludes scope');
 h.eq((await grant(h,'legal',cap('ct-legal',['read_original'],['history'],sets('N')),c)).status,'accepted','contained positive');
});
add('CT-03-source-subset',['E-T06','R-D'],'N issuer accepts N and rejects N+O, independently of current records',async h=>{
 const fa=authority();fa.capabilities.push(ctlCap('ct-N-control',sets('N')));await h.start({fixtureAuthority:fa});const c=context('control',['ct-N-control']);
 h.eq((await grant(h,'wide',cap('ct-wide',['read_original'],['history'],sets('N','O')),c)).status,'rejected','superset denied');h.eq((await grant(h,'narrow',cap('ct-narrow',['read_original'],['history'],sets('N')),c)).status,'accepted','subset allowed');
});
add('CT-03-scope-issuer-positive',['E-T06','R-C'],'Scope issuer can issue scope permission in a normal store',async h=>{await h.start();h.eq((await grant(h,'scope',cap('ct-scope',['read_original'],['history']))).status,'accepted','scope contained by scope');});
add('CT-03-chain-issuer',['E-T06','R-D'],'CT-03 chain issuer can issue only the same chain; no in-scope record sample is required',async h=>{
 const fa=authority();fa.capabilities.push(ctlCap('ct-chain-control',{type:'chain',chainId:'chain-model'}));await h.start({fixtureAuthority:fa});const c=context('control',['ct-chain-control']);
 const wrong=await grant(h,'other-chain',cap('ct-other-chain',['read_relation'],['history'],{type:'chain',chainId:'chain-owner'}),c);
 const same=await grant(h,'same-chain',cap('ct-same-chain',['read_relation'],['history'],{type:'chain',chainId:'chain-model'}),c);
 const scopePositive=await grant(h,'scope-positive',cap('ct-scope-chain',['read_relation'],['history'],{type:'chain',chainId:'chain-model'}));
 h.eq(wrong.status,'rejected','different chain outside issuer targets');h.eq(scopePositive.status,'accepted','scope issuer positive for chain permission');h.eq(same.status,'accepted','CT-03 chain issuer positive for its same chain');
});
add('CT-03-gap-scope-grant',['E-T09','R-D'],'Finite N evidence cannot authorize a scope-wide grant; N grant remains legal',async h=>{
 await h.start();await h.reopen({recoveryDeclaration:DECL,currentAuthorityEvidence:{capabilities:[],evidence:[ev('control',['control'],['control'])],sourceMembership:[]}});
 const c={...controlContext(),recoveryEvidenceRefs:['control']};h.eq((await grant(h,'scope',cap('ct-scope',['read_original'],['history']),c)).status,'rejected','finite evidence not scope');h.eq((await grant(h,'N',cap('ct-N',['read_original'],['history'],sets('N')),c)).status,'accepted','finite contained positive');
});
add('CT-03-revoke-outside',['E-T06','P04'],'N issuer cannot locate a scope-wide permission for revoke; same as absent ID',async h=>{
 const fa=authority();fa.capabilities.push(ctlCap('ct-N-control',sets('N')));await h.start({fixtureAuthority:fa});const c=context('control',['ct-N-control']);
 const old=await revoke(h,'old',['owner-read'],c),absent=await revoke(h,'absent',['ct-absent'],c);h.eq(outcome(old),outcome(absent),'outside and absent same response');h.eq(old.status,'needs_resolution','CT-03 outside permission is not located');
});

for(const gate of ['kind','domain'])for(const hidden of [false,true])add('CT-06-hidden-operation-'+gate+'-'+hidden,['E-T04','E-T06','P04'],'Invisible prior operation does not reserve a key; legal new grant coexists, CT-02 held authority applies',async h=>{
 const fa=authority();fa.capabilities.push(ctlCap('ct-limited',SCOPE,{allowedKinds:gate==='kind'?['grant']:['grant','restrict_use'],ruleDomains:gate==='kind'?['owner-authorization']:domains}));fa.sourceMembership=[member('N','N')];await h.start({fixtureAuthority:fa});const n=await h.save('N');
 h.eq((await h.control(hidden?'old-op':'padding','restrict_use',target(n.eventId),{purposes:['proactive'],applicability:{type:'unbounded'}})).status,'accepted','old control');h.eq((await revoke(h,'remove-wide',['owner-control'])).status,'accepted','wide capability removed from held set');
 const c=context('control',['ct-limited']),inspect=context('diagnostic',['owner-inspect']);
 if(gate==='domain'){
  await h.reopen({recoveryDeclaration:DECL,currentAuthorityEvidence:{capabilities:[],sourceMembership:[member('N','N')],evidence:[ev('ec',['control'],['control'],['N'],{coveredRuleDomains:['owner-authorization']}),ev('ei',['inspect'],['diagnostic'])]}});c.recoveryEvidenceRefs=['ec'];inspect.recoveryEvidenceRefs=['ec','ei'];
 }
 h.eq((await lookup(h,'old-op',inspect)).status,'not_found','old invisible');
 const req=await grant(h,'old-op',cap('ct-new',['read_original'],['history'],sets('N')),c);h.eq(req.status,'accepted','CT-06 new request admitted in both worlds');
 const after=await lookup(h,'old-op',inspect);h.eq(after.controlId,req.controlId,'new receipt visible');h.ok(Array.isArray(after.results),'CT-06 requires all visible results[]');h.eq(after.results.length,1,'only visible result listed');
 h.eq((await grant(h,'positive',cap('ct-positive',['read_original'],['history'],sets('N')),c)).status,'accepted','fresh legal positive');
});
add('CT-07-active-revoked-scope',['E-T04','E-T06','P04'],'ID active/revoked lifecycle and scope namespace; occupancy only after authority',async h=>{
 const fa=authority();fa.capabilities.push(cap('ct-reused',['read_original'],['history'],{type:'scope',scopeId:'group-test'},{scopeId:'group-test',principalRef:'actor-group'}));await h.start({fixtureAuthority:fa});
 const p=cap('ct-reused',['read_original'],['history'],sets('N'));h.eq((await grant(h,'first',p)).status,'accepted','other-scope name does not occupy');
 const occupied=await grant(h,'occupied',p);h.eq(occupied.status,'rejected','qualified active occupancy');h.eq(occupied.code,'permission_id_exists','CT-07 literal code');
 h.eq((await revoke(h,'revoke',[p.id])).status,'accepted','revoke');h.eq((await grant(h,'reissued',{...p,targets:sets('O')})).status,'accepted','revoked name may carry new definition');
});
for(const hidden of [false,true])add('CT-07-historical-revoke-'+hidden,['E-T04','E-T09','P04'],'Old O revoke never becomes visible because the same permission ID is reissued for N',async h=>{
 await h.start();h.eq((await grant(h,'O',cap('ct-reuse',['read_original'],['history'],sets('O')))).status,'accepted','O permission');h.eq((await revoke(h,hidden?'secret':'padding',['ct-reuse'])).status,'accepted','old revoke');h.eq((await grant(h,'N',cap('ct-reuse',['read_original'],['history'],sets('N')))).status,'accepted','N definition');
 await h.reopen({recoveryDeclaration:DECL,currentAuthorityEvidence:{capabilities:[],sourceMembership:[],evidence:[ev('ec',['control'],['control']),ev('ei',['inspect'],['diagnostic'])]}});
 const c={...controlContext(),recoveryEvidenceRefs:['ec']},i={...context('diagnostic',['owner-inspect']),recoveryEvidenceRefs:['ec','ei']};h.eq((await lookup(h,'secret',i)).status,'not_found','historical O revoke hidden');h.eq((await revoke(h,'secret',['ct-reuse'],c)).status,'accepted','identical parameters now act on N as new control');
});
for(const hidden of [false,true])for(const covered of [true,false])add('CT-14-rule-domain-'+hidden+'-'+covered,['E-T04','E-T09','P04'],'Domain control and lookup depend on domain evidence, never on hidden O records',async h=>{
 const fa=authority();fa.sourceMembership=[member('N','N'),member('O','O')];await h.start({fixtureAuthority:fa});await h.save('N');if(hidden)await h.save('O');
 const input={purposes:['proactive'],applicability:{type:'unbounded'}};h.eq((await h.control('old','restrict_use',[{type:'ruleDomain',id:'owner-content'}],input)).status,'accepted','old domain control');
 await h.reopen({recoveryDeclaration:DECL,currentAuthorityEvidence:{capabilities:[],sourceMembership:[member('N','N'),member('O','O')],evidence:[ev('ec',['control'],['control'],['N'],{unresolvedDomains:covered?[]:['owner-content']}),ev('ei',['inspect'],['diagnostic'])]}});
 const c={...controlContext(),recoveryEvidenceRefs:['ec']},i={...context('diagnostic',['owner-inspect']),recoveryEvidenceRefs:['ec','ei']};
 h.eq((await h.control('new','restrict_use',[{type:'ruleDomain',id:'owner-content'}],input,c)).status,covered?'accepted':'rejected','CT-14 static domain gate');h.eq((await lookup(h,'old',i)).status,covered?'accepted':'not_found','same gate for history');
});
