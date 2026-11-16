// Engineering-only boundary suite, separate from the five-step normal journey.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {MemoryTree,RUNS} from './index.mjs';
test('explicit restriction blocks old views, catalog, raw source, and checked but unpublished draft',async t=>{
 mkdirSync(RUNS,{recursive:true});const x=await MemoryTree.create(mkdtempSync(join(RUNS,'boundary-test-')));t.after(()=>x.close());
 const a=await x.appendOriginal('仅用于边界验证的合成原话。'),node={path:'tests/restriction.md',title:'边界样本',text:'限制前可以正常使用。',sourceIds:[a.eventId]};
 const d=await x.draft([node],null),r=await x.review(d.candidateId),p=await x.publish(r.reviewId,0),view=await x.beginView();
 assert.equal((await x.read(view.viewId,node.path)).status,'ready');assert.equal((await x.entries(view.viewId)).length,1);
 const next=await x.draft([{...node,text:'准备发布的下一版'}],p.snapshotId),review=await x.review(next.candidateId);
 await x.restrict(a.eventId);
 assert.deepEqual(await x.read(view.viewId,node.path),{status:'restricted',message:'当前权限不允许使用这条记忆。'});
 assert.deepEqual(await x.entries(view.viewId),[]);await assert.rejects(x.original(a.eventId),/source_unavailable/);await assert.rejects(x.publish(review.reviewId,1),/review_stale/);
});
