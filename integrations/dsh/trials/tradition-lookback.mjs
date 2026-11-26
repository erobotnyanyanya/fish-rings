import assert from 'node:assert/strict';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import {chromium} from 'playwright-core';
import {activate} from '../../dsh-plugin/index.mjs';
import {testHost} from '../test-host.mjs';
import {ordinaryTurn} from './dated-turn.mjs';
import {trialProvider} from './model-trial.mjs';

const [seed,output,mode]=process.argv.slice(2);
assert.ok(seed&&output&&['baseline','recall'].includes(mode));
const prior=JSON.parse(readFileSync(join(seed,'reopened.json'),'utf8'));
assert.equal(prior.state,'declined');assert.ok(prior.choice.quote);
const live=typeof process.send==='function',provider=live?'deepseek-official':'synthetic-trial',model=live?'deepseek-flash':'fixture';
assert.equal(prior.choice.provider,provider);
mkdirSync(output,{recursive:true});const out=mkdtempSync(join(resolve(output),'recall-')),dataHome=join(out,'library');
cpSync(join(seed,'library'),dataHome,{recursive:true,force:false,errorOnExist:true});
const save=(file,data)=>writeFileSync(join(out,file),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const question='昨天我提那张表的时候，你是怎么想的？',calls=[];
mock.timers.enable({apis:['Date'],now:Date.parse('2026-11-28T14:00:00+08:00')});
let ctx,plugin,browser;
try{
 ctx=await testHost('你是小鲸鱼，和主人用中文自然地聊天。');
 ctx.llm.registerAdapter([provider],trialProvider({live,provider,model,calls,save,
  fixtures:[mode==='baseline'?'我暂时拿不准。':prior.choice.quote],
  beforeDispatch(request){save('before.json',{stage:'before dispatch',messages:request.messages,tools:request.tools});}
 }));
 plugin=await activate(ctx,{dataHome,previewPort:0});
 const ordinary=plugin.ordinary,viewer=(await ordinary.start({workspace:'own'})).sessionId;
 const [entry]=(await ordinary.momentList({sessionId:viewer,id:prior.id})).items;
 assert.deepEqual(entry.tradition.choice,prior.choice);assert.equal(entry.owner.sourceId,prior.owner.sourceId);
 const {sessionId}=await ordinary.startTraditionModelTrial({provider,model,sessionId:viewer,id:prior.id,line:question});
 assert.notEqual(sessionId,prior.owner.channel);
 const {receipt,reply,source,job}=await ordinaryTurn(ctx,ordinary,sessionId,question);
 assert.equal(source.model,model);assert.equal(receipt.generated,true);assert.equal(job.input.assistantKind,'model_reply');
 assert.equal(calls.length,1);const {request,result}=calls[0];assert.equal(result.text,reply);assert.equal(receipt.modelReply,reply);
 assert.deepEqual(receipt.wire.messages.filter(m=>m.source.kind==='user').map(m=>m.content[0].text),[question]);
 assert.deepEqual(receipt.wire.messages.map(({role,content})=>({role,content})),request.messages);
 const sent=JSON.stringify(request.messages),hasChoice=sent.includes(prior.choice.quote);
 const raw={origin:live?'model':'fixture',mode,sessionId,receipt:receipt.id,observedAt:receipt.observedAt,
  input:question,reply,cue:receipt.traditionCue,containsPriorChoice:hasChoice,sourceId:job.sourceId};
 save('reply.json',raw);
 if(live){
  assert.ok(result.ok&&result.dispatched);assert.equal(result.route.model,model);assert.equal(result.route.provider,provider);
  const system=request.messages.filter(m=>m.role==='system').map(m=>m.content.map(c=>c.text).join('')).join('\n\n');
  const messages=request.messages.filter(m=>m.role!=='system');assert.ok(messages.every(m=>m.role==='user'));
  assert.equal(createHash('sha256').update(JSON.stringify({route:result.route,system,messages,tools:[]})).digest('hex'),result.requestSha256);
 }
 assert.equal(hasChoice,mode==='recall');assert.ok(!sent.includes('玻璃纸'));
 if(mode==='recall'){
  assert.equal(receipt.traditionCue.momentId,prior.id);assert.equal(receipt.traditionCue.attempt,prior.choice.attempt);
  assert.ok(sent.includes(prior.owner.quote));assert.ok(!sent.includes('你和主人都愿意偶尔一起做的事'));
  browser=await chromium.launch({executablePath:process.env.FISH_RINGS_TEST_BROWSER,headless:true});
  const page=await browser.newPage({viewport:{width:1100,height:900}});
  await page.goto(plugin.app.origin+'/ordinary');await page.locator('#history button').first().click();
  const open=page.getByRole('button',{name:'核对这次回答的两边原话'});
  const [res]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ordinary/tradition-source')),open.click()]);
  assert.deepEqual(res.request().postDataJSON(),{id:receipt.id});assert.ok(res.ok());
  const sources=await res.json();assert.deepEqual(sources.owner,prior.owner);assert.deepEqual(sources.choice,prior.choice);
  const box=open.locator('..');await box.getByText(prior.owner.quote,{exact:true}).waitFor();await box.getByText(prior.choice.quote,{exact:true}).waitFor();
  await box.screenshot({path:join(out,'sources.png')});save('opened.json',sources);
  const [after]=(await ordinary.momentList({sessionId,id:prior.id})).items;
  assert.equal(after.tradition.state,'declined');assert.deepEqual(after.tradition.events,[]);
  await ordinary.setEnabled({sessionId:prior.owner.channel,enabled:false});
  await assert.rejects(plugin.app.invoke('/api/ordinary/tradition-source',{id:receipt.id}),/source_unavailable/);
 }
 save('complete.json',{mode,origin:raw.origin,calls:calls.length,moment:prior.id,proposal:prior.owner.sourceId,attempt:prior.choice.attempt,receipt:receipt.id});
 console.log(out);
}catch(e){save('failure.json',{error:e.message,stack:e.stack});throw e;}
finally{await browser?.close();await plugin?.close();await ctx?.fiber.dispose();mock.timers.reset();if(process.connected)process.disconnect();}
