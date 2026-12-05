import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import {MemoryTree,RUNS} from './index.mjs';
import {createTopicSummaries} from './topic-summaries.mjs';
import {createLearningJobs} from './learning-jobs.mjs';
import {startWorkbench} from './server.mjs';

test('topic summaries preserve imported material, separate uncertain authors and require confirmation',async t=>{
 const home=mkdtempSync(join(RUNS,'topic-summaries-')),root=join(home,'owner');
 const tree=await MemoryTree.create(root,{dataHome:home}),db=new Database(join(root,'workbench.sqlite'));
 const summary=createTopicSummaries(tree,db);
 t.after(async()=>{db.close();await tree.close();});
 const nodes=[];
 for(const [id,scope,topic,text] of [
  ['p','owner','日常/饮食','和主人：只有主人知道的汤面\n只有主人知道的汤面'],
  ['x','qq','日常/饮食','阿甲：周末想吃辣汤面\n周末想吃辣汤面'],
  ['y','qq','日常/饮食','阿乙：午饭打算吃清汤面\n午饭打算吃清汤面'],
  ['z','qq','日常/饮食','提到清汤面，未保存署名'],
  ['u','emotion','emotion','老板说还要核对来源']
 ]){
  const source=await tree.appendOriginal(text,'topic-summary-'+id);
  nodes.push({path:'memories/'+id+'.md',title:id,text,topic,sourceIds:[source.eventId],
   provenance:{kind:'portable_import',exportLibrary:'fish-memory-store',semanticReview:{importTopic:scope}}});
 }
 const candidate=await tree.draft(nodes,null);
 const review=await tree.review(candidate.candidateId);
 await tree.publish(review.reviewId,0);
 const draft=await summary.start();
 assert.deepEqual(draft.totals,{owner:1,qq:3,emotion:1});
 assert.equal(draft.namedRecords,2);
 assert.equal((await tree.current()).generation,1);
 const q=await summary.status({scope:'qq',speaker:'阿甲'});
 assert.equal(q.items.length,1);
 const card=q.items[0],citation=card.evidence[0];
 assert.match(citation.quote,/辣汤面/u);
 assert.equal(card.speaker,'阿甲');
 assert.ok(!JSON.stringify(q.items).includes('只有主人知道'));
 assert.equal((await summary.source({id:q.id,cardId:card.id,path:citation.path})).path,'memories/x.md');
 await assert.rejects(summary.source({id:q.id,cardId:card.id,path:'memories/p.md'}),/topic_summary_invalid/);
 await assert.rejects(summary.apply({id:draft.id,previewHash:draft.previewHash}),/knowledge_confirmation/);
 const published=await summary.apply({id:draft.id,previewHash:draft.previewHash,confirm:true});
 assert.equal(published.publication.generation,2);
 assert.equal((await summary.apply({id:draft.id,previewHash:draft.previewHash,confirm:true})).publication.generation,2);
 const snapshot=await tree.openEntries();
 try{
  assert.deepEqual(snapshot.entries.filter(n=>n.provenance?.kind==='portable_import').map(n=>n.path).sort(),nodes.map(n=>n.path).sort());
  const derived=snapshot.entries.filter(n=>n.provenance?.kind==='topic_summary');
  assert.equal(derived.length,5);
  assert.ok(derived.every(n=>n.provenance.audience==='owner-review'&&n.provenance.verifiedChatIdentity===false));
  for(const node of derived)assert.ok(node.provenance.citations.every(c=>node.originals.some(o=>o.eventId===c.sourceId&&o.text.includes(c.quote))));
 }finally{await tree.release(snapshot.view.viewId);}
});

test('model refinement processes only pending entries in separate batches and preserves the publication',async t=>{
 const home=mkdtempSync(join(RUNS,'topic-model-')),root=join(home,'owner');
 const tree=await MemoryTree.create(root,{dataHome:home}),db=new Database(join(root,'workbench.sqlite'));
 const route={provider:'google',model:'gemini-test',label:'Gemini test'},calls=[];
 const link={state:()=>({route:null}),reviewModels:async()=>[route],async callBackground(call){
  const wire=JSON.parse(call.wire.messages[1].content[0].text);
  calls.push(wire.items.map(([,text])=>text));
  assert.equal(call.route.model,'gemini-test');
  assert.ok(!JSON.stringify(wire).includes('memories/'));
  const [target,label]=wire.topics.find(([,name])=>name==='日常/购物与用品');
  const line=wire.items[0][1].split('\n')[0];
  const items=[[0,calls.length===1?label:target,line],...(wire.items.length>1?[[1,target,'这句没有原文凭证']]:[])];
  return {ok:true,text:JSON.stringify({items})};
 }};
 const learning=createLearningJobs(tree,db,{link}),summary=createTopicSummaries(tree,db,{learning,link});
 t.after(async()=>{await learning.close();db.close();await tree.close();});
 const nodes=[];
 for(const [id,scope,topic,text] of [
  ['known','owner','日常/饮食','一份已有主题的餐点。'],
  ['private','owner','owner','去年给花换了个盆。'],
  ['group','qq','qq','阿甲：月末买了个樱色的玻璃杯\n月末买了个樱色的玻璃杯'],
  ['opaque','qq','qq','阿乙：哦\n哦']
 ]){
  const {eventId}=await tree.appendOriginal(text,'topic-model-'+id);
  nodes.push({path:'memories/'+id+'.md',title:id,text,topic,sourceIds:[eventId],
   provenance:{kind:'portable_import',exportLibrary:'fish-memory-store',semanticReview:{importTopic:scope}}});
 }
 const draft=await tree.draft(nodes,null),review=await tree.review(draft.candidateId);
 await tree.publish(review.reviewId,0);
 const initial=await summary.start();
 assert.equal(initial.pendingTopics,3);
 const started=await summary.refine(route);
 assert.equal(started.status,'working');
 assert.equal(started.progress.batches,2);
 await assert.rejects(summary.apply({id:initial.id,previewHash:initial.previewHash,confirm:true}),/knowledge_confirmation/);
 await learning.tick();await learning.tick();
 const refined=await summary.status();
 assert.equal(refined.status,'preview');
 assert.equal(refined.pendingTopics,1);
 assert.deepEqual(refined.modelReview,{model:'Gemini test',total:3,added:2,remaining:1});
 assert.ok(calls.every(batch=>!batch.some(line=>line.includes('已有主题'))));
 assert.ok(calls.every(batch=>!batch.some(line=>line.includes('换了个盆'))||!batch.some(line=>line.includes('玻璃杯'))));
 assert.equal((await tree.current()).generation,1);
 assert.notEqual(refined.previewHash,initial.previewHash);
});

test('the owner graph shows pending topic links by default with exact excerpts and audience boundaries',async t=>{
 const home=mkdtempSync(join(RUNS,'topic-graph-')),root=join(home,'owner');
 const tree=await MemoryTree.create(root,{dataHome:home});
 const nodes=[];
 for(const [id,scope,author,body] of [
  ['a','owner','主人','今晚吃牛肉面'],['b','owner','主人','中午吃清蒸鱼'],
  ['c','qq','阿甲','早餐喝热豆浆'],['d','qq','阿甲','夜宵吃玉米'],
  ['e','qq','阿乙','明天煮番茄汤'],['f','qq','阿乙','今天买了水果'],
  ['g','qq',null,'谁在吃西瓜']
 ]){
  const raw=author?author+'：'+body+'\n'+body:body;
  const {eventId}=await tree.appendOriginal(raw,'topic-graph-'+id);
  nodes.push({path:'memories/'+id+'.md',title:id,text:raw,topic:'日常/饮食',sourceIds:[eventId],
   provenance:{kind:'portable_import',exportLibrary:'fish-memory-store',semanticReview:{importTopic:scope}}});
 }
 const draft=await tree.draft(nodes,null),review=await tree.review(draft.candidateId);
 await tree.publish(review.reviewId,0);await tree.close();
 const app=await startWorkbench({root,dataHome:home,listen:false});
 t.after(()=>app.close());
 const live=await app.invoke('/api/visual/state',{includeHistory:false});
 assert.equal(live.topicPreview,false);
 await app.invoke('/api/library/topic-summaries-start',{});
 const graph=await app.invoke('/api/visual/state',{includeHistory:false,releaseViewId:live.viewId});
 assert.equal(graph.topicPreview,true);
 assert.equal(graph.generation,1);
 const links=graph.links.filter(e=>e.kind==='preview_topic');
 const pairs=links.map(e=>[e.from,e.to].sort().map(p=>p.at(-4)).join('')).sort();
 assert.deepEqual(pairs,['ab','cd','ef']);
 assert.ok(links.every(e=>!Object.hasOwn(e,'basis')));
 const {from,to}=links[0],request={viewId:graph.viewId,from,to};
 const proof=await app.invoke('/api/visual/edge',request);
 assert.equal(proof.kind,'preview_topic');
 assert.equal(proof.verified,false);
 assert.ok(proof.sides.every(p=>nodes.some(n=>n.path===p.path&&n.text.includes(p.quote))));
 await assert.rejects(app.invoke('/api/visual/trail',{viewId:graph.viewId,paths:[from,to]}),/source_unavailable/);
 const hidden=await app.invoke('/api/visual/state',{includeHistory:false,topicPreview:false});
 assert.equal(hidden.topicPreview,true);
 assert.equal(hidden.links.some(e=>e.kind==='preview_topic'),false);
 await app.invoke('/api/library/topic-summaries-start',{});
 await assert.rejects(app.invoke('/api/visual/edge',request),/source_unavailable/);
});
