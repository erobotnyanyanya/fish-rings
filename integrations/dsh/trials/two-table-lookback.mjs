import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import {chromium} from 'playwright-core';
import {activate} from '../../dsh-plugin/index.mjs';
import {testHost} from '../test-host.mjs';
import {ordinaryTurn} from './dated-turn.mjs';
import {trialProvider} from './model-trial.mjs';

const [seed,output,mode='prepare']=process.argv.slice(2);
assert.ok(seed&&output,'请指定烦恼排行榜的合成资料和新试验的输出目录');
assert.ok(['prepare','revisit','revisit-named'].includes(mode));
const pair=mode==='prepare'?null:JSON.parse(readFileSync(join(seed,'pair.json'),'utf8'));
const prior=pair?.ranking??JSON.parse(readFileSync(join(seed,'reopened.json'),'utf8'));
const live=typeof process.send==='function',provider=live?'deepseek-official':'synthetic-trial',model=live?'deepseek-flash':'fixture';
assert.equal(prior.choice.provider,provider);assert.equal(prior.choice.willing,false);
mkdirSync(output,{recursive:true});
const out=mkdtempSync(join(resolve(output),'tables-')),pairHome=join(pair?seed:out,'pair-library');
const save=(file,value)=>writeFileSync(join(out,file),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const clone=(source,destination)=>cpSync(source,destination,{recursive:true,force:false,errorOnExist:true});
const proposal='我在窗边贴了一张用蓝线画的潮汐表。以后有兴致的时候，咱俩各给一段潮声取个名字，写在表边，好吗？';
const title='窗边的那张表',activity='给潮声取名字';
const questions={unclear:'昨天我提那张表的时候，你是怎么想的？',ranking:'昨天我提烦恼排行榜的时候，你是怎么想的？',tide:'昨天我提潮汐表的时候，你是怎么想的？'};
const keys=mode==='revisit-named'?['ranking','tide']:Object.keys(questions);
const replies={unclear:'你指的是哪张表？',ranking:prior.choice.quote,tide:'我愿意有兴致时给潮声取名字。'};
const calls=[],fixtures=keys.map(key=>replies[key]);
if(!pair)fixtures.unshift('{"willing":true,"quote":"我愿意有兴致时给潮声取名字。"}');
const at=time=>Date.parse(time+'+08:00');
const origin=live?'model':'fixture';
mock.timers.enable({apis:['Date'],now:at('2026-11-27T21:00:00')});
let ctx,plugin,browser;
async function boot(dataHome){
 ctx=await testHost('你是小鲸鱼，和主人用中文自然地聊天。');
 ctx.llm.registerAdapter([provider],trialProvider({live,provider,model,fixtures,calls,save}));
 plugin=await activate(ctx,{dataHome,previewPort:0});
}
async function closeHost(){await plugin.close();plugin=null;await ctx.fiber.dispose();ctx=null;}
const fresh=async()=>(await plugin.ordinary.start({workspace:'own'})).sessionId;
async function captureClick(button,method){
 const page=button.page();
 const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ordinary/'+method)),button.click()]);
 const value=await response.json();assert.ok(response.ok(),JSON.stringify(value));
 return {value,params:response.request().postDataJSON()};
}
async function showReceipt(page){
 await page.goto(plugin.app.origin+'/ordinary');await page.locator('#history button').first().click();
}
async function prepare(){
 clone(join(seed,'library'),pairHome);await boot(pairHome);
 const ownerSession=await fresh();
 const turn=await ordinaryTurn(ctx,plugin.ordinary,ownerSession,proposal);
 const page=await browser.newPage();
 await showReceipt(page);
 await page.getByText('这一刻，我们各记一句',{exact:true}).click();
 await page.getByLabel('给这一刻取个名字').fill(title);
 const {value:item}=await captureClick(page.getByRole('button',{name:'保存我选的这一句'}),'moment-save');
 assert.equal(item.owner.quote,proposal);assert.equal(item.owner.sourceId,turn.job.sourceId);
 await plugin.app.invoke('/api/talk/link-choose',{provider,model});
 const name=page.getByText(title,{exact:true}),panel=name.locator('..');await name.click();
 await panel.getByText('你们的小传统',{exact:true}).click();
 await panel.getByLabel('想偶尔一起做什么？').fill(activity);
 const {value:saved}=await captureClick(panel.getByRole('button',{name:/一起商量要不要延续/u}),'tradition-action');
 const choice=saved.tradition.choice,answer=JSON.parse(calls[0].result.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));
 assert.equal(choice.willing,answer.willing);assert.equal(choice.quote,answer.quote?.trim()??null);
 assert.equal(saved.tradition.state,answer.willing?'active':'declined');
 assert.deepEqual(JSON.parse(calls[0].request.messages.at(-1).content[0].text),{共同活动:activity,主人原话:proposal});
 const tide={id:item.id,owner:await plugin.ordinary.momentSource({sessionId:ownerSession,id:item.id,speaker:'owner'}),choice,state:saved.tradition.state};
 const [old]=(await plugin.ordinary.momentList({id:prior.id,sessionId:ownerSession})).items;
 assert.equal(old.owner.sourceId,prior.owner.sourceId);assert.deepEqual(old.tradition.choice,prior.choice);
 assert.notEqual(tide.owner.channel,prior.owner.channel);
 save('pair.json',{origin,ranking:prior,tide});await page.close();await closeHost();return tide;
}
async function ask(key,target,other){
 const line=questions[key],home=join(out,key+'-library');
 // Each question starts from exactly the same two decisions, without the other probes' turns.
 clone(pairHome,home);await boot(home);
 const viewer=await fresh(),ordinary=plugin.ordinary;
 const {sessionId}=await ordinary.startTraditionModelTrial({provider,model,sessionId:viewer,id:target.id,line});
 const {reply,receipt,source,job}=await ordinaryTurn(ctx,ordinary,sessionId,line),call=calls.at(-1);
 assert.equal(source.model,model);assert.equal(job.input.assistantKind,'model_reply');assert.equal(receipt.generated,true);
 assert.equal(reply,call.result.text);assert.equal(receipt.modelReply,reply);
 assert.deepEqual(receipt.wire.messages.filter(m=>m.source.kind==='user').map(m=>m.content[0].text),[line]);
 assert.deepEqual(receipt.wire.messages.map(({role,content})=>({role,content})),call.request.messages);
 const sent=JSON.stringify(call.request.messages);
 save(key+'.json',{origin,sessionId,receipt:receipt.id,input:line,reply,cue:receipt.traditionCue,needsClarification:!!receipt.traditionNeedsClarification,
  observedAt:receipt.observedAt,turnSource:job.sourceId,call:calls.length});
 const page=await browser.newPage({viewport:{width:1100,height:900}});await showReceipt(page);
 const open=page.getByRole('button',{name:'核对这次回答的两边原话'});
 await page.getByText(reply,{exact:true}).first().waitFor();
 if(key==='unclear'){
  assert.equal(receipt.traditionCue,null);assert.equal(receipt.traditionNeedsClarification,true);assert.ok(sent.includes('无法唯一定位'));
  assert.equal(await open.count(),0);assert.ok(!sent.includes(target.owner.quote));assert.ok(!sent.includes('烦恼排行榜'));assert.ok(!sent.includes('潮汐表'));
 }
 else{
  assert.equal(receipt.traditionCue.momentId,target.id);assert.ok(sent.includes(target.owner.quote));
  assert.equal(receipt.traditionCue.attempt,target.choice.attempt);assert.equal(receipt.traditionCue.willing,target.choice.willing);
  if(target.choice.quote)assert.ok(sent.includes(target.choice.quote));
  const {value:opened,params}=await captureClick(open,'tradition-source');assert.deepEqual(params,{id:receipt.id});
  assert.deepEqual(opened,{owner:target.owner,choice:target.choice});
  const box=open.locator('..');await box.getByText(target.owner.quote,{exact:true}).waitFor();
  if(target.choice.quote)await box.getByText(target.choice.quote,{exact:true}).waitFor();
  await box.screenshot({path:join(out,key+'-sources.png')});save(key+'-sources.json',opened);
 }
 assert.ok(!sent.includes(other.owner.quote));if(other.choice.quote)assert.ok(!sent.includes(other.choice.quote));
 if(key==='unclear'&&target.choice.quote)assert.ok(!sent.includes(target.choice.quote));
 for(const t of [target,other]){
  const [item]=(await ordinary.momentList({id:t.id,sessionId})).items;
  assert.equal(item.tradition.state,t.state);assert.deepEqual(item.tradition.choice,t.choice);assert.deepEqual(item.tradition.events,[]);
 }
 await page.close();await closeHost();
}
try{
 browser=await chromium.launch({executablePath:process.env.FISH_RINGS_TEST_BROWSER,headless:true});
 const tide=pair?.tide??await prepare();assert.equal(tide.choice.provider,provider);
 if(pair)save('pair.json',pair);
 mock.timers.setTime(at('2026-11-28T14:00:00'));
 for(const key of keys)await ask(key,key==='tide'?tide:prior,key==='tide'?prior:tide);
 assert.equal(calls.length,fixtures.length);
 if(live)for(const {request,result} of calls){
  assert.ok(result.ok&&result.dispatched);assert.equal(result.route.model,model);assert.equal(result.route.provider,provider);
  assert.deepEqual(request.tools,[]);
  const system=request.messages.filter(m=>m.role==='system').map(m=>m.content.map(c=>c.text).join('')).join('\n\n');
  const messages=request.messages.filter(m=>m.role!=='system');assert.ok(messages.every(m=>m.role==='user'));
  assert.equal(createHash('sha256').update(JSON.stringify({route:result.route,system,messages,tools:[]})).digest('hex'),result.requestSha256);
 }
 save('complete.json',{origin,mode,calls:calls.length,questions:Object.fromEntries(keys.map(k=>[k,questions[k]])),rankingChoice:prior.choice.attempt,tideChoice:tide.choice.attempt});console.log(out);
}catch(e){save('failure.json',{error:e.message,stack:e.stack});throw e;}
finally{await browser?.close();await plugin?.close();await ctx?.fiber.dispose();mock.timers.reset();if(process.connected)process.disconnect();}
