import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {organizationEvidence,organizationPages,organizationRequest,reviewOrganization,duplicateCandidates} from './organization-model.mjs';
import {createMaintenance} from './maintenance.mjs';
import {createOfflineExample,openOfflineExample} from './offline-example.mjs';
const sentence='小林说：周六想去看海，还没有订票。';
test('a known fish export keeps both sides separate across sections; an unlabelled source keeps literal text',()=>{
 const head='后来想把事情改到周日。';
 const reply='当时的回应。'.repeat(1200);
 const source={eventId:'example',text:'和主人：测试材料\n'+head+'\n她回：'+reply};
 const units=organizationPages(source,true).flatMap(p=>p.units);
 assert.equal(units.filter(x=>x.speaker==='export_head').map(x=>x.text).join(''),head);
 assert.equal(units.filter(x=>x.speaker==='export_reply').map(x=>x.text).join(''),reply);
 const plain=organizationPages(source).flatMap(p=>p.units);
 assert.ok(plain.every(x=>x.speaker==='source'));
 assert.equal(plain.map(x=>x.text).join(''),source.text);
});
const evidence=()=>organizationRequest([{eventId:'original-a',text:sentence}]);
const item=(overrides={})=>({title:'看海的打算',topic:'生活/计划',text:'小林计划周六看海，尚未订票。',kind:'plan',subject:'小林',time:'周六，具体日期未确定',basis:[{ref:'S1-0',quote:sentence}],...overrides});
const output=(candidates=[item()],questions=[])=>({version:1,candidates,questions});
async function fixture(t){const x=await createOfflineExample();t.after(()=>x.close());x.manager=createMaintenance(x.tree,x.db);const s=await x.tree.appendOriginal(sentence);x.source=s; x.job=await x.manager.prepare({sourceIds:[s.eventId]});x.request=await x.manager.modelRequest(x.job.id);x.args={id:x.job.id,operationId:'synthetic-result',requestHash:x.request.requestHash,output:output()};return x;}
test('整理新解释时原样保留已停用的旧叶，不能重新读出旧叶',async t=>{
 const x=await fixture(t),publish=async job=>{
  const p=await x.manager.preview({id:job.id,nodes:job.nodes});
  return x.manager.publish({id:p.id,previewHash:p.previewHash,confirm:true});
 };
 const first=await publish(x.job),path=x.job.nodes[0].path;
 await x.tree.restrict(x.source.eventId);
 const newSource=await x.tree.appendOriginal('我今天只睡了三个小时。');
 const next=await x.manager.prepare({sourceIds:[newSource.eventId]});
 const updated=await publish(next);assert.notEqual(first.publication.snapshotId,updated.publication.snapshotId);
 const view=await x.tree.beginView();
 try{assert.equal((await x.tree.read(view.viewId,path)).status,'restricted');assert.equal((await x.tree.read(view.viewId,next.nodes[0].path)).status,'ready');}
 finally{await x.tree.release(view.viewId);}
});
const proof=(x,name,value)=>writeFileSync(join(x.root,name+'.json'),JSON.stringify(value,null,2));
test('organization accepts exact source quotes and rejects fabricated quotation, unknown ref and malformed result',()=>{
 assert.equal(reviewOrganization(output(),evidence()).accepted.length,1);
 assert.throws(()=>reviewOrganization(output([item({basis:[{ref:'S1-0',quote:'已经订好了票。'}]})]),evidence()),/organization_quote_mismatch/);
 assert.throws(()=>reviewOrganization(output([item({basis:[{ref:'S2-0',quote:sentence}]})]),evidence()),/organization_unknown_source/);
 assert.throws(()=>reviewOrganization(undefined,evidence()),/organization_invalid/);
 assert.throws(()=>reviewOrganization('{oops',evidence()),/organization_invalid/);
 const abstain=reviewOrganization(output([],['不知道是哪一个周六，需要核对日期。']),evidence());assert.equal(abstain.accepted.length,0);assert.equal(abstain.questions.length,1);
 // Literal evidence does not certify meaning: an incorrect interpretation is
 // explicitly still pending human review, never marked semantically passed.
 assert.equal(reviewOrganization(output([item({text:'小林已经去过海边。'})]),evidence()).meaning,'human_review_required');
});
test('repeated quotes require an explicit offset; evidence keeps speakers apart and excludes recorder acknowledgments',()=>{
 const e=organizationRequest([{eventId:'a',text:'好。好。'}]);
 assert.throws(()=>reviewOrganization(output([item({basis:[{ref:'S1-0',quote:'好。'}]})]),e),/organization_ambiguous_quote/);
 assert.equal(reviewOrganization(output([item({basis:[{ref:'S1-0',quote:'好。',start:2}]})]),e).accepted[0].basis[0].start,2);
 const turn=kind=>({eventId:'a',text:JSON.stringify({format:'dsh-observed-turn-v1',assistantKind:kind,dialogue:[{role:'user',text:'我还没订票。'},{role:'assistant',text:'你已经订好了。'}]})});
 assert.deepEqual(organizationEvidence([turn('model')]).units.map(u=>u.speaker),['user','assistant']);
 const ack=organizationEvidence([turn('recorder_ack')]);assert.deepEqual(ack.units.map(u=>u.speaker),['user']);assert.ok(!JSON.stringify(ack).includes('已经订好了'));
});
test('only exact same-source candidates are grouped; different people, time and evidence stay distinct; feelings held outside publication',()=>{
 const e=organizationRequest([{eventId:'a',text:sentence},{eventId:'b',text:sentence}]);
 const r=reviewOrganization(output([item(),item({title:'重复标题'}),item({subject:'小周'}),item({time:'下周六'}),item({basis:[{ref:'S2-0',quote:sentence}]}),item({kind:'temporary',text:'此刻有些兴奋。'})]),e);
 assert.equal(r.accepted.length,4);assert.equal(r.duplicates.length,1);assert.equal(r.held.length,1);assert.equal(r.automaticPublish,false);
 const bounded=organizationEvidence(Array.from({length:50},(_,i)=>({eventId:String(i),text:'海'.repeat(4000)})));assert.equal(bounded.characters,24000);assert.equal(bounded.partial,true);assert.ok(bounded.units.every(u=>u.text.length<=3000));
 const a={path:'a',text:'原话甲',sourceIds:['x']};assert.equal(duplicateCandidates([{...a,path:'b'}],[a]).length,1);assert.equal(duplicateCandidates([{...a,text:'原话乙'}],[a]).length,0);
});
test('recorded organization stages a typed proposal, preserves original and provenance, publishes only after preview and confirmation',async t=>{
 const x=await fixture(t),before=await x.tree.current(),staged=await x.manager.stageProposal(x.args);
 assert.deepEqual(await x.tree.current(),before);assert.match(staged.nodes[0].text,/尚未确认完成/);assert.equal(staged.nodes[0].provenance.classification,'plan');assert.equal(staged.nodes[0].provenance.evidence[0].quote,sentence);
 await assert.rejects(x.manager.publish({id:x.job.id,confirm:true}),/maintenance_confirmation/);
 const p=await x.manager.preview({id:staged.id,nodes:staged.nodes});assert.equal(p.nodes[0].provenance.classification,'plan');
 const pub=await x.manager.publish({id:p.id,previewHash:p.previewHash,confirm:true});assert.equal(pub.status,'published');assert.equal((await x.tree.original(x.source.eventId)).text,sentence);proof(x,'organization-publish',{request:x.request,staged,p,pub,realModelCalls:0,qq:false});
});
test('bad quote is durably rejected without modifying candidates; replay is idempotent, parameter substitution conflicts',async t=>{
 const x=await fixture(t),bad={...x.args,output:output([item({basis:[{ref:'S1-0',quote:'不存在的原话'}]})])};const r=await x.manager.stageProposal(bad);
 assert.equal(r.organizationAttempt.error,'organization_quote_mismatch');assert.deepEqual(r.nodes,x.job.nodes);assert.deepEqual(await x.manager.stageProposal(bad),r);
 assert.equal(JSON.parse(x.db.prepare('SELECT data FROM organization_attempts').get().data).raw,JSON.stringify(bad.output));
 await assert.rejects(x.manager.stageProposal(x.args),/organization_operation_conflict/);proof(x,'organization-rejected',{r});
});
test('recorded output survives crash; transaction rollback and reopen retry apply once without a model call',async t=>{
 let x=await createOfflineExample();t.after(()=>x.close());const source=await x.tree.appendOriginal(sentence),m=createMaintenance(x.tree,x.db,{fault:p=>{if(p==='after-organization-received')throw Error('crash_received');}}),j=await m.prepare({sourceIds:[source.eventId]}),req=await m.modelRequest(j.id),args={id:j.id,operationId:'crash-pair',requestHash:req.requestHash,output:output()};
 await assert.rejects(m.stageProposal(args),/crash_received/);assert.equal(JSON.parse(x.db.prepare('SELECT data FROM organization_attempts').get().data).status,'received');
 const root=x.root;await x.close();x=await openOfflineExample(root);const fail=createMaintenance(x.tree,x.db,{fault:p=>{if(p==='before-organization-commit')throw Error('crash_commit');}});await assert.rejects(fail.stageProposal(args),/crash_commit/);assert.deepEqual((await fail.inspect(j.id)).nodes,j.nodes);
 const recovered=createMaintenance(x.tree,x.db),r=await recovered.stageProposal(args),repeat=await recovered.stageProposal(args);assert.deepEqual(r,repeat);assert.equal(x.db.prepare('SELECT count(*) AS n FROM organization_attempts').get().n,1);assert.equal(JSON.parse(x.db.prepare('SELECT data FROM organization_attempts').get().data).modelCalls,0);proof(x,'organization-recovered',{r,repeat,realModelCalls:0});
});
test('late result cannot overwrite a preview; current restrictions hide staged content; manually edited understanding loses checked-proposal label',async t=>{
 const x=await fixture(t),staged=await x.manager.stageProposal(x.args),old=await x.manager.modelRequest(x.job.id),edited=await x.manager.preview({id:staged.id,nodes:[{...staged.nodes[0],text:'人工另写的理解。'}]});assert.equal(edited.nodes[0].provenance.kind,'manual_interpretation');assert.ok(!edited.nodes[0].provenance.evidence);
 await assert.rejects(x.manager.stageProposal({...x.args,operationId:'late',requestHash:old.requestHash}),/maintenance_stale/);await x.tree.restrict(x.source.eventId);
 await assert.rejects(x.manager.inspect(x.job.id),/maintenance_stale/);await assert.rejects(x.manager.modelRequest(x.job.id),/maintenance_stale/);await assert.rejects(x.manager.stageProposal(x.args),/maintenance_stale/);
 const s=await x.tree.appendOriginal('新原话仍可用。'),j=await x.manager.prepare({sourceIds:[s.eventId]});assert.ok((await x.manager.modelRequest(j.id)).units.length);
});
