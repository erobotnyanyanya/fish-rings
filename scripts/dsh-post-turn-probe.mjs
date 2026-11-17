// Backend-only probe for an explicitly isolated, recorder-only DSH profile.
// Creates synthetic sessions; never mount this in the daily profile.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
export const name='fish-rings-post-turn-probe';
export const inject=['connection','agents','agentPresets','sessionPersistence','workspaceRegistry'];
export function apply(ctx,config){
 const timer=setTimeout(()=>run().catch(e=>finish({result:'failed',error:e.message,stack:e.stack})),3500);ctx.effect(()=>()=>clearTimeout(timer));
 function finish(result){mkdirSync(config.output,{recursive:true});writeFileSync(join(config.output,'POST-TURN-PROBE.json'),JSON.stringify({at:new Date().toISOString(),browserUi:'not_run',realModelCalls:0,qq:false,...result},null,2),{flag:'wx'});}
 async function run(){
  const presets=await ctx.agentPresets.list();assert.ok(presets.length&&presets.every(p=>!p.broken));const handler=ctx.connection.createSharedFetchHandler('/api');
  async function invoke(path,body={}){const response=await handler.fetch(new Request('http://localhost/api/fish-rings/invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/invoke',payload:{path,body}})}),ctx.connection.browserPeer);assert.equal(response.status,200);const value=await response.json();assert.equal(value.result.ok,true,JSON.stringify(value));return value.result.value;}
  const args=channel=>({workspace:'example',channel});
  async function send(channel,text,mode){await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal:mode});const agent=ctx.agents.get(channel);agent.send({id:randomUUID(),role:'user',source:{kind:'user'},content:[{type:'text',text}]},'next-turn',true);await agent.whenIdle();
   const receipt=await invoke('/api/ordinary/inspect',{id:(await invoke('/api/ordinary/state')).recent[0].id});assert.equal(receipt.status,'recorded');assert.equal(receipt.checks.memoryBlocks,1);assert.equal(receipt.parts.filter(p=>p.category==='identity').length,1);
   const end=Date.now()+30000;while(Date.now()<end){const state=await invoke('/api/evaluation/state',args(channel)),j=state.jobs[0];if(j&&!['queued','evaluating','received','applying'].includes(j.status)){const e=await invoke('/api/evaluation/inspect',{...args(channel),id:j.id});if(e.input?.dialogue[0]?.text===text){assert.equal(e.input.dialogue.length,2);assert.equal(e.attempts.length,1);assert.equal(e.attempts[0].simulated,true);return {receipt,evaluation:e};}}await new Promise(r=>setTimeout(r,100));}throw Error('post-turn evaluation timeout');
  }
  const evidence=[];let a,b,partner;
  if(config.resumeSessionId){
   b=config.resumeSessionId;a=config.otherSessionId;const before=(await invoke('/api/evaluation/state',args(b))).jobs.length;
   await invoke('/api/ordinary/open',{sessionId:b});assert.equal((await invoke('/api/evaluation/state',args(b))).jobs.length,before,'opening must not evaluate or send');
   const preserved=await invoke('/api/agency/state',args(b));assert.equal(preserved.interests.items[0].choice.status,'adopted');assert.ok(preserved.continuity.binding.partnerId);
   evidence.push(await send(b,'合成复开：继续观察摄影里的光线。','progress'));assert.equal(evidence[0].evaluation.status,'completed');
   const view=await invoke('/api/agency/state',args(a));assert.equal(view.view.interests[0].key,'photography');partner=view.continuity.binding.partnerId;
  }else{
   a=(await invoke('/api/ordinary/start',{workspace:'example'})).sessionId;
   partner=(await invoke('/api/agency/partner-create',{...args(a),label:'P0-14 合成伙伴',expectedRevision:0,confirm:true})).id;
   evidence.push(await send(a,'合成首轮：我们一起看看海边摄影的光线。','spark'));assert.equal(evidence[0].evaluation.status,'completed');assert.equal(evidence[0].receipt.companionState.agency.mood,'平静');
   await invoke('/api/agency/interest-choice',{...args(a),key:'photography',action:'adopt',expectedRevision:0});
   b=(await invoke('/api/ordinary/start',{workspace:'example'})).sessionId;await invoke('/api/agency/partner-bind',{...args(b),partnerId:partner,expectedRevision:0,confirm:true});
   evidence.push(await send(b,'合成第二轮：换个窗口聊构图。','progress'));assert.equal(evidence[1].receipt.companionState.agency.interests[0].key,'photography');
   assert.equal((await invoke('/api/agency/state',args(a))).interests.items[0].observedTurns,2);
   const c=(await invoke('/api/ordinary/start',{workspace:'example'})).sessionId;evidence.push(await send(c,'合成隔离对照：这是另一段未绑定的聊天。','none'));assert.equal(evidence[2].receipt.companionState.agency.interests.length,0);assert.equal(evidence[2].evaluation.status,'no_change');
   evidence.push(await send(b,'合成第三轮：这个方向暂时放一放。','cooling'));assert.equal((await invoke('/api/agency/state',args(a))).view.interests.length,0);
  }
  await ctx.sessionPersistence.flush();mkdirSync(config.output,{recursive:true});writeFileSync(join(config.output,'SYNTHETIC-POST-TURN-RECEIPTS.json'),JSON.stringify(evidence,null,2),{flag:'wx'});
  finish({result:'passed',presets:presets.map(p=>({id:p.id,broken:p.broken??null})),sessionA:a,sessionB:b,partnerId:partner,resumed:!!config.resumeSessionId,turns:evidence.length,postTurnStatuses:evidence.map(e=>e.evaluation.status),dialogueLengths:evidence.map(e=>e.evaluation.input.dialogue.length),personaCounts:evidence.map(e=>e.receipt.parts.filter(p=>p.category==='identity').length),nativeTurnEvents:true,explicitContinuity:true,interestAdoptionAndGrowth:true,unboundControl:!config.resumeSessionId,worldOutcomeVerified:false});
 }
}
