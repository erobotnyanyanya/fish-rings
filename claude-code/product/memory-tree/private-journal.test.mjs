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
const day=(body,feeling)=>({body,feeling,wish:'绝密',quote:'合成对话。'});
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

test('连续多天的手记沿同一条来源读取，空白天与陪伴后的余波保持独立', async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const blocked=new Set(), inputs=[];let stamp,answer;
 const channel='synthetic-owner';
 const open=()=>privateJournal(db,{
  binding:()=>({hash:'one',audience:{kind:'private',key:'local-owner'}}),
  available:id=>!blocked.has(id),routeReady:()=>true,clock:()=>stamp,mood:()=> '平静',
  turn:id=>({channel,source:id,dialogue:[{role:'user',text:id}]}),
  model:messages=>{inputs.push(JSON.parse(messages[1].content[0].text));return JSON.stringify(answer);},
 });
 let journal=open();await journal.configure(channel,true);
 const record=async(id,day,hour,continuity)=>{
  stamp=new Date(2026,2,day,hour).getTime();answer={phase:'想独处',feelingNow:'喜忧参半',page:null,notice:null,continuity};
  await journal.enqueue(channel,id);await journal.assess(channel);
 };
 const burden={weighingOnMe:'展位被撤了',helps:null},both={...burden,helps:'有人听完我讲的话'};
 await record('first',1,12,burden);await record('second',1,15,burden);
 await record('heard',2,15,both);journal=open();
 await record('again',4,15,both);
 const observed=inputs.at(-1);assert.equal(observed.hoursSincePrevious,48);
 assert.deepEqual(observed.previousContinuity,both);assert.deepEqual(observed.recentDays.map(x=>x.continuity),[burden,both]);
 assert.equal((await journal.list(channel)).items.length,0);
 for(let day=5;day<=10;day++)await record('later-'+day,day,15,both);
 assert.equal(inputs.at(-1).recentDays.length,5);
 blocked.add('first');await record('new-chain',11,15,{weighingOnMe:null,helps:null});
 assert.deepEqual(inputs.at(-1).recentDays,[]);assert.equal(inputs.at(-1).previousContinuity,null);
 await record('clean',12,15,{weighingOnMe:null,helps:null});
 assert.deepEqual(inputs.at(-1).recentDays.map(x=>x.continuity),[{weighingOnMe:null,helps:null}]);
});

test('手记的引文必须出自本轮原话，失配时保留重试且不新增手记',async t=>{
 const f=fixture();t.after(()=>f.db.close());const j=f.j;await j.configure('owner',true);
 f.replies.push(result('平常','平稳',{...day('我还想再试一次。','日常'),quote:'并没有说过'}));
 await j.enqueue('owner','grounded');await assert.rejects(j.assess('owner'),/journal_quote_unmatched/);
 assert.equal((await j.list('owner')).items.length,0);assert.equal((await j.list('owner')).pending,1);
 f.replies.push(result('平常','平稳',day('我还想再试一次。','日常')));await j.assess('owner',true);
 assert.deepEqual(await j.page('owner','grounded',false),{warning:true,wish:'绝密'});
 assert.equal((await j.page('owner','grounded',true)).quote,'合成对话。');
});

test('相同的短答只沿用本轮她真正说过的意愿，不把主人的要求当成她的心事',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const channel='owner',events=new Map(),available=new Set(),inputs=[];let answer,missing=null;
 const book=privateJournal(db,{binding:()=>({hash:'a',audience:{kind:'private',key:'local-owner'}}),
  routeReady:()=>true,mood:()=>null,available:id=>available.has(id),turn:id=>{if(id===missing)throw Error('evaluation_missing');return events.get(id);},
  model:wire=>{inputs.push(JSON.parse(wire[1].content[0].text));return JSON.stringify(answer);}});
 await book.configure(channel,true);
 const cases=[
  ['solo','我想自己静静。','想自己待着','我想自己静静。','想自己待着'],
  ['hesitant','我想找你聊，就是不知道怎么开口。','想靠近但难开口','我想找你聊，就是不知道怎么开口。','想靠近但难开口'],
  ['owner-only','','想一起商量','先问负责人',''],
  ['ack','','想靠近但难开口','嗯。',''],
  ['missing','','想自己待着','昨天就说了要走',''],
 ];
 for(const [id,first,kind,quote,expected] of cases){
  const dialogue=[...(first?[{role:'assistant',text:first}]:[]),{role:'user',text:'先问负责人'},{role:'assistant',text:'嗯。'}];
  events.set(id,{channel,source:id,dialogue});available.add(id);
  answer={phase:'平常',feelingNow:'有些低落',contact:{kind,quote},page:null,notice:null};
  if(id==='missing')missing='ack';
  await book.enqueue(channel,id);await book.assess(channel);
  assert.equal((await book.expression(channel)).contact,expected||null);
  assert.equal((await book.list(channel)).contact,expected||null);
  assert.equal(JSON.stringify(await book.expression(channel)).includes(quote),false);
 }
 assert.deepEqual(inputs.at(-1).previousDialogue,[]);
 assert.deepEqual(inputs[1].previousDialogue,events.get('solo').dialogue.slice(-2));
 available.delete('solo');assert.equal(await book.expression(channel),null);
});

test('按编号保存主人的原话，越界或夹带不同引文时可以重试',async t=>{
 const f=fixture();t.after(()=>f.db.close());await f.j.configure('owner',true);
 const make=part=>result('平常','平稳',{body:'我还想说两句。',feeling:'日常',wish:'想自己留着',...part});
 await assert.rejects(f.event('one',make({quoteRef:2})),/journal_quote_unmatched/);
 f.replies.push(make({quoteRef:1,quote:'改写的原话'}));await assert.rejects(f.j.assess('owner',true),/journal_quote_unmatched/);
 f.replies.push(make({quoteRef:1}));await f.j.assess('owner',true);
 assert.deepEqual(f.inputs.at(-1).ownerQuotes,['合成对话。']);
 assert.equal((await f.j.page('owner','one',true)).quote,'合成对话。');
});
