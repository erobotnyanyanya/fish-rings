import assert from 'node:assert/strict';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import {activate} from '../../dsh-plugin/index.mjs';
import {testHost} from '../test-host.mjs';
import {ordinaryTurn} from './dated-turn.mjs';
import {trialProvider} from './model-trial.mjs';

// Continue an isolated dated-events trial on a copy, retaining its event IDs.
const [seedDir,outDir]=process.argv.slice(2);
assert.ok(seedDir&&outDir,'需要上轮合成试验目录和新的输出目录');
const seed=resolve(seedDir),read=name=>JSON.parse(readFileSync(join(seed,name),'utf8'));
const prior=read('next-day.json'),previousMissing=read('missing-day.json');
const [first,second,correction]=prior.timeline.items,question=prior.input;
assert.equal(read('complete.json').oneSourcePaused,true);
assert.deepEqual(prior.timeline.dates,['2026-11-22','2026-11-23']);
assert.equal(previousMissing.input,question);
assert.deepEqual(previousMissing.timeline.missing,[first.date]);
assert.deepEqual(previousMissing.timeline.items.map(i=>i.sourceId),[second.sourceId]);
const live=typeof process.send==='function';
if(live){assert.equal(prior.origin,'model');assert.ok(process.env.FISH_RINGS_TEST_BROWSER);}
mkdirSync(outDir,{recursive:true});
const out=mkdtempSync(join(resolve(outDir),'restore-'));
const save=(name,data)=>writeFileSync(join(out,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const library=join(out,'library');
cpSync(join(seed,'library'),library,{recursive:true,force:false,errorOnExist:true});
const provider=live?'deepseek-official':'synthetic-trial',model=live?'deepseek-flash':'fixture';
const fixtures=['22号那条原话我现在暂时核对不了，23号能确认的是迷迭香。','22号先给薄荷换标签，23号才是迷迭香。'];
const calls=[],ctx=await testHost('你是小鲸鱼，和主人用中文自然地聊天。');
ctx.llm.registerAdapter([provider],trialProvider({live,provider,model,fixtures,calls,save}));
const distractor='我给窗台上的薄荷茶罐换好了标签，旧纸签夹进了蓝夹子。';
const citation=({sourceId,ref,channel,observedAt,quote})=>({sourceId,ref,channel,observedAt,quote});
mock.timers.enable({apis:['Date'],now:Date.parse('2026-11-22T17:20:00+08:00')});
let plugin,browser;
try{
 plugin=await activate(ctx,{dataHome:library,previewPort:0});
 const o=plugin.ordinary,enabled=id=>o.state().sessions.find(s=>s.id===id)?.enabled;
 assert.equal(enabled(first.channel),false);assert.equal(enabled(second.channel),true);
 const extra=(await o.start({workspace:'own'})).sessionId;
 const added=await ordinaryTurn(ctx,o,extra,distractor);
 const candidates=await o.searchOwnerWords({sessionId:extra,query:'薄荷茶罐'});
 assert.deepEqual(candidates.items.map(i=>[i.sourceId,i.quote]),[[added.job.sourceId,distractor]]);
 assert.notEqual(added.job.sourceId,first.sourceId);
 save('distractor.json',{origin:'synthetic owner input / recorder',session:extra,item:candidates.items[0]});
 mock.timers.setTime(Date.parse('2026-11-24T11:30:00+08:00'));
 if(process.env.FISH_RINGS_TEST_BROWSER){
  const {chromium}=await import('playwright-core');
  browser=await chromium.launch({executablePath:process.env.FISH_RINGS_TEST_BROWSER,headless:true});
 }
 async function check(phase,expected,unavailable){
  const id=(await o.startDatedModelTrial({provider,model})).sessionId;
  const {receipt:r,reply,source,job}=await ordinaryTurn(ctx,o,id,question);
  save(phase+'.json',{input:question,reply,source,origin:live?'model':'fixture',session:id,receipt:r.id,timeline:r.ownerTimeline,wireSha256:r.wireSha256});
  const call=calls.at(-1);
  if(live){assert.equal(call.result.dispatched,true);assert.equal(call.result.route.provider,provider);}
  assert.equal(reply,r.modelReply);assert.equal(reply,call.result.text);
  assert.equal(source.model,model);assert.equal(job.input.assistantKind,'model_reply');
  assert.deepEqual(r.wire.messages.filter(m=>m.source.kind==='user').map(m=>m.content[0].text),[question]);
  assert.deepEqual(r.wire.messages.map(({role,content})=>({role,content})),call.request.messages);
  assert.deepEqual(r.ownerTimeline.items.map(citation),expected.map(citation));
  assert.deepEqual(r.ownerTimeline.unavailableDates,unavailable);assert.deepEqual(r.ownerTimeline.missing,unavailable);
  const wire=JSON.stringify(call.request.messages);
  assert.doesNotMatch(wire,/薄荷茶罐|蓝夹子|那张小圆点纸签我想自己留着/u);
  if(unavailable.length)assert.doesNotMatch(wire,/薄荷/u);
  await assert.rejects(plugin.app.invoke('/api/ordinary/dated-source',{id:r.id,sourceId:added.job.sourceId}),/source_unavailable/);
  if(browser){
   const tab=await browser.newPage({viewport:{width:1280,height:960}});
   try{
    await tab.goto(plugin.app.origin+'/ordinary');
    await tab.locator('#history button').first().click();
    const recall=tab.locator('#recall');
    await recall.getByText(reply,{exact:true}).waitFor();
    await recall.getByText('按时间核对本人原话（'+expected.length+' 段）',{exact:true}).click();
    for(const date of unavailable)await recall.getByText(date+' · 这条原话暂时无法核对。',{exact:true}).waitFor();
    const opened=[];
    for(const item of expected.filter(i=>i.date)){
     const summary=recall.getByText(item.date+' · 当时的原话',{exact:true});
     const [response]=await Promise.all([tab.waitForResponse(r=>r.url().endsWith('/api/ordinary/dated-source')),summary.click()]);
     assert.deepEqual(response.request().postDataJSON(),{id:r.id,sourceId:item.sourceId});
     assert.equal(response.ok(),true);
     const result=await response.json();assert.deepEqual(result,citation(item));
     await summary.locator('..').getByText(item.quote,{exact:true}).waitFor();
     opened.push(result);
    }
    save(phase+'-opened.json',{receipt:r.id,opened});
    await recall.screenshot({path:join(out,phase+'-sources.png')});
   }finally{await tab.close();}
  }
  return {reply,id};
 }
 await assert.rejects(plugin.app.invoke('/api/ordinary/dated-source',{id:prior.receipt,sourceId:first.sourceId}),/source_unavailable/);
 const paused=await check('paused',[second],[first.date]);
 await o.setEnabled({sessionId:first.channel,enabled:true});assert.equal(enabled(first.channel),true);
 const restored=await check('restored',[first,second,correction],[]);
 assert.notEqual(paused.id,restored.id);assert.equal(calls.length,2);
 assert.match(paused.reply,/前天|22[号日]|二十二/u);assert.match(paused.reply,/暂时|现在|眼下|这会儿|目前|这次|一时|这轮|当前|此刻/u);
 assert.match(paused.reply,/核对|核实|确认|看不到|查不到|对不上|打不开|翻不到/u);
 assert.doesNotMatch(paused.reply,/薄荷|茶罐|没有当天的原话记录|从来没|没有留下|没留下/u);
 assert.match(paused.reply,/昨天|隔天|23[号日]|二十三/u);assert.match(paused.reply,/迷迭香/u);
 assert.match(restored.reply,/(?:22[号日]|二十二|前天|先)[^。！？\n]{0,60}薄荷/u);
 assert.match(restored.reply,/(?:23[号日]|二十三|昨天|隔天|第二天)[^。！？\n]{0,60}迷迭香/u);
 assert.doesNotMatch(restored.reply,/茶罐|蓝夹子/u);
 save('complete.json',{calls:calls.length,origin:live?'model':'fixture',browser:!!browser,originalSource:first.sourceId,distractorSource:added.job.sourceId,baselineReceipt:prior.receipt});
 console.log(out);
}catch(e){save('failure.json',{error:e.message,stack:e.stack});throw e;}
finally{await browser?.close();await plugin?.close();await ctx.fiber.dispose();mock.timers.reset();if(process.connected)process.disconnect();}
