import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
export const name='month-choice-acceptance';
export const inject=['llm'];
const save=(path,x)=>writeFileSync(path,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
async function measure(ctx,root){
 const load=f=>import(pathToFileURL(join(root,'package',f)));
 const {startBridge}=await load('integrations/dsh-cognition-plugin/index.mjs');
 const {generatePublicReply}=await load('integrations/dsh/ordinary-reply.mjs');
 const bridge=await startBridge(ctx.llm,{listen:false,pairCode:randomBytes(32).toString('hex'),timeoutMs:110000,maxOutputTokens:4096});
 const input=JSON.parse(readFileSync(join(root,'input.json'),'utf8')),rows=[];let count=0;
 const outcome=input.phase==='outing-outcome';
 const sessionRun=input.phase==='choice-opening'||outcome?randomUUID():null;
 async function run(cases){
  for(const c of cases){
   const calls=[];
   const prefix=input.phase==='review-existing-draft'?c.reusePrefix:[];
   assert.ok(Array.isArray(prefix)&&(input.phase!=='review-existing-draft'||prefix.length>0));
   async function call(kind,messages){
    if(calls.length<prefix.length){
     const earlier=prefix[calls.length];assert.equal(earlier.kind,kind);assert.deepEqual(earlier.messages,messages);
     calls.push(earlier);return earlier.result;
    }
    const attemptId=randomUUID(),result=await bridge.call({attemptId,provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:kind==='low'?'low':'off',maxTokens:4096,messages,tools:[]});
    calls.push({kind,messages,result,attemptId});save(join(root,'call-'+(++count)+'.json'),calls.at(-1));assert.ok(result.ok,result.code);return result;
   }
   const answer=input.phase==='citation-read'?await call('dialogue',c.messages):
    ['formation','ordinary-wire'].includes(input.phase)?await call('low',c.messages):await generatePublicReply(c.frame,c.messages,call);
   assert.ok(answer.text?.trim()&&!answer.withheld,'no grounded reply');
   if(prefix.length)assert.ok(calls.length>prefix.length&&calls.slice(prefix.length).some(c=>c.kind==='low'&&c.result.text===answer.text),'expected a new spoken reply');
   rows.push({id:c.id,text:answer.text,consultedMemories:answer.consultedMemories,decisionSources:answer.decisionSources,choiceReports:answer.choiceReports,reflectionSources:answer.reflectionSources,outingEvidence:answer.outingEvidence,calls,...(sessionRun?{sessionRun,sessionId:c.frame.sessionId}:{})});save(join(root,c.id+'-reply.json'),rows.at(-1));
  }
 }
 try{
  await run(input.cases);
  if(sessionRun){
   assert.equal(rows.length,1);const [first]=rows,[start]=input.cases;
   assert.ok(first.sessionId);assert.equal(first.id,outcome?'before':'opening');
   if(!outcome)assert.deepEqual(first.consultedMemories,[]);
   const openingCalls=count;
   save(join(root,'opening-answers.json'),rows);save(join(root,'opening-moved.json'),{ok:true,count});
   // Keep this same DSH host and provider bridge alive while the local recorder
   // makes two copies of the completed first turn. Only accept its continuations.
   const file=join(root,'continuation.json'),deadline=Date.now()+110000;
   while(!existsSync(file)){if(Date.now()>deadline)throw Error('continuation_timeout');await delay(200);}
   const next=JSON.parse(readFileSync(file,'utf8')),spoken=first.calls.findLast(c=>c.kind==='low'&&c.result.text===first.text);
   assert.equal(next.openingRequest,spoken.result.requestSha256);assert.equal(next.sessionRun,sessionRun);
   assert.deepEqual(next.cases.map(c=>c.id),outcome?['after']:['books','ferry']);
   const dialogue=messages=>messages.filter(m=>m.role==='assistant'||m.role==='user'&&!m.content[0].text.startsWith('鱼的年轮 · 本轮相关记忆\n')).map(m=>[m.role,m.content[0].text]);
   for(const c of next.cases){
    assert.equal(c.frame.sessionId,first.sessionId);
    assert.deepEqual(dialogue(c.messages),[...dialogue(start.messages),['assistant',first.text],['user',c.frame.currentDialogue[0].text]]);
   }
   await run(next.cases);
   save(join(root,'branch-answers.json'),rows.slice(1));save(join(root,'branch-moved.json'),{ok:true,count:count-openingCalls});
  }
  save(join(root,'answers.json'),rows);save(join(root,'model-accepted/low-moved.json'),{ok:true,count});
 }finally{await bridge.close();}
}
export function apply(ctx,{root}){
 const timer=setTimeout(()=>measure(ctx,root).catch(e=>save(join(root,'model-accepted/low-error.json'),{error:e.message.slice(0,160)})),600);
 ctx.effect(()=>()=>clearTimeout(timer));
}
