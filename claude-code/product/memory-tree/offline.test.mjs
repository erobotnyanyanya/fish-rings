import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {MemoryTree,RUNS} from './index.mjs';
import {createOfflineExample,openOfflineExample} from './offline-example.mjs';
import {createOfflineRecorder,buildFrame,createOfflineHost,mountDshFrame} from './dsh-offline.mjs';
import {startWorkbench} from './server.mjs';
const evidence=(x,data)=>writeFileSync(join(x.root,'OFFLINE-RESULTS.json'),JSON.stringify(data,null,2));
async function example(t){const x=await createOfflineExample();t.after(()=>x.close());return x;}
async function input(x,overrides={}){const s=(await x.recorder.state()).sessions[0];return {sessionId:s.id,expectedSequence:s.seq,operationId:randomUUID(),message:'这次看海是哪天？',query:'看海',scenario:'normal',...overrides};}
test('empty own library is blocked, while explicit isolated fixture publishes no data into own library',async t=>{
 const root=mkdtempSync(join(RUNS,'offline-empty-')),tree=await MemoryTree.create(root),db=new Database(join(root,'workbench.sqlite'));t.after(async()=>{db.close();await tree.close();});const recorder=createOfflineRecorder(tree,db),s=recorder.create('空库');const blocked=await recorder.run({sessionId:s.id,expectedSequence:0,operationId:randomUUID(),message:'你好'});assert.equal(blocked.status,'blocked');assert.equal(blocked.receipt,null);
 const demo=await example(t),r=await demo.recorder.run(await input(demo));assert.equal(r.status,'recorded');assert.equal(await tree.current(),null);assert.equal((await tree.originalPage()).items.length,0);evidence({root},{blocked,isolatedRoot:demo.root});
});
test('one pinned identity and readable memories reach the recorder in exact wire order with a matching digest',async t=>{
 const x=await example(t),before=(await x.tree.originalPage()).items.length,r=await x.recorder.run(await input(x));assert.equal(r.status,'recorded');assert.equal(r.receipt.networkUsed,false);assert.equal(r.receipt.generated,false);assert.equal(r.receipt.wire.messages[0].role,'system');assert.equal(r.receipt.wire.messages.at(-1).content,'这次看海是哪天？');assert.equal(r.parts.filter(p=>p.kind==='persona').length,1);assert.equal(r.parts.filter(p=>p.kind==='memory').length,2);assert.deepEqual(r.receipt.wire.tools,[]);assert.equal(r.receipt.wireSha256,createHash('sha256').update(JSON.stringify(r.receipt.wire)).digest('hex'));assert.equal((await x.tree.originalPage()).items.length,before);evidence(x,r);
});
test('duplicate plugins yield byte-identical input to normal mode, without deduplicating legitimate repeated user turns',async t=>{
 const x=await example(t),a=await x.recorder.run(await input(x));const s=x.recorder.create('相同内容独立会话'),b=await x.recorder.run(await input(x,{sessionId:s.id,expectedSequence:0,scenario:'duplicates'}));assert.equal(b.receipt.wireSha256,a.receipt.wireSha256);assert.equal(b.diagnostics.filter(d=>d.code==='duplicate').length,2);
 const c=await x.recorder.run(await input(x,{sessionId:s.id,expectedSequence:1}));assert.equal(c.conversation.filter(m=>m.content==='这次看海是哪天？').length,2);evidence(x,{a,b,c});
});
test('same-identity or same-memory conflicting contents block the recorder and leave conversation sequence unchanged',async t=>{
 const x=await example(t),a=await x.recorder.run(await input(x,{scenario:'persona_conflict'})),b=await x.recorder.run(await input(x,{scenario:'memory_conflict'}));for(const r of [a,b]){assert.equal(r.status,'blocked');assert.equal(r.receipt,null);assert.ok(r.diagnostics.some(d=>d.code==='conflict'));}assert.equal((await x.recorder.state()).sessions[0].seq,0);const positive=await x.recorder.run(await input(x));assert.equal(positive.status,'recorded');evidence(x,{a,b,positive});
});
test('same operation retry and restart preserve receipt and sequence; changed same-key payload is rejected',async t=>{
 const x=await createOfflineExample(),b=await input(x),r=await x.recorder.run(b),again=await x.recorder.run(b);assert.equal(again.repeated,true);assert.equal(again.sequence,1);await assert.rejects(x.recorder.run({...b,message:'换了内容'}),/offline_operation_conflict/);await x.close();const y=await openOfflineExample(x.root);t.after(()=>y.close());const restarted=await y.recorder.run(b);assert.deepEqual(restarted.receipt,r.receipt);assert.equal((await y.recorder.state()).sessions[0].seq,1);evidence(y,{r,again,restarted});
});
test('independent sessions share confirmed identity but never inherit each other conversation; current input is never one turn late',async t=>{
 const x=await example(t),a=await x.recorder.run(await input(x,{message:'会话 A 私有测试句'})),s=x.recorder.create('会话 B'),b=await x.recorder.run(await input(x,{sessionId:s.id,expectedSequence:0,message:'会话 B 当前句',query:'照片'}));assert.ok(!JSON.stringify(b.receipt.wire).includes('会话 A 私有测试句'));assert.equal(b.receipt.wire.messages.at(-1).content,'会话 B 当前句');assert.equal(b.retrieval.query,'照片');assert.equal(a.companionId,b.companionId);
 const c=await x.recorder.run(await input(x,{sessionId:s.id,expectedSequence:1,message:'下一句',manualAssistant:'这是人工模拟回复',query:'不存在的词'}));assert.equal(c.conversation.at(-2).role,'assistant');assert.equal(c.conversation.at(-2).content,'这是人工模拟回复');assert.equal(c.parts.filter(p=>p.kind==='memory').length,0);evidence(x,{a,b,c});
});
test('restriction invalidates saved wire; a new turn omits restricted memories and still runs a legal positive',async t=>{
 const x=await example(t),a=await x.recorder.run(await input(x)),m=JSON.parse(a.parts.find(p=>p.kind==='memory').text.split('\n').slice(1).join('\n'));await x.tree.restrict(m.sourceIds[0]);await assert.rejects(x.recorder.inspect(a.id),/request_stale/);const b=await x.recorder.run(await input(x));assert.equal(b.status,'recorded');assert.equal(b.parts.filter(p=>p.kind==='memory').length,0);assert.ok(!JSON.stringify(b.parts).includes('周日'));evidence(x,{a,b});
});
test('corrected sources are not injected, and a restricted identity blocks all assembly',async t=>{
 const x=await example(t),m=await x.tree.requestMaterial('看海'),replacement=await x.tree.appendOriginal('改为周一去。');await x.tree.correct(m.memories[0].sourceIds[0],replacement.eventId);const a=await x.recorder.run(await input(x));assert.equal(a.status,'recorded');assert.equal(a.parts.filter(p=>p.kind==='memory').length,0);await x.tree.restrict(m.profile.sourceEventId);const b=await x.recorder.run(await input(x));assert.equal(b.status,'blocked');assert.equal(b.receipt,null);assert.equal(b.parts,undefined);evidence(x,{a,b});
});
test('publication changes invalidate an old request rather than mixing identity and memory generations',async t=>{
 const x=await example(t),a=await x.recorder.run(await input(x)),source=await x.tree.appendOriginal('测试新版本来源'),base=await x.tree.current(),d=await x.tree.draftEntry({path:'memories/new.md',title:'新版本',text:'新的看海准备',topic:'生活',sourceIds:[source.eventId]},base.snapshotId);await x.tree.publish((await x.tree.review(d.candidateId)).reviewId,base.generation);await assert.rejects(x.recorder.inspect(a.id),/request_stale/);const b=await x.recorder.run(await input(x));assert.equal(b.generation,a.generation+1);assert.equal(b.companionId,a.companionId);assert.ok(b.parts.some(p=>p.text.includes('新的看海准备')));evidence(x,{a,b});
});
test('adapter unregisters all hooks, rolls back failed mounts, preserves literal braces and prevents repeated callback duplication',()=>{
 const host=createOfflineHost(),p={id:'persona',slot:'section',order:1,text:'{{time}} <script>literal</script>'},off=mountDshFrame(host.ctx,[p]);p.text='later mutation';const w=host.assemble([{role:'user',content:'current'}]);assert.equal(w.messages[0].content,'{{time}} <script>literal</script>');assert.equal(w.messages.length,2);assert.throws(()=>mountDshFrame(host.ctx,[{...p,id:'new'},p]),/offline_hook_conflict/);assert.equal(host.size,1);off();off();assert.equal(host.size,0);
});
test('oversized memory is explicitly omitted; long input blocks, and older conversation omission is counted',async t=>{
 const x=await example(t),source=await x.tree.appendOriginal('长条目来源'),base=await x.tree.current(),d=await x.tree.draftEntry({path:'memories/long.md',title:'看海长条目',text:'长'.repeat(4001),topic:'生活',sourceIds:[source.eventId]},base.snapshotId);await x.tree.publish((await x.tree.review(d.candidateId)).reviewId,base.generation);const m=await x.tree.requestMaterial('看海');assert.equal(m.retrieval.omittedForBudget,1);
 const blocked=buildFrame(m,Array.from({length:12},()=>({role:'user',content:'字'.repeat(4000)})));assert.equal(blocked.wire,null);assert.ok(blocked.diagnostics.some(d=>d.code==='input_budget'));let r;for(let i=0;i<13;i++)r=await x.recorder.run(await input(x,{message:'第 '+i+' 句'}));assert.equal(r.historyOmitted,1);assert.equal(r.conversation.length,12);assert.equal(r.conversation.at(-1).content,'第 12 句');evidence(x,{omittedMemory:m.retrieval,r});
});
test('HTTP offline route requires token, explicit sandbox selection, preserves own store and restores sandbox on restart',async t=>{
 const root=mkdtempSync(join(RUNS,'offline-http-'));let app=await startWorkbench({root});t.after(()=>app.close());const html=await(await fetch(app.origin+'/offline')).text();assert.match(html,/<button\b[^>]*\bid="useExample"[^>]*>使用示例记忆<\/button>/);let token=html.match(/const token='([a-f0-9]+)'/)[1];const trace=[];
 async function call(route,body={},status=200){const r=await fetch(app.origin+'/api/offline/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify(body)}),data=await r.json();assert.equal(r.status,status,JSON.stringify(data));trace.push({route,body,status,data});return data;}
 assert.equal((await fetch(app.origin+'/api/offline/state',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);assert.equal((await call('state')).profile.status,'empty');await call('state',{workspace:'C:/'},400);const state=await call('state',{workspace:'example'}),s=state.sessions[0],r=await call('run',{workspace:'example',sessionId:s.id,operationId:randomUUID(),expectedSequence:0,message:'看海',query:'看海'});assert.equal(r.status,'recorded');assert.equal((await call('state')).profile.status,'empty');await app.close();app=await startWorkbench({root});token=(await(await fetch(app.origin+'/offline')).text()).match(/const token='([a-f0-9]+)'/)[1];const restored=await call('inspect',{workspace:'example',id:r.id});assert.equal(restored.receipt.wireSha256,r.receipt.wireSha256);evidence({root},trace);
});
