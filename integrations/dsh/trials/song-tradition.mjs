import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import {chromium} from 'playwright-core';
import {activate} from '../../dsh-plugin/index.mjs';
import {testHost} from '../test-host.mjs';
import {ordinaryTurn} from './dated-turn.mjs';
import {trialProvider} from './model-trial.mjs';

const ranking=process.argv[3]==='ranking';
const root=resolve(process.argv[2]??(ranking?'runs/ranking-tradition':'runs/song-tradition'));
mkdirSync(root,{recursive:true});
const out=mkdtempSync(join(root,ranking?'ranking-':'songs-')),dataHome=join(out,'library');
const save=(name,data)=>writeFileSync(join(out,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const live=typeof process.send==='function',provider=live?'deepseek-official':'synthetic-trial',model=live?'deepseek-flash':'fixture';
const {proposal,title,activity,next}=ranking?{
 proposal:'我画了一张烦恼排行榜。我想以后偶尔把咱俩的烦恼各写一件，排排谁的更值得难过。你愿意一起留这个习惯吗？',
 title:'桌上的那张表',activity:'烦恼排行榜',next:'桌上那张烦恼排行榜还空着，我有点犹豫第一格该写什么。你怎么看？'
}:{
 proposal:'我想和你偶尔从各自的歌单里挑一首给对方，有兴致的时候再换，好吗？',
 title:'有兴致时互相挑一首',activity:'交换歌',next:'我在歌单里收了一首新歌，今天想一起听听吗？'
};
const joinNote='今天我挑了一首慢歌。',skipNote='今晚想早点睡，这次就歇一回。';
const calls=[],fixtures=ranking?['{"willing":false,"quote":"我想听你的烦恼，但先不约着给它们排名。"}','可以写下现在惦记的那件小事。']:['{"willing":true,"quote":"我愿意偶尔和你交换歌。"}','想到我们的小约定了，今天愿意的话就一起听。','好啊，你想听哪一首？','有兴致就换一首吧。'];
const when=(day,hour=19)=>Date.parse('2026-11-'+day+'T'+hour+':00:00+08:00');
mock.timers.enable({apis:['Date'],now:when(27)});
let ctx,plugin,browser,page,viewer,id,firstSource,choice;
const invoke=(method,params)=>plugin.app.invoke('/api/ordinary/'+method,params);
async function boot(){
 ctx=await testHost('你是小鲸鱼，和主人用中文自然地聊天。');
 ctx.llm.registerAdapter([provider],trialProvider({live,provider,model,calls,fixtures,save}));
 plugin=await activate(ctx,{dataHome,previewPort:0});
}
async function closeHost(){await plugin.close();plugin=null;await ctx.fiber.dispose();ctx=null;}
async function turn(session,line){return ordinaryTurn(ctx,plugin.ordinary,session,line);}
async function fresh(){return (await plugin.ordinary.start({workspace:'own'})).sessionId;}
async function expand(parent,label){
 const heading=parent.getByText(label,{exact:true}),section=heading.locator('..');
 await heading.waitFor();if(!await section.evaluate(e=>e.open))await heading.click();return section;
}
async function panel(){
 await page.goto(plugin.app.origin+'/ordinary');await page.locator('#history button').first().click();
 return expand(page,'这一刻，我们各记一句');
}
async function card(){return expand(await expand(await panel(),title),'你们的小传统');}
async function click(button,method){
 const [r]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ordinary/'+method)),button.click()]);
 const value=await r.json();assert.equal(r.ok(),true,JSON.stringify(value));return {value,params:r.request().postDataJSON()};
}
const timeline=[];
async function record(action,caption,note=''){
 const box=await card();await box.getByLabel('这一次想留什么说明？（可留空）').fill(note);
 const {value,params}=await click(box.getByRole('button',{name:caption,exact:true}),'tradition-action');
 assert.equal(params.action,action);assert.equal(params.note,note);
 const event=value.tradition.events[0];assert.deepEqual(event,{id:params.operationId,action,note,at:Date.now()});
 assert.deepEqual((await invoke('tradition-action',params)).tradition,value.tradition);
 assert.deepEqual(value.tradition.choice,choice);
 timeline.push(event);return value.tradition;
}
async function nextChat(phase){
 const {sessionId}=await plugin.ordinary.startTraditionModelTrial({provider,model,sessionId:viewer,id,line:next});
 const {receipt,reply,source,job}=await turn(sessionId,next),call=calls.at(-1);
 assert.equal(receipt.modelReply,reply);assert.equal(call.result.text,reply);assert.equal(source.model,model);
 assert.equal(job.input.assistantKind,'model_reply');assert.equal(receipt.generated,true);
 assert.deepEqual(receipt.wire.messages.filter(m=>m.source.kind==='user').map(m=>m.content[0].text),[next]);
 assert.deepEqual(receipt.wire.messages.map(({role,content})=>({role,content})),call.request.messages);
 const input=JSON.stringify(call.request.messages);
 save(phase+'.json',{session:sessionId,receipt:receipt.id,observedAt:receipt.observedAt,sourceId:job.sourceId,input:next,reply,origin:live?'model':'fixture',cue:receipt.traditionCue,wireSha256:receipt.wireSha256});
 if(live)assert.equal(call.result.dispatched,true);
 return {receipt,input};
}
async function ask(phase,expected){
 const {receipt,input}=await nextChat(phase);
 if(expected){
  assert.equal(receipt.traditionCue.momentId,id);assert.equal(receipt.traditionCue.sourceId,firstSource);
  assert.equal(receipt.traditionCue.choice,choice.quote);
  assert.deepEqual(receipt.traditionCue.occasions.map(e=>[e.action,e.note]),[['skip',skipNote],['join',joinNote]]);
  for(const text of [choice.quote,joinNote,skipNote])assert.ok(input.includes(text));
 }else{
  assert.equal(receipt.traditionCue,null);
  for(const text of [activity,choice.quote,joinNote,skipNote])assert.ok(!input.includes(text));
 }
 return receipt;
}
async function revisitChoice(original,state){
 await page.close();await closeHost();
 mock.timers.setTime(when(28,10));await boot();viewer=await fresh();
 const {receipt}=await nextChat('next-day');
 assert.notEqual(receipt.sessionId,original);
 assert.equal(receipt.traditionCue?.momentId??null,state==='active'?id:null);
 page=await browser.newPage({viewport:{width:1160,height:960}});
 const entry=await expand(await panel(),title),box=await expand(entry,'你们的小传统');
 if(choice.quote)await box.getByText(choice.quote,{exact:true}).waitFor();
 if(state==='declined'){
  await box.getByText('她选择先不约。',{exact:true}).waitFor();
  assert.equal(await box.getByRole('button',{name:'记下这次参与'}).count(),0);
 }
 const {value:owner,params}=await click(entry.getByRole('button',{name:'核对主人选的原话'}),'moment-source');
 assert.equal(params.sessionId,receipt.sessionId);assert.equal(owner.channel,original);
 assert.equal(owner.sourceId,firstSource);assert.equal(owner.quote,proposal);
 await entry.getByRole('button',{name:'回到主人的原聊天'}).waitFor();
 const [again]=(await invoke('moment-list',{sessionId:receipt.sessionId,id})).items;
 assert.equal(again.tradition.state,state);assert.deepEqual(again.tradition.choice,choice);
 assert.deepEqual(again.tradition.events,[]);assert.equal(calls.length,2);
 save('reopened.json',{id,owner,choice,state,events:again.tradition.events,nextReceipt:receipt.id});
 await entry.screenshot({path:join(out,'reopened.png')});
 save('complete.json',{origin:live?'model':'fixture',state,calls:calls.length,signed:choice.quote!==null,sourceId:firstSource,nextReceipt:receipt.id});
}
try{
 await boot();browser=await chromium.launch({executablePath:process.env.FISH_RINGS_TEST_BROWSER,headless:true});
 page=await browser.newPage({viewport:{width:1160,height:960}});
 viewer=await fresh();const original=viewer;
 const owner=await turn(original,'我刚收好玻璃纸。'+proposal);firstSource=owner.job.sourceId;
 const moments=await panel();await moments.getByLabel('给这一刻取个名字').fill(title);
 await moments.getByLabel('选一句自己的原话').fill(proposal);
 const saved=(await click(moments.getByRole('button',{name:'保存我选的这一句'}),'moment-save')).value;
 id=saved.id;assert.equal(saved.owner.sourceId,firstSource);assert.equal(saved.owner.quote,proposal);
 await plugin.app.invoke('/api/talk/link-choose',{provider,model});
 const box=await card();await box.getByLabel('想偶尔一起做什么？').fill(activity);
 const agreed=(await click(box.getByRole('button',{name:/一起商量要不要延续/u}),'tradition-action')).value.tradition;
 choice=agreed.choice;
 const call=calls[0],decision=JSON.parse(call.result.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));
 assert.deepEqual(JSON.parse(call.request.messages.at(-1).content[0].text),{共同活动:activity,主人原话:proposal});
 assert.ok(!JSON.stringify(call.request.messages).includes('玻璃纸'));
 assert.equal(choice.quote,decision.quote?.trim()??null);assert.equal(choice.willing,decision.willing);
 assert.equal(agreed.state,decision.willing?'active':'declined');
 if(live)assert.equal(call.result.dispatched,true);
 save('decision.json',{id,sourceId:firstSource,owner:proposal,origin:live?'model':'fixture',state:agreed.state,choice});
 if(ranking){await revisitChoice(original,agreed.state);}
 else if(!decision.willing){save('complete.json',{origin:live?'model':'fixture',state:'declined',calls:calls.length});}
 else{
  mock.timers.setTime(when(28));await record('join','记下这次参与',joinNote);
  mock.timers.setTime(when(29));await record('skip','这次跳过',skipNote);
  const quiet=await turn(await fresh(),next);assert.equal(quiet.receipt.traditionCue,null);
  mock.timers.setTime(when(30,10));
  const unrelated=await turn(await fresh(),'歌单的封面选什么颜色好？');assert.equal(unrelated.receipt.traditionCue,null);
  const active=await ask('active',true);
  mock.timers.setTime(when(30,12));const stopped=await record('pause','暂停','先放一放。');assert.equal(stopped.state,'paused');
  assert.equal((await invoke('inspect',{id:active.id})).contentUnavailable,true);
  await page.close();await closeHost();await boot();viewer=await fresh();
  mock.timers.setTime(when(30,16));await ask('paused',false);
  page=await browser.newPage({viewport:{width:1160,height:960}});
  mock.timers.setTime(when(30,19));const resumed=await record('resume','继续','有兴致了再换。');assert.equal(resumed.state,'active');
  await ask('resumed',true);
  const visible=await card();await visible.getByText(choice.quote,{exact:true}).waitFor();
  for(const e of timeline)await visible.getByText(e.note,{exact:false}).waitFor();
  await visible.screenshot({path:join(out,'tradition.png')});
  const who=await plugin.ordinary.momentSource({sessionId:viewer,id,speaker:'owner'});
  assert.equal(who.sourceId,firstSource);assert.equal(who.quote,proposal);
  save('timeline.json',{id,owner:who,choice,events:timeline,finalState:resumed.state});
  await plugin.ordinary.setEnabled({sessionId:original,enabled:false});
  assert.deepEqual(await plugin.ordinary.momentList({sessionId:viewer,id}),{items:[]});
  assert.equal((await turn(await fresh(),next)).receipt.traditionCue,null);
  assert.equal(calls.length,4);
  save('complete.json',{origin:live?'model':'fixture',state:'active',calls:calls.length,actions:timeline.map(e=>e.action),sameDaySkip:true,pausedAcrossRestart:true,revokedSourceChecked:true});
 }
 console.log(out);
}catch(e){save('failure.json',{error:e.message,stack:e.stack});throw e;}
finally{await browser?.close();await plugin?.close();await ctx?.fiber.dispose();mock.timers.reset();if(process.connected)process.disconnect();}
