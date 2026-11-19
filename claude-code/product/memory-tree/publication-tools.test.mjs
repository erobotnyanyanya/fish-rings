import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {MemoryTree,RUNS} from './index.mjs';
import {createOfflineExample} from './offline-example.mjs';
import {createPublicationTools} from './publication-tools.mjs';
import {createKnowledge} from './knowledge.mjs';
import {readableHistory} from './visual-memory.mjs';

async function blank(t){
 const home=mkdtempSync(join(RUNS,'versions-')),tree=await MemoryTree.create(join(home,'owner'),{dataHome:home}),db=new Database(join(home,'work.sqlite'));
 t.after(async()=>{db.close();await tree.close();});return {tree,db,tools:createPublicationTools(tree,db,home)};
}
async function add(tree,nodes){
 const p=tree.latest(),d=await tree.draft(nodes,p?.snapshot_id??null),r=await tree.review(d.candidateId);
 return tree.publish(r.reviewId,p?.generation??0,{action:'entry',taskId:d.candidateId});
}
const path='notes/open-day.md',text='天文台周五开放。',note=id=>({path,title:'天文台',text,topic:'活动/开放日',sourceIds:[id],provenance:{originalTimestamp:'2024-05-03'}});
test('改名和移动沿用同一条目，恢复单条旧内容产生新版本，保留其他记忆和当前限制',async t=>{
 const x=await blank(t),{tree,tools}=x;
 const s=await tree.appendOriginal(text),n=note(s.eventId),other={...n,path:'notes/other.md',title:'另一件事'};
 const v1=await add(tree,[n,other]);
 const move=await tools.previewLeaf({action:'move',path,expectedSnapshot:v1.snapshotId,title:'天文台开放日',topic:'兴趣/观星'});
 const moved=await tools.confirmLeaf({...move,confirm:true});assert.deepEqual(await tools.confirmLeaf({...move,confirm:true}),moved);
 const state=await tools.history({generation:moved.generation});assert.equal(state.entries.find(e=>e.path===path).topic,'兴趣/观星');
 const restore=await tools.previewLeaf({action:'restore',path,expectedSnapshot:moved.snapshotId,fromSnapshot:v1.snapshotId});
 assert.equal(restore.before.title,'天文台开放日');assert.equal(restore.after.title,n.title);
 const restored=await tools.confirmLeaf({...restore,confirm:true});
 assert.equal(restored.generation,3);assert.deepEqual((await tools.history({generation:restored.generation})).entries.sort((a,b)=>a.path.localeCompare(b.path)),(await tools.history({generation:1})).entries.sort((a,b)=>a.path.localeCompare(b.path)));
 await assert.rejects(tools.previewLeaf({action:'restore',path,fromSnapshot:v1.snapshotId,expectedSnapshot:v1.snapshotId}),/stale/);
 const pending=await tools.previewLeaf({action:'restore',path,fromSnapshot:moved.snapshotId,expectedSnapshot:restored.snapshotId});
 await tree.restrict(s.eventId);await assert.rejects(tools.confirmLeaf({...pending,confirm:true}),/stale|unavailable/);
 await assert.rejects(tools.previewLeaf({action:'restore',path,fromSnapshot:v1.snapshotId,expectedSnapshot:restored.snapshotId}),/unavailable/);
});

test('exchange remaps shared sources, previews conflicts, retains dates and rejects changed or restricted material',async t=>{
 const a=await blank(t),b=await blank(t),src=await a.tree.appendOriginal(text),n=note(src.eventId);
 await add(a.tree,[n,{...n,path:'notes/second.md',title:'第二条',validity:{state:'historical'},provenance:{kind:'manual_interpretation'}}]);
 const out=await a.tools.exportFile({paths:[path,'notes/second.md']}),file=JSON.parse(readFileSync(out.location));assert.equal(file.sources.length,1);assert.equal(file.entries[1].reading,'guess');assert.equal(file.entries[0].reading,undefined);
 const conflict=await a.tools.preview({file});assert.equal(conflict.conflicts.length,2);
 await assert.rejects(a.tools.apply({file,previewHash:conflict.previewHash,confirm:true}),/exchange_conflict/);
 const p=await b.tools.preview({file});assert.deepEqual(p.conflicts,[]);assert.equal(b.tree.latest(),null);
 await assert.rejects(b.tools.apply({file,previewHash:p.previewHash,confirm:false}),/confirmation/);
 const bad=structuredClone(file);bad.sources[0].text='changed';await assert.rejects(b.tools.preview({file:bad}),/exchange_invalid/);
 b.tree.fault=point=>{if(point==='beforePublicationCommit')throw Error('synthetic_stop');};
 await assert.rejects(b.tools.apply({file,previewHash:p.previewHash,confirm:true}),/synthetic_stop/);
 b.tree.fault=null;assert.equal(b.tree.latest(),null);assert.equal((await b.tools.preview({file})).alreadyImported,false);
 await b.tools.apply({file,previewHash:p.previewHash,confirm:true});assert.equal((await b.tools.apply({file,previewHash:p.previewHash,confirm:true})).repeated,true);
 const {view,entries}=await b.tree.openEntries();try{assert.equal(entries.length,2);assert.deepEqual(entries[0].originals,entries[1].originals);assert.equal(entries[0].originals[0].text,text);assert.equal(entries[0].provenance.originalTimestamp,'2024-05-03');assert.equal(entries[1].validity.state,'historical');}finally{await b.tree.release(view.viewId);}
 const again=JSON.parse(readFileSync((await b.tools.exportFile({paths:[path,'notes/second.md']})).location));
 assert.deepEqual(again.entries.map(({sourceIds,...v})=>v),file.entries.map(({sourceIds,...v})=>v));assert.equal(again.sources[0].sha256,file.sources[0].sha256);
 await a.tree.restrict(src.eventId);await assert.rejects(a.tools.preview({file}),/unavailable/);await assert.rejects(a.tools.exportFile({paths:[path]}),/unavailable/);
});
test('publication receipt is atomic; historical trees use the current rights and distinguish unknown legacy times',async t=>{
 const f=await blank(t),{tree,tools}=f;let time=Date.parse('2026-05-01T00:00:00Z');tree.clock=()=>time;const first=await tree.appendOriginal(text),n=note(first.eventId);
 const one=await add(tree,[n]);time+=60000;await add(tree,[{...n,text:'开放日已更改'}]);const then=await tools.history({at:'2026-05-01T00:00:30Z'});assert.equal(then.entries[0].text,text);assert.equal(then.receipt.at,'2026-05-01T00:00:00.000Z');assert.equal(then.receipt.actor,'actor-owner');assert.equal(then.receipt.action,'entry');assert.equal((await tools.history({generation:2})).receipt.previous,one.snapshotId);
 let rows=await readableHistory(tree);assert.equal(rows[0].timeBasis,'publication');assert.equal(rows[0].changes[0].before,text);
 tree.fault=where=>{if(where==='beforePublicationCommit')throw Error('synthetic_stop');};await assert.rejects(add(tree,[n]),/synthetic_stop/);tree.fault=null;assert.equal(tree.latest().generation,2);
 tree.db.exec('UPDATE publications SET publication_info=NULL WHERE generation=1');assert.equal((await tools.history({at:'2026-05-01T00:00:30Z'})).status,'unknown_time');assert.equal((await tools.history({generation:1})).receipt,null);
 await tree.restrict(first.eventId);assert.deepEqual((await tools.history({generation:1})).entries,[]);rows=await readableHistory(tree);assert.deepEqual(rows,[]);
});
test('explicit validity covers both date boundaries, cached turns and on-demand reads; budgets are independent',async t=>{
 const x=await createOfflineExample();t.after(()=>x.close());const tree=x.tree,tools=createPublicationTools(tree,x.db,tree.root);
 let now=Date.parse('2026-07-01T00:00:00Z');tree.clock=()=>now;const o=await tree.appendOriginal(text),p=tree.latest(),n=note(o.eventId);await add(tree,[...tree.manifest(p).nodes,n]);
 const from=now+1000,until=now+2000,iso=x=>new Date(x).toISOString();
 await assert.rejects(tools.validity({path,expectedSnapshot:p.snapshot_id,confirm:true,validity:null}),/stale/);
 const current=await tree.current();await tools.validity({path,expectedSnapshot:current.snapshotId,confirm:true,validity:{state:'bounded',from:iso(from),until:iso(until)}});
 const query=()=>tree.requestMaterial('天文台',{brief:true});const before=await query();assert.equal(before.validUntil,from);assert.equal(before.memories.length,0);
 now=from;const active=await query();assert.equal(active.memories[0].path,path);assert.equal(active.validUntil,until);
 const small=await tree.requestMaterial('天文台',{brief:true,retrieval:{maxCandidates:1},injection:{maxCharacters:0}});assert.equal(small.retrieval.candidateLimit,1);assert.equal(small.retrieval.matched,1);assert.equal(small.memories.length,0);
 now=until;await assert.rejects(tree.validateRequest(active.snapshotId,active.controlHead,active.validUntil),/stale/);
 await assert.rejects(tree.readMaterial({...active,path}),/unavailable/);assert.equal((await query()).memories.length,0);
 assert.ok((await tools.history({generation:tree.latest().generation})).entries.some(n=>n.path===path&&n.text===text));
 for(const state of ['historical','needs_check']){await tools.validity({path,expectedSnapshot:tree.latest().snapshot_id,confirm:true,validity:{state}});assert.equal((await query()).memories.length,0);}
 await tools.validity({path,expectedSnapshot:tree.latest().snapshot_id,confirm:true,validity:null});assert.equal((await query()).memories.length,1);
});
test('a change to a sibling citing the same source cannot silently rebase an interpretation',async t=>{
 const {tree,db}=await blank(t),k=createKnowledge(tree,db),source=await tree.appendOriginal(text),n=note(source.eventId),sibling={...n,path:'notes/alternative.md'};await add(tree,[n,sibling]);
 const req=await k.request({paths:[path]}),u=req.evidence.units[0];await k.stage({id:req.id,requestHash:req.requestHash,output:{version:1,categories:[{path,topic:'活动/回顾',basis:[{ref:u.ref,quote:text}]}],questions:[],relations:[]}});
 await add(tree,[n,{...sibling,text:'这是同一段原话的另一种理解。'}]);
 await assert.rejects(k.rebase(req.id),/knowledge_changed_targets/);const conflict=await k.conflict(req.id);assert.equal(conflict.stale,true);assert.deepEqual(conflict.changes.map(n=>[n.path,n.sharedSource]),[[sibling.path,true]]);assert.equal(conflict.changes[0].before.text,text);
 await tree.restrict(source.eventId);await assert.rejects(k.conflict(req.id));
});
