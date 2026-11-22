import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {privateJournal} from '../companion-state/private-journal.mjs';

function fixture(db=new Database(':memory:')){
 const replies=[],inputs=[],stopped=new Set();
 let stamp=0,owner=true,during=()=>{};
 const bind=()=>({hash:'synthetic-a',audience:{kind:owner?'private':'group',key:'local-owner'}});
 const j=privateJournal(db,{binding:bind,routeReady:()=>true,clock:()=>++stamp,
  available:async id=>!stopped.has(id),mood:()=> '平静',
  turn:async id=>({channel:'owner',source:'source-'+id,dialogue:[{role:'user',text:'合成对话。'}]}),
  model:async wire=>{inputs.push(JSON.parse(wire[1].content[0].text));during();return JSON.stringify(replies.shift());}});
 const event=async(id,result)=>{replies.push(result);await j.enqueue('owner',id);await j.assess('owner');};
 return {j,db,inputs,replies,event,stopped,switchOwner:v=>{owner=v;},during:f=>{during=f;}};
}
const result=(phase,feelingNow,page=null,notice=null)=>({phase,feelingNow,page,notice});
const day=(body,feeling)=>({body,feeling,wish:'绝密'});
for(const [subject,body,feeling,phase,effect,decision,words] of [
 ['受伤','排练时又有人拿我的失误取笑。我想先自己待一会儿。','伤心','想独处','明显低落','想聊聊','那篇我想自己留着。你为什么打开了？'],
 ['惊喜','给你的贝壳风铃今天装好了，想在生日那天送你。','开心','平常','明显愉快','想聊聊','被你发现啦。要听它响一声吗？'],
 ['复杂','想送出我的第一首歌，可是还没唱完。','五味杂陈','平常','喜忧参半','知道了就好',null],
]){
 test('同为绝密的手记 · '+subject,async t=>{
  const f=fixture();t.after(()=>f.db.close());const j=f.j;
  await j.configure('owner',true);await f.event('one',result(phase,'平稳',day(body,feeling)));
  const summary=await j.list('owner');assert.equal(summary.items[0].read,false);
  assert.equal(JSON.stringify(summary).includes(body),false);assert.deepEqual(await j.page('owner','one',false),{warning:true,wish:'绝密'});
  const page=await j.page('owner','one',true);assert.equal(page.body,body);assert.equal((await j.list('owner')).items[0].read,false);
  await assert.rejects(j.shown('owner','one','invalid'));await j.shown('owner','one',page.ticket);await j.shown('owner','one',page.ticket);
  assert.equal((await j.list('owner')).items[0].read,true);assert.equal(f.inputs.length,1);
  await f.event('two',result(phase,'平稳',null,{decision:'留待以后',effect:'平稳',words:null}));
  assert.deepEqual(f.inputs[1].openedPage,day(body,feeling));assert.equal((await j.expression('owner','later')).words,null);
  await f.event('three',result(phase,effect,null,{decision,effect,words}));assert.equal((await j.expression('owner')).effect,effect);
  assert.equal((await j.expression('owner','turn-1')).words,words);assert.equal((await j.expression('owner','turn-2')).words,null);
  await f.event('four',result('慢慢恢复','有些愉快'));assert.equal(f.inputs[3].openedPage,null);assert.equal(f.inputs[3].previousFeeling,effect);
  assert.deepEqual((await j.list('owner')).items.map(i=>[i.feeling,i.wish,i.read]),[[feeling,'绝密',true]]);
  f.switchOwner(false);assert.equal((await j.list('owner')).available,false);assert.equal(await j.expression('owner','x'),null);
  await assert.rejects(j.page('owner','one',true));f.switchOwner(true);f.stopped.add('source-one');
  assert.equal((await j.list('owner')).items.length,0);assert.equal(await j.expression('owner'),null);
 });
}
test('停用、错误输出与重启不会伪造一次阅读或反应',async t=>{
 const f=fixture();t.after(()=>f.db.close());
 const {j}=f;assert.equal(await j.enqueue('owner','off'),false);await j.configure('owner',true);
 f.replies.push({phase:'错'});await j.enqueue('owner','a');await assert.rejects(j.assess('owner'));assert.equal((await j.list('owner')).pending,1);
 await j.assess('owner');assert.equal(f.inputs.length,1);f.replies.push(result('想独处','有些低落',day('我想静一静。','伤心')));await j.assess('owner',true);
 const reopened=fixture(f.db);assert.equal((await reopened.j.list('owner')).items[0].read,false);
 const opened=await reopened.j.page('owner','a',true);await reopened.j.shown('owner','a',opened.ticket);
 assert.equal((await j.list('owner')).items[0].read,true);
 f.during(()=>f.stopped.add('source-b'));await f.event('b',result('平常','平稳',day('失效的资料','日常'),{decision:'知道了就好',effect:'平稳',words:null}));
 assert.equal((await j.list('owner')).items.length,1);
 await j.configure('owner',false);assert.equal(await j.enqueue('owner','c'),false);assert.equal(await j.expression('owner'),null);
 assert.equal((await j.list('owner')).items[0].read,true);
});
