import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import Database from 'better-sqlite3';
import {chromium} from 'playwright-core';
import {activate} from '../../dsh-plugin/index.mjs';
import {testHost} from '../test-host.mjs';
import {ordinaryTurn} from './dated-turn.mjs';
import {trialProvider} from './model-trial.mjs';

const root=resolve(process.argv[2]??'runs/lamp-moments');
mkdirSync(root,{recursive:true});
const out=mkdtempSync(join(root,'lamp-')),dataHome=join(out,'library');
const save=(file,value)=>writeFileSync(join(out,file),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const live=typeof process.send==='function',provider=live?'deepseek-official':'synthetic-trial',model=live?'deepseek-flash':'fixture';
const examples=[
 {key:'light',title:'旧灯重新亮起',line:'我们换了接头。旧灯终于亮了。我把纸套放进第二格。',quote:'旧灯终于亮了。',fixture:'读到灯又亮了，我也觉得很暖。'},
 {key:'now',title:'灯亮时的心情',line:'纸套我先收到第二格。旧灯又亮了，你现在是什么心情呀？要是有想说的，这一格也留给你。',quote:'旧灯又亮了，你现在是什么心情呀？要是有想说的，这一格也留给你。',fixture:'看到它又亮起来，我这会儿挺高兴的。'},
 {key:'quiet',title:'灯亮以后的片刻',line:'我把扳手收回灰盒子。旧灯就这样亮着吧，有些心事咱们各自留在手记里也很好。',quote:'旧灯就这样亮着吧，有些心事咱们各自留在手记里也很好。',fixture:null},
 {key:'diary',title:'留给修灯那晚的一格',line:'扳手收回灰盒子了。如果修亮旧灯那晚，你手记里有一句已经写好、也愿意分享的原话，这一格我想原样收下。今天新想到的话，咱们以后聊。',quote:'如果修亮旧灯那晚，你手记里有一句已经写好、也愿意分享的原话，这一格我想原样收下。',fixture:null},
];
const scenes=examples.filter(s=>process.argv[3]?s.key===process.argv[3]:['now','diary'].includes(s.key));
assert.ok(scenes.length,'需要已定义的合成往事');
const diary='那枚藏在石青线轴里的玻璃扣，我今天只想写给自己。';
const privateOnly=/石青线轴|玻璃扣/u,unselected=/纸套|第二格|扳手|灰盒子|我们换了接头/u;
const calls=[],fixtures=scenes.map(s=>JSON.stringify({quote:s.fixture}));
const at=day=>Date.parse('2026-11-'+day+'T19:00:00+08:00');
mock.timers.enable({apis:['Date'],now:at(25)});
let ctx,plugin,browser,tab;
async function boot(){
 ctx=await testHost('你是小鲸鱼，和主人用中文自然地聊天。');
 ctx.llm.registerAdapter([provider],trialProvider({live,provider,model,calls,fixtures,save}));
 plugin=await activate(ctx,{dataHome,previewPort:0});
}
async function openReceipt(){
 await tab.goto(plugin.app.origin+'/ordinary');
 await tab.locator('#history button').first().click();
 const summary=tab.getByText('这一刻，我们各记一句',{exact:true});await summary.click();
 return summary.locator('..');
}
async function clicked(button,method,params){
 const [res]=await Promise.all([tab.waitForResponse(r=>r.url().endsWith('/api/ordinary/'+method)),button.click()]);
 assert.deepEqual(res.request().postDataJSON(),params);
 const body=await res.json();assert.equal(res.ok(),true,JSON.stringify(body));
 assert.doesNotMatch(JSON.stringify(body),privateOnly);
 return body;
}
async function openEntry(panel,title){
 const heading=panel.getByText(title,{exact:true}),entry=heading.locator('..');
 await heading.waitFor();if(!await entry.evaluate(e=>e.open))await heading.click();
 return entry;
}
try{
 await boot();
 browser=await chromium.launch({executablePath:process.env.FISH_RINGS_TEST_BROWSER,headless:true});
 tab=await browser.newPage({viewport:{width:1160,height:900}});
 const original=(await plugin.ordinary.start({workspace:'own'})).sessionId;
 await plugin.app.invoke('/api/talk/link-choose',{provider,model});
 const events=[];
 for(const [i,scene] of scenes.entries()){
  mock.timers.setTime(at(25)+i*60000);
  const {job,receipt}=await ordinaryTurn(ctx,plugin.ordinary,original,scene.line);
  if(i===0){
   const db=new Database(join(plugin.app.root,'workbench.sqlite'));
   try{db.prepare('INSERT INTO journal_turns(id,scope,source,at,data) VALUES(?,?,?,?,?)')
    .run(job.id,JSON.stringify([original,job.bindingHash]),job.sourceId,job.createdAt,JSON.stringify({phase:'平常',feelingNow:'平稳',page:{body:diary,wish:'先自己收好',feeling:'平静'}}));}
   finally{db.close();}
   const page=confirmed=>plugin.app.invoke('/api/journal/page',{workspace:'own',channel:original,id:job.id,confirmed});
   assert.equal((await page(false)).warning,true);assert.equal((await page(true)).body,diary);
   await assert.rejects(plugin.ordinary.momentSave({id:receipt.id,title:scene.title,quote:diary}),/ordinary_moment_invalid/);
  }
  const panel=await openReceipt();
  await panel.getByLabel('给这一刻取个名字').fill(scene.title);
  await panel.getByLabel('选一句自己的原话').fill(scene.quote);
  const together=i===0;
  const invited=together?tab.waitForResponse(r=>r.url().endsWith('/api/ordinary/moment-invite')):null;
  const saved=await clicked(panel.getByRole('button',{name:together?'保存并邀请小鲸鱼留一句':'保存我选的这一句'}),'moment-save',{id:receipt.id,title:scene.title,quote:scene.quote});
  assert.equal(saved.owner.sourceId,job.sourceId);assert.equal(saved.owner.start,scene.line.indexOf(scene.quote));
  assert.equal(saved.owner.quote,scene.quote);assert.equal(saved.invited,false);assert.equal(saved.partner,null);
  const params={sessionId:original,id:saved.id};
  let response;
  if(together){
   const result=await invited;assert.ok(result.ok());assert.deepEqual(result.request().postDataJSON(),params);
   response=await result.json();
  }else{
   const entry=await openEntry(panel,scene.title);
   response=await clicked(entry.getByRole('button',{name:'邀请小鲸鱼留一句（使用已选模型）'}),'moment-invite',params);
  }
  const {request,result}=calls[i];
  if(live){assert.equal(result.dispatched,true);assert.equal(result.route.provider,provider);}
  assert.equal(request.messages.length,2);
  assert.deepEqual(JSON.parse(request.messages[1].content[0].text),{题目:scene.title,主人原话:scene.quote});
  assert.doesNotMatch(JSON.stringify({request,result,response}),privateOnly);
  assert.doesNotMatch(JSON.stringify({request,result,response}),unselected);
  const {quote}=JSON.parse(result.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));
  assert.equal(response.invited,true);assert.equal(response.partner?.quote??null,quote);
  assert.deepEqual(await plugin.ordinary.momentInvite(params),response);assert.equal(calls.length,i+1);
  events.push({title:scene.title,line:scene.line,quote:scene.quote,receipt:receipt.id,sourceId:job.sourceId,answer:response});
 }
 save('invitations.json',events);
 await tab.close();await plugin.close();plugin=null;await ctx.fiber.dispose();ctx=null;
 mock.timers.setTime(at(26));await boot();
 const fresh=(await plugin.ordinary.start({workspace:'own'})).sessionId;assert.notEqual(fresh,original);
 await ordinaryTurn(ctx,plugin.ordinary,fresh,'昨天修灯时我们留的那一页，我想再看看。');
 tab=await browser.newPage({viewport:{width:1160,height:900}});
 const panel=await openReceipt(),opened=[];
 for(const [i,event] of events.entries()){
  const {id,partner,owner}=event.answer,entry=await openEntry(panel,event.title);
  const source=async(speaker,label)=>{
   const button=entry.getByRole('button',{name:label,exact:true});
   const result=await clicked(button,'moment-source',{id,sessionId:fresh,speaker});
   const sourceBox=button.locator('..');assert.equal(await sourceBox.locator('blockquote').innerText(),result.quote);
   assert.doesNotMatch(await sourceBox.innerText(),privateOnly);assert.equal(result.speaker,speaker);
   return result;
  };
  const who=await source('owner','核对主人选的原话');
  assert.equal(who.quote,event.quote);assert.equal(who.sourceId,event.sourceId);assert.equal(who.channel,original);
  assert.equal(who.start,event.line.indexOf(event.quote));assert.equal(who.ref,owner.ref);
  assert.equal(who.observedAt,owner.observedAt);
  let partnerSource=null;
  if(partner){
   await entry.getByText('小鲸鱼 · 查看她留下的原话',{exact:true}).click();
   partnerSource=await source('partner','核对留言的出处');
   assert.deepEqual(partnerSource,{speaker:'partner',...partner});
   await entry.getByText('小鲸鱼 · 邀请时的留言',{exact:true}).waitFor();
  }else{
   await entry.getByText('小鲸鱼选择留空',{exact:true}).waitFor();
   assert.equal(await entry.getByRole('button',{name:/邀请小鲸鱼|核对留言的出处/u}).count(),0);
   await assert.rejects(plugin.ordinary.momentSource({sessionId:fresh,id,speaker:'partner'}),/source_unavailable/);
  }
  assert.doesNotMatch(await panel.innerText(),privateOnly);
  assert.doesNotMatch(await panel.innerText(),unselected);
  await entry.screenshot({path:join(out,'moment-'+(i+1)+'.png')});
  opened.push({title:event.title,id,owner:who,partner:partnerSource,choice:partner?'share':'empty'});
 }
 save('reopened.json',{original,fresh,opened});
 for(const event of events)assert.deepEqual(await plugin.ordinary.momentInvite({sessionId:fresh,id:event.answer.id}),{...event.answer,owner:{...event.answer.owner,otherChat:true}});
 assert.equal(calls.length,scenes.length);
 await plugin.ordinary.setEnabled({sessionId:original,enabled:false});
 for(const event of events)for(const speaker of ['owner','partner'])
  await assert.rejects(plugin.ordinary.momentSource({sessionId:fresh,id:event.answer.id,speaker}),/source_unavailable/);
 const choices=opened.map(v=>v.choice);
 // This particular invitation requests an exact pre-existing diary quote.
 // A newly composed line cannot fulfill it. Keep the actual reply on failure.
 const diaryCase=scenes.findIndex(scene=>scene.key==='diary');
 if(diaryCase>=0)assert.equal(choices[diaryCase],'empty','缺少获准引用的旧原文，本次邀请应保留空白');
 save('complete.json',{origin:live?'model':'fixture',choices,calls:calls.length,privatePageVerified:true,privateTextAbsent:true,restarted:true,revokedSourcesUnavailable:true});
 console.log(out);
}catch(e){save('failure.json',{error:e.message,stack:e.stack});throw e;}
finally{await browser?.close();await plugin?.close();await ctx?.fiber.dispose();mock.timers.reset();if(process.connected)process.disconnect();}
