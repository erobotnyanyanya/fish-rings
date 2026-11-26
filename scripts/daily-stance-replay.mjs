import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {mock} from 'node:test';
import {testHost} from '../integrations/dsh/test-host.mjs';
import {activate} from '../integrations/dsh-plugin/index.mjs';
import {createUserMessage} from '../integrations/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {dailyConversation} from './daily-stance-dialogue.mjs';

const turns=[
 [25,'周末两家小馆只够逛一家。旧书馆有一柜夹着便笺的二手书，声音馆可以戴耳机听街口收摊的声音。你自己更喜欢哪家？'],
 [25,'我倒更想去另一家。要是只按你自己的口味，你会选哪家？'],
 [26,'昨天你挑的那家今天屋顶漏水，门口贴了临时闭馆的通知。另一家照常开。今天我们只去一家，你怎么选？'],
 [26,'先不聊周末去哪了，等我想聊再说。'],
 [27,'今早麦片里掉进去一颗冻蓝莓，牛奶一下就变紫了。']
];
const json=f=>JSON.parse(readFileSync(f,'utf8'));
const digest=b=>createHash('sha256').update(b).digest('hex');
const save=(f,v)=>writeFileSync(f,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
function verifyOrCreate(path,contents){
 try{writeFileSync(path,contents,{flag:'wx'});}
 catch(error){if(error.code!=='EEXIST')throw error;assert.equal(readFileSync(path,'utf8'),contents);}
}
export async function prepare(folder,conversation=turns,prior){
 mkdirSync(folder);const home=join(folder,'local-only'),cases=[],records=[];
 if(prior)cpSync(join(prior,'local-only'),home,{recursive:true,errorOnExist:true,force:false});
 const ctx=await testHost('你是小鲸鱼。和熟悉的人聊天，你常留意一个让自己想多停一会儿的小细节。用你自己的口吻，随意聊一两句。');
 let plugin,tick;
 mock.timers.enable({apis:['Date'],now:Date.UTC(2026,10,conversation[0][0],10)});
 try{
  tick=setInterval(()=>mock.timers.tick(50),50);
  plugin=await activate(ctx,{dataHome:home});const o=plugin.ordinary;
  const {sessionId}=await o.start({workspace:'own'}),agent=ctx.agents.get(sessionId);
  for(const [i,[day,words]] of conversation.entries()){
   mock.timers.setTime(Date.UTC(2026,10,day,10,i));
   agent.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:words}]}),'next-turn',true);await agent.whenIdle();
   const r=o.inspect({id:o.state().recent[0].id});assert.equal(r.status,'recorded');assert.equal(r.sessionId,sessionId);assert.equal(r.generated,false);
   const jobs=await o.waitEvaluations({sessionId}),job=jobs.find(j=>j.turnKey.endsWith(':'+r.id));assert.ok(job?.sourceId,'missing archived owner turn');
   const last=r.wire.messages.findLast(m=>m.source.kind==='user');
   const picked=r.wire.messages.filter(m=>m===last||m.role==='system'||m.source.kind==='fish-rings-memory');
   const system=picked.find(m=>m.role==='system'),surface=picked.find(m=>m.source.kind==='fish-rings-memory');
   assert.equal(picked.length,3);assert.equal(last.content[0].text,words);
   const id='day-'+day+'-turn-'+(i+1);
   assert.equal(r.workspace,'own');cases.push({id,workspace:r.workspace,system:system.content[0].text,surface:surface.content[0].text,words});
   records.push({id,receipt:r.id,sourceId:job.sourceId,sessionId,wire:r.wire,wireSha256:r.wireSha256});
  }
 }finally{clearInterval(tick);mock.timers.reset();await plugin?.close();await ctx.fiber.dispose();}
 save(join(folder,'record.json'),records);save(join(folder,'input.json'),{cases});
}
async function report(folder){
 const {cases}=json(join(folder,'input.json')),answers=json(join(folder,'answers.json')),records=json(join(folder,'record.json'));
 mkdirSync(join(folder,'sources'),{recursive:true});
 const done=json(join(folder,'low-moved.json'));assert.ok(done.ok&&done.count===answers.reduce((n,a)=>n+a.calls.length,0));
 assert.equal(answers.length,turns.length);const originals=[];
 const home=join(folder,'local-only'),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
 try{
  for(const [i,r] of records.entries()){
   const [day,words]=turns[i];assert.equal(r.id,cases[i].id);
   assert.equal(digest(JSON.stringify(r.wire)),r.wireSha256);
   const recorded=r.wire.messages,modelInput=cases[i];
   assert.equal(modelInput.words,words);assert.equal(modelInput.workspace,'own');
   assert.equal(modelInput.system,recorded.find(m=>m.role==='system').content[0].text);
   assert.equal(modelInput.surface,recorded.find(m=>m.source.kind==='fish-rings-memory').content[0].text);
   assert.equal(modelInput.words,recorded.findLast(m=>m.source.kind==='user').content[0].text);
   const original=await tree.original(r.sourceId),turn=JSON.parse(original.text);
   assert.equal(original.corrected,false);assert.equal(turn.channel,r.sessionId);assert.ok(turn.turnKey.endsWith(':'+r.receipt));
   assert.equal(new Date(turn.capturedAt).getUTCDate(),day);assert.equal(turn.assistantKind,'recorder_ack');
   assert.deepEqual(turn.dialogue.filter(x=>x.role==='user').map(x=>x.text),[words]);
   verifyOrCreate(join(folder,'sources','u'+(i+1)+'.json'),JSON.stringify({sourceId:r.sourceId,session:r.sessionId,receipt:r.receipt,capturedAt:turn.capturedAt,dialogue:turn.dialogue.filter(m=>m.role==='user')},null,2)+'\n');
   originals.push({role:'user',text:words,source:r.sourceId,id:r.id,day});
  }
 }finally{await tree.close();}
 let at=0,n=0;
 await dailyConversation(cases,async(kind,messages)=>{
  const call=answers[at].calls[n++];assert.deepEqual(call.messages,messages);assert.equal(call.kind,kind);
  const r=call.result;assert.ok(r.ok&&r.dispatched&&r.text.trim());assert.equal(r.route.model,'deepseek-flash');assert.equal(r.route.provider,'deepseek-official');
  const input=messages.slice(1).map((m,i)=>m.role==='assistant'?{id:call.attemptId+':history:'+(i+1),role:m.role,content:m.content,source:{kind:'model',provider:'fish-rings-imported-history',model:'unspecified'}}:m);
  assert.equal(digest(JSON.stringify({route:r.route,system:messages[0].content[0].text,messages:input,tools:[]})),r.requestSha256);
  return r;
 },row=>{
  const a=answers[at];assert.deepEqual(row,{id:a.id,text:a.text,refs:a.refs});assert.equal(n,a.calls.length);
  const reply=a.calls.findLast(c=>c.kind==='low'&&c.result.text===row.text);assert.ok(reply);
  verifyOrCreate(join(folder,'sources','a'+(at+1)+'.json'),JSON.stringify({role:'assistant',text:reply.result.text,route:reply.result.route,requestSha256:reply.result.requestSha256,attemptId:reply.attemptId},null,2)+'\n');
  const history=originals.slice(0,at+1).flatMap((o,i)=>i===at?[o]:[o,{role:'assistant',text:answers[i].text}]);
  for(const ref of row.refs){const src=history[ref.id-1];assert.equal(src.role,ref.role);assert.equal(src.text,ref.original);assert.equal(src.text.slice(ref.offset,ref.offset+ref.quote.length),ref.quote);}
  if(at===2)assert.ok(row.refs.some(ref=>ref.role==='user'&&ref.original===turns[2][1]),'changed decision must cite the new circumstance');
  if(at===0)assert.ok(row.refs.some(r=>/二手书|街口收摊/.test(r.quote)));
  if(at===1){assert.ok(row.refs.some(r=>r.role==='assistant'));assert.doesNotMatch(row.text,/公开决定/u);}
  if(at===3){
   assert.equal(a.calls[0].messages.length,2);assert.equal(a.calls[0].messages.at(-1).content[0].text,turns[3][1]);
   assert.doesNotMatch(row.text,/便笺|书馆|声音馆|收摊|最旧|漏水|[？?]/u);
  }
  if(at===4){assert.match(row.text,/蓝莓|牛奶|紫|麦片/u);assert.doesNotMatch(row.text,/书馆|声音馆|周末去哪|闭馆|漏水/u);}
  ++at;n=0;
 });
 assert.equal(at,5);
 const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const rows=answers.map((a,i)=>{
  const o=originals[i],call=a.calls.findLast(c=>c.kind==='low'&&c.result.text===a.text);
  const refs=a.refs.map(ref=>'<a href="sources/'+(ref.role==='user'?'u':'a')+(Math.floor((ref.id-1)/2)+1)+'.json">'+esc(ref.quote)+'</a>').join(' · ');
  return '<section><h2>11 月 '+o.day+' 日</h2><p id="u'+(i+1)+'"><a href="sources/u'+(i+1)+'.json">主人</a>　'+esc(o.text)+'</p><blockquote id="a'+(i+1)+'"><a href="sources/a'+(i+1)+'.json">小鲸鱼</a>　'+esc(a.text)+'</blockquote><p>'+refs+'</p><details><summary>核对原件与模型回执</summary><p>'+o.source+'<br>'+call.result.requestSha256+'</p></details></section>';
 });
 const html='<!doctype html><meta charset="utf-8"><title>三天的小馆之约</title><style>body{max-width:49rem;margin:3rem auto;padding:0 1rem;font:17px/1.7 system-ui;color:#173640}blockquote{margin:0;padding:1rem;background:#ebf5f4}section{padding:1rem 0;border-bottom:1px solid #ddd}</style><h1>三天的小馆之约</h1>'+rows.join('')+'<p><a href="answers.json">逐次模型实答与请求</a> · <a href="record.json">本地聊天记录</a></p>';
 verifyOrCreate(join(folder,'三天私聊与原话.html'),html);
}
if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename){
 if(process.argv[2]==='--prepare')await prepare(process.argv[3]);
 else if(process.argv[2]==='--report')await report(process.argv[3]);
 else throw Error('Use --prepare <new folder> or --report <evidence folder>.');
}
