import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {MemoryTree,RUNS} from './index.mjs';
mkdirSync(RUNS,{recursive:true});
const node=(text,sourceId)=>({path:'episodes/first-memory.md',title:'一条可回查的记忆',text,sourceIds:[sourceId]});
async function start(t){const root=mkdtempSync(join(RUNS,'test-'));const x=await MemoryTree.create(root);t.after(()=>x.close());return {x,root};}
async function prepare(x,text,id){const p=await x.current(),d=await x.draft([node(text,id)],p?.snapshotId??null);return x.review(d.candidateId);}
async function publish(x,text,id){const p=await x.current(),r=await prepare(x,text,id);return x.publish(r.reviewId,p?.generation??0);}

test('original bytes, candidate/publication separation, pinned version, and restart',async t=>{
 let {x,root}=await start(t);const text='周六去看海。\r\n  原话保留：e\u0301 / é 🐚';const a=await x.appendOriginal(text,'stable-source');assert.equal((await x.appendOriginal(text,'stable-source')).eventId,a.eventId);
 const draft=await x.draft([node('周六有看海计划。',a.eventId)],null);assert.equal(await x.current(),null);const reviewed=await x.review(draft.candidateId);assert.equal(await x.current(),null,'git commit does not publish');
 const p=await x.publish(reviewed.reviewId,0),old=await x.beginView(),read=await x.read(old.viewId,'episodes/first-memory.md');assert.equal(read.originals[0].text,text);assert.match(read.text,/周六有看海计划/);
 await publish(x,'准备带上相机去看海。',a.eventId);assert.match((await x.read(old.viewId,'episodes/first-memory.md')).text,/周六有看海计划/,'old view never follows HEAD');assert.equal((await x.read(old.viewId,'episodes/first-memory.md')).snapshotId,p.snapshotId);
 await x.release(old.viewId);await assert.rejects(x.read(old.viewId,'episodes/first-memory.md'),/unknown_view/);await x.close();x=await MemoryTree.open(root);t.after(()=>x.close());assert.match((await x.read((await x.beginView()).viewId,'episodes/first-memory.md')).text,/准备带上相机/);
});
test('candidate build failure and publication transaction rollback retain A through restart',async t=>{
 let {x,root}=await start(t);const a=await x.appendOriginal('用于失败恢复的合成原话。');const first=await publish(x,'已发布 A',a.eventId);const d=await x.draft([node('候选 B',a.eventId)],first.snapshotId);
 x.fault=p=>{if(p==='afterCandidateCommit')throw Error('injected_build_failure');};await assert.rejects(x.review(d.candidateId),/injected_build_failure/);assert.deepEqual(await x.current(),{snapshotId:first.snapshotId,generation:1});
 x.fault=null;const r=await x.review(d.candidateId);x.fault=p=>{if(p==='beforePublicationCommit')throw Error('injected_publication_failure');};await assert.rejects(x.publish(r.reviewId,1),/injected_publication_failure/);x.fault=null;assert.equal((await x.current()).snapshotId,first.snapshotId);
 await x.close();x=await MemoryTree.open(root);t.after(()=>x.close());assert.match((await x.read((await x.beginView()).viewId,'episodes/first-memory.md')).text,/已发布 A/);assert.equal((await x.publish(r.reviewId,1)).generation,2);
});
test('stale base and changed candidate cannot reuse review; concurrent publishes have one winner',async t=>{
 const {x,root}=await start(t),a=await x.appendOriginal('同一原件。');const d1=await x.draft([node('版本 A',a.eventId)],null),d2=await x.draft([node('版本 B',a.eventId)],null),r1=await x.review(d1.candidateId),r2=await x.review(d2.candidateId);
 const result=await Promise.allSettled([x.publish(r1.reviewId,0),x.publish(r2.reviewId,0)]);assert.equal(result.filter(r=>r.status==='fulfilled').length,1);assert.match(result.find(r=>r.status==='rejected').reason.message,/publication_conflict/);
 await assert.rejects(x.draft([node('过期稿',a.eventId)],null),/base_changed/);
 const d3=await x.draft([node('待复核稿',a.eventId)],(await x.current()).snapshotId),r3=await x.review(d3.candidateId);const path=join(root,'candidates',d3.candidateId+'.json');const data=JSON.parse(readFileSync(path,'utf8'));data.nodes[0].text='审核后被改写';writeFileSync(path,JSON.stringify(data));await assert.rejects(x.publish(r3.reviewId,1),/candidate_changed/);assert.equal((await x.current()).generation,1);
 await assert.rejects(x.draft([{...node('越界',a.eventId),path:'../../escape.md'}],(await x.current()).snapshotId),/invalid_memory_path/);
});
test('correction marks old understanding for revision; original remains unchanged',async t=>{
 const {x}=await start(t),a=await x.appendOriginal('我说的是周六。');await publish(x,'用户计划周六出发。',a.eventId);const old=await x.beginView();const correction=await x.appendOriginal('更正：应该是周日。');await x.correct(a.eventId,correction.eventId);
 const stale=await x.read(old.viewId,'episodes/first-memory.md');assert.equal(stale.status,'needs_revision');assert.equal(stale.text,undefined);assert.equal(stale.originals[0].text,'我说的是周六。');await assert.rejects(prepare(x,'继续沿用旧说法',a.eventId),/source_corrected_needs_revision/);
 await publish(x,'已按更正改为周日。',correction.eventId);const fresh=await x.beginView();assert.match((await x.read(fresh.viewId,'episodes/first-memory.md')).text,/周日/);
});
test('missing original blocks publication; damaged catalog is never treated as first-start EMPTY',async t=>{
 const {x,root}=await start(t);const d=await x.draft([node('无来源内容','not-an-event')],null);await assert.rejects(x.review(d.candidateId),/source_unavailable/);assert.equal(await x.current(),null);
 const a=await x.appendOriginal('真实保存的合成原件');await publish(x,'有来源记忆',a.eventId);await x.close();const db=new Database(join(root,'publication.sqlite'));db.prepare('UPDATE publications SET manifest_sha=?').run('damaged');db.close();await assert.rejects(MemoryTree.open(root),/published_manifest_corrupt/);
});
