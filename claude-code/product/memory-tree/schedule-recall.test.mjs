import test from 'node:test';
import assert from 'node:assert/strict';
import {createOfflineExample} from './offline-example.mjs';
import {previewExperience,confirmExperience} from './experience.mjs';
import {checkPlans,planDay} from './schedule-recall.mjs';

test('按旧日期问约定，从已确认的改期找回两段原话，权限与注入预算仍有效',async t=>{
 const x=await createOfflineExample();t.after(()=>x.close());
 const tree=x.tree,original='我们约好星期四下午去溪边录鸟声。',change='那次活动改到下周一，地点照旧。';
 const path='plans/bird.md';
 const src=await tree.appendOriginal(original);
 const base=await tree.current(),draft=await tree.draftEntry({path,title:'溪边录音',topic:'行程',text:original,sourceIds:[src.eventId]},base.snapshotId);
 const v1=await tree.publish((await tree.review(draft.candidateId)).reviewId,base.generation);
 const second=await tree.appendOriginal(change);
 const update=await previewExperience(tree,{baseSnapshotId:v1.snapshotId,kind:'reschedule',paths:[path],outputs:[{sourceId:second.eventId,title:'溪边录音',ref:'S1-0@0',start:0,quote:change}]});
 await confirmExperience(tree,{candidateId:update.candidateId,confirm:true});
 const q='周四还去吗？',day=planDay(q),read=id=>tree.original(id);
 assert.equal(day,'四');assert.equal(planDay('周四看了电影。'),null);
 const m=await tree.requestMaterial(q,{related:true,brief:true});
 const result=await checkPlans(tree,m,day,read);
 assert.equal(result.retrieval.planCheck,'found');assert.deepEqual(result.memories[0].planQuotes.map(x=>x.quote),[original,change]);
 const limited=await tree.requestMaterial(q,{related:true,brief:true,injection:{maxCharacters:5}});
 assert.equal((await checkPlans(tree,limited,day,read)).memories.length,0);
 assert.equal((await checkPlans(tree,m,day,id=>id===src.eventId?null:read(id))).memories.length,0);
 await tree.restrict(src.eventId);
 const stopped=await tree.requestMaterial(q,{related:true,brief:true});
 assert.equal((await checkPlans(tree,stopped,day,read)).memories.length,0);
});
