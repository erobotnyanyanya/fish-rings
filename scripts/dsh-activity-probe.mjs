// Install only in an explicitly isolated local-recorder profile.
// This exercises DSH's actual Host RPC and turn lifecycle, not browser clicks.
import assert from 'node:assert/strict';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
export const name='fish-rings-activity-probe';
export const inject=['connection','agents','agentPresets','sessionPersistence'];
export function apply(ctx,config){
 const timer=setTimeout(()=>run().catch(e=>finish({result:'failed',error:e.message,stack:e.stack})),3500);
 ctx.effect(()=>()=>clearTimeout(timer));
 function finish(result){mkdirSync(config.output,{recursive:true});writeFileSync(join(config.output,'ACTIVITY-PROBE.json'),JSON.stringify({at:new Date().toISOString(),browserUi:'not_run',realModelCalls:0,qq:false,...result},null,2),{flag:'wx'});}
 async function run(){
  const presets=await ctx.agentPresets.list();assert.ok(presets.length&&presets.every(p=>!p.broken));
  const handler=ctx.connection.createSharedFetchHandler('/api');
  async function invoke(path,body={}){const response=await handler.fetch(new Request('http://localhost/api/fish-rings/invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/invoke',payload:{path,body}})}),ctx.connection.browserPeer);assert.equal(response.status,200);const value=await response.json();assert.equal(value.result.ok,true,JSON.stringify(value));return value.result.value;}
  const args=channel=>({workspace:'example',channel});
  const state=channel=>invoke('/api/agency/state',args(channel));
  async function waitActivity(channel,id){const end=Date.now()+30000;while(Date.now()<end){const r=await invoke('/api/activity/inspect',{...args(channel),id});if(r.job&&!['suggested','running'].includes(r.job.status))return r;await new Promise(r=>setTimeout(r,100));}throw Error('activity timeout');}
  async function send(channel,message,rehearsal='none'){
   const old=new Set((await invoke('/api/evaluation/state',args(channel))).jobs.map(j=>j.id));
   await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal});
   const agent=ctx.agents.get(channel);agent.send({id:randomUUID(),role:'user',source:{kind:'user'},content:[{type:'text',text:message}]},'next-turn',true);await agent.whenIdle();
   const receipt=await invoke('/api/ordinary/inspect',{id:(await invoke('/api/ordinary/state')).recent[0].id});
   assert.equal(receipt.status,'recorded');assert.equal(receipt.checks.memoryBlocks,1);assert.equal(receipt.parts.filter(p=>p.category==='identity').length,1);
   const end=Date.now()+30000;while(Date.now()<end){const j=(await invoke('/api/evaluation/state',args(channel))).jobs.find(j=>!old.has(j.id));if(j&&!['queued','evaluating','received','applying'].includes(j.status)){assert.ok(['completed','no_change'].includes(j.status));return receipt;}await new Promise(r=>setTimeout(r,100));}throw Error('evaluation timeout');
  }
  if(config.resumeSessionId){
   const before=(await invoke('/api/ordinary/state')).recent.length;
   await invoke('/api/ordinary/open',{sessionId:config.resumeSessionId});assert.equal((await invoke('/api/ordinary/state')).recent.length,before);
   const completed=await invoke('/api/activity/inspect',{...args(config.resumeSessionId),id:config.activityId});
   assert.equal(completed.job.status,'completed');assert.equal(completed.job.attempts,2);assert.equal(completed.job.feedback.kind,'adjust');
   const shared=await send(config.resumeSessionId,'合成重启核验：看看上次整理的结果和调整。');
   assert.ok(shared.companionState.agency.activities.some(j=>j.id===config.activityId&&j.feedback?.kind==='adjust'));
   await ctx.sessionPersistence.flush();return finish({result:'passed',phase:'resume',completed,shared,openingDidNotSend:true});
  }
  const a=(await invoke('/api/ordinary/start',{workspace:'example'})).sessionId;
  const b=(await invoke('/api/ordinary/start',{workspace:'example'})).sessionId;
  const c=(await invoke('/api/ordinary/start',{workspace:'example'})).sessionId;
  const oldPolicy=(await state(a)).settings;
  try{
   await invoke('/api/agency/settings',{...args(a),...oldPolicy,expectedRevision:oldPolicy.revision,localActivities:false,paused:false,style:'lively',quietStart:0,quietEnd:0,dailyLimit:10,cooldownMinutes:15});
   const partner=await invoke('/api/agency/partner-create',{...args(a),label:'合成活动伙伴',expectedRevision:0,confirm:true});
   await invoke('/api/agency/partner-bind',{...args(b),partnerId:partner.id,expectedRevision:0,confirm:true});
   const first=await send(a,'合成活动演练：想从摄影光线开始。','spark');
   await invoke('/api/agency/interest-choice',{...args(a),key:'photography',action:'adopt',expectedRevision:0});
   const job=(await state(a)).activities.items[0];assert.equal(job.status,'suggested');
   await invoke('/api/activity/start',{...args(a),id:job.id,expectedRevision:job.revision,operationId:randomUUID(),rehearsal:'fail_once'});
   const failed=await waitActivity(a,job.id);assert.equal(failed.job.status,'failed');
   await invoke('/api/activity/start',{...args(b),id:job.id,expectedRevision:failed.job.revision,operationId:randomUUID()});
   const completed=await waitActivity(b,job.id);assert.equal(completed.job.status,'completed');assert.equal(completed.attempts.length,2);assert.equal(completed.job.result.modelDispatched,false);
   await invoke('/api/activity/feedback',{...args(b),id:job.id,expectedRevision:completed.job.revision,operationId:randomUUID(),kind:'adjust',note:'合成反馈：下次只列出侧光与逆光各一个待核问题。'});
   const linked=(await state(a)).activities.items[0];assert.equal(linked.previousId,job.id);
   const gate=await invoke('/api/activity/start',{...args(a),id:linked.id,expectedRevision:linked.revision,operationId:randomUUID()});assert.equal(gate.reason,'cooldown');
   await invoke('/api/activity/cancel',{...args(a),id:linked.id,expectedRevision:linked.revision,operationId:randomUUID()});
   const shared=await send(b,'合成活动演练：另一段聊天延续成果和反馈。');
   assert.ok(shared.companionState.agency.activities.some(j=>j.id===job.id&&j.feedback?.kind==='adjust'));
   const separate=await send(c,'合成活动演练：未绑定的对照窗口。');assert.equal(separate.companionState.agency.activities.length,0);
   const auto=(await invoke('/api/ordinary/start',{workspace:'example'})).sessionId;
   await send(auto,'合成活动演练：自动整理只在开启后发生。','spark');
   await invoke('/api/agency/interest-choice',{...args(auto),key:'photography',action:'adopt',expectedRevision:0});
   const autoJob=(await state(auto)).activities.items[0];const p=(await state(auto)).settings;
   await invoke('/api/agency/settings',{...args(auto),...p,expectedRevision:p.revision,localActivities:true});
   const automatic=await waitActivity(auto,autoJob.id);assert.equal(automatic.job.status,'completed');
   await ctx.sessionPersistence.flush();finish({result:'passed',phase:'initial',sessionA:a,sessionB:b,sessionC:c,activityId:job.id,first,failed,completed,shared,separate,automatic,linkedCancelled:true});
  }finally{const current=(await state(a)).settings;await invoke('/api/agency/settings',{...args(a),...oldPolicy,expectedRevision:current.revision});}
 }
}
