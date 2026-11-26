import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const json=f=>JSON.parse(readFileSync(f,'utf8'));
const save=(f,obj)=>writeFileSync(f,JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
const sha=b=>createHash('sha256').update(b).digest('hex');
async function measure(folder){
 const {cases}=json(join(folder,'input.json'));const rows=[];
 const {checkRelationshipReply}=await import('./relationship-reply.mjs');
 for(const c of cases){
  const calls=[];
  async function call(kind,messages,options){
   // Selecting already verified sentence numbers does not need extended reasoning.
   const reasoningEffort=options?.purpose==='citations'?'off':'low';
   const req={attemptId:randomUUID(),provider:'deepseek-official',model:'deepseek-flash',reasoningEffort,messages,maxTokens:4096,tools:[]};
   let reply;
   for(let attempt=0;attempt<2;attempt++){
    req.attemptId=randomUUID();
    reply=await new Promise(resolve=>{process.once('message',resolve);process.send(req);});
    if(reply.ok)break;
    const failed={kind,messages,code:reply.code??'model_failed',requestSha256:reply.requestSha256,usage:reply.usage};
    save(join(folder,req.attemptId+'-failed.json'),failed);calls.push(failed);
    if(!['incomplete_output','model_timeout'].includes(reply.code))break;
   }
   assert.ok(reply.ok,reply.code??'model call failed');
   assert.ok(reply.text?.trim()&&/^[a-f0-9]{64}$/.test(reply.requestSha256));
   assert.deepEqual([reply.route.provider,reply.route.model,reply.route.reasoningEffort],[req.provider,req.model,req.reasoningEffort]);
   calls.push({kind,messages,text:reply.text,requestSha256:reply.requestSha256,route:reply.route,usage:reply.usage});
   return reply;
  }
  let messages=c.messages;
  if(c.previous){
   const previous=rows.find(row=>row.id===c.previous);
   assert.ok(previous?.text&&!previous.withheld,'missing measured reply');
   const lastUser=cases.find(row=>row.id===c.previous).messages.at(-1);
   messages=[messages[0],lastUser,{role:'assistant',content:[{type:'text',text:previous.text}]},...messages.slice(1)];
  }
  const reflection=c.frame?.reflection&&await import('./self-reflection.mjs');
  const answer=reflection?await reflection.generateReflectionReply(c.frame,messages,call)
   :await checkRelationshipReply(messages,await call('low',messages),call,c.photoExchange);
  const row={id:c.id,text:answer.text,withheld:!!answer.withheld,edits:answer.relationshipEdits,calls,inputSha256:sha(JSON.stringify(messages)),...(answer.reflectionSources?{refs:answer.reflectionSources}:{})};
  save(join(folder,c.id+'-answer.json'),row);rows.push(row);
 }
 save(join(folder,'answers.json'),rows);
}
if(process.send){try{await measure(process.argv[2]);}catch(e){save(join(process.argv[2],'worker-error.json'),{error:e.message});process.exitCode=1;}finally{process.disconnect();}}
else throw Error('Run under the isolated DSH probe.');
