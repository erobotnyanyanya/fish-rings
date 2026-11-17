// Backend integration probe for a disposable, recorder-only full DSH profile.
// This is not browser automation or a UI acceptance claim. Never mount in a
// daily profile: it creates synthetic sessions in the configured evidence root.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
export const name='fish-rings-profile-probe';
export const inject=['connection','agentPresets','sessionController','agents','sessionPersistence','workspaceRegistry'];
export function apply(ctx,config){
 const timer=setTimeout(()=>run().catch(e=>finish({result:'failed',error:e.message,diagnostic:e.cause,stack:e.stack})),3500);
 ctx.effect(()=>()=>clearTimeout(timer));
 function finish(value){mkdirSync(config.output,{recursive:true});writeFileSync(join(config.output,'PROFILE-PROBE.json'),JSON.stringify({at:new Date().toISOString(),browserUi:'not_run',...value},null,2),{flag:'wx'});}
 async function run(){
  const presets=await ctx.agentPresets.list();
  assert.ok(presets.length>0);assert.ok(presets.every(p=>!p.broken),JSON.stringify(presets));
  const native=await ctx.sessionController.create({cwd:config.output});
  assert.ok(ctx.agents.get(native.sessionId));
  const handler=ctx.connection.createSharedFetchHandler('/api');
  async function invoke(path,body={}){
   const response=await handler.fetch(new Request('http://localhost/api/fish-rings/invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/invoke',payload:{path,body}})}),ctx.connection.browserPeer);
   assert.equal(response.status,200);const envelope=await response.json();assert.equal(envelope.result.ok,true,JSON.stringify(envelope));return envelope.result.value;
  }
  if(config.legacySessionId){
   const count=(await invoke('/api/ordinary/state')).recent.length;
   await invoke('/api/ordinary/open',{sessionId:config.legacySessionId});
   assert.ok(ctx.workspaceRegistry.list().some(w=>w.sessionIds.includes(config.legacySessionId)),'existing owned session membership repaired');
   assert.equal((await invoke('/api/ordinary/state')).recent.length,count,'legacy repair must not send');
  }
  const before=(await invoke('/api/ordinary/state')).recent.length;
  const created=config.resumeSessionId?await invoke('/api/ordinary/open',{sessionId:config.resumeSessionId}):await invoke('/api/ordinary/start',{workspace:'example'});
  if(config.resumeSessionId)assert.equal((await invoke('/api/ordinary/state')).recent.length,before,'opening must not send');
  const agent=ctx.agents.get(created.sessionId);
  if(config.checkAgency&&!config.resumeSessionId){
   await invoke('/api/agency/mood',{workspace:'example',channel:created.sessionId,operationId:randomUUID(),kind:'curiosity',confidence:'low',note:'SYNTHETIC-P012-STATE',sourceIds:[]});
   await invoke('/api/agency/offer',{workspace:'example',channel:created.sessionId,operationId:randomUUID(),kind:'interest',title:'SYNTHETIC-P012-INTEREST',note:'合成摄影话题，未执行任何外部动作。',sourceIds:[],dueAt:Date.now()+3600000});
  }
  const workspace=ctx.workspaceRegistry.list().find(w=>w.sessionIds.includes(created.sessionId));
  assert.ok(workspace,'recorder session must already belong to a DSH workspace before opening the composer');
  const preset=ctx.agentPresets.presetForSession(agent.session);
  assert.equal(preset,(await ctx.agentPresets.resolve()).id);
  // Native DSH's pre-send creation/reuse path must accept the plugin's session.
  if(!config.resumeSessionId){const reused=await ctx.sessionController.create({sessionId:created.sessionId,workspaceId:workspace.id});assert.equal(reused.sessionId,created.sessionId);}
  const receipts=[];
  for(const text of config.resumeSessionId?['火星矿石玉米酥继续']:['海边拍照的计划还记得吗？','火星矿石玉米酥']){
   agent.send({id:randomUUID(),role:'user',source:{kind:'user'},content:[{type:'text',text}]},'next-turn',true);await agent.whenIdle();
   const state=await invoke('/api/ordinary/state');const receipt=await invoke('/api/ordinary/inspect',{id:state.recent[0].id});receipts.push(receipt);
   assert.equal(receipt.status,'recorded',JSON.stringify(receipt));assert.equal(receipt.checks.memoryBlocks,1);assert.ok(receipt.checks.currentDialogueOnce);
   assert.equal(receipt.parts.filter(p=>p.category==='identity').length,1);
  }
  if(!config.resumeSessionId)assert.ok(receipts[0].memories.length>0);
  assert.equal(receipts.at(-1).memories.length,0);
  assert.equal(receipts.at(-1).wire.messages.filter(m=>m.source?.kind==='user').length,config.resumeSessionId?3:2);
  await ctx.sessionPersistence.flush();
  mkdirSync(config.output,{recursive:true});writeFileSync(join(config.output,'SYNTHETIC-RECEIPTS.json'),JSON.stringify(receipts,null,2),{flag:'wx'});
  const {receiveDsh}=await import(pathToFileURL(join(config.packageRoot,'integrations/dsh/client.mjs')));
  const isolated=await receiveDsh(null,{parts:[{id:'synthetic-persona',slot:'section',order:1,text:'Synthetic isolated identity'}],conversation:[{role:'user',content:'Synthetic current input'}]});
  assert.equal(isolated.checks.toolsEmpty,true);assert.equal(isolated.isolation.unexpectedIoAttempts,0);
  if(config.checkAgency){assert.ok(receipts.every(r=>r.companionState?.agency.mood==='好奇'));assert.ok(receipts.every(r=>r.companionState.agency.goals.some(g=>g.title==='SYNTHETIC-P012-INTEREST')));}
  finish({result:'passed',presets:presets.map(p=>({id:p.id,broken:p.broken??null})),nativeSessionCreated:true,nativeSessionReused:!config.resumeSessionId,resumed:!!config.resumeSessionId,legacyMembershipRepaired:!!config.legacySessionId,sessionId:created.sessionId,workspaceId:workspace.id,workspaceTitle:workspace.title,selectedPreset:preset,memoryCounts:receipts.map(r=>r.memories.length),personaBlocks:receipts.map(r=>r.parts.filter(p=>p.category==='identity').length),isolatedWorker:true,modelCalls:0,qq:false});
 }
}
