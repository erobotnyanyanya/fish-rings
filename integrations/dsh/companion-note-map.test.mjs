import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import {noteOrganization} from '../../claude-code/product/memory-tree/note-organization.mjs';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createUserMessage,LlmAdapter} from '@deepseek-ai/dsh-llm';
import {startWorkbench} from '../../claude-code/product/memory-tree/server.mjs';
import {RUNS} from '../../claude-code/product/memory-tree/index.mjs';
import {qqNoteOwnerScope} from '../../claude-code/product/memory-tree/qq-notes.mjs';
import {testHost} from './test-host.mjs';
import {installQqOwnerRecall} from './qq-owner-recall.mjs';
import {attachOrdinary} from './ordinary.mjs';

async function until(fn){
 for(let i=0;i<150;i++){const value=await fn();if(value)return value;await new Promise(r=>setTimeout(r,100));}
 assert.fail('等待已完成的整理回执超时');
}
async function ordinaryMessage(agent,text){
 agent.send(createUserMessage({content:[{type:'text',text}],source:{kind:'user'}}),'next-turn',true);
 await agent.whenIdle();
}
test('私人条目、两端理由、整理草稿和实际 DSH 工具回执可重开，群聊看不到',async t=>{
 await mkdir(RUNS,{recursive:true});
 const home=await mkdtemp(join(RUNS,'note-map-')),bridge=join(home,'bridge');
 await mkdir(join(bridge,'state'),{recursive:true});
 await writeFile(join(bridge,'state','sessions.json'),JSON.stringify({sessions:{'private:12345':'owner','group:67890':'other'}}));
 const calls=[],route={provider:'test',model:'script'};
 const linkFactory=()=>({state:()=>({route}),callBackground:async request=>{calls.push(request);throw Error('unexpected_background');}});
 const options={dataHome:home,root:join(home,'owner'),listen:false,noteOwnerScope:qqNoteOwnerScope('12345'),linkFactory};
 let app=await startWorkbench(options);
 const ctx=await testHost(),signal=new AbortController().signal;
 const owner=await ctx.agentLoop.create('owner',{provider:'script',model:'local'});
 const adapter=installQqOwnerRecall(ctx,{bridgeHome:bridge,ownerQQ:'12345'},()=>app);
 t.after(async()=>{await adapter.dispose();await ctx.fiber.dispose();await app.close();});await adapter.sync();
 const api=(path,b={})=>app.invoke('/api/'+path,{workspace:'own',...b});
 async function tool(action,args={},who=owner){
  const set=await ctx.tools.resolve({agent:who,signal,modelSelection:{provider:'script',model:'local'}});
  try{const entry=ctx.tools.executable('fish_rings_qq_companion',who,set);if(!entry)throw Error('not admitted');
   return JSON.parse(await entry.execute({action,...args},{agent:who,signal,callId:crypto.randomUUID()}));}
  finally{set.dispose();}
 }
 assert.equal((await api('library/work-state')).economyMode,false);
 await api('library/work-budget',{limit:100});
 await api('library/work-budget',{economyMode:true});
 await api('manage/settings',{autoOrganize:false});
 await api('journal/settings',{channel:'owner',enabled:true});
 const today=Date.now()-5000,day=86400000;
 for(const [i,line] of ['周日计划去「蓝玻璃钟展」看修复。','昨天约的「蓝玻璃钟展」改到周一了。','你说的“周一再去看钟”是什么意思？'].entries()){
  await app.recordQqOwnerTurn('owner',{turnKey:'synthetic-'+i,observedAt:today-(2-i)*day,
   dialogue:[{role:'user',text:line},{role:'assistant',text:i===1?'周一再去看钟':'好，记下了。'}]},async()=>true);
 }
 const early=await tool('status');
 assert.match(early.手记.排队说明,/不挡住/);
 assert.equal(early.聊天整理.记下,3);
 assert.equal(early.全库整理.状态,'暂无方案');
 assert.equal(early.聊天整理.模式,'手动');
 assert.equal(early.聊天整理.状态,'待手动整理');
 assert.match(early.聊天整理.说明,/确认后写入/);
 assert.equal(early.手记.排队,3);
 assert.equal(early.手记.最早.length,3);
 const queued=await tool('queue');
 assert.equal(queued.排队,3);
 assert.equal(queued.最早.length,3);
 assert.match(queued.说明,/不会调用模型/);
 assert.equal(calls.length,0);
 const jobs=(await api('evaluation/state',{channel:'owner'})).jobs;
 assert.equal(jobs.length,3);
 const records=await Promise.all(jobs.map(j=>app.waitOrdinaryEvaluation('own',j.id)));
 assert.ok(records.every(j=>j.assessmentSkipped&&j.status==='no_change'&&j.attempts.length===0));
 assert.equal(calls.length,0);
 const [a,b,c]=await Promise.all(['钟展改期还想去','我想接着问钟的声音','我喜欢钟面的颜色'].map(body=>tool('note-write',{body})));
 const missed=await tool('notes',{query:'钟展 改期'});
 assert.deepEqual(missed.条目,[]);assert.match(missed.提示,/只带 id/);
 const found=await tool('notes',{id:a.id});
 assert.equal(found.条目[0].id,a.id);assert.equal(found.提示,undefined);assert.match(found.范围,/note-map/);
 for(const [i,n] of [a,b,c].entries())await tool('note-select',{id:n.id,group:'我想接着了解',reason:'想留下这次观察'+i,
  sourceIds:i<2?[records.find(row=>row.turnKey==='synthetic-'+i).sourceId]:[]});
 await tool('note-link',{id:a.id,otherId:c.id,reason:'我觉得颜色会让我重新留意钟展'});
 await tool('note-link',{id:c.id,otherId:a.id,reason:'我觉得颜色会让我重新留意钟展'});
 await assert.rejects(tool('note-select',{id:c.id,reason:'x',group:'y',sourceIds:['foreign']}),/source_unavailable/);
 const turnSource=records.find(row=>row.turnKey==='synthetic-0').sourceId;
 const placed=await tool('note-select',{id:turnSource,group:'钟展原话',reason:'这句是这次聊天里的原话，我想按这件事排。'});
 assert.equal(placed.id,turnSource);
 assert.ok((await tool('note-map')).items.some(item=>item.id===turnSource&&item.text.includes('蓝玻璃钟展')));
 const explicit=await tool('notes',{query:'钟面'});
 assert.ok(explicit.条目.some(row=>row.id===c.id));
 // Drain the same queue the periodic journal worker consumes.
 await api('journal/retry',{channel:'owner'});
 const journal=await tool('diary');await tool('self');
 assert.equal(calls.length,0);
 assert.ok(journal.写作依据.sourceId);
 const page=await tool('diary-write',{id:journal.写作依据.id,quote:journal.写作依据.原话[0].文本,body:'我想留住这次围绕钟声的追问。',wish:'愿意分享',feeling:'日常'});
 assert.ok(page.id);
 assert.equal((await tool('diary',{id:page.id})).正文,'我想留住这次围绕钟声的追问。');
 assert.equal(calls.length,0);
 t.diagnostic('合成私聊 '+records.length+' 轮，评估尝试 '+records.reduce((n,j)=>n+j.attempts.length,0)+' 次，含日记队列的后台模型调用 '+calls.length+' 次。');
 const group=await ctx.agentLoop.create('other',route);await assert.rejects(tool('doctor',{},group),/not admitted/);
 const map=await api('manage/companion-note-map');assert.equal(map.items.length,4);assert.ok(map.items.some(item=>item.id===turnSource));assert.equal(map.links.length,1);
 assert.equal(map.items.find(i=>i.id===a.id).joined,false);
 const steps=[];
 class Script extends LlmAdapter{
  async *stream(options){
   if(!steps.length){
    assert.ok(options.tools.some(x=>x.name==='fish_rings_qq_companion'));
    const id=crypto.randomUUID(),name='fish_rings_qq_companion',args=JSON.stringify({action:'doctor'});
    steps.push(name);yield {type:'block-start',index:0,blockType:'tool-call'};
    yield {type:'tool-call-delta',index:0,id,name,argumentsDelta:args};
    yield {type:'block-end',index:0,block:{type:'tool-call',id,name,arguments:args}};yield {type:'finish',reason:'tool-calls'};
   }else{
    const wire=JSON.stringify(options.messages);
    assert.match(wire,/checked/);steps.push('receipt');const text='整理草稿已保存。';
    yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text};
    yield {type:'block-end',index:0,block:{type:'text',text}};yield {type:'finish',reason:'stop'};
   }
  }
 }
 ctx.llm.registerAdapter(['script'],new Script());
 await ordinaryMessage(owner,'把我挑的几条重新整理一下。');
 assert.deepEqual(steps,['fish_rings_qq_companion','receipt']);
 const organized=await api('manage/companion-note-map');
 assert.equal(organized.lastRun.trigger,'manual');assert.equal(organized.lastRun.check.integrity,'ok');assert.ok(Array.isArray(organized.lastRun.check.issues));assert.ok(organized.lastRun.jobs.length);
 const jobIds=new Set(organized.lastRun.jobs.map(job=>job.id));
 assert.ok(organized.可选择原话?.some(row=>row.id===turnSource&&row.摘录.includes('蓝玻璃钟展')));
 assert.ok(organized.可选择原话.every(row=>!jobIds.has(row.id)));
 assert.match(organized.用法,/草稿任务编号/);
 const draft=await api('manage/inspect',{id:organized.lastRun.jobs.find(j=>j.group==='我想接着了解').id});
 assert.ok(draft.organization.choices.some(n=>n.reason==='想留下这次观察0'));
 for(const kind of ['progress','follow-up']){
  const edge=organized.links.find(e=>e.kind===kind);assert.ok(edge,kind);assert.ok(edge.evidence.every(e=>e.sourceId&&e.speaker&&e.at&&e.quote));
 }
 assert.ok(organized.related.some(e=>e.kind==='similar'));assert.ok(!organized.links.some(e=>e.kind==='similar'));
 assert.equal((await api('state')).current,null);
 assert.deepEqual((await api('manage/companion-note-map',{workspace:'example'})).items,[]);
 await app.close();app=await startWorkbench(options);await adapter.sync();
 const reopened=await api('manage/companion-note-map');
 assert.equal((await tool('diary',{id:page.id})).正文,'我想留住这次围绕钟声的追问。');
 assert.deepEqual(reopened.links,organized.links);assert.equal(reopened.history.length,1);
 const checked=await tool('doctor');
 assert.equal(checked.published,false);
 assert.ok(Array.isArray(checked.检查));
 assert.ok(checked.可选择原话?.some(row=>row.id===turnSource&&row.摘录.includes('蓝玻璃钟展')));
 assert.match(checked.用法,/note-select/);
 const draftJob=checked.drafts.find(row=>row.sourceIds.includes(turnSource));
 const redirected=await tool('note-select',{id:draftJob.id,group:'不会写入',reason:'这是任务编号'});
 assert.equal(redirected.status,'needs_original');
 assert.equal(redirected.published,false);
 assert.ok(redirected.可选择原话.some(row=>row.id===turnSource));
 assert.equal((await api('manage/companion-note-map')).items.find(item=>item.id===draftJob.id),undefined);
 assert.equal((await api('library/work-state')).economyMode,true);
 const pendingMove=await tool('note-select',{id:a.id,group:'另一份分类',reason:'我改了主意'});
 assert.equal(pendingMove.改组,false);assert.equal(pendingMove.已在,'我想接着了解');
 await tool('note-select',{id:a.id,group:'另一份分类',reason:'从我想接着了解移出，已经看完了。'});
 const historical=await api('manage/companion-note-map',{runId:organized.lastRun.id});
 assert.equal(historical.items.find(i=>i.id===a.id).group,'我想接着了解');
 const savedRun=await tool('note-map',{runId:organized.lastRun.id});
 assert.equal(savedRun.lastRun.id,historical.lastRun.id);
 assert.deepEqual(savedRun.items,historical.items);assert.match(savedRun.联系说明,/端点/);
 await assert.rejects(tool('note-map',{runId:organized.lastRun.id},group),/not admitted/);
 assert.equal((await api('manage/companion-note-map')).items.find(i=>i.id===a.id).group,'另一份分类');
 await api('correct',{originalId:a.id,text:'新的猜想',operationId:crypto.randomUUID()});
 const after=await api('manage/companion-note-map');
 await assert.rejects(tool('note-why',{id:a.id,otherId:c.id}),/source_unavailable/);
 await assert.rejects(tool('note-split',{id:a.id,otherId:c.id}),/source_unavailable/);
 assert.ok(!after.items.some(n=>n.id===a.id));assert.ok(!after.links.some(e=>[e.from,e.to].includes(a.id)));

 // Interrupt after the step boundary has been persisted. Re-open while the
 // bridge is still pointing elsewhere, then resume only in the verified room.
 await api('manage/settings',{autoOrganize:true,dreamSteps:1});
 const auto=await tool('status');
 assert.equal(auto.聊天整理.模式,'自动');
 assert.match(auto.聊天整理.说明,/自动写入，无需手动确认/);
 assert.match(auto.可用操作.find(s=>s.startsWith('organize-preview ')),/自动整理开启时只看聊天进度/);
 assert.equal((await tool('organize-preview')).writes,false);
 const scope=qqNoteOwnerScope('12345'),mapping=join(bridge,'state','sessions.json');
 const restore=()=>writeFile(mapping,JSON.stringify({sessions:{'private:12345':'owner','group:67890':'other'}}));
 const checkRoom=async()=>{if(await adapter.sync()!=='owner')throw Error('qq_recall_audience_denied');};
 const event=(seq,type,data,guard=checkRoom)=>app.organizationEvent('owner',{seq,type,data},guard,scope);
 let checks=0;
 await event(10001,'step/end',{turn:77});
 const end={reason:{kind:'completed'}};
 await assert.rejects(event(10002,'turn/end',end,async()=>{
  if(++checks===2)await writeFile(mapping,JSON.stringify({sessions:{'group:67890':'owner'}}));
  await checkRoom();
 }),/qq_recall_audience_denied/);
 await app.close();app=await startWorkbench(options);await adapter.sync();
 await assert.rejects(tool('note-map'),/not admitted/);
 await assert.rejects(event(10003,'turn/end',end),/qq_recall_audience_denied/);
 await restore();await checkRoom();
 assert.equal((await api('manage/companion-note-map')).history.length,after.history.length);
 await event(10004,'turn/end',end);await event(10004,'turn/end',end);
 const recovered=await api('manage/companion-note-map');
 assert.equal(recovered.history.length,after.history.length+1);assert.equal(recovered.lastRun.steps,1);
 assert.ok(recovered.lastRun.jobs.length);assert.equal(recovered.lastRun.trigger,'steps');
});

test('绑定的普通 DSH 会话按已完成问答自动整理，重开保留草稿',async t=>{
 const dataHome=await mkdtemp(join(RUNS,'ordinary-note-')),options={dataHome,root:join(dataHome,'owner'),listen:false};
 const ctx=await testHost();let app=await startWorkbench(options),ordinary=await attachOrdinary(ctx,app,{dataHome});app.setOrdinary(ordinary);
 t.after(async()=>{await ordinary.close();await app.close();await ctx.fiber.dispose();});
 const api=(path,b={})=>app.invoke('/api/'+path,{workspace:'own',...b});
 const {sessionId}=await ordinary.start({workspace:'own'}),agent=ctx.agents.get(sessionId);
 const defaults=(await api('manage/state')).settings;
 assert.equal(defaults.autoOrganize,true);assert.equal(defaults.dreamSteps,10);
 await api('manage/settings',{dreamSteps:2});
 await ordinaryMessage(agent,'我刚拿到一个蓝玻璃钟。');
 assert.equal((await api('manage/companion-note-map',{sessionId})).lastRun,null);
 await ordinaryMessage(agent,'我想先了解钟的修复。');
 const result=await until(async()=>{const r=await api('manage/companion-note-map',{sessionId});return r.lastRun&&r;});
 assert.equal(result.lastRun.origin,'dream');assert.equal(result.lastRun.trigger,'steps');assert.equal(result.lastRun.steps,2);assert.equal(result.lastRun.check,null);
 assert.ok(result.lastRun.jobs.length);assert.ok(result.items.some(i=>i.text.includes('修复')));
 await api('manage/settings',{dreamSteps:1});
 await ordinaryMessage(agent,'你说的「先了解钟的修复」是什么意思？');
 const next=await until(async()=>{const r=await api('manage/companion-note-map',{sessionId});return r.history.length===2&&r;});
 const follow=next.links.find(edge=>edge.kind==='follow-up');assert.ok(follow);
 assert.equal(follow.evidence.length,2);assert.equal(next.lastRun.jobs.flatMap(j=>j.sourceIds).length,1);
 await ordinary.close();await app.close();app=await startWorkbench(options);ordinary=await attachOrdinary(ctx,app,{dataHome});app.setOrdinary(ordinary);
 const reopen=await api('manage/companion-note-map',{sessionId});assert.equal(reopen.history.length,2);assert.equal(reopen.lastRun.id,next.lastRun.id);

});

test('压缩、步数和手动来源可复查，整理失败保留进度，空快照只消费一次',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE companion_evaluations(data TEXT)');
 let fail=false,cfg={autoOrganize:true,dreamSteps:3,dreamOnCompaction:true};
 const tree={head:()=>1,current:()=>null};
 const maintenance={settings:()=>cfg,doctor:()=>({id:'check',integrity:'ok'})};
 const map={act:()=>{if(fail)throw Error('synthetic_read_failure');return {items:[],links:[]};}};
 const ctx={scope:'owner',channel:'test-channel',guard:()=>{},canCite:()=>false};
 let service=noteOrganization(db,tree,maintenance,map);
 const send=(seq,type,data)=>service.observe(ctx,{seq,type,data});
 const history=async()=>(await service.view(ctx)).history;
 await send(1,'compaction/end',{turn:null,error:'aborted'});assert.deepEqual(await history(),[]);
 fail=true;await assert.rejects(send(2,'compaction/end',{turn:null}),/synthetic_read_failure/);
 assert.equal(db.prepare('SELECT ready FROM note_steps').get().ready,1);
 assert.equal(db.prepare('SELECT count(*) AS n FROM note_organization_history').get().n,0);
 fail=false;service=noteOrganization(db,tree,maintenance,map);
 await send(2,'compaction/end',{turn:null});await send(2,'compaction/end',{turn:null});
 assert.deepEqual((await history()).map(r=>r.trigger),['compaction']);
 assert.equal((await service.view(ctx)).lastRun.jobs.length,0);
 cfg={...cfg,dreamOnCompaction:false};
 await send(3,'compaction/end',{turn:null});assert.equal((await history()).length,1);
 for(let i=4;i<=6;i++)await send(i,'step/end',{turn:1});
 await send(7,'turn/end',{reason:{kind:'completed'}});
 assert.deepEqual((await history()).map(r=>r.trigger),['compaction']);
 assert.equal(db.prepare('SELECT steps FROM note_steps').get().steps,1);
 await send(7,'turn/end',{reason:{kind:'completed'}});
 await send(8,'turn/end',{reason:{kind:'cancelled'}});
 assert.equal(db.prepare('SELECT steps FROM note_steps').get().steps,1);
 await send(9,'turn/end',{reason:{kind:'completed'}});
 assert.equal((await history()).length,1);
 await send(10,'turn/end',{reason:{kind:'completed'}});
 assert.deepEqual((await history()).map(r=>r.trigger),['steps','compaction']);
 assert.equal(db.prepare('SELECT steps FROM note_steps').get().steps,0);
 cfg={...cfg,autoOrganize:false};await send(11,'compaction/end',{turn:null});
 assert.equal((await history()).length,2);
 const manual=await service.run(ctx,'doctor');assert.equal(manual.lastRun.trigger,'manual');
});

test('稍后才归档的早一轮原话在下一次成功快照补入',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE companion_evaluations(data TEXT)');
 const row=id=>JSON.stringify({channel:'private',sourceId:id});
 const save=db.prepare('INSERT INTO companion_evaluations VALUES(?)');
 save.run(row(null));save.run(row('recorded-first'));
 const batches=[];
 const maintenance={settings:()=>({autoOrganize:true,dreamOnCompaction:true}),prepare:({sourceIds})=>{
  batches.push(sourceIds);return {id:'test-job-'+batches.length};
 }};
 const map={act:()=>({items:[],links:[]}),evidence:(_scope,_channel,id)=>[{sourceId:id,quote:id,speaker:null,at:null}]};
 const service=noteOrganization(db,{head:()=>1,current:()=>null},maintenance,map);
 const ctx={scope:'owner',channel:'private',guard:()=>{},canCite:()=>true};
 const compact=seq=>service.observe(ctx,{seq,type:'compaction/end',data:{turn:null}});
 await compact(1);
 db.prepare('UPDATE companion_evaluations SET data=? WHERE rowid=1').run(row('arrived-later'));
 await compact(2);await compact(3);
 assert.deepEqual(batches,[['recorded-first'],['arrived-later']]);
 assert.equal((await service.view(ctx)).lastRun.jobs.length,0);
});
