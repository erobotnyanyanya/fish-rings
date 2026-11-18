import test from 'node:test';
import assert from 'node:assert/strict';
import {createOfflineExample} from './offline-example.mjs';
import {visualOverview} from './visual-memory.mjs';

async function edit(tree,node){
 const base=await tree.current(),draft=await tree.draftEntry(node,base.snapshotId);
 return {base,review:await tree.review(draft.candidateId)};
}

test('smaller injection budget leaves retrieval and authority unchanged and cannot reuse a larger cached payload',async t=>{
 const x=await createOfflineExample();t.after(()=>x.close());
 for(let i=0;i<4;i++){
  const text='望远镜观察计划 '+i+'。'+'保存的合成说明。'.repeat(50),o=await x.tree.appendOriginal(text);
  const p=await edit(x.tree,{path:`memories/astronomy-${i}.md`,title:'望远镜观察 '+i,topic:'兴趣/天文',text,sourceIds:[o.eventId]});
  await x.tree.publish(p.review.reviewId,p.base.generation);
 }
 const full=await x.tree.requestMaterial('望远镜',{brief:true}),half=await x.tree.requestMaterial('望远镜',{brief:true,injection:{maxCharacters:600}});
 assert.equal(full.memories.length,4);assert.equal(half.memories.length,2);
 assert.equal(half.retrieval.candidatesChecked,full.retrieval.candidatesChecked);
 assert.equal(half.retrieval.matched,full.retrieval.matched);
 assert.equal(half.retrieval.injectedCharacters,600);
 assert.deepEqual(half.memories,full.memories.slice(0,2));
 assert.deepEqual(await x.tree.requestMaterial('望远镜',{brief:true}),full);
 const none=await x.tree.requestMaterial('望远镜',{brief:true,injection:{maxCharacters:0}});
 assert.equal(none.memories.length,0);assert.equal(none.retrieval.matched,4);assert.equal(none.profile.fields.name,full.profile.fields.name);
 await assert.rejects(x.tree.requestMaterial('望远镜',{brief:true,injection:{maxCharacters:1201}}),/invalid_input/);
 await x.tree.restrict(full.memories[0].sourceIds[0]);
 const restricted=await x.tree.requestMaterial('望远镜',{brief:true});
 assert.equal(restricted.memories.length,3);assert.ok(!restricted.memories.some(n=>n.path===full.memories[0].path));
});

test('publication rollback, concurrent readers, graph and recall index stay on committed versions; stale writers cannot erase later edits',async t=>{
 const x=await createOfflineExample();t.after(()=>x.close());
 const oldSource=await x.tree.appendOriginal('观测计划：先看木星。'),nextSource=await x.tree.appendOriginal('改期后观测土星。');
 const path='memories/observatory.md',node={path,title:'观测计划',topic:'兴趣/天文',text:'木星观测计划',sourceIds:[oldSource.eventId]};
 const initial=await edit(x.tree,node);await x.tree.publish(initial.review.reviewId,initial.base.generation);
 const old=await x.tree.beginView(),cached=await x.tree.requestMaterial('木星',{brief:true});assert.ok(cached.memories.some(n=>n.path===path));
 const next=await edit(x.tree,{...node,text:'土星观测计划',sourceIds:[nextSource.eventId]}),other=await edit(x.tree,{...node,text:'过期窗口的水星计划'});
 x.tree.fault=point=>{if(point==='beforePublicationCommit')throw Error('synthetic_rollback');};
 await assert.rejects(x.tree.publish(next.review.reviewId,next.base.generation),/synthetic_rollback/);x.tree.fault=null;
 assert.equal((await x.tree.current()).snapshotId,cached.snapshotId);
 assert.equal((await x.tree.requestMaterial('土星',{brief:true})).memories.length,0);
 // Both promises are pending together; the tree's publication queue gives the
 // later reader the complete new publication, never a mixed source/body view.
 const [published,current]=await Promise.all([x.tree.publish(next.review.reviewId,next.base.generation),x.tree.requestMaterial('土星',{brief:true})]);
 assert.equal(current.snapshotId,published.snapshotId);assert.equal(current.memories.find(n=>n.path===path).sourceIds[0],nextSource.eventId);
 assert.equal((await x.tree.requestMaterial('木星',{brief:true})).memories.length,0);
 assert.equal(x.tree.db.prepare('SELECT snapshot FROM recall_version WHERE slot=1').get().snapshot,published.snapshotId);
 assert.equal((await x.tree.read(old.viewId,path)).body,'木星观测计划');
 await assert.rejects(x.tree.readMaterial({snapshotId:cached.snapshotId,controlHead:cached.controlHead,path}),/request_stale/);
 await assert.rejects(x.tree.publish(other.review.reviewId,other.base.generation),/publication_conflict/);
 const graph=await visualOverview(x.tree,{includeHistory:false});assert.equal(graph.snapshotId,published.snapshotId);
 assert.equal((await x.tree.read(graph.viewId,path)).body,'土星观测计划');
 await x.tree.restrict(oldSource.eventId);assert.equal((await x.tree.read(old.viewId,path)).status,'restricted');
 await x.tree.release(old.viewId);await x.tree.release(graph.viewId);
});
