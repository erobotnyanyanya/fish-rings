import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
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
 try{
  for(const c of input.cases){
   const calls=[];
   async function call(kind,messages){
    const attemptId=randomUUID(),result=await bridge.call({attemptId,provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:kind==='low'?'low':'off',maxTokens:4096,messages,tools:[]});
    calls.push({kind,messages,result,attemptId});save(join(root,'call-'+(++count)+'.json'),calls.at(-1));assert.ok(result.ok,result.code);return result;
   }
   const answer=input.phase==='formation'?await call('low',c.messages):await generatePublicReply(c.frame,c.messages,call);
   assert.ok(answer.text?.trim()&&!answer.withheld,'no grounded reply');
   rows.push({id:c.id,text:answer.text,consultedMemories:answer.consultedMemories,calls});save(join(root,c.id+'-reply.json'),rows.at(-1));
  }
  save(join(root,'answers.json'),rows);save(join(root,'model-accepted/low-moved.json'),{ok:true,count});
 }finally{await bridge.close();}
}
export function apply(ctx,{root}){
 const timer=setTimeout(()=>measure(ctx,root).catch(e=>save(join(root,'model-accepted/low-error.json'),{error:e.message.slice(0,160)})),600);
 ctx.effect(()=>()=>clearTimeout(timer));
}
