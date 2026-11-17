// Mount only in a fresh isolated DSH profile: never the everyday Bot profile.
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
export const name='fish-rings-onebot-probe';
export const inject=['llm','agents','sessions','sessionProjections','systemPrompt','tools'];
export function apply(ctx,config){
 const timer=setTimeout(()=>run(),3500);ctx.effect(()=>()=>clearTimeout(timer));
 async function run(){
  mkdirSync(config.output,{recursive:true});
  try{const {runOneBotAcceptance}=await import(pathToFileURL(join(config.packageRoot,'integrations/dsh/onebot-scenarios.mjs')).href);const result=await runOneBotAcceptance(ctx,config.output);writeFileSync(join(config.output,'PROBE-DONE.json'),JSON.stringify({result:result.result,checks:result.checks,realModelCalls:0,realQQ:false,ui:'not_run'},null,2),{flag:'wx'});}
  catch(e){writeFileSync(join(config.output,'PROBE-DONE.json'),JSON.stringify({result:'failed',error:e.message,stack:e.stack},null,2),{flag:'wx'});}
 }
}
