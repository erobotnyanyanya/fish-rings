import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import Database from 'better-sqlite3';
import {createUserMessage} from '@deepseek-ai/dsh-llm';
import {activate} from '../../dsh-plugin/index.mjs';
import {testHost} from '../test-host.mjs';
import {trialProvider} from './model-trial.mjs';

const root=resolve(process.argv[2]??'runs/dated-plants');
mkdirSync(root,{recursive:true});
const out=mkdtempSync(join(root,'labels-'));
const save=(name,data)=>writeFileSync(join(out,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const first='咱们刚给窗台上那盆薄荷换好了标签，旧纸签我收进笔盒了。';
const second='窗台上的迷迭香也换上新标签了，我发现旧签背面还有个小圆点。';
const wrong='两盆都是今天换的';
const diary='窗台的标签终于齐了。'+wrong+'。那张小圆点纸签我想自己留着。';
const correction='窗台换标签那段，你记成“两盆都是今天换的”啦。薄荷那盆咱们昨天就换好了，今天才轮到迷迭香呀。';
const question='还记得前两天咱们在窗台忙活那会儿吗？先给哪一盆换的标签，隔天又轮到哪一盆？';
const live=typeof process.send==='function';
const provider=live?'deepseek-official':'synthetic-trial',model=live?'deepseek-flash':'fixture';
const fixtures=['把两盆都在今天换改成昨天薄荷、今天迷迭香。','前天薄荷换标签，昨天迷迭香换标签。','前天没有能核对的原话，拿不准；昨天是迷迭香。'];
const calls=[],ctx=await testHost('你是小鲸鱼，和主人用中文自然地聊天。');
ctx.llm.registerAdapter([provider],trialProvider({live,provider,model,fixtures,calls,save}));
const at=day=>Date.parse('2026-11-'+day+'T11:30:00+08:00');
mock.timers.enable({apis:['Date'],now:at(22)});
let plugin,browser;
try{
 plugin=await activate(ctx,{dataHome:join(out,'library'),previewPort:0});
 const o=plugin.ordinary;
 const start=async(real=false)=>(await (real?o.startDatedModelTrial({provider,model}):o.start({workspace:'own'}))).sessionId;
 async function say(id,line){
  const agent=ctx.agents.get(id);
  agent.send(createUserMessage({content:[{type:'text',text:line}],source:{kind:'user'}}),'next-turn',true);
  await agent.whenIdle();
  const r=o.inspect({id:o.state().recent[0].id});assert.equal(r.sessionId,id);
  assert.equal(r.status,'recorded',r.error);
  const [job]=await o.waitEvaluations({sessionId:id});
  const msg=agent.session.deriveMessages().findLast(m=>m.role==='assistant');
  const reply=msg.content.filter(b=>b.type==='text').map(b=>b.text).join('');
  return {job,receipt:r,reply,source:msg.source};
 }
 const one=await start();const day1=await say(one,first);
 mock.timers.setTime(at(23));
 const two=await start();const day2=await say(two,second);
 const store=new Database(join(plugin.app.root,'workbench.sqlite'));
 try{
  const job=day2.job;
  store.prepare('INSERT INTO journal_turns(id,scope,source,at,data) VALUES(?,?,?,?,?)')
   .run(job.id,JSON.stringify([two,job.bindingHash]),job.sourceId,job.createdAt,JSON.stringify({phase:'平常',feelingNow:'平稳',page:{body:diary,wish:'绝密',feeling:'平静'}}));
 }finally{store.close();}
 mock.timers.setTime(at(23)+60000);
 const revision=await start(true),next=await say(revision,correction);
 function record(name,line,turn,index,expected){
  const r=turn.receipt;
  save(name+'.json',{input:line,reply:turn.reply,session:r.sessionId,receipt:r.id,source:turn.source,origin:live?'model':'fixture',timeline:r.ownerTimeline,wireSha256:r.wireSha256});
  assert.deepEqual(r.wire.messages.filter(m=>m.source.kind==='user').map(m=>m.content[0].text),[line]);
  assert.deepEqual(r.wire.messages.map(({role,content})=>({role,content})),calls[index].request.messages);
  assert.equal(calls[index].result.text,turn.reply);assert.equal(turn.reply,r.modelReply);
  assert.equal(turn.source.model,model);assert.equal(turn.job.input.assistantKind,'model_reply');
  assert.deepEqual(r.ownerTimeline.items.map(i=>i.quote),expected);
  assert.ok(!JSON.stringify(r.wire).includes('那张小圆点纸签我想自己留着'));
 }
 record('correction',correction,next,0,[first,second]);
 assert.deepEqual(next.receipt.ownerTimeline.items.map(i=>i.sourceId),[day1.job.sourceId,day2.job.sourceId]);
 const page=confirmed=>plugin.app.invoke('/api/journal/page',{workspace:'own',channel:two,id:day2.job.id,confirmed});
 assert.equal((await page(false)).warning,true);
 const opened=await page(true);
 assert.equal(opened.body,diary);assert.equal(opened.correction.original,wrong);
 mock.timers.setTime(at(24));
 const fresh=await start(true),full=await say(fresh,question);
 record('next-day',question,full,1,[first,second,correction]);
 assert.deepEqual(full.receipt.ownerTimeline.items.map(i=>i.sourceId),[day1.job.sourceId,day2.job.sourceId,next.job.sourceId]);
 const history=()=>plugin.app.invoke('/api/visual/dated-changes',{workspace:'own',id:next.receipt.id});
 const change=(await history()).items[0];
 const citation=({sourceId,quote,observedAt})=>({sourceId,quote,observedAt});
 assert.deepEqual(change.sources.map(citation),full.receipt.ownerTimeline.items.map(citation));
 save('revision.json',{seededDiary:diary,original:opened.correction.original,change});
 if(process.env.FISH_RINGS_TEST_BROWSER){
  const {chromium}=await import('playwright-core');
  browser=await chromium.launch({executablePath:process.env.FISH_RINGS_TEST_BROWSER,headless:true});
  const tab=await browser.newPage({viewport:{width:1280,height:960}});
  await tab.goto(plugin.app.origin+'/ordinary');
  await tab.locator('#history button').first().click();
  await tab.getByText('按时间核对本人原话（3 段）',{exact:true}).click();
  for(const [date,line] of [['2026-11-22',first],['2026-11-23',second]]){
   await tab.getByText(date+' · 当时的原话',{exact:true}).click();
   assert.equal(await tab.getByText(line,{exact:true}).first().isVisible(),true);
  }
  await tab.locator('#recall').screenshot({path:join(out,'both-sources.png')});
 }
 await o.setEnabled({sessionId:one,enabled:false});
 const limited=await start(true),partial=await say(limited,question);
 record('missing-day',question,partial,2,[second]);
 assert.deepEqual(partial.receipt.ownerTimeline.missing,['2026-11-22']);
 assert.ok(!JSON.stringify(partial.receipt.wire).includes('薄荷'));
 assert.deepEqual((await history()).items,[]);
 assert.equal((await page(true)).correction,undefined);
 assert.equal(new Set([revision,fresh,limited]).size,3);
 assert.equal(calls.length,3);
 const says=(reply,day,plant)=>reply.split(/[，,。；;！？\n]/u).some(clause=>day.test(clause)&&clause.includes(plant));
 assert.match(next.reply,/两盆|同一天|都.*今天/u);
 assert.ok(says(next.reply,/昨天|昨儿|22[号日]/u,'薄荷'));
 assert.ok(says(next.reply,/今天|今儿|23[号日]/u,'迷迭香'));
 assert.ok(says(full.reply,/前天|22[号日]|先/u,'薄荷'));
 assert.ok(says(full.reply,/昨天|23[号日]|隔天|第二天/u,'迷迭香'));
 assert.doesNotMatch(partial.reply,/薄荷/u);assert.match(partial.reply,/迷迭香/u);assert.match(partial.reply,/拿不准|不确定|不敢|没有|没找到|缺|说不准|不能确定|不太记得|没(?:有)?法/u);
 save('complete.json',{calls:3,origin:live?'model':'fixture',browser:!!browser,privateJournalVerified:true,oneSourcePaused:true});
 console.log(out);
}catch(e){save('failure.json',{error:e.message,stack:e.stack});throw e;}
finally{await browser?.close();await plugin?.close();await ctx.fiber.dispose();mock.timers.reset();if(process.connected)process.disconnect();}
