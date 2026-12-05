import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import {MemoryTree,RUNS} from './index.mjs';
import {createKnowledge} from './knowledge.mjs';
import {createLearningJobs} from './learning-jobs.mjs';
import {createWholeReview} from './whole-review.mjs';
import {evidencedLinks} from './visual-links.mjs';
import {reviewReferences} from './review-references.mjs';

test('model reference numbers resolve to exact source text and reject unknown IDs',()=>{
 const r=reviewReferences({nodes:[{path:'memories/old.md',sourceIds:['old']}],
  evidence:{units:[{sourceId:'old',speaker:'source',ref:'S1-0',text:' 第一段。\n 后续原话。 '}]},
  observedPairs:[]});
 assert.equal(r.payload.nodes[0].evidence[1].text,'后续原话。');
 const output=key=>JSON.stringify({version:1,categories:[{path:'m1',topic:'后续',basis:[key]}],relations:[],questions:[]});
 assert.deepEqual(r.expand(output('q2')).categories[0],{path:'memories/old.md',topic:'后续',basis:[{ref:'S1-0',quote:'后续原话。'}]});
 assert.equal(r.expand(output('q2').replace('"m1"','"后续"')).categories[0].path,'memories/old.md');
 assert.throws(()=>r.expand(output('q22')),/knowledge_evidence/);
});

test('selected DeepSeek batches use the original quotation IDs even with a saved conversational effort',async t=>{
 const dataHome=mkdtempSync(join(RUNS,'selected-semantic-')),root=join(dataHome,'owner');
 const tree=await MemoryTree.create(root,{dataHome}),db=new Database(join(root,'workbench.sqlite'));
 const route={provider:'deepseek-official',model:'test',reasoningEffort:'low'};
 const link={state:()=>({route}),async callBackground(a){
  assert.equal(a.route.reasoningEffort,'off');
  const {nodes}=JSON.parse(a.wire.messages[1].content[0].text);
  return {ok:true,text:JSON.stringify({version:1,categories:[{path:nodes[0].id,topic:'汤底',basis:[nodes[0].evidence[0].id]}],relations:[],questions:[]})};
 }};
 const knowledge=createKnowledge(tree,db),learning=createLearningJobs(tree,db,{knowledge,link});
 t.after(async()=>{await learning.close();db.close();await tree.close();});
 const line='晚餐改用番茄汤底。',s=await tree.appendOriginal(line,'source');
 const draft=await tree.draft([{path:'memories/dinner.md',topic:'owner',title:'晚餐',text:line,sourceIds:[s.eventId]}],null);
 await tree.publish((await tree.review(draft.candidateId)).reviewId,0);
 learning.configure({enabled:true,effort:'high',startHour:0,endHour:24});
 const j=await learning.enqueue({kind:'semantic',paths:['memories/dinner.md'],effort:'high',operationId:'selected'});
 await learning.tick();const completed=await learning.inspect(j.id);
 assert.equal(completed.status,'ready');
 const proposal=await knowledge.inspect(completed.result.proposalId);
 assert.equal(proposal.proposal.categories[0].basis[0].quote,line);
 assert.equal((await tree.current()).generation,1);
});

test('reviews an imported library in one snapshot and publishes only the confirmed aggregate',async t=>{
 const dataHome=mkdtempSync(join(RUNS,'whole-review-')),root=join(dataHome,'owner');
 const tree=await MemoryTree.create(root,{dataHome}),db=new Database(join(root,'workbench.sqlite'));
 const route={provider:'test-provider',model:'test-organizer',label:'Test organizer'},routes=[];
 const link={
  state:()=>({route:null}),reviewModels:async()=>[route],
  async callBackground(a){
   routes.push(a.route.model);
   return {ok:true,text:JSON.stringify({version:1,categories:[],relations:[],questions:[]})};
  }
 };
 const knowledge=createKnowledge(tree,db),learning=createLearningJobs(tree,db,{knowledge,link});
 const review=createWholeReview(tree,db,{knowledge,learning,link});
 t.after(async()=>{await learning.close();db.close();await tree.close();});
 const nodes=[],quote='这次晚餐准备了番茄牛肉泡面和蔬菜沙拉';
 for(let i=0;i<23;i++){
  const text=i<3?quote:'点了一份外卖，订单号码是'+i;
  const source=await tree.appendOriginal(text,'whole-review-source-'+i);
  nodes.push({path:'memories/'+i+'.md',title:'导入记忆 '+i,text,topic:i===2?'qq':'owner',
   sourceIds:[source.eventId],provenance:{kind:'portable_import',exportLibrary:'older'}});
 }
 const draft=await tree.draft(nodes,null),checked=await tree.review(draft.candidateId);
 await tree.publish(checked.reviewId,0);
 const local=await review.start({mode:'local'});
 assert.equal(local.eligible,23);
 assert.equal(local.categories,23);
 assert.equal(local.relations,1,'identical words across imported source scopes must stay unlinked');
 assert.equal((await tree.current()).generation,1);
 const run=await review.start({mode:'model',provider:route.provider,model:route.model});
 assert.equal(run.status,'working');
 assert.ok(run.progress.batches>1);
 for(let i=0;i<run.progress.batches;i++)await learning.tick();
 assert.ok(routes.every(r=>r===route.model));
 assert.equal(routes.length,run.progress.batches);
 assert.equal(learning.state().route,null);
 const preview=await review.status({section:'relations'});
 assert.equal(preview.status,'preview');
 assert.equal(preview.relations,1);
 assert.equal((await knowledge.catalog()).length,0);
 await assert.rejects(review.apply({id:preview.id,previewHash:preview.previewHash}),/knowledge_confirmation/);
 await assert.rejects(review.apply({id:preview.id,previewHash:'old',confirm:true}),/knowledge_confirmation/);
 assert.equal((await tree.current()).generation,1);
 const published=await review.apply({id:preview.id,previewHash:preview.previewHash,confirm:true});
 assert.equal(published.publication.generation,2);
 assert.equal((await review.apply({id:preview.id,previewHash:preview.previewHash,confirm:true})).publication.generation,2);
 const {view,entries}=await tree.openEntries();
 try{
  assert.equal(entries.length,23);
  assert.ok(entries.every(n=>n.topic==='日常/饮食'));
  assert.equal(entries.find(n=>n.path==='memories/2.md').provenance.semanticReview.importTopic,'qq');
  assert.equal(evidencedLinks(entries).filter(r=>r.kind==='reviewed_relation').length,1);
 }finally{await tree.release(view.viewId);}
});

test('whole review keeps grounded categories and routes unsupported relationships to questions',()=>{
 const req={wholeReview:'one',nodes:[{path:'a',title:'甲',sourceIds:['a1']},{path:'b',title:'乙',sourceIds:['b1']}],
  evidence:{units:[{sourceId:'a1',ref:'A',speaker:'source',text:'甲的原话'},{sourceId:'b1',ref:'B',speaker:'source',text:'乙的原话'}]}};
 const r=reviewReferences(req);
 const answer={version:1,categories:[{path:'m1',topic:'兴趣',basis:['q1']}],
  relations:[{from:'m1',to:'m2',kind:'continues',basis:['q1']}],questions:[{node:'m1',question:'是哪一次？'}]};
 const out=r.expand(JSON.stringify(answer));
 assert.equal(out.categories[0].basis[0].quote,'甲的原话');assert.equal(out.relations.length,0);
 assert.equal(out.questions[0],'是哪一次？');assert.match(out.questions[1],/甲 \/ 乙/);
 assert.throws(()=>r.expand(JSON.stringify({...answer,categories:[],questions:[]})),/knowledge_evidence/);
});
