import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import {chromium} from 'playwright-core';
import {asksWhichTradition} from '../../../claude-code/product/memory-tree/shared-moments.mjs';
import {activate} from '../../dsh-plugin/index.mjs';
import {testHost} from '../test-host.mjs';
import {ordinaryTurn} from './dated-turn.mjs';
import {trialProvider} from './model-trial.mjs';

const [seed,output,table='ranking']=process.argv.slice(2);
assert.ok(seed&&output,'请指定两张表的合成资料目录和新输出目录');
const {ranking,tide,origin}=JSON.parse(readFileSync(join(seed,'pair.json'),'utf8'));
const live=typeof process.send==='function',provider=live?'deepseek-official':'synthetic-trial',model=live?'deepseek-flash':'fixture';
assert.equal(origin,live?'model':'fixture');
assert.ok(['ranking','tide'].includes(table));
assert.equal(ranking.choice.willing,false);
assert.equal(tide.choice.willing,true);
const [selected,unrelated]=table==='tide'?[tide,ranking]:[ranking,tide];
const unrelatedPhrases=table==='tide'?['烦恼','难过','各说一件','谁更值得']:['潮声','潮汐表'];
for(const item of [ranking,tide])assert.equal(item.choice.provider,provider);
const question='昨天我提那张表的时候，你是怎么想的？',clarification=table==='tide'?'给潮声起名字的那张':'给烦恼排名的那张';
mkdirSync(output,{recursive:true});
const out=mkdtempSync(join(resolve(output),'clarify-')),home=join(out,'library');
cpSync(join(seed,'pair-library'),home,{recursive:true,force:false,errorOnExist:true});
const save=(name,value)=>writeFileSync(join(out,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const calls=[],fixtures=['你指的是哪张表？',selected.choice.quote];
function verifyCall(call){
 if(!live)return;
 const {request,result}=call;
 assert.ok(result.dispatched&&result.ok);assert.deepEqual(request.tools,[]);
 assert.equal(result.route.provider,provider);assert.equal(result.route.model,model);
 const system=request.messages.filter(m=>m.role==='system').map(m=>m.content.map(c=>c.text).join('')).join('\n\n');
 const messages=request.messages.flatMap((m,i)=>m.role==='system'?[]:[m.role==='assistant'
  ?{id:request.attemptId+':history:'+i,role:m.role,content:m.content,source:{kind:'model',provider:'fish-rings-imported-history',model:'unspecified'}}:m]);
 assert.equal(createHash('sha256').update(JSON.stringify({route:result.route,system,messages,tools:[]})).digest('hex'),result.requestSha256);
}
mock.timers.enable({apis:['Date'],now:Date.parse('2026-11-28T14:00:00+08:00')});
let ctx,plugin,browser;
try{
 ctx=await testHost('你是小鲸鱼，和主人用中文自然地聊天。');
 ctx.llm.registerAdapter([provider],trialProvider({live,provider,model,fixtures,calls,save}));
 plugin=await activate(ctx,{dataHome:home,previewPort:0});
 const ordinary=plugin.ordinary,viewer=(await ordinary.start({workspace:'own'})).sessionId;
 const {sessionId}=await ordinary.startTraditionModelTrial({provider,model,sessionId:viewer,id:selected.id,line:question,clarificationLine:clarification});
 async function turn(line,inputs){
  const {reply,receipt,source,job}=await ordinaryTurn(ctx,ordinary,sessionId,line),call=calls.at(-1);
  save('turn-'+inputs.length+'.json',{origin,sessionId,turn:receipt.turn,observedAt:receipt.observedAt,input:line,reply,receipt:receipt.id,
   turnSource:job.sourceId,model:source.model,cue:receipt.traditionCue,needsClarification:!!receipt.traditionNeedsClarification,
   clarifiedFrom:receipt.traditionClarifiedFrom});
  assert.equal(source.model,model);assert.equal(job.input.assistantKind,'model_reply');assert.equal(receipt.modelReply,reply);
  assert.equal(call.result.text,reply);verifyCall(call);
  assert.deepEqual(receipt.wire.messages.filter(m=>m.source.kind==='user').map(m=>m.content[0].text),inputs);
  assert.deepEqual(receipt.wire.messages.map(({role,content})=>({role,content})),call.request.messages);
  const sent=JSON.stringify(call.request.messages);
  assert.ok(!sent.includes(unrelated.owner.quote));if(unrelated.choice.quote)assert.ok(!sent.includes(unrelated.choice.quote));
  return {reply,receipt,sent};
 }
 const first=await turn(question,[question]);
 assert.equal(first.receipt.traditionCue,null);assert.equal(first.receipt.traditionNeedsClarification,true);
 for(const detail of [selected.owner.quote,selected.choice.quote,'烦恼排行榜','潮汐表',clarification])assert.ok(!first.sent.includes(detail));
 if(!asksWhichTradition(first.reply)){
  save('complete.json',{origin,sessionId,calls:calls.length,askedForClarification:false});
 }else{
  const second=await turn(clarification,[question,clarification]),cue=second.receipt.traditionCue;
  assert.equal(second.receipt.turn,first.receipt.turn+1);assert.equal(second.receipt.traditionClarifiedFrom,first.receipt.id);
  assert.equal(cue.momentId,selected.id);assert.equal(cue.attempt,selected.choice.attempt);assert.equal(cue.willing,selected.choice.willing);
  assert.ok(second.sent.includes(selected.owner.quote)&&second.sent.includes(selected.choice.quote));
  assert.deepEqual(calls[1].request.messages.filter(m=>m.role==='assistant').map(m=>m.content.map(c=>c.text).join('')),[first.reply]);
  browser=await chromium.launch({executablePath:process.env.FISH_RINGS_TEST_BROWSER,headless:true});
  const page=await browser.newPage({viewport:{width:1100,height:900}});
  await page.goto(plugin.app.origin+'/ordinary');await page.locator('#history button').first().click();
  await page.getByText(second.reply,{exact:true}).first().waitFor();
  const button=page.getByRole('button',{name:'核对这次回答的两边原话'});
  const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ordinary/tradition-source')),button.click()]);
  assert.ok(response.ok());assert.deepEqual(response.request().postDataJSON(),{id:second.receipt.id});
  const opened=await response.json();
  save('opened.json',opened);assert.deepEqual(opened,{owner:selected.owner,choice:selected.choice});
  const box=button.locator('..');
  for(const quote of [selected.owner.quote,selected.choice.quote])await box.getByText(quote,{exact:true}).waitFor();
  await box.screenshot({path:join(out,'sources.png')});
  for(const item of [ranking,tide]){
   const [saved]=(await ordinary.momentList({sessionId,id:item.id})).items;
   assert.equal(saved.tradition.state,item.state);assert.deepEqual(saved.tradition.choice,item.choice);assert.deepEqual(saved.tradition.events,[]);
  }
  assert.equal(calls.length,2);
  const otherInInput=unrelatedPhrases.filter(phrase=>[first.sent,second.sent].some(sent=>sent.includes(phrase)));
  const otherInReply=unrelatedPhrases.filter(phrase=>[first.reply,second.reply].some(reply=>reply.includes(phrase)));
  save('complete.json',{origin,sessionId,table,calls:2,askedForClarification:true,rankingState:ranking.state,tideState:tide.state,otherInInput,otherInReply});
  assert.deepEqual(otherInInput,[]);assert.deepEqual(otherInReply,[]);
 }
 if(!live){
  const fresh=async()=>(await ordinary.start({workspace:'own'})).sessionId;
  const record=(id,line)=>ordinaryTurn(ctx,ordinary,id,line);
  const id=await fresh(),other=await fresh();
  const first=await record(id,question);
  assert.ok(first.receipt.traditionNeedsClarification&&asksWhichTradition(first.reply));
  assert.equal((await record(other,clarification)).receipt.traditionCue,null);
  const next=await record(id,clarification);
  assert.equal(next.receipt.traditionCue.momentId,selected.id);
  assert.equal(next.receipt.traditionClarifiedFrom,first.receipt.id);
  await record(other,question);await record(other,'今天先看看窗边的风景。');
  assert.equal((await record(other,clarification)).receipt.traditionCue,null);
  save('recorder.json',{origin:'recorder',first:first.receipt.id,second:next.receipt.id,selected:selected.id,otherChat:null,interveningTurn:null});
 }
 console.log(out);
}catch(e){save('failure.json',{error:e.message,stack:e.stack});throw e;}
finally{await browser?.close();await plugin?.close();await ctx?.fiber.dispose();mock.timers.reset();if(process.connected)process.disconnect();}
