import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {startWorkbench} from '../claude-code/product/memory-tree/server.mjs';
import {RUNS} from '../claude-code/product/memory-tree/index.mjs';
import {testHost} from '../integrations/dsh/test-host.mjs';
import {startOneBotLab} from '../integrations/dsh/onebot-lab.mjs';

const SENTENCES=['约好周六去码头','后来改成周日','那相机还要带吗'];
const PRECONDITION='测试前置：空库中已确认的计划。周六去码头。';

function event(room,id,text,user=7101){
 const key=room.split(':')[0];
 return {post_type:'message',message_type:key,sub_type:'friend',self_id:900000,user_id:user,message_id:id,time:1805472000,message:[{type:'text',data:{text}}],raw_message:text,sender:{nickname:'合成测试者'}};
}
function sentText(action){
 const message=action?.params?.message;
 const parts=Array.isArray(message)?message:(typeof message==='string'?[{type:'text',data:{text:message}}]:[]);
 return parts.filter(part=>part.type==='text').map(part=>part.data?.text??'').join('\n');
}
async function prepareLibrary(dir){
 const dataHome=join(dir,'home'),root=join(dataHome,'owner');
 const app=await startWorkbench({root,dataHome,listen:false});
 await app.invoke('/api/library/work-budget',{limit:100});
 await app.invoke('/api/library/work-budget',{economyMode:true});
 const prepared=await app.invoke('/api/init/prepare',{identity:{name:'合成小蓝',role:'隔离测试伙伴',relationship:'人工合成',principles:'诚实核对原话',voice:'简短'},files:[{name:'synthetic.txt',kind:'reference',bytesBase64:Buffer.from('合成身份，不含码头计划。').toString('base64')}],expectedPlanId:null,baseSnapshotId:null});
 const chunk=prepared.documents[0].chunks[0];
 const preview=await app.invoke('/api/init/preview',{planId:prepared.id,selections:[{chunkId:chunk.id,title:'合成身份',text:chunk.text,topic:'身份'}]});
 await app.invoke('/api/init/publish',{planId:prepared.id,confirmed:true,previewHash:preview.preview.hash});
 const source=await app.invoke('/api/original',{text:PRECONDITION,operationId:randomUUID()});
 const state=await app.invoke('/api/state',{});
 const draft=await app.invoke('/api/draft',{title:'码头计划',text:'周六去码头',topic:'计划',path:'plans/dock-visit.md',sourceIds:[source.eventId],baseSnapshotId:state.current.snapshotId,expectedDraftId:null});
 await app.invoke('/api/check',{candidateId:draft.candidateId});
 const published=await app.invoke('/api/publish',{candidateId:draft.candidateId});
 return {app,root,dataHome,preconditionSource:source.eventId,generation:published.generation};
}
async function openLab(ctx,root,app,rooms){
 const channels=new Map(rooms.map(room=>[room,app]));
 return startOneBotLab(ctx,{dataHome:join(root,'bridge'),channels,ownerUserIds:[7101,7102]});
}
async function say(lab,room,id,text){
 const before=lab.decisions.length+lab.failures.length;
 await lab.event(event(room,id,text,Number(room.split(':')[1])));
 assert.equal(lab.failures.length,0,JSON.stringify(lab.failures.at(-1)));
 assert.ok(lab.decisions.length+lab.failures.length>before);
 await lab.ordinary.waitEvaluations();
 const decision=lab.decisions.at(-1);
 const receipt=decision.receiptId?lab.ordinary.inspect({id:decision.receiptId}):null;
 const reply=sentText([...lab.actions].reverse().find(action=>['send_msg','send_private_msg'].includes(action.action)));
 const captures=lab.ordinary.state().captures.filter(item=>item.error);
 assert.equal(captures.length,0,'记录器轮次没有保存：'+JSON.stringify(captures));
 return {decision,receipt,reply};
}
function sessionId(lab,room){
 const found=lab.ordinary.state().sessions.find(item=>item.workspace==='onebot:'+room);
 assert.ok(found,'缺少会话 '+room);
 return found.id;
}
async function progress(app,scope){return app.invoke('/api/manage/round-progress',{scope});}
function cameraStatus(official,draft){
 const blob=[official??'',draft??''].join('\n');
 assert.doesNotMatch(blob,/必须带|不用带/u);
 return '待确认';
}

async function successRun(ctx,dir){
 const {app,generation}=await prepareLibrary(dir);
 await app.invoke('/api/manage/settings',{autoOrganize:true,roundSettlement:true,holdRoundDraft:true,dreamSteps:2});
 const settings=await app.invoke('/api/manage/state',{});
 assert.equal(settings.settings.dreamSteps,2);
 assert.equal(settings.settings.roundSettlement,true);
 const lab=await openLab(ctx,dir,app,['private:7101','private:7102']);
 try{
  lab.ordinary.setFirstTurnToolCalls(2);
  const first=await say(lab,'private:7101',1,SENTENCES[0]);
  const scope=sessionId(lab,'private:7101');
  let now=await progress(app,scope);
  assert.equal(now.line,'1 / 0 / 1');
  assert.ok(now.rounds[0].toolCalls>=2,'第一轮工具调用 '+now.rounds[0].toolCalls);
  assert.equal(now.batch,null);
  assert.equal(now.officialDay,'周六');
  assert.equal(first.decision.status,'processed');
  lab.ordinary.setFirstTurnToolCalls(0);
  await say(lab,'private:7101',2,SENTENCES[1]);
  now=await progress(app,scope);
  assert.equal(now.line,'2 / 0 / 2');
  assert.equal(now.batch.status,'drafted');
  assert.equal(now.batch.outputKind,'simulated-local-organizer');
  assert.equal(now.batch.modelCalls,0);
  assert.equal(now.officialDay,'周六');
  assert.equal(now.batch.officialDayAtDraft,'周六');
  assert.equal(now.batch.draftDay,'周日');
  assert.equal(now.batch.draftText,'周日去码头');
  assert.equal(now.officialText,'周六去码头');
  const third=await say(lab,'private:7101',3,SENTENCES[2]);
  now=await progress(app,scope);
  assert.equal(now.line,'3 / 0 / 3');
  assert.equal(now.officialDay,'周六');
  assert.equal(now.settled,0);
  const held={line:now.line,officialDay:now.officialDay,draftDay:now.batch.draftDay,draftText:now.batch.draftText,officialText:now.officialText};
  const usable=third.receipt.parts.filter(part=>['conversation','memory'].includes(part.category)).map(part=>({category:part.category,text:part.text}));
  assert.equal(third.receipt.status,'recorded');
  assert.ok(third.receipt.wireSha256);
  assert.ok(usable.some(part=>part.text.includes(SENTENCES[0])));
  assert.ok(usable.some(part=>part.text.includes(SENTENCES[1])));
  assert.ok(usable.some(part=>part.text.includes(SENTENCES[2])));
  assert.ok(!usable.some(part=>/unknown tool/u.test(part.text)));
  const camera=cameraStatus(now.officialText,now.batch.draftText);
  const receipt={id:third.receipt.id,status:third.receipt.status,provider:third.receipt.wire?.provider,reply:third.reply,wireSha256:third.receipt.wireSha256,usable,camera,rounds:now.rounds.map(round=>({index:round.index,userText:round.userText,sourceId:round.sourceId,toolCalls:round.toolCalls}))};
  assert.ok(receipt.reply.includes('本地记录器已收到这一轮输入'));
  for(const round of now.rounds)assert.equal(typeof round.sourceId,'string');
  const released=await app.invoke('/api/manage/round-release',{scope});
  assert.equal(released.line,'3 / 2 / 1');
  assert.equal(released.officialDay,'周日');
  assert.equal(released.officialText,'周日去码头');
  assert.equal(released.generation,generation+1);
  assert.equal(released.batch.status,'published');
  assert.doesNotMatch(released.officialText,/必须带|不用带/u);
  const again=await app.invoke('/api/manage/round-retry',{scope});
  assert.equal(again.generation,released.generation);
  assert.equal(again.line,'3 / 2 / 1');
  const duplicate=await say(lab,'private:7101',3,SENTENCES[2]);
  assert.equal(duplicate.decision.status,'duplicate');
  assert.equal((await progress(app,scope)).line,'3 / 2 / 1');
  await app.invoke('/api/manage/settings',{autoOrganize:false,roundSettlement:true,holdRoundDraft:false,dreamSteps:2});
  await say(lab,'private:7102',21,'约好周六去码头');
  await say(lab,'private:7102',22,'后来改成周日');
  const other=sessionId(lab,'private:7102');
  const waiting=await progress(app,other);
  assert.equal(waiting.line,'2 / 0 / 2');
  assert.equal(waiting.batch,null);
  assert.equal((await progress(app,scope)).line,'3 / 2 / 1');
  const manual=await app.invoke('/api/manage/round-manual',{scope:other});
  assert.equal(manual.line,'2 / 2 / 0');
  assert.equal(manual.batch.status,'no_change');
  assert.equal(manual.generation,released.generation);
  assert.equal(manual.officialText,'周日去码头');
  return {precondition:PRECONDITION,held,receipt,published:{line:released.line,generation:released.generation,officialDay:released.officialDay,officialText:released.officialText,snapshotId:released.snapshotId},duplicateIgnored:true,secondSession:{beforeManual:waiting.line,afterManual:manual.line,status:manual.batch.status,generation:manual.generation}};
 }finally{await lab.close();await app.close();}
}

async function failureRun(ctx,dir){
 const {app,root,dataHome,generation}=await prepareLibrary(dir);
 await app.invoke('/api/manage/settings',{autoOrganize:true,roundSettlement:true,holdRoundDraft:false,dreamSteps:2});
 const lab=await openLab(ctx,dir,app,['private:7101']);
 let scope,failed;
 try{
  app.armRoundPublishFailure();
  lab.ordinary.setFirstTurnToolCalls(2);
  await say(lab,'private:7101',11,SENTENCES[0]);
  lab.ordinary.setFirstTurnToolCalls(0);
  await say(lab,'private:7101',12,SENTENCES[1]);
  scope=sessionId(lab,'private:7101');
  failed=await progress(app,scope);
  assert.equal(failed.line,'2 / 0 / 2');
  assert.equal(failed.batch.status,'failed');
  assert.equal(failed.batch.error,'round_publish_failed');
  assert.equal(failed.officialDay,'周六');
  assert.equal(failed.officialText,'周六去码头');
  assert.equal(failed.generation,generation);
  await say(lab,'private:7101',13,SENTENCES[2]);
  failed=await progress(app,scope);
  assert.equal(failed.line,'3 / 0 / 3');
  assert.equal(failed.settled,0);
  assert.equal(failed.officialDay,'周六');
 }finally{await lab.close();await app.close();}
 const restarted=await startWorkbench({root,dataHome,listen:false});
 try{
  const after=await restarted.invoke('/api/manage/round-progress',{scope});
  assert.equal(after.line,'3 / 2 / 1');
  assert.equal(after.officialDay,'周日');
  assert.equal(after.officialText,'周日去码头');
  assert.equal(after.generation,generation+1);
  assert.equal(after.batch.status,'published');
  const repeated=await restarted.invoke('/api/manage/round-retry',{scope});
  assert.equal(repeated.generation,after.generation);
  assert.equal(repeated.line,'3 / 2 / 1');
  return {failed:{line:failed.line,status:failed.batch.status,error:failed.batch.error,officialDay:failed.officialDay,officialText:failed.officialText,generation:failed.generation},restarted:{line:after.line,officialDay:after.officialDay,officialText:after.officialText,generation:after.generation,snapshotId:after.snapshotId},retriedGeneration:repeated.generation};
 }finally{await restarted.close();}
}

mkdirSync(RUNS,{recursive:true});
const root=mkdtempSync(join(RUNS,'letta-round-'));
const ctx=await testHost();
try{
 const success=await successRun(ctx,join(root,'success'));
 const failure=await failureRun(ctx,join(root,'failure'));
 const result={result:'passed',realQQ:false,realModelCalls:0,organizer:'simulated-local-organizer',recorder:'fish-rings-local-recorder',sentences:SENTENCES,success,failure};
 writeFileSync(join(root,'ROUND-ORGANIZE-RESULT.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify(result,null,2));
}finally{await ctx.fiber.dispose();}
