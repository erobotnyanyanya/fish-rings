import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import {testHost} from '../integrations/dsh/test-host.mjs';
import {activate} from '../integrations/dsh-plugin/index.mjs';
import {createUserMessage} from '../integrations/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';

const question='上次你本来想去哪家，后来为什么改了？';
const accepted='d1d96818a62b3779393f94a6b0eb19045d77ba8b48778a07bd1da8a2edc25775';
const day=Date.UTC(2026,11,27,10);
const msg=(role,text)=>({role,content:[{type:'text',text}]});
const sha=b=>createHash('sha256').update(b).digest('hex');
const json=(dir,name)=>JSON.parse(readFileSync(join(dir,name),'utf8'));
const save=(dir,name,v)=>writeFileSync(join(dir,name),JSON.stringify(v,null,2)+'\n',{flag:'wx'});
function proof(path,body){
 try{writeFileSync(path,body,{flag:'wx'});}
 catch(e){if(e.code!=='EEXIST')throw e;assert.equal(readFileSync(path,'utf8'),body);}
}
function previous(prior){
 const bytes=readFileSync(join(prior,'answers.json'));assert.equal(sha(bytes),accepted);
 const answers=JSON.parse(bytes),records=json(prior,'record.json');
 const source=(role,i)=>{
  const old=json(prior,'sources/'+(role==='assistant'?'a':'u')+(i+1)+'.json');
  const record=records[i];
  if(role==='assistant'){
   const call=answers[i].calls.findLast(c=>c.kind==='low'&&c.result.text===answers[i].text);
   assert.equal(old.text,call.result.text);assert.equal(old.requestSha256,call.result.requestSha256);assert.equal(old.attemptId,call.attemptId);
   assert.equal(call.result.route.provider,'deepseek-official');assert.equal(call.result.route.model,'deepseek-flash');assert.ok(call.result.ok&&call.result.dispatched);
  }else{
   assert.equal(old.receipt,record.receipt);assert.equal(old.sourceId,record.sourceId);assert.equal(old.session,record.sessionId);
  }
  return {role,text:role==='user'?old.dialogue[0].text:old.text,record,old};
 };
 return [source('assistant',0),source('user',2),source('assistant',2)];
}
function formationInput(sources){
 return [msg('system','为这一次商量的事情写一条待本人核对的经历笔记。分别提炼最初打算、影响改选的实际消息、后来决定。第三人称，保留是打算还是已经发生；不猜测日后口味。分别标出“最初打算”“改选依据”“后来决定”。依据要看小鲸鱼自己有没有把情况变化与当次决定联系起来，把有关消息和她作决定的原话都选入来源。只有先后而无理由时写“原因未确定”。每条用自己的话简短概括。只输出 JSON {"facts":[{"kind":"最初打算","text":"概括","sources":[1]}]}。'),
  msg('user',JSON.stringify(sources.map((s,i)=>({编号:i+1,发言者:s.role==='assistant'?'小鲸鱼':'主人',原话:s.text}))))];
}
function parseNote(text,sourceCount=3){
 const {facts}=JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));
 assert.ok(Array.isArray(facts)&&facts.length>=2&&facts.length<=4);
 assert.deepEqual(facts.map(f=>f.kind),['最初打算','改选依据','后来决定']);
 for(const f of facts){assert.ok(f.text?.trim()&&f.text.length<=120&&Array.isArray(f.sources)&&f.sources.length&&f.sources.every(n=>Number.isInteger(n)&&n>=1&&n<=sourceCount));}
 assert.deepEqual([...new Set(facts.flatMap(f=>f.sources))].sort(),Array.from({length:sourceCount},(_,i)=>i+1));
 assert.ok(facts[1].sources.includes(sourceCount-1)&&facts[1].sources.includes(sourceCount),'the reason needs both the news and the resulting decision');
 return facts;
}
function checkCall(c){
 const {result:r,messages,attemptId}=c;assert.ok(r.ok&&r.dispatched&&r.text.trim());
 assert.equal(r.route.provider,'deepseek-official');assert.equal(r.route.model,'deepseek-flash');
 const input=messages.slice(1).map((m,i)=>m.role==='assistant'?{id:attemptId+':history:'+(i+1),role:m.role,content:m.content,source:{kind:'model',provider:'fish-rings-imported-history',model:'unspecified'}}:m);
 assert.equal(sha(JSON.stringify({route:r.route,system:messages[0].content[0].text,messages:input,tools:[]})),r.requestSha256);
}
async function prepare(folder,prior,formation){
 mkdirSync(folder);const sources=previous(prior);
 if(!formation){save(folder,'input.json',{phase:'formation',cases:[{id:'note',messages:formationInput(sources)}]});return;}
 const before=json(formation,'answers.json')[0];assert.equal(before.calls.length,1);
 checkCall(before.calls[0]);assert.deepEqual(before.calls[0].messages,formationInput(sources));assert.equal(before.text,before.calls[0].result.text);
 const facts=parseNote(before.text),body=facts.map(f=>f.kind+'：'+f.text).join('\n'),cases=[];
 for(const id of ['original','draft','reviewed','stopped']){
  const home=join(folder,'local-only',id),root=join(home,'owner');
  cpSync(join(prior,'local-only'),home,{recursive:true,errorOnExist:true,force:false});
  const ctx=await testHost('你是小鲸鱼。和熟悉的人聊天，你常留意一个让自己想多停一会儿的小细节。用你自己的口吻，随意聊一两句。');
  let plugin,tick,sourceIds=[];
  mock.timers.enable({apis:['Date'],now:Date.UTC(2026,10,27,12)});
  try{
   tick=setInterval(()=>mock.timers.tick(50),50);
   // Keep the unchanged archive as an independent arm. Only synthetic comparison
   // arms receive an explicitly confirmed note in November, before the new chat.
   if(id!=='original'){
    plugin=await activate(ctx,{dataHome:home});
    const plan=await plugin.app.invoke('/api/init/prepare',{identity:{name:'小鲸鱼',role:'伙伴'},files:[],expectedPlanId:null,baseSnapshotId:null});
    const v=await plugin.app.invoke('/api/init/preview',{planId:plan.id,selections:[]});
    await plugin.app.invoke('/api/init/publish',{planId:plan.id,confirmed:true,previewHash:v.preview.hash});
    await plugin.close();plugin=null;
    const tree=await MemoryTree.open(root,{dataHome:home});
    try{
     for(const s of sources){
      const o=await tree.original(s.record.sourceId),t=JSON.parse(o.text);assert.ok(!o.corrected&&t.channel===s.record.sessionId&&t.turnKey.endsWith(':'+s.record.receipt));
      if(s.role==='user'){assert.equal(t.dialogue[0].text,s.text);sourceIds.push(o.eventId);}
      else{
       const saved=await tree.appendOriginal(JSON.stringify(s.old),s.old.requestSha256,true);sourceIds.push(saved.eventId);
      }
     }
     const origin=await tree.current();
     const draft=await tree.draftEntry({path:'choices/outing.md',title:'两家小馆的去处',topic:'出行选择',text:body,sourceIds},origin.snapshotId);
     const v=await tree.review(draft.candidateId);assert.equal((await tree.current()).snapshotId,origin.snapshotId);
     if(id!=='draft')await tree.publish(v.reviewId,origin.generation);
     if(id==='stopped')assert.equal((await tree.stopSource(sourceIds[1],randomUUID())).status,'accepted');
    }finally{await tree.close();}
   }
   mock.timers.setTime(day);plugin=await activate(ctx,{dataHome:home});const o=plugin.ordinary;
   const {sessionId}=await o.start({workspace:'own'});assert.notEqual(sessionId,sources[0].record.sessionId);
   const agent=ctx.agents.get(sessionId);agent.send(createUserMessage({source:{kind:'user'},content:msg('user',question).content}),'next-turn',true);await agent.whenIdle();
   const r=o.inspect({id:o.state().recent[0].id});assert.equal(r.sessionId,sessionId);assert.equal(r.status,'recorded');assert.equal(r.generated,false);
   const turns=r.wire.messages;assert.equal(r.wireSha256,sha(JSON.stringify(r.wire)));
   assert.deepEqual(turns.filter(m=>m.source.kind==='user').map(m=>m.content[0].text),[question]);assert.ok(!turns.some(m=>m.role==='assistant'));
   assert.equal(new Date(r.recordedAt).toISOString().slice(0,10),'2026-12-27');
   const sys=turns.find(m=>m.role==='system'),mem=turns.find(m=>m.source.kind==='fish-rings-memory'),user=turns.find(m=>m.source.kind==='user');
   const messages=[sys,mem,user].map(({role,content})=>({role,content:content.map(({type,text})=>({type,text}))}));
   for(const s of sources)assert.ok(!JSON.stringify(messages).includes(s.text),'old dialogue inserted');
   if(id==='reviewed'){assert.deepEqual(r.memories.map(m=>m.text),[body]);assert.deepEqual(r.memories[0].sourceIds.toSorted(),sourceIds.toSorted());}
   else {assert.equal(r.memories.length,0);assert.doesNotMatch(JSON.stringify(messages),/旧书馆|声音馆|漏水|闭馆/u);}
   const jobs=await o.waitEvaluations({sessionId});assert.ok(jobs.some(j=>j.sourceId&&j.turnKey.endsWith(':'+r.id)));
   cases.push({id,messages,frame:{workspace:'own',currentDialogue:[{role:'user',text:question}],memories:r.memories.map(({text,ref,title,sourceIds,reading})=>({text,ref,title,sourceIds,reading}))}});
   save(folder,id+'-record.json',{sessionId,oldSession:sources[0].record.sessionId,receipt:r.id,recordedAt:r.recordedAt,wire:r.wire,wireSha256:r.wireSha256,memories:r.memories,sourceIds,snapshotId:r.snapshotId??null,materialStatus:r.materialStatus});
  }finally{await plugin?.close();await ctx.fiber.dispose();clearInterval(tick);mock.timers.reset();}
 }
 save(folder,'input.json',{phase:'recall',cases});save(folder,'note.json',{facts,requestSha256:before.calls[0].result.requestSha256});
}

export {previous,formationInput,parseNote,checkCall};
if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename){
 if(process.argv[2]==='--prepare')await prepare(...process.argv.slice(3));
 else if(process.argv[2]==='--report'){
  const {report}=await import('./month-choice-report.mjs');
  await report(process.argv[3],process.argv[4],process.argv[5],{previous,formationInput,parseNote,checkCall,sha,proof,question});
 }else throw Error('Use --prepare <new directory> <accepted November evidence> [note run], or --report <recall run> <accepted November evidence> <note run>.');
}
