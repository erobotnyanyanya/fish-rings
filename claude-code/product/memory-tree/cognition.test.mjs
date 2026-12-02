import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createOfflineExample,openOfflineExample} from './offline-example.mjs';
import {createCognition} from './cognition.mjs';
import {demoModel,parseModel} from './cognition-model.mjs';
import {recallQueries} from './cognition-model.mjs';

test('a concrete clue repeated across compound searches is tried before weaker matches',()=>{
 const queries=recallQueries(['泡面 改口','吃什么 泡面','旧记忆 吃饭'],'之前吃泡面，后来改口吃什么？');
 assert.equal(queries[0],'泡面');assert.ok(queries.includes('泡面 改口'));
 assert.deepEqual(recallQueries(['New York'],'It happened in New York.'),['New York','New','York']);
});

// Unit boundary fixture, deliberately distinct from the real DSH host test below.
const assembled=async(_,{parts,conversation})=>({wire:{messages:[{role:'system',content:parts.map(p=>({type:'text',text:p.text}))},...conversation.map(m=>({...m,content:[{type:'text',text:m.content}]}))]},parts,messages:parts.map(p=>({category:'identity',text:p.text})),checks:{toolsEmpty:true,systemMatches:true,memoryMatches:true,conversationMatches:true,freshHostSession:true}});
async function fixture(t,options={}){const x=await createOfflineExample();x.flow=createCognition(x.tree,x.db,{assemble:assembled,...options});x.session=x.flow.create();t.after(async()=>{await x.flow.close();await x.close();});return x;}
const begin=(x,input='今天去看海，心情很好。',extra={})=>x.flow.start({sessionId:x.session.id,expectedSeq:x.flow.state().sessions.find(s=>s.id===x.session.id).seq,input,mode:'demo',operationId:randomUUID(),...extra});
const proof=(x,name,data)=>writeFileSync(join(x.root,'cognition-'+name+'.json'),JSON.stringify(data,null,2));

test('actual DSH assembly → two labelled local calls → relevant original → preview → explicit idempotent publication',async t=>{
 const x=await fixture(t,{assemble:undefined}),before=await x.tree.current(),j=await begin(x),done=await x.flow.wait(j.id);
 assert.equal(done.status,'completed',done.error);assert.equal(done.attempts.length,2);assert.ok(done.inputs.every(i=>i.checks.freshHostSession));
 assert.ok(done.memories.some(m=>m.originals.some(o=>o.text.includes('周日'))));assert.deepEqual(await x.tree.current(),before);
 await assert.rejects(x.flow.publish({id:j.id,confirm:true}),/confirmation/);
 const p=await x.flow.preview({id:j.id});assert.ok(p.sources.some(o=>o.text==='今天去看海，心情很好。'));assert.deepEqual(await x.tree.current(),before);
 const a=await x.flow.publish({id:j.id,previewHash:p.hash,confirm:true}),b=await x.flow.publish({id:j.id,previewHash:p.hash,confirm:true});assert.deepEqual(a.publication,b.publication);assert.equal(b.repeated,true);
 const view=await x.tree.beginView();try{const n=await x.tree.read(view.viewId,p.node.path);assert.equal(n.provenance.kind,'model_candidate');assert.ok(n.body.includes('用户本轮表达'));}finally{await x.tree.release(view.viewId);}
 proof(x,'actual-host',{done,p,a,b});
});
test('known evidence and absent evidence are paired; a question creates no permanent preference',async t=>{
 const x=await fixture(t),a=await begin(x,'还记得我们周日去哪吗？'),yes=await x.flow.wait(a.id);assert.equal(yes.status,'completed');assert.ok(yes.result.reply.includes('周日'));assert.equal(yes.result.candidate,null);
 const b=await begin(x,'我的小学老师是谁？'),no=await x.flow.wait(b.id);assert.equal(no.status,'completed');assert.equal(no.memories.length,0);assert.match(no.result.reply,/没有找到/);assert.equal(no.result.candidate,null);proof(x,'paired',{yes,no});
});
test('同一句含糊的话可以直接接话、翻原文或澄清，回答沿用模型的选择',async t=>{
 const input='昨天我提早回去了，这件事很重要。';
 const choices=[
  {queries:[],reply:'好，你接着说。'},
  {queries:['看海'],reply:'我找到了那天的记录。'},
  {queries:[],reply:'你希望我听你说，还是一起拿个主意？'},
 ];
 let choice=choices[0];
 const x=await fixture(t,{model:async({stage,memories})=>{
  if(stage==='respond')assert.equal(memories.length>0,choice.queries.length>0);
  const out=stage==='understand'?{summary:'听对方继续说明',intent:'sharing',queries:choice.queries,uncertainties:[]}:
   {reply:choice.reply,basisRefs:memories.map(m=>m.ref),uncertainties:[],candidate:null};
  return {ok:true,simulated:true,text:JSON.stringify(out)};
 }});
 const before=await x.tree.current();
 for(choice of choices){
  x.session=x.flow.create();
  const done=await x.flow.wait((await begin(x,input)).id);
  assert.equal(done.status,'completed');assert.equal(done.result.reply,choice.reply);assert.equal(done.result.candidate,null);
  assert.equal(done.attempts.length,2);assert.deepEqual(done.retrieval.queries.map(q=>q.query),choice.queries);
 }
 assert.deepEqual(await x.tree.current(),before);
});

test('control during a model call hides old response and inputs; next legal call still completes',async t=>{
 let release,entered;const gate=new Promise(r=>entered=r),model=async(a,s)=>{if(a.stage==='respond'){entered();await new Promise(r=>release=r);}return demoModel(a,s);};
 const x=await fixture(t,{model}),j=await begin(x);await gate;const m=await x.tree.requestMaterial('看海');await x.tree.restrict(m.memories[0].sourceIds[0]);release();const old=await x.flow.wait(j.id);assert.equal(old.status,'failed');assert.equal(old.contentUnavailable,true);assert.ok(!JSON.stringify(old).includes('周日'));await assert.rejects(x.flow.retry(j.id),/request_stale/);
 await x.flow.close();x.flow=createCognition(x.tree,x.db,{assemble:assembled});const good=await begin(x,'现在想聊一件新事。');assert.equal((await x.flow.wait(good.id)).status,'completed');proof(x,'restriction',{old,good});
});
test('operation id deduplicates spending; invalid JSON preserves usage; explicit retry reuses validated understanding',async t=>{
 let calls=0,bad=true;const model=async(a,s)=>{calls++;if(a.stage==='respond'&&bad)return {ok:true,text:'not json',usage:{inputTokens:21,outputTokens:3},dispatched:true};return demoModel(a,s);};
 const x=await fixture(t,{model}),op=randomUUID(),j=await begin(x,'今天看海。',{operationId:op}),same=await begin(x,'今天看海。',{operationId:op});assert.equal(j.id,same.id);const fail=await x.flow.wait(j.id);assert.equal(fail.status,'failed');assert.equal(calls,2);assert.deepEqual(fail.attempts[1].usage,{inputTokens:21,outputTokens:3});
 bad=false;await x.flow.retry(j.id);const done=await x.flow.wait(j.id);assert.equal(done.status,'completed');assert.equal(calls,3);assert.equal(done.attempts.length,3);await assert.rejects(begin(x,'换了内容',{operationId:op}),/operation_conflict/);proof(x,'retry',{fail,done});
});
test('unknown dispatch is retained across restart; received result resumes without charging again',async t=>{
 const x=await fixture(t),j=await begin(x),done=await x.flow.wait(j.id),a=JSON.parse(x.db.prepare("SELECT data FROM cognition_attempts WHERE json_extract(data,'$.stage')='respond'").get().data);
 a.status='received';x.db.prepare('UPDATE cognition_attempts SET data=? WHERE id=?').run(JSON.stringify(a),a.id);
 const raw=JSON.parse(x.db.prepare('SELECT data FROM cognition_jobs WHERE id=?').get(j.id).data);raw.status='respond';delete raw.result;x.db.prepare('UPDATE cognition_jobs SET data=? WHERE id=?').run(JSON.stringify(raw),raw.id);
 await x.flow.close();await x.close();Object.assign(x,await openOfflineExample(x.root));let count=0;x.flow=createCognition(x.tree,x.db,{assemble:assembled,model:()=>{count++;throw Error('must_not_dispatch');}});assert.equal((await x.flow.inspect(j.id)).status,'interrupted');await x.flow.retry(j.id);const resumed=await x.flow.wait(j.id);assert.equal(resumed.status,'completed');assert.equal(count,0);assert.equal(resumed.attempts.length,2);
 a.status='dispatched';x.db.prepare('UPDATE cognition_attempts SET data=? WHERE id=?').run(JSON.stringify(a),a.id);raw.status='respond';x.db.prepare('UPDATE cognition_jobs SET data=? WHERE id=?').run(JSON.stringify(raw),raw.id);
 await x.flow.close();x.flow=createCognition(x.tree,x.db,{assemble:assembled});const unknown=await x.flow.inspect(j.id);assert.equal(unknown.attempts.at(-1).status,'unknown');assert.equal(unknown.status,'interrupted');proof(x,'recovery',{done,resumed,unknown});
});
test('invalid source references never become publishable; a corrected source also drops old conversation context',async t=>{
 const base={reply:'回答',basisRefs:[],uncertainties:[],candidate:{title:'错引',topic:'测试',text:'不存在的来源',kind:'inference',sourceRefs:['U0','M99']}};assert.throws(()=>parseModel(JSON.stringify(base),'respond',['U0']),/unknown_source/);
 const x=await fixture(t),j=await begin(x),old=await x.flow.wait(j.id),replacement=await x.tree.appendOriginal('更正：只是想去，尚未成行。');await x.tree.correct(old.sourceId,replacement.eventId);
 await assert.rejects(x.flow.preview({id:j.id}),/request_stale/);const n=await begin(x,'今天想聊一件新事。'),current=await x.flow.wait(n.id);assert.equal(current.status,'completed');assert.equal(current.history.length,0);proof(x,'corrected',{oldId:j.id,current});
});
test('cancellation stops stage two and preserves unknown dispatch',async t=>{
 let enter,release;const entered=new Promise(r=>enter=r);const x=await fixture(t,{model:async(a,signal)=>{enter();await new Promise(r=>release=r);signal.throwIfAborted();return demoModel(a,signal);}});
 const j=await begin(x);await entered;x.flow.cancel(j.id);release();const stopped=await x.flow.wait(j.id);assert.equal(stopped.status,'cancelled');assert.equal(stopped.attempts.length,1);assert.equal(stopped.attempts[0].status,'unknown');proof(x,'cancel',stopped);
});
test('failed stage has a hard three-attempt limit, with no fourth dispatch',async t=>{
 let calls=0;const x=await fixture(t,{model:async()=>{calls++;return {ok:true,text:'invalid',usage:null};}}),j=await begin(x);await x.flow.wait(j.id);
 for(let i=0;i<3;i++){await x.flow.retry(j.id);await x.flow.wait(j.id);}const r=await x.flow.inspect(j.id);assert.equal(calls,3);assert.equal(r.attempts.length,3);assert.equal(r.error,'cognition_retry_limit');proof(x,'retry-limit',r);
});
