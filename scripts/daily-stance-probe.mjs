import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
export const name='daily-stance-acceptance';
export const inject=['llm'];
const save=(f,v)=>writeFileSync(f,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
async function measure(ctx,root){
 const load=p=>import(pathToFileURL(join(root,p)));
 const {startBridge}=await load('package/integrations/dsh-cognition-plugin/index.mjs');
 const {dailyConversation}=await load('package/scripts/daily-stance-dialogue.mjs');
 const bridge=await startBridge(ctx.llm,{listen:false,pairCode:randomBytes(32).toString('hex'),timeoutMs:110000,maxOutputTokens:4096});
 try{
  const {cases}=JSON.parse(readFileSync(join(root,'input.json'),'utf8'));
  const rows=[];let calls=[],count=0;
  await dailyConversation(cases,async(kind,messages)=>{
   const attemptId=randomUUID(),result=await bridge.call({attemptId,provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:kind==='low'?'low':'off',maxTokens:4096,messages,tools:[]});
   const call={kind,messages,attemptId,result};calls.push(call);count++;
   save(join(root,'call-'+count+'.json'),call);assert.ok(result.ok,result.code);return result;
  },row=>{rows.push({...row,calls});save(join(root,row.id+'.json'),rows.at(-1));calls=[];});
  save(join(root,'answers.json'),rows);save(join(root,'model-accepted/low-moved.json'),{ok:true,model:'deepseek-flash',count});
 }finally{await bridge.close();}
}
export function apply(ctx,{root}){
 const timer=setTimeout(()=>measure(ctx,root).catch(e=>save(join(root,'model-accepted/low-error.json'),{error:e.message.slice(0,160)})),600);ctx.effect(()=>()=>clearTimeout(timer));
}
