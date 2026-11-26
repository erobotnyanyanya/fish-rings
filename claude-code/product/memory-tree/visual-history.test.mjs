import test from 'node:test';
import assert from 'node:assert/strict';
import {createOfflineExample} from './offline-example.mjs';
import {visualOverview,readableHistoryPage} from './visual-memory.mjs';
test('on-demand history pages stay in the selected version and recheck current source restrictions',async t=>{
 const x=await createOfflineExample();t.after(()=>x.close());
 const initial=await visualOverview(x.tree,{includeHistory:false});assert.deepEqual(initial.history,[]);
 for(const item of initial.items){
  const entry=await x.tree.read(initial.viewId,item.path);
  assert.equal(item.fileBytes,Buffer.byteLength(entry.text,'utf8'));
 }
 const source=await x.tree.appendOriginal('合成历史：先在公园拍照，再讨论构图。');
 for(const text of ['准备拍照','准备拍照并讨论构图']){const base=await x.tree.current(),d=await x.tree.draftEntry({path:'memories/history.md',title:'摄影散步',text,topic:'兴趣/摄影',sourceIds:[source.eventId]},base.snapshotId);await x.tree.publish((await x.tree.review(d.candidateId)).reviewId,base.generation);}
 const first=await readableHistoryPage(x.tree,{viewId:initial.viewId,limit:1});assert.deepEqual(first.history.map(h=>h.generation),[1]);assert.equal(first.nextOffset,null);
 const fresh=await visualOverview(x.tree,{includeHistory:false}),p1=await readableHistoryPage(x.tree,{viewId:fresh.viewId,limit:1});assert.equal(p1.history[0].changes[0].before,'准备拍照');assert.equal(p1.history[0].changes[0].after,'准备拍照并讨论构图');assert.equal(p1.nextOffset,1);
 const p2=await readableHistoryPage(x.tree,{viewId:fresh.viewId,offset:p1.nextOffset,limit:1});assert.equal(p2.history[0].generation,2);assert.equal(p2.history[0].changes[0].before,null);
 await x.tree.restrict(source.eventId);const restricted=await readableHistoryPage(x.tree,{viewId:fresh.viewId});assert.ok(!JSON.stringify(restricted).includes('摄影散步'));assert.ok(!JSON.stringify(restricted).includes('准备拍照'));
 await assert.rejects(async()=>readableHistoryPage(x.tree,{viewId:fresh.viewId,offset:-1}),/invalid_input/);await x.tree.release(fresh.viewId);await assert.rejects(readableHistoryPage(x.tree,{viewId:fresh.viewId}),/view_expired/);
});
