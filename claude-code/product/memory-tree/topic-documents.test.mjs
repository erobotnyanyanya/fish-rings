import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import test from 'node:test';
import {MemoryTree,RUNS} from './index.mjs';
import {startWorkbench} from './server.mjs';

const sha=text=>createHash('sha256').update(text).digest('hex');
test('Markdown bundles replace the pending view and keep archived evidence and publication separate',async t=>{
 const home=mkdtempSync(join(RUNS,'topic-documents-')),root=join(home,'owner');
 const tree=await MemoryTree.create(root,{dataHome:home});
 const id='FishRings-Memory-Drafts-20261202-010203',dir=join(home,'pending-topic-drafts',id);
 const documents=[],checks=[];
 function file(path,text){
  const absolute=join(dir,path);mkdirSync(dirname(absolute),{recursive:true});
  writeFileSync(absolute,text);checks.push(sha(text)+'  '+path);
 }
 const nodes=[];
 for(const [number,scope,label,text,speaker] of [
  [0,'owner','主人私聊','今晚吃牛肉面。',null],
  [1,'qq','群聊导出','甲：今天喝热豆浆\n今天喝热豆浆','甲']
 ]){
  const original=await tree.appendOriginal(text,'document-fixture-'+number);
  const path='memories/m'+number+'.md',draft='草稿/'+label+'/01-草稿.md';
  const origin='原文/'+label+'/'+original.eventId+'.txt';
  nodes.push({path,title:'fixture '+number,text,topic:'日常/饮食',sourceIds:[original.eventId],
   provenance:{kind:'portable_import',exportLibrary:'fish-memory-store',semanticReview:{importTopic:scope}}});
  const escaped=origin.split('/').map(encodeURIComponent).join('/');
  file(draft,'# 草稿\n\n[打开原文](../../'+escaped+')\n');
  checks.push(sha(text)+'  '+origin);
  documents.push({scope:label,speaker,topic:'日常/饮食',memoryPath:path,draftPath:draft,
   originals:[{id:original.eventId,path:origin,sha256:sha(text)}]});
 }
 const draft=await tree.draft(nodes,null),review=await tree.review(draft.candidateId);
 await tree.publish(review.reviewId,0);await tree.close();
 file('出处索引.jsonl',documents.map(row=>JSON.stringify(row)).join('\n')+'\n');
 writeFileSync(join(dir,'SHA256SUMS.txt'),checks.join('\n')+'\n');
 const wire=[];
 const model={provider:'deepseek-official',model:'deepseek-flash',label:'DeepSeek fixture'};
 const linkFactory=()=>({state:()=>({route:null}),reviewModels:async()=>[model],async callBackground(request){
  const input=JSON.parse(request.wire.messages.at(-1).content[0].text);
  wire.push(input.draft);
  return {ok:true,text:JSON.stringify({groups:[['single','复整要点','保留已核对的原话',[[0,input.items[0][2]]]]]})};
 }});
 const app=await startWorkbench({root,dataHome:home,listen:false,linkFactory});t.after(()=>app.close());
 const pending=await app.invoke('/api/library/topic-summaries-start',{});
 const attach={id,previewHash:pending.previewHash,zipSha256:sha('fixture archive')};
 const result=await app.invoke('/api/library/topic-documents-attach',attach);
 assert.equal(result.status,'preview');
 assert.deepEqual(result.counts,{owner:1,qq:1,emotion:0});
 const [owner,group]=result.documents;
 const ref={bundleId:id,id:owner.id},loaded=await app.invoke('/api/library/topic-document-read',ref);
 const source={path:documents[0].memoryPath,sourceId:documents[0].originals[0].id};
 assert.match(loaded.revision,/^[a-f0-9]{40}$/u);
 assert.equal((await app.invoke('/api/library/topic-document-original',{...ref,...source})).text,nodes[0].text);
 await assert.rejects(app.invoke('/api/library/topic-document-original',{...ref,id:group.id,...source}),/source_unavailable/);
 const edited=await app.invoke('/api/library/topic-document-save',{...ref,revision:loaded.revision,text:loaded.text+'\n新草稿\n'});
 assert.notEqual(edited.revision,loaded.revision);
 await assert.rejects(app.invoke('/api/library/topic-document-save',{...ref,revision:loaded.revision,text:'过期稿'}),/topic_documents_changed/);
 await app.invoke('/api/library/topic-documents-attach',attach);
 assert.equal((await app.invoke('/api/library/document-workspace-read',ref)).revision,edited.revision);
 const archived=await app.invoke('/api/original-topics',{scope:'owner',topic:'日常/饮食'});
 assert.equal(archived.total,1);
 assert.equal(archived.scopes.qq,1);
 assert.equal(archived.items[0].sourceId,source.sourceId);
 await assert.rejects(app.invoke('/api/original-topics/read',{sourceId:source.sourceId,scope:'qq'}),/source_unavailable/);
 await app.invoke('/api/original-topics/assign',{sourceId:source.sourceId,scope:'owner',expectedTopic:'日常/饮食',topic:'日常/晚饭'});
 assert.equal((await app.invoke('/api/original-topics',{scope:'owner',topic:'日常/晚饭'})).total,1);
 assert.equal((await app.invoke('/api/original-topics',{scope:'qq',topic:'日常/晚饭'})).total,0);
 const picture=await app.invoke('/api/visual/document-graph',{archiveScope:'owner'});
 assert.equal(picture.items.length,1);
 assert.equal(picture.items[0].path,owner.id);
 const current=await app.invoke('/api/library/document-workspace-read',ref);
 assert.ok(current.text.includes('新草稿'));
 const written=await app.invoke('/api/library/document-workspace-save',{...ref,revision:current.revision,text:current.text+'\n草稿新增一行\n'});
 assert.notEqual(written.revision,current.revision);
 assert.equal((await app.invoke('/api/library/document-workspace-save',{...ref,revision:written.revision,text:current.text+'\n草稿新增一行\n'})).unchanged,true);
 await assert.rejects(app.invoke('/api/library/document-workspace-save',{...ref,revision:current.revision,text:'不覆盖他人的保存'}),/topic_documents_changed/);
 const history=await app.invoke('/api/library/document-workspace-history',ref);
 assert.deepEqual(history.items.map(r=>r.kind),['手动保存','手动保存','导入']);
 const diff=await app.invoke('/api/library/document-workspace-change',{...ref,revision:written.revision});
 assert.equal(diff.before,current.text);
 assert.ok(diff.after.endsWith('草稿新增一行\n'));
 assert.equal((await app.invoke('/api/library/topic-document-read',ref)).text,diff.after);
 let reviewRun=await app.invoke('/api/library/topic-document-refinement-start',{});
 assert.equal(reviewRun.status,'working');
 const laterEdit=await app.invoke('/api/library/document-workspace-save',{...ref,revision:written.revision,text:diff.after+'\n同步批次启动后的编辑\n'});
 for(let i=0;i<80&&reviewRun.status==='working';i++){
  await new Promise(resolve=>setTimeout(resolve,100));
  reviewRun=await app.invoke('/api/library/topic-document-refinement',{});
 }
 assert.equal(reviewRun.status,'preview');
 assert.ok(wire.includes(diff.after));
 assert.ok(wire.every(text=>!text.includes('同步批次启动后的编辑')));
 const suggestion=await app.invoke('/api/library/topic-document-refinement-read',ref);
 assert.equal(suggestion.baseChanged,true);
 const comparison=await app.invoke('/api/library/topic-document-refinement-compare',{...ref,revision:suggestion.revision,sha256:suggestion.sha256});
 assert.equal(comparison.before,diff.after);
 assert.equal(comparison.after,suggestion.text);
 assert.ok(!comparison.before.includes('同步批次启动后的编辑'));
 await assert.rejects(app.invoke('/api/library/topic-document-refinement-accept',{...ref,revision:suggestion.revision,sha256:suggestion.sha256}),/topic_documents_changed/);
 const groupRef={bundleId:id,id:group.id};
 const groupSuggestion=await app.invoke('/api/library/topic-document-refinement-read',groupRef);
 await app.invoke('/api/library/topic-document-refinement-accept',{...groupRef,revision:groupSuggestion.revision,sha256:groupSuggestion.sha256});
 assert.equal((await app.invoke('/api/library/document-workspace-read',groupRef)).text,groupSuggestion.text);
 await assert.rejects(app.invoke('/api/library/document-workspace-original',{...ref,id:group.id,...source}),/source_unavailable/);
 assert.equal((await app.invoke('/api/visual/document-graph',{workspace:'example'})).ready,false);
 await assert.rejects(app.invoke('/api/library/topic-summaries-apply',{id:pending.id,previewHash:pending.previewHash,confirm:true}),/topic_documents_active/);
 assert.equal((await app.invoke('/api/state',{includeEntries:false})).current.generation,1);
 await app.close();
 const reopened=await startWorkbench({root,dataHome:home,listen:false});t.after(()=>reopened.close());
 assert.ok((await reopened.invoke('/api/library/document-workspace-read',ref)).text.endsWith('同步批次启动后的编辑\n'));
 assert.equal((await reopened.invoke('/api/library/document-workspace-history',ref)).items[0].revision,laterEdit.revision);
 assert.equal((await reopened.invoke('/api/state',{includeEntries:false})).current.generation,1);
 await reopened.close();
 const advancing=await MemoryTree.open(root,{dataHome:home});
 const {eventId}=await advancing.appendOriginal('单独保存的回归测试原话。','unrelated-publication');
 const snapshot=await advancing.current();
 const candidate=await advancing.draftEntry({path:'memories/unrelated.md',title:'独立条目',topic:'测试',text:'单独的回归测试',sourceIds:[eventId]},snapshot.snapshotId);
 const checked=await advancing.review(candidate.candidateId);
 await advancing.publish(checked.reviewId,1);await advancing.close();
 const later=await startWorkbench({root,dataHome:home,listen:false});t.after(()=>later.close());
 assert.equal((await later.invoke('/api/library/topic-documents',{})).status,'preview');
 assert.equal((await later.invoke('/api/library/document-workspace-read',ref)).revision,laterEdit.revision);
 assert.equal((await later.invoke('/api/visual/document-graph',{archiveScope:'owner'})).items[0].path,owner.id);
});
