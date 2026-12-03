import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import {testHost} from '../integrations/dsh/test-host.mjs';
import {activate} from '../integrations/dsh-plugin/index.mjs';
import {createAssistantMessage,createUserMessage} from '../integrations/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js';
import {Session} from '../integrations/dsh/node_modules/@deepseek-ai/dsh-session/lib/index.js';
import * as persistence from '../integrations/dsh/node_modules/@deepseek-ai/dsh-session-persistence-jsonl/lib/index.js';
import {generatePublicReply} from '../integrations/dsh/ordinary-reply.mjs';
import {checkCall} from './month-choice-replay.mjs';

const question='上次你本来想去哪家，后来为什么改了？';
const hints={books:'书页里夹了张小纸条那回',ferry:'晚上想听船鸣笛那回'};
const baseline='e1db921e5e4ec4bc2baaca5f80524e7def79f4db1f1dccd79dadd7530a763231';
const json=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const save=(dir,file,obj)=>writeFileSync(join(dir,file),JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
const copy=(from,to)=>cpSync(from,to,{recursive:true,errorOnExist:true,force:false});
const plain=m=>({role:m.role,content:m.content.map(({type,text})=>({type,text}))});
const msg=(role,text)=>({role,content:[{type:'text',text}]});

export async function record(dir,id,words,prior,checkpoint,continued){
 const opening=continued?.initialIdentity!==undefined;
 if(opening)assert.ok(!prior&&!checkpoint&&!continued.lastRecord);
 const base=continued?continued.lastRecord:json(prior,'vague-record.json');
 const home=join(dir,'local-only'),identity=continued?.initialIdentity??base.wire.messages.find(m=>m.role==='system').content[0].text;
 const ctx=await testHost(identity);
 mock.timers.enable({apis:['Date'],now:continued?.at??(continued?Date.parse(base.recordedAt)+60000:Date.UTC(2026,11,28,21,checkpoint?1:0))});
 const timer=setInterval(()=>mock.timers.tick(50),50);
 let plugin;
 try{
  if(checkpoint){
   await ctx.plugin(persistence,{root:join(dir,'session-log'),compression:'none',listConcurrency:1});
   const handle=await ctx.sessionPersistence.create(checkpoint.header);
   try{await handle.append(checkpoint.events);}finally{await handle.close();}
  }
  plugin=await activate(ctx,{dataHome:home});const o=plugin.ordinary;
  const {sessionId}=checkpoint?await o.open({sessionId:checkpoint.header.id}):await o.start({workspace:'own'});
  const agent=ctx.agents.get(sessionId);
  if(checkpoint)assert.deepEqual(agent.session.snapshotEvents().slice(0,checkpoint.events.length),checkpoint.events);
  agent.send(createUserMessage({source:{kind:'user'},content:msg('user',words).content}),'next-turn',true);
  await agent.whenIdle();
  const r=o.inspect({id:o.state().recent[0].id});
  assert.equal(r.sessionId,sessionId);assert.equal(r.workspace,'own');assert.equal(r.status,'recorded');assert.equal(r.generated,false);
  assert.equal(r.wireSha256,sha(JSON.stringify(r.wire)));if(!opening)assert.equal(r.snapshotId,continued?.snapshotId??base.snapshotId);
  const wire=r.wire.messages,surface=wire.filter(m=>m.source.kind==='fish-rings-memory');
  assert.equal(surface.length,1);assert.equal(surface[0].source.receiptId,r.id);
  const visible=wire.filter(m=>m.role==='assistant'||m.source.kind==='user').map(plain);
  const previous=continued?(continued.history??[]).map(plain):checkpoint?[msg('user',question),msg('assistant',checkpoint.reply)]:[];
  const expected=[...previous,msg('user',continued||checkpoint?words:question)];
  assert.deepEqual(visible,expected);
  if(opening)assert.equal(r.turn,1);
  else if(continued){
   assert.deepEqual(wire.filter(m=>m.role==='assistant'||m.source.kind==='user').slice(0,-1),continued.history);
   assert.equal(r.turn,base.turn+1);
  }
  const messages=wire.filter(m=>m.role==='system'||m===surface[0]||m.role==='assistant'||m.source.kind==='user').map(plain);
  if(!continued)assert.deepEqual(r.memories.map(m=>m.path).sort(),['choices/outing-0.md','choices/outing-1.md']);
  const memories=r.memories.map(({ref,text,title,sourceIds,reading,quoteSpeaker})=>({ref,text,title,sourceIds,reading,...(quoteSpeaker?{quoteSpeaker}:{})}));
  const jobs=await o.waitEvaluations({sessionId}),job=jobs.find(j=>j.turnKey.endsWith(':'+r.id));assert.ok(job?.sourceId);
  save(dir,'record.json',{sessionId,receipt:r.id,sourceId:job.sourceId,wire:r.wire,wireSha256:r.wireSha256,memories:r.memories,snapshotId:r.snapshotId,turn:r.turn,recordedAt:r.recordedAt});
  if(!checkpoint||continued)save(dir,'native.json',{header:agent.session.header,events:agent.session.snapshotEvents()});
  if(continued){
   // Carry the recorder's actual generation inputs, including reflection and
   // the observed speakers. Database paths and administrative state stay local.
   const {workspace,sessionId,currentDialogue,reflection,reflectionDialogue,publicDialogue,journalExpression,speaker}=r;
   const frame={workspace,sessionId,currentDialogue,reflection,reflectionDialogue,publicDialogue,journalExpression,speaker,memories};
   if(r.tasteContext)frame.tasteContext=r.tasteContext;
   if(r.choiceTiming)frame.choiceTiming=r.choiceTiming;
   if(r.choiceDialogue)frame.choiceDialogue=r.choiceDialogue;
   frame.companionState={relationsView:r.companionState?.relationsView};
   assert.deepEqual(currentDialogue,[{role:'user',text:words}]);
   return {id,messages,frame};
  }
  return {id,messages,frame:{workspace:'own',sessionId,currentDialogue:[{role:'user',text:words}],memories}};
 }finally{clearInterval(timer);await plugin?.close();await ctx.fiber.dispose();mock.timers.reset();}
}
export async function replay(dir,generate=generatePublicReply){
 const rows=json(dir,'answers.json'),{phase,cases}=json(dir,'input.json'),done=json(dir,'low-moved.json');
 assert.ok(done.ok);assert.deepEqual(rows.map(r=>r.id),cases.map(c=>c.id));
 let reused=0;
 if(phase==='review-existing-draft')for(const [i,c] of cases.entries()){
  assert.deepEqual(rows[i].calls.slice(0,c.reusePrefix.length),c.reusePrefix);reused+=c.reusePrefix.length;
 }
 assert.equal(done.count,rows.reduce((n,r)=>n+r.calls.length,0)-reused);
 const verified=[];
 for(const [i,c] of cases.entries()){
  const r=rows[i];let n=0;
  const answer=await generate(c.frame,c.messages,async(kind,messages)=>{
   const call=r.calls[n++];assert.equal(kind,call.kind);assert.deepEqual(messages,call.messages);checkCall(call);return call.result;
  });
  assert.equal(n,r.calls.length);assert.equal(answer.text,r.text);assert.ok(!answer.withheld&&answer.text.trim());
  assert.deepEqual(r.consultedMemories,answer.consultedMemories);
  if(r.decisionSources||answer.decisionSources)assert.deepEqual(r.decisionSources,answer.decisionSources);
  if(r.choiceReports||answer.choiceReports)assert.deepEqual(r.choiceReports,answer.choiceReports);
  if(r.outingEvidence||answer.outingEvidence)assert.deepEqual(r.outingEvidence,answer.outingEvidence);
  if(r.reflectionSources||answer.reflectionSources)assert.deepEqual(r.reflectionSources,answer.reflectionSources);
  const spoken=r.calls.findLast(c=>c.kind==='low'&&c.result.text===answer.text);assert.ok(spoken);
  verified.push({id:c.id,text:answer.text,refs:answer.consultedMemories,alignment:answer.matchedClue,attemptId:spoken.attemptId,requestSha256:spoken.result.requestSha256,route:spoken.result.route,...(r.sessionRun?{sessionRun:r.sessionRun,sessionId:r.sessionId}:{})});
 }
 return verified;
}
async function prepareHead(dir,prior){
 assert.equal(sha(readFileSync(join(prior,'answers.json'))),baseline);
 mkdirSync(dir);copy(join(prior,'local-only'),join(dir,'local-only'));
 save(dir,'input.json',{phase:'recall',cases:[await record(dir,'opening',question,prior)]});
}
async function prepareBranches(dir,prior,head){
 assert.equal(sha(readFileSync(join(prior,'answers.json'))),baseline);
 const [opening]=await replay(head);
 assert.deepEqual(opening.refs,[]);assert.match(opening.text,/提示|线索|提醒|提.{0,3}醒|细节|哪一?[回次]/u);assert.doesNotMatch(opening.text,/旧书馆|声音馆|漏水|便笺|渡船|预约/u);
 const native=json(head,'native.json'),r=json(head,'record.json');
 assert.equal(native.header.id,r.sessionId);assert.equal(json(head,'input.json').cases[0].frame.sessionId,r.sessionId);
 const ack=native.events.findLast(e=>e.type==='assistant/message');
 assert.ok(ack.data.message.content[0].text.includes(r.receipt.slice(0,8)));
 const session=new Session(native.header.id,native.events.slice(0,ack.seq),native.header);
 const message=createAssistantMessage({source:{provider:opening.route.provider,model:opening.route.model},content:msg('assistant',opening.text).content});
 // The recorder and model are separate adapters. Keep the recorder's log
 // intact; complete its captured request prefix with the verified provider
 // reply. Both branch stores resume this one completed DSH turn verbatim.
 session.append('assistant/message',{turn:ack.data.turn,step:ack.data.step,message,stream:[]},{surfaceOp:'append'});
 const end=native.events.slice(ack.seq+1);
 assert.deepEqual(end.map(e=>e.type),['step/end','turn/end']);
 for(const e of end)session.append(e.type,e.data);
 const checkpoint={header:native.header,events:session.snapshotEvents(),reply:opening.text,requestSha256:opening.requestSha256};
 mkdirSync(dir);save(dir,'checkpoint.json',checkpoint);
 const cases=[];
 for(const [id,hint] of Object.entries(hints)){
  const branch=join(dir,id);mkdirSync(branch);copy(join(head,'local-only'),join(branch,'local-only'));
  cases.push(await record(branch,id,hint,prior,checkpoint));
 }
 save(dir,'input.json',{phase:'recall',cases});
}
if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename){
 const [mode,dir,prior,head,joint]=process.argv.slice(2);
 if(mode==='--head')await prepareHead(dir,prior);
 else if(mode==='--branches')await prepareBranches(dir,prior,head);
 else if(mode==='--report'){
  const {report}=await import('./outing-followup-report.mjs');await report(dir,prior,head,{json,sha,replay,question,hints,baseline,plain},joint);
 }else throw Error('Use --head <new dir> <prior>, --branches <new dir> <prior> <head>, or --report <branches> <prior> <head>.');
}
