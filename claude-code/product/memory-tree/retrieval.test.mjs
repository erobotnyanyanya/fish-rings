import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {MemoryTree,RUNS} from './index.mjs';
import {startWorkbench} from './server.mjs';
mkdirSync(RUNS,{recursive:true});
async function start(t){const root=mkdtempSync(join(RUNS,'retrieval-test-')),tree=await MemoryTree.create(root);t.after(()=>tree.close());return {tree,root};}
const node=(name,source,topic,text=name)=>({path:'memories/'+name+'.md',title:name,text,sourceIds:[source],...(topic===undefined?{}:{topic})});
async function publish(tree,nodes){const current=await tree.current(),d=await tree.draft(nodes,current?.snapshotId??null),r=await tree.review(d.candidateId);return tree.publish(r.reviewId,current?.generation??0);}
const saveEvidence=(root,result)=>writeFileSync(join(root,'RETRIEVAL-RESULTS.json'),JSON.stringify(result,null,2));

test('topic hierarchy, descendants and keyword hits are derived from published entries only',async t=>{
 const {tree,root}=await start(t),a=await tree.appendOriginal('周日去海边，记得带相机。'),b=await tree.appendOriginal('晚饭吃面。'),c=await tree.appendOriginal('没有分类的旧想法。');
 await publish(tree,[node('travel',a.eventId,'生活 / 出行','周日看海。'),node('dinner',b.eventId,'生活/饮食','晚餐计划。'),node('legacy',c.eventId)]);
 const view=await tree.beginView(),all=await tree.browse(view.viewId);assert.deepEqual(all.topics.find(x=>x.path==='生活'),{path:'生活',label:'生活',depth:1,count:2});assert.equal(all.topics.find(x=>x.path==='未分类').count,1);
 const parent=await tree.browse(view.viewId,{topic:'生活'});assert.equal(parent.total,2);assert.equal((await tree.browse(view.viewId,{topic:'生活/出行'})).total,1);
 const sourceHit=await tree.browse(view.viewId,{query:'相机'});assert.equal(sourceHit.total,1);assert.equal(sourceHit.items[0].matches[0].field,'original');assert.equal((await tree.browse(view.viewId,{query:'相机',includeOriginals:false})).total,0);
 assert.equal((await tree.browse(view.viewId,{query:'周日 相机'})).total,1);assert.equal((await tree.browse(view.viewId,{query:'不存在的关键词'})).total,0);
 const detail=await tree.read(view.viewId,sourceHit.items[0].path);assert.equal(detail.originals[0].text,'周日去海边，记得带相机。');
 const d=await tree.draftEntry(node('draft',a.eventId,'尚未发布','草稿独有词'),(await tree.current()).snapshotId);await tree.review(d.candidateId);assert.equal((await tree.browse(view.viewId,{query:'草稿独有词'})).total,0);
 await assert.rejects(tree.draftEntry(node('bad',a.eventId,'生活/../隐蔽'),(await tree.current()).snapshotId),/invalid_topic/);
 saveEvidence(root,{all,parent,sourceHit,detail});
});
test('classification edits require publishing; old browse stays on its fixed version and survives fresh reopening',async t=>{
 let {tree,root}=await start(t);const a=await tree.appendOriginal('分类变更不改原话。');await publish(tree,[node('entry',a.eventId,'生活/出行')]);
 const old=await tree.beginView(),d=await tree.draftEntry(node('entry',a.eventId,'兴趣/摄影'),(await tree.current()).snapshotId),r=await tree.review(d.candidateId);
 assert.equal((await tree.browse(old.viewId,{topic:'生活'})).total,1);await tree.publish(r.reviewId,1);
 assert.equal((await tree.browse(old.viewId,{topic:'兴趣'})).total,0);const fresh=await tree.beginView();assert.equal((await tree.browse(fresh.viewId,{topic:'兴趣'})).total,1);
 await tree.close();tree=await MemoryTree.open(root);t.after(()=>tree.close());const reopened=await tree.beginView();assert.equal((await tree.browse(reopened.viewId,{topic:'兴趣/摄影'})).items[0].topic,'兴趣/摄影');
 saveEvidence(root,{oldGeneration:old.generation,reopened:await tree.browse(reopened.viewId)});
});
test('current restrictions remove topics, counts, snippets and raw-source hits from old browse views',async t=>{
 const {tree,root}=await start(t),a=await tree.appendOriginal('原话独有的隐私哨兵。');await publish(tree,[node('private',a.eventId,'仅此分类','整理后的机密哨兵')]);const view=await tree.beginView();
 const before=await tree.browse(view.viewId,{query:'哨兵'});assert.equal(before.total,1);await tree.restrict(a.eventId);
 const after=await tree.browse(view.viewId,{query:'哨兵'});assert.equal(after.total,0);assert.deepEqual(after.topics,[]);assert.equal(after.visibleTotal,0);assert.ok(!JSON.stringify(after).includes('隐私哨兵'));assert.ok(!JSON.stringify(after).includes('仅此分类'));
 assert.equal((await tree.read(view.viewId,'memories/private.md')).status,'restricted');saveEvidence(root,{before,after});
});
test('corrected old synthesis is not searchable; original remains readable with a revision notice',async t=>{
 const {tree,root}=await start(t),a=await tree.appendOriginal('最初计划周六。');await publish(tree,[node('plan',a.eventId,'生活','过时理解独有词')]);const view=await tree.beginView(),b=await tree.appendOriginal('改为周日。');await tree.correct(a.eventId,b.eventId);
 const oldBody=await tree.browse(view.viewId,{query:'过时理解独有词'});assert.equal(oldBody.total,0);const original=await tree.browse(view.viewId,{query:'周六'});assert.equal(original.total,1);assert.equal(original.items[0].status,'needs_revision');assert.equal(original.items[0].matches[0].field,'original');assert.equal((await tree.read(view.viewId,'memories/plan.md')).body,undefined);saveEvidence(root,{oldBody,original});
});
test('paging is complete and deterministic; Unicode and punctuation are literal, not regex',async t=>{
 const {tree,root}=await start(t),a=await tree.appendOriginal('ＣＡＭＥＲＡ 相机 [.*] 原话。'),nodes=Array.from({length:23},(_,i)=>node('leaf-'+String(i).padStart(2,'0'),a.eventId,'分页','记忆 '+i));await publish(tree,nodes);const view=await tree.beginView();
 const first=await tree.browse(view.viewId,{query:'camera',limit:20}),second=await tree.browse(view.viewId,{query:'camera',offset:first.nextOffset,limit:20});assert.equal(first.total,23);assert.equal(second.nextOffset,null);assert.deepEqual([...first.items,...second.items].map(x=>x.path),nodes.map(x=>x.path));assert.deepEqual(await tree.browse(view.viewId,{query:'camera',limit:20}),first);
 assert.equal((await tree.browse(view.viewId,{query:'[.*]'})).total,23);assert.equal((await tree.browse(view.viewId,{query:'[xxx]'})).total,0);await assert.rejects(tree.browse(view.viewId,{offset:-1}),/invalid_search/);saveEvidence(root,{first,second});
});
test('pre-topic immutable publication opens as unclassified without rewriting its manifest or original bytes',async t=>{
 let {tree,root}=await start(t);const a=await tree.appendOriginal('P0-02 原件\r\n精确保留');
 // Recreate the actual five-column catalog before reopening with the current reader.
 tree.db.exec('ALTER TABLE publications DROP COLUMN publication_info');
 // Build the actual P0-02 manifest shape (no topic), then consume it through the new reader.
 const n=node('old',a.eventId),body='# '+n.title+'\n\n'+n.text+'\n\n原件引用：'+a.eventId,hash=s=>createHash('sha256').update(s).digest('hex');
 const manifest=JSON.stringify({format:1,builder:'memory-tree-v0',namespace:'owner-test',candidateId:'old-fixture',nodes:[{...n,sha256:hash(body)}]}),object=tree.treeObject([['MEMORY/'+n.path,body],['manifest.json',manifest]]),commit=tree.git(['commit-tree',object,'-m','Immutable pre-topic format fixture']);tree.db.prepare('INSERT INTO publications VALUES(?,?,?,?,?)').run(1,'legacy-snapshot',commit,manifest,hash(manifest));
 await tree.close();tree=await MemoryTree.open(root);t.after(()=>tree.close());assert.equal(tree.latest().publication_info,null);
 const view=await tree.beginView(),found=await tree.browse(view.viewId,{topic:'未分类'});assert.equal(found.total,1);assert.equal(tree.latest().manifest_json,manifest);assert.equal(tree.git(['show',commit+':manifest.json']),manifest);assert.equal((await tree.read(view.viewId,n.path)).originals[0].text,'P0-02 原件\r\n精确保留');saveEvidence(root,found);
});
test('HTTP browse and detail share a view; fresh publications require deliberate refresh',async t=>{
 const root=mkdtempSync(join(RUNS,'retrieval-http-')),app=await startWorkbench({root});t.after(()=>app.close());const html=await(await fetch(app.origin)).text(),token=html.match(/const token='([a-f0-9]+)'/)[1],trace=[];
 async function call(name,body={},status=200){const r=await fetch(app.origin+'/api/'+name,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify(body)}),result=await r.json();trace.push({name,body,status:r.status,result});assert.equal(r.status,status,JSON.stringify(result));return result;}
 const a=await call('original',{text:'HTTP 原话里有望远镜。',operationId:randomUUID()}),d=await call('draft',{title:'山顶计划',text:'去山顶看风景。',topic:'生活/出行',sourceIds:[a.eventId],baseSnapshotId:null});await call('check',{candidateId:d.candidateId});await call('publish',{candidateId:d.candidateId});
 const search=await call('browse',{query:'望远镜'});assert.equal(search.total,1);assert.equal(search.items[0].matches[0].field,'original');const detail=await call('memory',{viewId:search.viewId,path:search.items[0].path});assert.equal(detail.originals[0].text,'HTTP 原话里有望远镜。');
 const current=await call('state'),next=await call('draft',{path:d.path,title:'山顶计划',text:'去山顶看风景。',topic:'兴趣/观察',sourceIds:[a.eventId],baseSnapshotId:current.current.snapshotId});await call('check',{candidateId:next.candidateId});await call('publish',{candidateId:next.candidateId});
 assert.equal((await call('browse',{viewId:search.viewId,topic:'生活'})).total,1);const fresh=await call('browse',{releaseViewId:search.viewId,topic:'兴趣'});assert.equal(fresh.total,1);await call('memory',{viewId:search.viewId,path:d.path},400);saveEvidence(root,trace);
});
