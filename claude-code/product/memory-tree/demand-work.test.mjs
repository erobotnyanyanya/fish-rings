import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createOfflineExample} from './offline-example.mjs';
import {createMaintenance} from './maintenance.mjs';
import {createCompanionWork} from './companion-work.mjs';

test('bounded recall keeps long records discoverable and pages exact originals under current controls',async t=>{
 const x=await createOfflineExample();t.after(()=>x.close());
 const original='海边相机计划：'+ '甲'.repeat(4200)+'周末要带备用电池。';
 const o=await x.tree.appendOriginal(original),base=await x.tree.current();
 const d=await x.tree.draftEntry({path:'memories/long-plan.md',title:'海边相机计划',topic:'生活/出行',text:original,sourceIds:[o.eventId]},base.snapshotId);
 await x.tree.publish((await x.tree.review(d.candidateId)).reviewId,base.generation);
 const m=await x.tree.requestMaterial('海边相机计划',{related:true,brief:true}),found=m.memories.find(n=>n.path==='memories/long-plan.md');
 assert.ok(found);assert.equal(found.text.length,300);assert.equal(found.truncated,true);assert.ok(m.retrieval.injectedCharacters<=1200);
 const request={snapshotId:m.snapshotId,controlHead:m.controlHead,path:found.path,source:0};let offset=0,result='',pages=[];
 do{const page=await x.tree.readMaterial({...request,offset});result+=page.text;pages.push(page);offset=page.nextOffset;}while(offset!==null);
 assert.equal(result,original);assert.ok(pages.every(p=>p.text.length<=1000));
 await assert.rejects(x.tree.readMaterial({...request,source:900}),/invalid_input/);
 await assert.rejects(x.tree.readMaterial({...request,path:'identity/companion.md'}),/source_unavailable/);
 await x.tree.restrict(o.eventId);await assert.rejects(x.tree.readMaterial(request),/request_stale/);
 assert.ok(!(await x.tree.requestMaterial('海边相机计划',{related:true,brief:true})).memories.some(n=>n.path===found.path));
 writeFileSync(join(x.root,'DEMAND-READ.json'),JSON.stringify({m,pages},null,2));
});

test('background preparation survives the handoff gap, pauses durably, and reconciles explicit publication exactly once',async t=>{
 const x=await createOfflineExample();t.after(()=>x.close());const maintenance=createMaintenance(x.tree,x.db);let crash=true;
 let work=createCompanionWork(x.tree,x.db,maintenance,{fault:()=>{if(crash){crash=false;throw Error('synthetic handoff crash');}}});
 const original=await x.tree.appendOriginal('这周末想练习画海边的光。');
 const j=await work.enqueue({kind:'organize',sourceIds:[original.eventId],delayMinutes:0,operationId:randomUUID()});
 work.pause(true);await work.tick();assert.equal((await work.inspect(j.id)).status,'queued');await work.close();
 work=createCompanionWork(x.tree,x.db,maintenance,{fault:()=>{if(crash){crash=false;throw Error('synthetic handoff crash');}}});
 assert.equal((await work.state()).paused,true);work.pause(false);await work.tick();assert.equal((await work.inspect(j.id)).status,'failed');
 const first=(await maintenance.state()).jobs;assert.equal(first.length,1);
 await work.retry(j.id);await work.tick();const ready=await work.inspect(j.id);assert.equal(ready.status,'ready');assert.equal(ready.maintenanceId,first[0].id);
 assert.equal((await maintenance.state()).jobs.length,1,'retry reuses prepared candidate across the durable handoff');
 const prepared=await maintenance.inspect(ready.maintenanceId),preview=await maintenance.preview({id:prepared.id,nodes:prepared.nodes});
 const before=await x.tree.current();const pub=await maintenance.publish({id:preview.id,previewHash:preview.previewHash,confirm:true});
 assert.equal(pub.publication.generation,before.generation+1);
 assert.equal((await maintenance.publish({id:preview.id,previewHash:preview.previewHash,confirm:true})).repeated,true);
 const done=await work.inspect(j.id);assert.equal(done.status,'published');assert.equal((await work.state()).tasks[0].status,'published');
 writeFileSync(join(x.root,'WORK-CLOSURE.json'),JSON.stringify({ready,done,pub},null,2));await work.close();
});
