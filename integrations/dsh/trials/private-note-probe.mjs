import {fork} from 'node:child_process';
import {join} from 'node:path';
import {writeFileSync,openSync,readFileSync} from 'node:fs';
export const name='private-note-judgment-trial';
export const inject=['llm'];
export function apply(ctx,{root}){
 const out=join(root,'model-accepted');
 const timer=setTimeout(()=>run(ctx,root,out).catch(e=>writeFileSync(join(out,'low-error.json'),JSON.stringify({error:e.message}))),600);
 ctx.effect(()=>()=>clearTimeout(timer));
}
async function run(ctx,root,out){
 // The profile owns provider access. Only the synthetic worker sees the tool calls.
 const log=openSync(join(out,'worker.log'),'wx');
 const {phase,workerNode}=JSON.parse(readFileSync(join(root,'trial.json'),'utf8'));
 const worker=fork(join(root,'package/integrations/dsh/trials/private-note-judgment.mjs'),[out,phase],{
  execPath:workerNode,execArgv:[],windowsHide:true,stdio:['ignore',log,log,'ipc'],
  env:Object.fromEntries(['SystemRoot','Path','TEMP','TMP'].map(k=>[k,process.env[k]]))});
 let calls=0;
 worker.on('message',async req=>{
  try{
   if(++calls>42||req.tools.some(t=>!['fish_rings_qq_companion','fish_rings_qq_recall'].includes(t.name)))throw Error('scope or call limit');
   const signal=AbortSignal.timeout(90000);
   const prepared=await ctx.llm.prepareCall({provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'off',maxTokens:1400},signal);
   const chunks=[];
   for await(const chunk of prepared.stream({...prepared.config,messages:req.messages,tools:req.tools,system:req.system,signal})){
    if(chunk.type==='error')throw Error('provider stream failed');
    chunks.push(chunk);
   }
   if(worker.connected)worker.send({id:req.id,chunks});
  }catch(e){if(worker.connected)worker.send({id:req.id,error:e.message});}
 });
 const code=await new Promise((resolve,reject)=>{worker.on('exit',resolve);worker.on('error',reject);});
 writeFileSync(join(out,code===0?'low-moved.json':'low-error.json'),JSON.stringify({code,calls}));
}
