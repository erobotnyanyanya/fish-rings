import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {mock} from 'node:test';
import {LlmAdapter,createUserMessage} from '@deepseek-ai/dsh-llm';
import {activate} from '../../dsh-plugin/index.mjs';
import {testHost} from '../test-host.mjs';

const folder=resolve(process.argv[2]??'runs/companionship-direct'),live=typeof process.send==='function';
mkdirSync(folder,{recursive:true});
const out=mkdtempSync(join(folder,'ordinary-trial-'));
const save=(name,data)=>writeFileSync(join(out,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const provider=live?'deepseek-official':'synthetic-trial',model=live?'deepseek-flash':'fixture';
const first='我路过码头，看见你收起相机前把这艘渡轮拍完了。明天还有相似的船过来，你还想去看看吗？';
const second=first.replace('渡轮','红色拖船');
const correction='昨天拍的是渡轮，今天才是拖船',question='前天和昨天分别拍了什么？';
const calls=[],fixtures=['前天拍了渡轮，昨天拍了红色拖船。','{"quote":"我想记住灯亮的那一刻。"}','{"quote":"我最先想起那束暖光。"}','{"quote":"这次我先想起我们一起修灯。"}','{"quote":"我愿意偶尔和你交换歌。"}'];
// Relay only the DSH adapter's actual text blocks. The isolated host keeps
// credentials and normalizes the provider call. The worker has no credentials.
class TrialProvider extends LlmAdapter{
 async listModels(){return [{provider,id:model,name:model}];}
 async *stream(options){
  assert.equal(options.provider,provider);assert.equal(options.model,model);assert.ok(!options.tools?.length);
  const messages=options.messages.map(({role,content})=>({role,content}));
  if(options.system)messages.unshift({role:'system',content:[{type:'text',text:options.system}]});
  const index=calls.length;assert.ok(index<fixtures.length);
  const request={attemptId:randomUUID(),provider,model,reasoningEffort:'low',maxTokens:1024,messages,tools:[]};
  const result=live?await new Promise(resolve=>{process.once('message',resolve);process.send(request);}):{ok:true,text:fixtures[index],route:{model,provider}};
  calls.push({request,result});save('call-'+(index+1)+'.json',{origin:live?'model':'fixture',request,result});
  assert.equal(result.ok,true,result.code??result.error);assert.equal(result.route.model,model);
  yield {type:'block-start',index:0,blockType:'text'};
  yield {type:'text-delta',index:0,text:result.text};
  yield {type:'block-end',index:0,block:{type:'text',text:result.text}};
  yield {type:'finish',reason:{kind:'stop'}};
 }
}
const onDay=n=>Date.parse('2026-11-'+n+'T12:00:00+08:00');
const ctx=await testHost('你是小鲸鱼，和主人用中文自然地聊天。');
ctx.llm.registerAdapter([provider],new TrialProvider());
mock.timers.enable({apis:['Date'],now:onDay(16)});
let plugin,browser;
try{
 plugin=await activate(ctx,{dataHome:join(out,'library'),previewPort:0});
 const ordinary=plugin.ordinary;
 const start=async()=> (await ordinary.start({workspace:'own'})).sessionId;
 const invoke=(name,body)=>plugin.app.invoke('/api/ordinary/'+name,body);
 async function say(id,line){
  const agent=ctx.agents.get(id);
  agent.send(createUserMessage({content:[{type:'text',text:line}],source:{kind:'user'}}),'next-turn',true);
  await agent.whenIdle();
  const end=agent.session.snapshotEvents().findLast(e=>e.type==='turn/end');
  const receipt=ordinary.inspect({id:ordinary.state().recent[0].id});
  assert.equal(receipt.sessionId,id);assert.equal(receipt.status,'recorded',JSON.stringify({error:receipt.error,reason:end?.data.reason}));
  assert.equal(end.data.reason.kind,'completed');
  const message=agent.session.deriveMessages().filter(m=>m.role==='assistant').at(-1);
  const [job]=await ordinary.waitEvaluations({sessionId:id});
  return {reply:message.content.filter(b=>b.type==='text').map(b=>b.text).join(''),receipt,job,assistantSource:message.source};
 }
 const original=await start();
 await say(original,first);
 mock.timers.setTime(onDay(17));
 await say(original,second);
 mock.timers.setTime(onDay(17)+1000);
 const revised=await say(original,correction);
 mock.timers.setTime(onDay(18));
 const {sessionId:fresh}=await ordinary.startDatedModelTrial({provider,model});
 const recalled=await say(fresh,question);
 assert.notEqual(original,fresh);assert.equal(calls.length,1);
 const quotes=recalled.receipt.ownerTimeline.items;
 assert.deepEqual(quotes.map(item=>item.quote),[first,second,correction]);
 assert.equal(new Set(quotes.map(item=>item.sourceId)).size,3);
 const wire=recalled.receipt.wire;
 assert.deepEqual(wire.messages.filter(m=>m.source.kind==='user').map(m=>m.content[0].text),[question]);
 assert.deepEqual(wire.messages.map(({role,content})=>({role,content})),calls[0].request.messages);
 assert.ok(!JSON.stringify(wire).includes('今天两艘船都收进相机里'));
 assert.ok(!JSON.stringify(wire).includes(recalled.receipt.datedReply));
 assert.equal(recalled.reply,calls[0].result.text);assert.equal(recalled.reply,recalled.receipt.modelReply);
 assert.equal(recalled.assistantSource.model,model);assert.equal(recalled.job.input.assistantKind,'model_reply');
 save('dated.json',{origin:live?'model':'fixture',original,fresh,correction,correctionReply:revised.reply,question,answer:recalled.reply,assistantSource:recalled.assistantSource,receiptId:recalled.receipt.id,wireSha256:recalled.receipt.wireSha256,sources:quotes});
 assert.match(recalled.reply,/(?:前天|16[日号]).{0,35}渡轮/su);assert.match(recalled.reply,/(?:昨天|17[日号]).{0,35}红色拖船/su);
 // Regression from the first live answer: the owner witnessed and corrected.
 const narration=recalled.reply.replace(/“[^”]*”|「[^」]*」/gu,'');
 assert.doesNotMatch(narration,/我(?:路过码头|(?:那天)?(?:还)?(?:特意)?纠正过)|看见你收起相机/u);
 if(process.env.FISH_RINGS_TEST_BROWSER){
  const {chromium}=await import('playwright-core');
  browser=await chromium.launch({executablePath:process.env.FISH_RINGS_TEST_BROWSER,headless:true});
  const tab=await browser.newPage({viewport:{width:1280,height:960}});
  await tab.goto(plugin.app.origin+'/ordinary');await tab.locator('#history button').first().click();
  await tab.getByText(recalled.reply,{exact:true}).first().waitFor();
  await tab.getByText('按时间核对本人原话（3 段）',{exact:true}).click();
  for(const item of quotes.slice(0,2)){
   const block=tab.locator('#recall details').filter({has:tab.getByText(item.date+' · 当时的原话',{exact:true})}).last();
   await block.locator('summary').click();
   assert.equal(await block.locator('blockquote').innerText(),item.quote);
  }
  await tab.locator('#recall').screenshot({path:join(out,'answer-sources.png')});
  await tab.goto(plugin.app.origin);await tab.locator('#historyTab').click();
  await tab.getByText('核对两天的拍照日期',{exact:false}).click();
  for(const item of quotes.slice(0,2)){
   await tab.getByText(item.date+' · 当时的原话',{exact:true}).click();
   assert.equal(await tab.getByText(item.quote,{exact:true}).isVisible(),true);
  }
  await tab.screenshot({path:join(out,'history-sources.png')});
 }
 const light='我们换了接头。旧灯终于亮了。',line='旧灯终于亮了。';
 const lampChat=await start(),lamp=await say(lampChat,light);
 const saved=await invoke('moment-save',{id:lamp.receipt.id,title:'修亮旧灯',quote:line});
 mock.timers.setTime(onDay(19));
 const nextDay=await start(),entry={id:saved.id,sessionId:nextDay};
 assert.equal((await invoke('moment-list',entry)).items[0].owner.quote,line);
 await plugin.app.invoke('/api/talk/link-choose',{provider,model});
 const shared=await invoke('moment-invite',entry);assert.equal(shared.invited,true);
 const prompt='以后想起一起修亮旧灯，最先记得什么？';
 const left=await invoke('moment-question',{...entry,action:'leave',prompt});
 assert.equal(left.future.earlier,undefined);await assert.rejects(invoke('moment-question',{...entry,action:'revisit'}),/ordinary_future_early/u);
 mock.timers.setTime(onDay(20));
 const future=(await invoke('moment-question',{...entry,action:'revisit'})).future;
 assert.ok(future.current.at>future.earlier.at);
 assert.ok(!JSON.stringify(calls[3].request.messages).includes(future.earlier.quote));
 assert.doesNotMatch(future.earlier.quote+future.current.quote,/相视笑|一起松口气/u);
 const act=(action,note='')=>invoke('tradition-action',{...entry,action,note,operationId:randomUUID(),activity:'交换歌'});
 let tradition=(await act('start')).tradition;
 if(tradition.state==='active'){
  assert.equal((await say(nextDay,'今天想交换歌吗？')).receipt.traditionCue?.activity,'交换歌');
  await act('join','今天想分享一首歌');await act('skip','今晚想早点睡');await act('pause');
  assert.equal((await say(nextDay,'今天想交换歌吗？')).receipt.traditionCue,null);
  tradition=(await act('resume')).tradition;
  assert.equal((await say(nextDay,'今天想交换歌吗？')).receipt.traditionCue?.activity,'交换歌');
  assert.deepEqual(tradition.events.map(e=>e.action),['resume','pause','skip','join']);
 }else assert.equal(tradition.state,'declined');
 for(const c of calls.slice(1))assert.ok(!JSON.stringify(c.request.messages).includes('我们换了接头'));
 save('moments.json',{origin:live?'model':'fixture',owner:shared.owner,partner:shared.partner,future,tradition});
 if(browser){
  // Open a normal receipt belonging to the event owner even if the companion
  // declined the tradition and no further ordinary turn was needed.
  await say(nextDay,'我想再看看我们修灯那天留下的话。');
  const tab=await browser.newPage();
  await tab.goto(plugin.app.origin+'/ordinary');await tab.locator('#history button').first().click();
  await tab.getByText('这一刻，我们各记一句',{exact:true}).click();
  await tab.getByText('修亮旧灯',{exact:true}).click();
  if(shared.partner)await tab.getByText('小鲸鱼 · 查看她留下的原话',{exact:true}).click();
  await tab.getByText('给未来留个问题',{exact:true}).click();
  await tab.getByText(/^揭开旧回答 ·/u).click();
  const references=[['核对这次回答的依据',future.current],['核对旧回答的依据',future.earlier]];
  if(shared.partner)references.push(['核对留言的出处',shared.partner]);
  for(const [label,answer] of references){
   const button=tab.getByRole('button',{name:label,exact:true});
   await button.click();
   const source=button.locator('..');
   await source.getByText(new RegExp(answer.attempt)).waitFor();
   assert.equal(await source.locator('blockquote').innerText(),line);
  }
  await tab.locator('#recall').screenshot({path:join(out,'moment-sources.png')});
 }
 await ordinary.setEnabled({sessionId:original,enabled:false});
 const stale=await invoke('inspect',{id:recalled.receipt.id});assert.equal(stale.contentUnavailable,true);assert.ok(!stale.modelReply);
 await ordinary.setEnabled({sessionId:lampChat,enabled:false});assert.deepEqual(await invoke('moment-list',entry),{items:[]});
 save('complete.json',{calls:calls.length,browser:!!browser,origin:live?'model':'fixture',sourceRevocation:true});
 console.log(out);
}catch(e){save('failure.json',{message:e.message,stack:e.stack});throw e;}
finally{await browser?.close();await plugin?.close();await ctx.fiber.dispose();mock.timers.reset();if(process.connected)process.disconnect();}
