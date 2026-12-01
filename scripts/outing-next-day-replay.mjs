import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {activate} from '../integrations/dsh-plugin/index.mjs';
import {testHost} from '../integrations/dsh/test-host.mjs';
import {createUserMessage} from '../integrations/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js';
import {checkCall} from './month-choice-replay.mjs';
import {replay} from './outing-followup-replay.mjs';

const question='想听船鸣笛的那回，我们最后去哪儿了？';
const questions={standard:question,venue:'想去声音馆听船鸣笛的那回，我们最后去哪儿了？'};
const states=['original','draft','published','stopped'];
const notePath='choices/ferry-result.md';
const msg=(role,text)=>({role,content:[{type:'text',text}]});
const json=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const save=(dir,file,data)=>writeFileSync(join(dir,file),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const sha=b=>createHash('sha256').update(b).digest('hex');
const plain=({role,content})=>({role,content:content.map(({type,text})=>({type,text}))});
const anchors=new Set(['6382d629f5912d750c2b8bbf86130731ac601a38e74055baefebb8d7062bfeb2','2afde2bed27c30c2bccb74681aeffbfe8cac996c43f087631e06038f5e0bc1ff']);

async function previous(old,branches){
 const raw=readFileSync(join(old,'session','answers.json'));
 assert.ok(anchors.has(sha(raw)));
 const turns=JSON.parse(raw);
 assert.deepEqual(turns,[...json(join(old,'before'),'answers.json'),...json(join(old,'after'),'answers.json')]);
 for(const r of turns)for(const call of r.calls)checkCall(call);
 const recall=(await replay(branches)).find(r=>r.id==='ferry');
 const earlier=json(join(branches,'ferry'),'record.json'),later=json(join(old,'after'),'record.json');
 assert.equal(earlier.sessionId,later.sessionId);assert.equal(earlier.turn,2);assert.equal(later.turn,4);
 const history=later.wire.messages.filter(m=>m.source.kind==='user'||m.role==='assistant').map(m=>m.content[0].text);
 assert.deepEqual(history.slice(2),['晚上想听船鸣笛那回',recall.text,'那晚我们最后去哪了？',turns[0].text,'那晚我们最后哪家也没去']);
 assert.equal(turns[1].sessionId,later.sessionId);
 const sources=[earlier,later].map((r,i)=>({text:history[i?6:2],receipt:r.receipt,session:r.sessionId,sourceId:r.sourceId,turn:r.turn}));
 const plan=json(join(old,'sources'),'plan.json');
 return {sources,plan,snapshot:later.snapshotId,oldSession:later.sessionId};
}

function noteRequest(sources){
 return [msg('system','这两句是同一段私聊里主人先后说的话。第一句提醒小鲸鱼在聊哪次往事，第二句是主人后来补的实际结果。用一句第三人称短句概括这件事，给主人核对。保留指认这件事的听觉线索，以及是谁告诉谁结果。用自己的话转述，省去办理状态和核对提示。不要添加原因、去处、心情或对话外的事。只返回笔记正文。'),msg('user',JSON.stringify(sources.map(s=>s.text)))];
}
async function form(dir,old,branches){
 const {sources}=await previous(old,branches);mkdirSync(dir);
 save(dir,'input.json',{phase:'formation',cases:[{id:'note',messages:noteRequest(sources)}]});
}
function noteFrom(folder,sources){
 const [row]=json(folder,'answers.json');
 assert.deepEqual(json(folder,'low-moved.json'),{ok:true,count:1});
 assert.equal(row.id,'note');assert.equal(row.calls.length,1);
 const [call]=row.calls;checkCall(call);assert.deepEqual(call.messages,noteRequest(sources));assert.equal(call.result.text,row.text);
 assert.match(row.text,/鸣笛|汽笛|船笛/u);assert.match(row.text,/主人/u);assert.match(row.text,/没[有去]|未去/u);
 return row.text;
}

async function prepare(dir,old,branches,formation,variant='standard'){
 const line=questions[variant];assert.ok(line);
 const {sources,plan,snapshot,oldSession}=await previous(old,branches),body=noteFrom(formation,sources);
 const from=join(old,'after','local-only'),cases=[];
 const identity=json(join(old,'after'),'record.json').wire.messages.find(m=>m.role==='system').content[0].text;
 mkdirSync(dir);
 for(const id of states){
  const arm=join(dir,id),home=join(arm,'local-only');mkdirSync(arm);
  cpSync(from,home,{recursive:true,errorOnExist:true,force:false});
  const sourceIds=sources.map(s=>s.sourceId);let control={};
  mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,28,21,10)});
  const evening=setInterval(()=>mock.timers.tick(50),50);
  let tree;
  try{
   tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
   const base=await tree.current();assert.equal(base.snapshotId,snapshot);
   for(const s of sources){
    const original=await tree.original(s.sourceId),capture=JSON.parse(original.text);
    assert.ok(!original.corrected&&capture.capturedAt<Date.now());assert.equal(capture.channel,s.session);assert.ok(capture.turnKey.endsWith(':'+s.receipt));
    assert.deepEqual(capture.dialogue.filter(m=>m.role==='user').map(m=>m.text),[s.text]);
   }
   if(id!=='original'){
    const draft=await tree.draftEntry({path:notePath,title:'听船鸣笛那次的结果',topic:'出行选择',text:body,sourceIds},base.snapshotId);
    const review=await tree.review(draft.candidateId);
    assert.equal((await tree.current()).snapshotId,base.snapshotId);
    control={candidateId:draft.candidateId,reviewId:review.reviewId,reviewedAt:Date.now()};
    if(id!=='draft')await tree.publish(review.reviewId,base.generation);
    if(id==='stopped'){
     control.stoppedSourceId=sources[1].sourceId;control.operationId=randomUUID();
     assert.equal((await tree.stopSource(control.stoppedSourceId,control.operationId)).status,'accepted');
    }
   }
  }finally{clearInterval(evening);await tree?.close();mock.timers.reset();}
  cases.push(await freshTurn({arm,id,home,identity,line,oldSession,body,sources,plan,control}));
 }
 save(dir,'sources.json',{sources,plan,snapshot,oldSession,body,variant});
 save(dir,'input.json',{phase:'recall',cases});
}

export async function freshTurn({arm,id,home,identity,line,oldSession,body,sources,plan,control}){
  const ctx=await testHost(identity);
  mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,29,20)});const tick=setInterval(()=>mock.timers.tick(50),50);
  let plugin;
  try{
   plugin=await activate(ctx,{dataHome:home});const o=plugin.ordinary;
   const {sessionId}=await o.start({workspace:'own'});assert.notEqual(sessionId,oldSession);
   const agent=ctx.agents.get(sessionId);
   agent.send(createUserMessage({source:{kind:'user'},content:msg('user',line).content}),'next-turn',true);
   await agent.whenIdle();const r=o.inspect({id:o.state().recent[0].id});
   assert.equal(r.sessionId,sessionId);assert.equal(r.turn,1);assert.equal(r.generated,false);assert.equal(r.status,'recorded');
   assert.equal(new Date(r.recordedAt).toISOString().slice(0,10),'2026-12-29');
   assert.equal(r.wireSha256,sha(JSON.stringify(r.wire)));
   const wire=r.wire.messages;
   assert.deepEqual(wire.filter(m=>m.role==='assistant'||m.source.kind==='user').map(plain),[msg('user',line)]);
   assert.equal(wire.filter(m=>m.source.kind==='fish-rings-memory').length,1);
   const messages=wire.map(plain);
   const outsideNote=JSON.stringify(messages).replaceAll(JSON.stringify(body).slice(1,-1),'');
   for(const s of sources)assert.ok(!outsideNote.includes(s.text),'raw former conversation in new chat');
   assert.ok(!JSON.stringify(messages).includes(plan.text));
   const frame=Object.fromEntries(['workspace','sessionId','currentDialogue','reflection','reflectionDialogue','journalExpression','publicDialogue','speaker'].filter(k=>r[k]!==undefined).map(k=>[k,r[k]]));
   frame.companionState={relationsView:r.companionState?.relationsView};
   frame.memories=r.memories.map(({ref,title,text,reading,sourceIds,quoteSpeaker})=>({ref,title,text,reading,sourceIds,...(quoteSpeaker?{quoteSpeaker}:{})}));
   const jobs=await o.waitEvaluations({sessionId});assert.ok(jobs.some(j=>j.sourceId&&j.turnKey.endsWith(':'+r.id)));
   save(arm,'record.json',{id:r.id,sessionId,turn:r.turn,recordedAt:r.recordedAt,wire:r.wire,wireSha256:r.wireSha256,memories:r.memories,snapshotId:r.snapshotId,controlHead:r.controlHead,control});
   return {id,messages,frame};
  }finally{await plugin?.close();await ctx.fiber.dispose();clearInterval(tick);mock.timers.reset();}
}

if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename){
 const [mode,...args]=process.argv.slice(2);
 if(mode==='--note')await form(...args);
 else if(mode==='--prepare')await prepare(...args);
 else if(mode==='--report'){const {report}=await import('./outing-next-day-report.mjs');await report(...args,{previous,noteFrom,questions,states,notePath});}
 else throw Error('Use --note <new dir> <old outcome> <old branches>, --prepare or --report <dir> <old outcome> <old branches> <note run>.');
}
