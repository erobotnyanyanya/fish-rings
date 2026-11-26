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

const [seedDir,outDir]=process.argv.slice(2);
assert.ok(seedDir&&outDir,'请指定上轮旧灯合成试验及新的输出目录');
const read=name=>JSON.parse(readFileSync(join(resolve(seedDir),name),'utf8'));
const baseline=read('complete.json'),prior=read('reopened.json').opened.find(e=>e.title==='灯亮时的心情'&&e.partner);
assert.ok(prior);assert.equal(baseline.revokedSourcesUnavailable,true);
const live=typeof process.send==='function',provider=live?'deepseek-official':'synthetic-trial',model=live?'deepseek-flash':'fixture';
if(live)assert.equal(baseline.origin,'model');
mkdirSync(outDir,{recursive:true});
const out=mkdtempSync(join(resolve(outDir),'future-')),dataHome=join(out,'library');
const save=(file,data)=>writeFileSync(join(out,file),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
cpSync(join(resolve(seedDir),'library'),dataHome,{recursive:true,errorOnExist:true,force:false});
const question='以后想起这盏灯，你最先想到什么？',revisit='我想再打开旧灯那一页，听听你今天的回答。';
const dates=['2026-11-26','2026-11-27'],times=[Date.parse(dates[0]+'T20:30:00+08:00'),Date.parse(dates[1]+'T07:45:00+08:00')];
const calls=[],actions=[],fixtures=['{"quote":"我先想到它又亮起来了。"}','{"quote":"今天先想到你问我心情的那一句。"}'];
const parsed=result=>JSON.parse(result.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,'')).quote.trim();
function beforeDispatch(request,index){
 const {messages}=request;
 assert.deepEqual(messages.map(m=>m.role),['system','user']);
 for(const m of messages){assert.equal(m.content.length,1);assert.equal(m.content[0].type,'text');}
 assert.deepEqual(JSON.parse(messages[1].content[0].text),{日期:dates[index],题目:prior.title,原话日期:'2026-11-25',主人原话:prior.owner.quote,问题:question});
 assert.doesNotMatch(JSON.stringify(messages),/纸套|石青线轴|玻璃扣/u);
 assert.ok(!JSON.stringify(messages).includes(prior.partner.quote));assert.deepEqual(request.tools,[]);
 if(index===1){
  assert.deepEqual(messages[0],calls[0].request.messages[0]);
  assert.ok(!JSON.stringify(messages).includes(parsed(calls[0].result)));
 }
 save('before-'+(index+1)+'.json',{attemptId:request.attemptId,stage:'before provider dispatch',messages,tools:request.tools});
}
mock.timers.enable({apis:['Date'],now:times[0]});
let ctx,plugin,browser,page;
async function boot(){
 ctx=await testHost('你是小鲸鱼，和主人用中文自然地聊天。');
 ctx.llm.registerAdapter([provider],trialProvider({live,provider,model,fixtures,calls,save,beforeDispatch}));
 plugin=await activate(ctx,{dataHome,previewPort:0});
}
async function newPage(){
 page=await browser.newPage({viewport:{width:1200,height:1024}});
 page.on('request',r=>{if(r.url().endsWith('/api/ordinary/moment-question'))actions.push(r.postDataJSON().action);});
}
async function expand(label,within=page){
 const heading=within.getByText(label,{exact:true}),section=heading.locator('..');
 await heading.waitFor();if(!await section.evaluate(e=>e.open))await heading.click();
 return section;
}
async function receipt(){
 await page.goto(plugin.app.origin+'/ordinary');
 await page.locator('#history button').first().click();
 const moments=await expand('这一刻，我们各记一句'),entry=await expand(prior.title,moments);
 return expand('给未来留个问题',entry);
}
async function click(button,params){
 const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ordinary/moment-question')),button.click()]);
 assert.deepEqual(response.request().postDataJSON(),params);
 const body=await response.json();assert.equal(response.ok(),true,JSON.stringify(body));return body;
}
const params=(sessionId,action)=>({id:prior.id,sessionId,action});
const invoke=(id,action)=>plugin.ordinary.momentQuestion(params(id,action));
async function source(panel,label,which,session){
 const button=panel.getByRole('button',{name:label,exact:true}),body=await click(button,params(session,'read-'+which));
 assert.equal(body.id,prior.id);assert.equal(body.question,question);
 const {speaker,otherChat,...owner}=body.owner;
 assert.equal(speaker,'user');assert.deepEqual({...owner,speaker:'owner'},prior.owner);
 const box=button.locator('..');
 assert.equal(await box.locator('blockquote').innerText(),owner.quote);
 await box.getByText(new RegExp(body.answer.attempt)).waitFor();
 return body;
}
try{
 await boot();
 const start=async()=> (await plugin.ordinary.start({workspace:'own'})).sessionId;
 const first=await start();
 assert.equal(plugin.ordinary.state().sessions.find(s=>s.id===prior.owner.channel)?.enabled,false);
 assert.deepEqual(await plugin.ordinary.momentList({sessionId:first,id:prior.id}),{items:[]});
 // The lamp trial ended by testing revocation. Restore the synthetic copy only.
 await plugin.ordinary.setEnabled({sessionId:prior.owner.channel,enabled:true});
 const [item]=(await plugin.ordinary.momentList({sessionId:first,id:prior.id})).items;
 assert.equal(item.future,null);assert.equal(item.owner.sourceId,prior.owner.sourceId);assert.equal(item.partner.attempt,prior.partner.attempt);
 await plugin.app.invoke('/api/talk/link-choose',{provider,model});
 const chat1=await ordinaryTurn(ctx,plugin.ordinary,first,question);
 browser=await chromium.launch({executablePath:process.env.FISH_RINGS_TEST_BROWSER,headless:true});
 await newPage();
 let panel=await receipt();
 assert.equal(await panel.getByLabel('以后想再答什么？').inputValue(),question);
 const saved=await click(panel.getByRole('button',{name:/^留下问题和她现在的回答/u}),{...params(first,'leave'),prompt:question});
 assert.equal(saved.future.askedAt,times[0]);assert.equal(saved.future.current,undefined);assert.equal(saved.future.earlier,undefined);
 await assert.rejects(invoke(first,'revisit'),/ordinary_future_early/);
 await assert.rejects(invoke(first,'read-earlier'),/ordinary_future_early/);
 save('first.json',{session:first,receipt:chat1.receipt.id,input:question,future:saved.future});
 await page.close();await plugin.close();plugin=null;await ctx.fiber.dispose();ctx=null;

 mock.timers.setTime(times[1]);await boot();
 const fresh=await start();assert.notEqual(fresh,first);
 const chat2=await ordinaryTurn(ctx,plugin.ordinary,fresh,revisit);
 assert.ok(!JSON.stringify(chat2.receipt.wire).includes(parsed(calls[0].result)));
 await newPage();panel=await receipt();
 const early=await plugin.ordinary.momentList({sessionId:fresh,id:prior.id});
 assert.equal(early.items[0].future.ready,true);
 assert.equal(early.items[0].future.earlier,undefined);assert.equal(early.items[0].future.current,undefined);
 await assert.rejects(invoke(fresh,'read-earlier'),/ordinary_future_early/);
 assert.ok(!(await panel.textContent()).includes(parsed(calls[0].result)));
 await panel.screenshot({path:join(out,'before-revisit.png')});
 const savedAgain=await click(panel.getByRole('button',{name:/^先记下今天的回答/u}),params(fresh,'revisit'));
 const current=savedAgain.future.current,oldQuote=parsed(calls[0].result);
 assert.equal(current.at,times[1]);assert.equal(current.quote,parsed(calls[1].result));assert.equal(savedAgain.future.earlier,undefined);
 assert.deepEqual(actions,['leave','revisit']);
 // Reload the saved answer before revealing its predecessor.
 panel=await receipt();await panel.getByText(current.quote,{exact:true}).waitFor();
 if(current.quote!==oldQuote)assert.ok(!(await panel.textContent()).includes(oldQuote));
 const now=await source(panel,'核对这次回答的依据','current',fresh);
 assert.deepEqual(now.answer,current);
 await panel.screenshot({path:join(out,'current-saved.png')});
 const revealed=await click(panel.getByText(/^揭开旧回答 ·/u),params(fresh,'read-earlier'));
 await panel.getByRole('button',{name:'核对旧回答的依据'}).waitFor();
 assert.equal(revealed.answer.quote,oldQuote);assert.equal(revealed.answer.at,times[0]);
 assert.notEqual(current.attempt,revealed.answer.attempt);
 const previous=await source(panel,'核对旧回答的依据','earlier',fresh);
 assert.deepEqual(previous,revealed);
 assert.deepEqual(actions,['leave','revisit','read-current','read-earlier','read-earlier']);
 await panel.screenshot({path:join(out,'answers-opened.png')});
 if(live)for(const {request,result} of calls){
  assert.equal(result.dispatched,true);assert.equal(result.route.provider,provider);
  const [system,...messages]=request.messages;
  const input={route:result.route,system:system.content[0].text,messages,tools:[]};
  assert.equal(createHash('sha256').update(JSON.stringify(input)).digest('hex'),result.requestSha256);
 }
 assert.deepEqual((await invoke(fresh,'revisit')).future,savedAgain.future);assert.equal(calls.length,2);
 save('revisited.json',{session:fresh,receipt:chat2.receipt.id,input:revisit,actions,before:early.items[0].future,afterSave:savedAgain.future});
 save('sources.json',{priorMoment:prior.id,earlier:previous,current:now});
 await plugin.ordinary.setEnabled({sessionId:prior.owner.channel,enabled:false});
 for(const which of ['read-current','read-earlier'])await assert.rejects(invoke(fresh,which),/source_unavailable/);
 save('complete.json',{origin:live?'model':'fixture',calls:calls.length,question,dates,priorSource:prior.owner.sourceId,priorMoment:prior.id});
 console.log(out);
}catch(e){save('failure.json',{error:e.message,stack:e.stack});throw e;}
finally{await browser?.close();await plugin?.close();await ctx?.fiber.dispose();mock.timers.reset();if(process.connected)process.disconnect();}
