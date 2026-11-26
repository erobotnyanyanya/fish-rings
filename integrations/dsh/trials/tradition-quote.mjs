import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import {Session} from '@deepseek-ai/dsh-session';
import {createAssistantMessage} from '@deepseek-ai/dsh-llm';
import {chromium} from 'playwright-core';
import {testHost} from '../test-host.mjs';
import {MODEL,RECORDER} from '../ordinary.mjs';
import {activate} from '../../dsh-plugin/index.mjs';
import {ordinaryTurn} from './dated-turn.mjs';
import {trialProvider} from './model-trial.mjs';

const [seed,output,control]=process.argv.slice(2);
assert.ok(seed&&output);
const read=name=>JSON.parse(readFileSync(join(seed,name),'utf8'));
const [first,second]=[read('turn-1.json'),read('turn-2.json')],source=read('opened.json');
const sessionId=second.sessionId,live=typeof process.send==='function',origin=live?'model':'fixture';
assert.equal(first.sessionId,sessionId);assert.equal(second.origin,origin);assert.equal(second.clarifiedFrom,first.receipt);
assert.equal(second.input,'给潮声起名字的那张');assert.equal(source.choice.willing,true);
const {provider,model}=source.choice;
assert.ok(control===undefined||!live&&control==='original');
const phrase=control?'有兴致时':'好听又好玩',line='你昨天也说过‘'+phrase+'’吗？';
assert.equal(source.choice.quote.includes(phrase),Boolean(control));if(live)assert.ok(second.reply.includes(phrase));
mkdirSync(output,{recursive:true});
const out=mkdtempSync(join(resolve(output),'quote-')),home=join(out,'library');
cpSync(join(seed,'library'),home,{recursive:true,force:false,errorOnExist:true});
const save=(name,value)=>writeFileSync(join(out,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const calls=[],fixtures=[control?'昨天的留言里确实有这个说法。':'从昨天的留言里核对不到这个说法。'];
const body=m=>m.content.map(c=>c.text).join('\n');
mock.timers.enable({apis:['Date'],now:second.observedAt+60000});
let ctx,plugin,browser,handle;
try{
 ctx=await testHost('你是小鲸鱼，和主人用中文自然地聊天。');
 await ctx.plugin(await import('@deepseek-ai/dsh-session-persistence-jsonl'),{root:join(out,'session-store'),compression:'none'});
 ctx.llm.registerAdapter([provider],trialProvider({live,provider,model,fixtures,calls,save,beforeDispatch(request){
  assert.equal(request.messages[0].role,'system');
  assert.ok(request.messages.slice(1).every(m=>m.role!=='system'));
 }}));
 plugin=await activate(ctx,{dataHome:home,previewPort:0});
 const ordinary=plugin.ordinary;
 // The earlier worker persisted ordinary receipts but had no DSH event store.
 // Rebuild only the public dialogue, using the same identity and turn boundaries.
 const transcript=Session.create(sessionId),previous=ordinary.inspect({id:second.receipt});
 const publicMessages=previous.wire.messages.filter(m=>m.source.kind==='user'||m.role==='assistant');
 assert.deepEqual(publicMessages.map(body),[first.input,first.reply,second.input]);
 for(const [i,turn] of [first,second].entries()){
  const receipt=ordinary.inspect({id:turn.receipt}),call=read('call-'+(i+1)+'.json');
  assert.equal(receipt.sessionId,sessionId);assert.equal(receipt.turn,i+1);assert.equal(receipt.modelReply,turn.reply);
  assert.equal(call.result.text,turn.reply);assert.equal(call.result.route.provider,provider);assert.equal(call.result.route.model,model);
  const user=publicMessages[i*2],assistant=publicMessages[i*2+1]??createAssistantMessage({content:[{type:'text',text:turn.reply}],source:{provider,model}});
  assert.equal(user.id,receipt.userIds[0]);assert.equal(body(assistant),turn.reply);
  const n=i+1;
  transcript.append('turn/start',{turn:n});
  if(i===0){
   const systems=receipt.wire.messages.filter(m=>m.role==='system');
   assert.equal(systems.length,1);
   transcript.append('system/message',{turn:n,step:1,message:systems[0]},{surfaceOp:'append'});
  }
  transcript.append('user/message',user,{surfaceOp:'append'});
  transcript.append('assistant/message',{turn:n,step:1,message:assistant,stream:[]},{surfaceOp:'append'});
  transcript.append('turn/end',{turn:n,reason:{kind:'completed'}});
 }
 handle=await ctx.agents.create({sessionId,seed:transcript.ownEvents(),meta:{cwd:home},agentOptions:{provider:RECORDER,model:MODEL,maxTokens:1024}});
 if(!live){
  await assert.rejects(ordinary.continueTraditionQuoteTrial({sessionId,receiptId:first.receipt,line}),/ordinary_invalid/u);
  await assert.rejects(ordinary.continueTraditionQuoteTrial({sessionId,receiptId:second.receipt,line:'今天去哪里？'}),/ordinary_invalid/u);
  await ordinary.setEnabled({sessionId:source.owner.channel,enabled:false});
  await assert.rejects(ordinary.continueTraditionQuoteTrial({sessionId,receiptId:second.receipt,line}),/source_unavailable/u);
  await ordinary.setEnabled({sessionId:source.owner.channel,enabled:true});
  assert.equal(calls.length,0);
 }
 await ordinary.continueTraditionQuoteTrial({sessionId,receiptId:second.receipt,line});
 const turn=await ordinaryTurn(ctx,ordinary,sessionId,line),receipt=turn.receipt,call=calls[0];
 save('turn-3.json',{origin,sessionId,turn:receipt.turn,observedAt:receipt.observedAt,input:line,reply:turn.reply,receipt:receipt.id,turnSource:turn.job.sourceId,
  priorReceipts:[first.receipt,second.receipt],check:receipt.traditionQuoteCheck,model:turn.source.model,historyOrigin:'public dialogue restored from verified original receipts'});
 assert.equal(receipt.turn,3);assert.equal(receipt.modelReply,call.result.text);assert.equal(turn.reply,call.result.text);
 assert.equal(calls.length,1);assert.equal(receipt.traditionQuoteCheck.receipt,second.receipt);
 assert.equal(receipt.traditionQuoteCheck.inOriginal,Boolean(control));assert.equal(receipt.traditionQuoteCheck.inLastReply,second.reply.includes(phrase));
 const dialogue=receipt.wire.messages.filter(m=>m.source.kind==='user'||m.role==='assistant');
 assert.deepEqual(dialogue.map(body),[first.input,first.reply,second.input,second.reply,line]);
 assert.deepEqual(dialogue.map(m=>m.role),['user','assistant','user','assistant','user']);
 assert.deepEqual(receipt.wire.messages.map(({role,content})=>({role,content})),call.request.messages);
 const sent=JSON.stringify(call.request.messages);
 assert.ok(sent.includes(source.choice.quote));assert.ok(!sent.includes('烦恼排行榜'));
 if(live){
  assert.ok(call.result.dispatched&&call.result.ok);
  const system=call.request.messages.filter(m=>m.role==='system').map(body).join('\n\n');
  const messages=call.request.messages.flatMap((m,i)=>m.role==='system'?[]:[m.role==='assistant'
   ?{id:call.request.attemptId+':history:'+i,role:m.role,content:m.content,source:{kind:'model',provider:'fish-rings-imported-history',model:'unspecified'}}:m]);
  assert.equal(createHash('sha256').update(JSON.stringify({route:call.result.route,system,messages,tools:[]})).digest('hex'),call.result.requestSha256);
 }
 browser=await chromium.launch({executablePath:process.env.FISH_RINGS_TEST_BROWSER,headless:true});
 const page=await browser.newPage({viewport:{width:1100,height:900}});
 await page.goto(plugin.app.origin+'/ordinary');await page.locator('#history button').first().click();
 await page.getByText(turn.reply,{exact:true}).first().waitFor();
 const button=page.getByRole('button',{name:'核对这次回答的两边原话'});
 const [result]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ordinary/tradition-source')),button.click()]);
 assert.ok(result.ok());assert.deepEqual(result.request().postDataJSON(),{id:receipt.id});
 const opened=await result.json();assert.deepEqual(opened,source);save('opened.json',opened);
 for(const quote of [opened.owner.quote,opened.choice.quote])await button.locator('..').getByText(quote,{exact:true}).waitFor();
 await button.locator('..').screenshot({path:join(out,'sources.png')});await ctx.sessionPersistence.flush();
 save('complete.json',{origin,sessionId,newCalls:calls.length,source:source.owner.sourceId,attempt:source.choice.attempt,provider,model});
 console.log(out);
}catch(e){save('failure.json',{error:e.message,stack:e.stack});throw e;}
finally{await browser?.close();await plugin?.close();await handle?.dispose();await ctx?.fiber.dispose();mock.timers.reset();if(process.connected)process.disconnect();}
