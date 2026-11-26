import assert from 'node:assert/strict';
import {cpSync,globSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import {chromium} from 'playwright-core';
import {activate} from '../../dsh-plugin/index.mjs';
import {MEMORY_SOURCE} from '../ordinary.mjs';
import {testHost} from '../test-host.mjs';
import {ordinaryTurn} from './dated-turn.mjs';
import {trialProvider} from './model-trial.mjs';
import {openTraditionEvidence,verifyPreparedTrial} from './tradition-evidence.mjs';

const [seed,output]=process.argv.slice(2);
assert.ok(seed&&output,'请指定第三轮的会话存档及新输出目录');
const read=name=>JSON.parse(readFileSync(join(seed,name),'utf8'));
const prior=read('turn-3.json'),source=read('opened.json'),previousCall=read('call-1.json');
const live=typeof process.send==='function',origin=live?'model':'fixture';
const {sessionId}=prior,{provider,model}=source.choice;
const phrase='好听又好玩',line='你刚才说‘好听又好玩’有四个字，你再数数？';
assert.equal(prior.origin,origin);assert.equal(prior.turn,3);assert.equal(prior.check.phrase,phrase);
assert.equal(prior.reply,previousCall.result.text);assert.ok(!source.choice.quote.includes(phrase));
if(live){verifyPreparedTrial(previousCall);assert.ok(prior.reply.includes('四个字')&&prior.check.inLastReply);}
mkdirSync(output,{recursive:true});
const out=mkdtempSync(join(resolve(output),'recount-')),home=join(out,'library'),sessions=join(out,'session-store');
for(const folder of ['library','session-store'])cpSync(join(seed,folder),join(out,folder),{recursive:true,force:false,errorOnExist:true});
const save=(name,value)=>writeFileSync(join(out,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
// Some archived trials seeded two message-only turns. Complete their step boundaries
// in the isolated copy, retaining all message IDs, text, third-turn events and links.
function completeArchivedSteps(){
 const files=globSync('*/'+sessionId+'/session.v4.jsonl',{cwd:sessions});
 assert.equal(files.length,1);
 const file=join(sessions,files[0]);
 const [header,...events]=readFileSync(file,'utf8').trimEnd().split(/\r?\n/u).map(row=>JSON.parse(row));
 assert.equal(header.id,sessionId);assert.equal(header.version,4);
 const end=events.findIndex(e=>e.type==='session/end-seed');
 assert.ok(end>0);
 const prefix=events.slice(0,end).map(e=>e.type);
 if(prefix.includes('step/start'))return false;
 assert.deepEqual(prefix,['turn/start','system/message','user/message','assistant/message','turn/end','turn/start','user/message','assistant/message','turn/end']);
 const updated=[],indices=new Map();
 const boundary=(type,e)=>updated.push({type,seq:updated.length,time:e.time,data:{turn:e.data.turn,step:1}});
 for(const [i,event] of events.entries()){
  assert.equal(event.seq,i);
  if(i<end&&event.type==='turn/end')boundary('step/end',event);
  const row={...event,seq:updated.length};
  indices.set(event.seq,row.seq);
  const remap=n=>{assert.ok(indices.has(n));return indices.get(n);};
  if(typeof event.surfaceOp==='object'){
   assert.equal(event.surfaceOp.op,'replace');
   row.surfaceOp={...event.surfaceOp,startSeq:remap(event.surfaceOp.startSeq),endSeq:remap(event.surfaceOp.endSeq)};
  }
  if(event.sourceEventSeqs)row.sourceEventSeqs=event.sourceEventSeqs.map(remap);
  updated.push(row);
  if(i<end&&event.type==='turn/start')boundary('step/start',event);
 }
 writeFileSync(file,[header,...updated].map(row=>JSON.stringify(row)).join('\n')+'\n');
 return true;
}
const repairedSteps=completeArchivedSteps();
const calls=[],body=m=>m.content.map(c=>c.text).join('\n');
const publicText=messages=>messages.filter(m=>m.source?.kind==='user'||m.role==='assistant').map(m=>({role:m.role,text:body(m)}));
mock.timers.enable({apis:['Date'],now:prior.observedAt+60000});
let ctx,plugin,browser;
try{
 ctx=await testHost('你是小鲸鱼，和主人用中文自然地聊天。');
 await ctx.plugin(await import('@deepseek-ai/dsh-session-persistence-jsonl'),{root:sessions,compression:'none'});
 ctx.llm.registerAdapter([provider],trialProvider({live,provider,model,calls,save,fixtures:['本地模拟的第四轮回复。'],beforeDispatch(request){
  assert.ok(request.messages.every(m=>!/五个字|5个字/u.test(body(m))));
 }}));
 plugin=await activate(ctx,{dataHome:home,previewPort:0});
 const ordinary=plugin.ordinary;
 await ordinary.open({sessionId});
 const old=ordinary.inspect({id:prior.receipt});
 assert.equal(old.sessionId,sessionId);assert.equal(old.modelReply,prior.reply);
 const history=[...publicText(old.wire.messages),{role:'assistant',text:prior.reply}];
 assert.equal(history.length,6);assert.deepEqual(publicText(ctx.agents.get(sessionId).session.deriveMessages()),history);
 if(!live){
  const arm=(receiptId,text)=>ordinary.continueTraditionQuoteTrial({sessionId,receiptId,line:text});
  await assert.rejects(arm(prior.receipt,line.replace(phrase,'窗边的表')),/ordinary_invalid/u);
  await assert.rejects(arm(prior.priorReceipts[1],line),/ordinary_invalid/u);
  await ordinary.setEnabled({sessionId:source.owner.channel,enabled:false});
  await assert.rejects(arm(prior.receipt,line),/source_unavailable/u);
  await ordinary.setEnabled({sessionId:source.owner.channel,enabled:true});
 }
 await ordinary.continueTraditionQuoteTrial({sessionId,receiptId:prior.receipt,line});
 const turn=await ordinaryTurn(ctx,ordinary,sessionId,line),receipt=turn.receipt,call=calls[0];
 save('turn-4.json',{origin,sessionId,turn:receipt.turn,observedAt:receipt.observedAt,input:line,reply:turn.reply,receipt:receipt.id,
  turnSource:turn.job.sourceId,priorReceipt:prior.receipt,sourceReceipt:receipt.traditionRecountFrom,model:turn.source.model});
 assert.equal(calls.length,1);assert.equal(receipt.turn,4);assert.equal(receipt.traditionRecountFrom,prior.receipt);
 assert.equal(receipt.modelReply,turn.reply);assert.equal(call.result.text,turn.reply);
 assert.deepEqual(publicText(receipt.wire.messages),[...history,{role:'user',text:line}]);
 assert.deepEqual(receipt.wire.messages.map(({role,content})=>({role,content})),call.request.messages);
 const fresh=receipt.wire.messages.filter(m=>m.source?.kind===MEMORY_SOURCE);
 assert.equal(fresh.length,1);
 for(const term of [phrase,'五个字','5个字',source.choice.quote,'烦恼排行榜'])assert.ok(!body(fresh[0]).includes(term));
 if(live)verifyPreparedTrial(call);
 browser=await chromium.launch({executablePath:process.env.FISH_RINGS_TEST_BROWSER,headless:true});
 save('opened.json',await openTraditionEvidence(browser,{preview:plugin.app.origin,reply:turn.reply,receiptId:receipt.id,source,out}));
 await ctx.sessionPersistence.flush();
 save('complete.json',{origin,sessionId,turn:4,repairedSteps,newCalls:calls.length,restoredPublicMessages:history.length,source:source.owner.sourceId,attempt:source.choice.attempt,provider,model});
 console.log(out);
}catch(e){save('failure.json',{error:e.message,stack:e.stack});throw e;}
finally{await browser?.close();await plugin?.close();await ctx?.fiber.dispose();mock.timers.reset();if(process.connected)process.disconnect();}
