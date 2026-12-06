import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import Database from 'better-sqlite3';
import {startWorkbench} from '../claude-code/product/memory-tree/server.mjs';
import {RUNS} from '../claude-code/product/memory-tree/index.mjs';
import {createRoundSettlement,defaultRoundProposal} from '../claude-code/product/memory-tree/round-settlement.mjs';
import {testHost} from '../integrations/dsh/test-host.mjs';
import {attachOrdinary} from '../integrations/dsh/ordinary.mjs';
import {startOneBotLab} from '../integrations/dsh/onebot-lab.mjs';
const dshRequire=createRequire(new URL('../integrations/dsh/package.json',import.meta.url));
const {createUserMessage}=await import(pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-llm')).href);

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
function dockProposal({officialBody,rounds}){
 const unrelated=rounds.some(round=>round.userText.includes('无关'));
 const saturday=rounds.find(round=>round.userText.includes('约好周六去码头'));
 const moved=rounds.find(round=>round.userText.includes('后来改成周日'));
 if(unrelated||!saturday||!moved||!(officialBody??'').includes('周六')||!(officialBody??'').includes('码头'))return defaultRoundProposal({officialBody});
 return {outputKind:'test-dock-proposal',modelCalls:0,planText:officialBody.replace('周六','周日'),camera:null,cited:[{quote:'约好周六去码头',sourceId:saturday.sourceId},{quote:'后来改成周日',sourceId:moved.sourceId}]};
}
function citedSources(originals){
 return (originals??[]).map(item=>({eventId:item.eventId,saturdayChat:item.text.includes('约好周六去码头')&&!item.text.includes('测试前置'),rescheduleChat:item.text.includes('后来改成周日')&&!item.text.includes('测试前置'),precondition:item.text.includes('测试前置')}));
}

async function successRun(ctx,dir){
 const {app,generation}=await prepareLibrary(dir);
 app.setRoundProposal(dockProposal);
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
  assert.equal(now.batch.outputKind,'test-dock-proposal');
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
  assert.match(third.reply,/本轮找回 0 条记忆/);
  const beforePublish=await app.invoke('/api/state',{});
  const cameraBefore=beforePublish.entries.find(entry=>/待确认|那相机还要带吗/u.test(entry.body??''));
  assert.equal(cameraBefore,undefined);
  const receipt={id:third.receipt.id,status:third.receipt.status,provider:third.receipt.wire?.provider,reply:third.reply,wireSha256:third.receipt.wireSha256,memoryHits:0,cameraEntry:null,thirdRoundSettled:false,usable,rounds:now.rounds.map(round=>({index:round.index,userText:round.userText,sourceId:round.sourceId,toolCalls:round.toolCalls}))};
  assert.ok(receipt.reply.includes('本地记录器已收到这一轮输入'));
  for(const round of now.rounds)assert.equal(typeof round.sourceId,'string');
  const released=await app.invoke('/api/manage/round-release',{scope});
  assert.equal(released.line,'3 / 2 / 1');
  assert.equal(released.officialDay,'周日');
  assert.equal(released.officialText,'周日去码头');
  assert.equal(released.generation,generation+1);
  assert.equal(released.batch.status,'published');
  assert.doesNotMatch(released.officialText,/必须带|不用带/u);
  const sources=citedSources(released.officialOriginals);
  assert.ok(sources.some(item=>item.eventId===now.rounds[0].sourceId&&item.saturdayChat));
  assert.ok(sources.some(item=>item.eventId===now.rounds[1].sourceId&&item.rescheduleChat));
  const afterState=await app.invoke('/api/state',{});
  assert.equal(afterState.entries.find(entry=>/待确认|那相机还要带吗/u.test(entry.body??'')),undefined);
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
  return {precondition:PRECONDITION,held,receipt,published:{line:released.line,generation:released.generation,officialDay:released.officialDay,officialText:released.officialText,snapshotId:released.snapshotId,sources},duplicateIgnored:true,secondSession:{beforeManual:waiting.line,afterManual:manual.line,status:manual.batch.status,generation:manual.generation}};
 }finally{await lab.close();await app.close();}
}

async function failureRun(ctx,dir){
 const {app,root,dataHome,generation}=await prepareLibrary(dir);
 app.setRoundProposal(dockProposal);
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

async function ordinaryRoundCheck(ctx){
 const dataHome=await mkdtempSync(join(RUNS,'ordinary-round-'));
 const app=await startWorkbench({dataHome,root:join(dataHome,'owner'),listen:false});
 const ordinary=await attachOrdinary(ctx,app,{dataHome});app.setOrdinary(ordinary);
 try{
  await app.invoke('/api/library/work-budget',{limit:100,economyMode:true});
  await app.invoke('/api/manage/settings',{autoOrganize:true,roundSettlement:true,holdRoundDraft:true,dreamSteps:2,dreamOnCompaction:false});
  const {sessionId}=await ordinary.start({workspace:'own'});
  ordinary.setFirstTurnToolCalls(2);
  const agent=ctx.agents.get(sessionId);
  agent.send(createUserMessage({content:[{type:'text',text:'我周六想去听钢琴演奏。'}],source:{kind:'user'}}),'next-turn',true);
  await agent.whenIdle();await ordinary.waitEvaluations();
  await new Promise(resolve=>setTimeout(resolve,1500));
  const rounds=await progress(app,sessionId);
  const map=await app.invoke('/api/manage/companion-note-map',{sessionId});
  assert.equal(rounds.line,'1 / 0 / 1');
  assert.ok(rounds.rounds[0].toolCalls>=2);
  assert.equal(rounds.batch,null);
  assert.equal(map.lastRun??null,null);
  return {line:rounds.line,toolCalls:rounds.rounds[0].toolCalls,roundBatch:null,oldRun:map.lastRun??null};
 }finally{await ordinary.close();await app.close();}
}
async function childSettlement(stage,dbPath){
 const tree={async openEntries(){if(stage==='draft-interrupt')process.exit(77);return {entries:[],view:{generation:0}};}};
 const db=new Database(dbPath);
 const settlement=createRoundSettlement(tree,db,{settings:()=>({roundSettlement:true,autoOrganize:true,dreamSteps:1})});
 if(stage==='draft-interrupt')await settlement.note({scope:'a',roundKey:'r',userText:'合成原句',assistantText:'记录完毕'});
 else{await settlement.resume();const manual=await settlement.manual('a');console.log(JSON.stringify({line:manual.line,status:manual.batch?.status??null}));}
 db.close();
}
function interruptCheck(dir){
 const dbPath=join(dir,'interrupt.sqlite'),script=fileURLToPath(import.meta.url);
 const stopped=spawnSync(process.execPath,[script,'draft-interrupt',dbPath],{encoding:'utf8'});
 assert.equal(stopped.status,77,stopped.stderr);
 const recovered=spawnSync(process.execPath,[script,'draft-recover',dbPath],{encoding:'utf8'});
 assert.equal(recovered.status,0,recovered.stderr||recovered.stdout);
 const recoveredLine=recovered.stdout.trim().split(/\r?\n/).at(-1);
 const short=new Database(':memory:');
 const settlement=createRoundSettlement({async openEntries(){return {entries:[],view:{generation:0}};}},short,{settings:()=>({roundSettlement:true,autoOrganize:false,dreamSteps:2})});
 const pending=settlement.note({scope:'a',roundKey:'one',userText:'合成原句',assistantText:'记录完毕'}).then(()=>settlement.manual('a'));
 return pending.then(manual=>{short.close();return {recovered:JSON.parse(recoveredLine),manualBelowThreshold:{line:manual.line,status:manual.batch?.status??null}};});
}

if(process.argv[2]==='draft-interrupt'||process.argv[2]==='draft-recover'){
 await childSettlement(process.argv[2],process.argv[3]);
}else{
mkdirSync(RUNS,{recursive:true});
const root=mkdtempSync(join(RUNS,'letta-round-'));
const ctx=await testHost();
try{
 const ordinary=await ordinaryRoundCheck(ctx);
 const unrelatedDir=mkdtempSync(join(RUNS,'unrelated-'));
 const unrelatedLibrary=await prepareLibrary(unrelatedDir);
 await unrelatedLibrary.app.invoke('/api/manage/settings',{autoOrganize:true,roundSettlement:true,holdRoundDraft:false,dreamSteps:1});
 const unrelatedLab=await openLab(ctx,unrelatedDir,unrelatedLibrary.app,['private:7101']);
 let unrelated;
 try{
  const said=await say(unrelatedLab,'private:7101',41,'球赛后来改成周日，和码头的事无关。');
  const scope=sessionId(unrelatedLab,'private:7101');
  const now=await progress(unrelatedLibrary.app,scope);
  assert.equal(now.officialText,'周六去码头');
  assert.equal(now.batch.status,'no_change');
  assert.equal(now.generation,unrelatedLibrary.generation);
  unrelated={line:now.line,status:now.batch.status,officialText:now.officialText,reply:said.reply};
 }finally{await unrelatedLab.close();await unrelatedLibrary.app.close();}
 const drafting=await interruptCheck(root);
 assert.equal(drafting.recovered.line,'1 / 1 / 0');
 assert.equal(drafting.recovered.status,'no_change');
 assert.equal(drafting.manualBelowThreshold.line,'1 / 1 / 0');
 assert.equal(drafting.manualBelowThreshold.status,'no_change');
 const success=await successRun(ctx,join(root,'success'));
 const failure=await failureRun(ctx,join(root,'failure'));
 const result={result:'passed',realQQ:false,realModelCalls:0,recorder:'fish-rings-local-recorder',sentences:SENTENCES,ordinary,unrelated,drafting,success,failure};
 writeFileSync(join(root,'ROUND-ORGANIZE-RESULT.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify(result,null,2));
}finally{await ctx.fiber.dispose();}
}
