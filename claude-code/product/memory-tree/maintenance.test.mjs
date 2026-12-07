import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync,mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {createOfflineExample,openOfflineExample} from './offline-example.mjs';
import {createMaintenance,resolveCommand} from './maintenance.mjs';
import {createOfflineRecorder} from './dsh-offline.mjs';
import {createInitializer} from './initialization.mjs';
import {receiveDsh} from '../../../integrations/dsh/client.mjs';
import {startWorkbench} from './server.mjs';
import {RUNS} from './index.mjs';
async function fixture(t){const x=await createOfflineExample();t.after(()=>x.close());x.manager=createMaintenance(x.tree,x.db);return x;}
const proof=(x,name,data)=>writeFileSync(join(x.root,name+'.json'),JSON.stringify(data,null,2));
async function candidate(x,text='下雨时去过的旧书店，店主借给我一把伞。'){
 const s=await x.tree.appendOriginal(text),j=await x.manager.prepare({sourceIds:[s.eventId]});return {s,j};
}
test('sleep binds selected originals, preserves all leaves and identity, publishes only after preview, retry is idempotent',async t=>{
 const x=await fixture(t),before=await x.tree.current(),{s,j}=await candidate(x);
 assert.deepEqual(await x.tree.current(),before);await assert.rejects(x.manager.publish({id:j.id,confirm:true}),/maintenance_confirmation/);
 const p=await x.manager.preview({id:j.id,nodes:j.nodes});assert.equal(p.checks.modelUsed,false);assert.deepEqual(await x.tree.current(),before);
 const a=await x.manager.publish({id:j.id,previewHash:p.previewHash,confirm:true}),b=await x.manager.publish({id:j.id,previewHash:p.previewHash,confirm:true});assert.deepEqual(a.publication,b.publication);assert.equal(b.repeated,true);
 assert.equal((await x.tree.original(s.eventId)).text,j.nodes[0].text);assert.equal((await x.tree.publishedProfile()).status,'ready');assert.equal((await x.manager.state()).pending,0);assert.equal((await x.manager.doctor({query:'旧书店',expectedSourceId:s.eventId})).replay.status,'found');proof(x,'sleep',{j,p,a,b});
});
test('约好两个日子又没有改期原话时，检查列出来并且不改写',async t=>{
 const x=await fixture(t),text='我们约好周六去码头，周日也去。';
 const {s,j}=await candidate(x,text);
 const p=await x.manager.preview({id:j.id,nodes:j.nodes});
 await x.manager.publish({id:j.id,previewHash:p.previewHash,confirm:true});
 const report=await x.manager.doctor();
 assert.match(report.issues.find(issue=>issue.kind==='days').message,/周六、周日/);
 assert.equal((await x.tree.original(s.eventId)).text,text);
 const titled=await candidate(x,'码头的安排。');
 const titledPreview=await x.manager.preview({id:titled.j.id,nodes:titled.j.nodes.map(n=>({...n,title:'我们约好周六去码头，周日也去。',text:'码头的安排。'}))});
 await x.manager.publish({id:titled.j.id,previewHash:titledPreview.previewHash,confirm:true});
 const again=await x.manager.doctor();
 assert.match(again.issues.find(issue=>issue.kind==='days'&&issue.path===titled.j.nodes[0].path).message,/周六、周日/);
 const moved=await candidate(x,'后来改到周日。');
 const movedPreview=await x.manager.preview({id:moved.j.id,nodes:moved.j.nodes.map(n=>({...n,title:'我们约好周六去码头，周日也去。',text:'后来改到周日。'}))});
 await x.manager.publish({id:moved.j.id,previewHash:movedPreview.previewHash,confirm:true});
 const afterMove=await x.manager.doctor();
 assert.equal(afterMove.issues.find(issue=>issue.kind==='days'&&issue.path===moved.j.nodes[0].path),undefined);
 const sourced=await candidate(x,'我们约好周六去码头，周日也去。');
 const sourcedPreview=await x.manager.preview({id:sourced.j.id,nodes:sourced.j.nodes.map(n=>({...n,title:'码头的安排',text:'码头的安排。'}))});
 await x.manager.publish({id:sourced.j.id,previewHash:sourcedPreview.previewHash,confirm:true});
 const fromSource=await x.manager.doctor();
 assert.match(fromSource.issues.find(issue=>issue.kind==='days'&&issue.path===sourced.j.nodes[0].path).message,/周六、周日/);
 const quotedMove=await candidate(x,'后来改到周日。');
 const quotedPreview=await x.manager.preview({id:quotedMove.j.id,nodes:quotedMove.j.nodes.map(n=>({...n,title:'码头',text:'我们约好周六去码头，周日也去。'}))});
 await x.manager.publish({id:quotedMove.j.id,previewHash:quotedPreview.previewHash,confirm:true});
 const hidden=await x.manager.doctor();
 assert.equal(hidden.issues.find(issue=>issue.kind==='days'&&issue.path===quotedMove.j.nodes[0].path),undefined);
});
test('同一段经历经两次整理、收起旧对话并重开，仍能翻完整原件并核对末页细节',async t=>{
 let x=await createOfflineExample();t.after(()=>x.close());
 x.manager=createMaintenance(x.tree,x.db);
 const ending='还伞时发现蓝布套里夹着一枚木扣。';
 const original='旧书店的雨伞。'+'窗边放着一本图册。'.repeat(145)+ending;
 const {s,j}=await candidate(x,original);
 async function publish(job,body){
  const p=await x.manager.preview({id:job.id,nodes:job.nodes.map(n=>({...n,title:'旧书店的雨伞',text:body}))});
  await x.manager.publish({id:job.id,previewHash:p.previewHash,confirm:true});
 }
 await publish(j,'在旧书店借过雨伞。');
 const second=await x.manager.prepare({sourceIds:[s.eventId]});await publish(second,'旧书店归还雨伞的经过。');
 const recorder=createOfflineRecorder(x.tree,x.db,{engine:'dsh',receive:receiveDsh});
 const session=recorder.create('两次整理后的回看');
 for(const [seq,line] of ['旧书店的那天','第二天了','换个话题','今天'].entries()){
  await recorder.run({sessionId:session.id,expectedSequence:seq,operationId:randomUUID(),message:line,query:'无匹配'});
 }
 const window=recorder.compactPreview({sessionId:session.id,keep:2});
 assert.equal(recorder.compactApply({...window,confirm:true}).originalsDeleted,0);
 const root=x.root;await x.close();x=await openOfflineExample(root);
 const current=createOfflineRecorder(x.tree,x.db,{engine:'dsh',receive:receiveDsh});
 const replay=await current.run({sessionId:session.id,expectedSequence:4,operationId:randomUUID(),message:'旧书店还伞时发生了什么？',query:'旧书店'});
 assert.ok(replay.historyOmitted>=2);assert.ok(JSON.stringify(replay.receipt.wire).includes('在旧书店借过雨伞'));
 x.manager=createMaintenance(x.tree,x.db);
 const check=await x.manager.doctor({query:'旧书店',expectedSourceId:s.eventId,expectedQuote:ending});
 assert.equal(check.replay.status,'found');assert.equal(check.replay.quoteCheck.status,'in_original');
 const files=await x.manager.files(),parts=[];
 let offset=0;
 do{const page=await x.manager.sourcePage({path:second.nodes[0].path,source:0,offset,snapshotId:files.snapshotId,controlHead:files.controlHead});parts.push(page.text);offset=page.nextOffset;}while(offset!==null);
 assert.ok(parts.length>1);assert.equal(parts.join(''),original);
});
test('recovery locates publication after job receipt is lost; prepared work survives reopen',async t=>{
 let x=await createOfflineExample();t.after(()=>x.close());x.manager=createMaintenance(x.tree,x.db);const {j}=await candidate(x);const p=await x.manager.preview({id:j.id,nodes:j.nodes});const a=await x.manager.publish({id:j.id,previewHash:p.previewHash,confirm:true});
 const durable=JSON.parse(x.db.prepare('SELECT data FROM maintenance_jobs WHERE id=?').get(j.id).data);durable.status='publishing';x.db.prepare('UPDATE maintenance_jobs SET data=? WHERE id=?').run(JSON.stringify(durable),j.id);
 const other=await candidate(x,'另一份原话仍待整理。');const root=x.root;await x.close();x=await openOfflineExample(root);x.manager=createMaintenance(x.tree,x.db);
 const again=await x.manager.publish({id:j.id,previewHash:p.previewHash,confirm:true});assert.equal(again.repeated,true);assert.deepEqual(again.publication,a.publication);assert.equal((await x.manager.inspect(other.j.id)).status,'prepared');
 const pending=await x.manager.preview({id:other.j.id,nodes:other.j.nodes});x.tree.fault=step=>{if(step==='beforePublicationCommit')throw Error('injected_crash');};await assert.rejects(x.manager.publish({id:pending.id,previewHash:pending.previewHash,confirm:true}),/injected_crash/);x.tree.fault=null;assert.equal((await x.manager.inspect(pending.id)).status,'publishing');const recovered=await x.manager.publish({id:pending.id,previewHash:pending.previewHash,confirm:true});assert.equal(recovered.status,'published');proof(x,'recovery',{a,again,recovered});
});
test('current controls reject stale preview, hide old candidate content and catalog; valid positive is still accepted',async t=>{
 const x=await fixture(t),{s,j}=await candidate(x,'受限哨兵：秘密书店。'),p=await x.manager.preview({id:j.id,nodes:j.nodes});await x.tree.restrict(s.eventId);
 await assert.rejects(x.manager.inspect(j.id),/maintenance_stale/);await assert.rejects(x.manager.publish({id:j.id,previewHash:p.previewHash,confirm:true}),/maintenance_stale/);assert.ok(!JSON.stringify(await x.manager.state()).includes('秘密书店'));
 const good=await candidate(x,'合法公开的新经历。'),v=await x.manager.preview({id:good.j.id,nodes:good.j.nodes});assert.equal((await x.manager.publish({id:v.id,previewHash:v.previewHash,confirm:true})).status,'published');proof(x,'controls',{restricted:s.eventId,published:v.id});
});
test('concurrent publication and corrected source stop old candidates; edited nodes cannot substitute unselected sources',async t=>{
 const x=await fixture(t),a=await candidate(x),b=await candidate(x,'另一条不同的原件。');await assert.rejects(x.manager.preview({id:a.j.id,nodes:[{...a.j.nodes[0],sourceIds:[b.s.eventId]}]}),/maintenance_invalid/);
 const p=await x.manager.preview({id:b.j.id,nodes:b.j.nodes});await x.manager.publish({id:b.j.id,previewHash:p.previewHash,confirm:true});await assert.rejects(x.manager.preview({id:a.j.id,nodes:a.j.nodes}),/maintenance_stale/);
 const c=await candidate(x,'原日期周日。'),d=await x.tree.appendOriginal('更正为周一。');await x.tree.correct(c.s.eventId,d.eventId);await assert.rejects(x.manager.preview({id:c.j.id,nodes:c.j.nodes}),/maintenance_stale/);
});
test('doctor separates unorganized source, recalled result and literal miss using independently chosen original',async t=>{
 const x=await fixture(t),{s,j}=await candidate(x,'当时说的是蓝色纸船。');const before=await x.manager.doctor({query:'蓝色纸船',expectedSourceId:s.eventId});assert.equal(before.replay.status,'source_present_not_in_results');
 const p=await x.manager.preview({id:j.id,nodes:[{...j.nodes[0],text:'这是一段人工整理的理解。'}]});await x.manager.publish({id:j.id,previewHash:p.previewHash,confirm:true});
 const after=await x.manager.doctor({query:'蓝色纸船',expectedSourceId:s.eventId}),miss=await x.manager.doctor({query:'完全不同的模糊问法',expectedSourceId:s.eventId});assert.equal(after.replay.status,'found');assert.equal(miss.replay.status,'not_recalled');assert.equal(miss.replay.expectedText,'当时说的是蓝色纸船。');assert.ok(miss.untested.length);const exact=await x.manager.doctor({query:'蓝色纸船',expectedSourceId:s.eventId,expectedQuote:'蓝色纸船'});assert.equal(exact.replay.related.rank,1);assert.equal(exact.replay.quoteCheck.status,'in_original');
 const guess=await x.manager.doctor({query:'蓝色纸船',expectedSourceId:s.eventId,expectedQuote:'人工整理的理解'});assert.equal(guess.replay.quoteCheck.status,'only_in_reading');
 assert.ok(!x.db.prepare('SELECT data FROM maintenance_checks WHERE id=?').get(guess.id).data.includes('蓝色纸船'));proof(x,'doctor',{before,after,miss});
});
test('recompile only rebuilds catalog; restriction invalidates cache and removes titles; settings persist without model schedule',async t=>{
 const x=await fixture(t),before=await x.tree.current(),catalog=await x.manager.files(true);assert.equal(catalog.cache,'current');assert.deepEqual(await x.tree.current(),before);
 const view=await x.tree.requestMaterial('看海');await x.tree.restrict(view.memories[0].sourceIds[0]);const current=await x.manager.files();assert.equal(current.cache,'needs_rebuild');assert.ok(!current.nodes.some(n=>n.path===view.memories[0].path));
 const cfg=await x.manager.configure({remind:true,threshold:1});assert.equal(cfg.automaticModel,false);assert.deepEqual((await createMaintenance(x.tree,x.db).state()).settings,cfg);assert.equal(resolveCommand('/relfect').command,'/reflect');assert.equal(resolveCommand('/dream').tab,'imagine');assert.throws(()=>resolveCommand('/memfs reset'),/maintenance_unknown_command/);proof(x,'catalog',{catalog,current,cfg});
});
test('identity cannot be re-injected as an experience; edited role-card material retains its source classification',async t=>{
 const x=await fixture(t),profile=await x.tree.publishedProfile();await assert.rejects(x.manager.prepare({sourceIds:[profile.profile.sourceEventId]}),/maintenance_identity_source/);
 const init=createInitializer(x.tree,x.db),current=await init.state(),p=await init.prepare({identity:profile.profile.fields,files:[{name:'合成角色卡.md',kind:'role_card',bytesBase64:Buffer.from('角色设定：我是一条会飞的合成鲸鱼。').toString('base64')}],baseSnapshotId:(await x.tree.current()).snapshotId,expectedPlanId:current.plan?.id??null});
 const chunk=p.documents[0].chunks[0],v=await init.preview({planId:p.id,selections:[{chunkId:chunk.id,title:'合成角色参考',text:chunk.text,topic:'参考/角色'}]});await init.publish({planId:p.id,previewHash:v.preview.hash,confirmed:true});
 const state=await x.manager.state(),source=state.originals.find(s=>s.text.includes('会飞的合成鲸鱼'));assert.ok(source);assert.equal(state.originals.find(s=>s.eventId===profile.profile.sourceEventId).organizable,false);await assert.rejects(x.manager.prepare({sourceIds:[profile.profile.sourceEventId]}),/maintenance_identity_source/);const j=await x.manager.prepare({sourceIds:[source.eventId]});const q=await x.manager.preview({id:j.id,nodes:[{...j.nodes[0],title:'鲸鱼经历',text:'人工改写过的角色描述'}]});await x.manager.publish({id:j.id,previewHash:q.previewHash,confirm:true});
 const material=await x.tree.requestMaterial('鲸鱼');assert.equal(material.memories.length,0);assert.ok(material.retrieval.roleCardsSkipped>=2);proof(x,'role-classification',{material});
});
test('compaction preview changes nothing, apply retains history and real DSH next input omits only old dialogue',async t=>{
 const x=await fixture(t),dsh=createOfflineRecorder(x.tree,x.db,{engine:'dsh',receive:receiveDsh}),s=dsh.create('收起旧对话');const responses=[];
 for(let i=0;i<5;i++)responses.push(await dsh.run({sessionId:s.id,operationId:randomUUID(),expectedSequence:i,message:'编号 '+i+' 的对话',query:'绝无命中'}));
 const history=x.db.prepare('SELECT data FROM dsh_sessions WHERE id=?').get(s.id).data,p=dsh.compactPreview({sessionId:s.id,keep:2});assert.equal(p.omitted,3);assert.equal(x.db.prepare('SELECT data FROM dsh_sessions WHERE id=?').get(s.id).data,history);
 const applied=dsh.compactApply({...p,confirm:true});assert.equal(applied.originalsDeleted,0);assert.equal(dsh.compactApply({...p,confirm:true}).repeated,true);
 const next=await dsh.run({sessionId:s.id,operationId:randomUUID(),expectedSequence:5,message:'收起后的新一轮',query:'绝无命中'});assert.equal(next.historyOmitted,3);assert.ok(!JSON.stringify(next.receipt.wire).includes('编号 0'));assert.ok(JSON.stringify(next.receipt.wire).includes('编号 3'));assert.equal(JSON.parse(x.db.prepare('SELECT data FROM dsh_sessions WHERE id=?').get(s.id).data).length,6);assert.equal((await dsh.inspect(responses[0].id)).id,responses[0].id);proof(x,'compact',{p,applied,next});
});
test('收起前选中的旧原句逐字进入下轮，本人和助手分开；翻页和反复确认不复制原句',async t=>{
 const x=await fixture(t),r=createOfflineRecorder(x.tree,x.db,{engine:'dsh',receive:receiveDsh}),s=r.create('合成');
 for(let i=0;i<8;i++)await r.run({sessionId:s.id,operationId:randomUUID(),expectedSequence:i,message:'第'+i+'次观察',manualAssistant:i?'第'+i+'次猜测':'',query:'无命中'});
 const p=r.compactPreview({sessionId:s.id,keep:2,positions:[0,1],archiveOffset:0});assert.equal(p.archive.length,10);assert.equal(p.pinned[1].role,'assistant');
 assert.equal(r.compactPreview({...p,archiveOffset:10}).previewHash,p.previewHash);assert.throws(()=>r.compactPreview({...p,positions:[0,0]}),/offline_invalid/);
 r.compactApply({...p,confirm:true});const q=await r.run({sessionId:s.id,operationId:randomUUID(),expectedSequence:8,message:'继续',query:'无命中'});
 const wire=q.receipt.wire.messages.flatMap(m=>m.content.map(b=>b.text??'')).join('\n');assert.equal(wire.split('第0次观察').length,2);assert.equal(wire.split('第1次猜测').length,2);assert.ok(!wire.includes('第2次猜测'));assert.equal(q.parts.filter(p=>p.kind==='history').length,1);
 const clear=r.compactPreview({sessionId:s.id,keep:2,positions:[]});r.compactApply({...clear,confirm:true});assert.equal(r.compactPreview({sessionId:s.id,keep:2}).pinned.length,0);
});
test('stale compaction and in-flight dispatch with changed context are rejected, retry after change works',async t=>{
 const x=await fixture(t),r=x.recorder,s=r.create('过期窗口');const run=(seq,message)=>({sessionId:s.id,operationId:randomUUID(),expectedSequence:seq,message,query:'绝无命中'});
 await r.run(run(0,'第一句'));const p=r.compactPreview({sessionId:s.id,keep:2});await r.run(run(1,'第二句'));assert.throws(()=>r.compactApply({...p,confirm:true}),/offline_session_stale/);
 const other=createOfflineRecorder(x.tree,x.db,{receive:async wire=>{r.compactApply({...r.compactPreview({sessionId:s.id,keep:2}),confirm:true});return {wire};}});await assert.rejects(other.run(run(2,'过期装配')),/offline_session_stale/);assert.equal((await r.state()).sessions.find(a=>a.id===s.id).seq,2);assert.equal((await r.run(run(2,'正常的新装配'))).status,'recorded');
});
test('HTTP management routes require token and origin; own and example jobs remain separate',async t=>{
 const app=await startWorkbench({root:mkdtempSync(join(RUNS,'manage-http-'))});t.after(()=>app.close());const html=await(await fetch(app.origin+'/manage')).text(),token=html.match(/const token='([^']+)'/)[1];
 const post=(route,b,authorized=true)=>fetch(app.origin+'/api/manage/'+route,{method:'POST',headers:{'Content-Type':'application/json',...(authorized?{'X-Memfs-Token':token,Origin:app.origin}:{})},body:JSON.stringify(b)});
 assert.equal((await post('state',{},false)).status,403);const own=await(await post('state',{workspace:'own'})).json(),ex=await(await post('state',{workspace:'example'})).json();assert.equal(own.originals.length,0);assert.ok(ex.originals.length);
 const j=await(await post('prepare',{workspace:'example',sourceIds:[ex.originals.at(-1).eventId]})).json();assert.equal((await post('inspect',{workspace:'own',id:j.id})).status,400);assert.equal((await post('inspect',{workspace:'example',id:j.id})).status,200);assert.equal((await post('state',{workspace:'invalid'})).status,400);
 writeFileSync(join(app.root,'MANAGE-HTTP-RESULTS.json'),JSON.stringify({own:own.originals.length,example:ex.originals.length,job:j.id,isolated:true},null,2));
});
