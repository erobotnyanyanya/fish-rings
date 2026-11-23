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
  answer={phase:'平常',feelingNow:'有些低落',contact:{kind,when:'现在',turn:id,line:first?1:id==='owner-only'?1:2,quote},page:null,notice:null};
  if(id==='missing')missing='ack';
  await book.enqueue(channel,id);await book.assess(channel);
  assert.equal((await book.expression(channel)).contact,expected||null);
  assert.equal((await book.list(channel)).contact,expected||null);
  assert.equal(JSON.stringify(await book.expression(channel)).includes(quote),false);
 }
 assert.deepEqual(inputs.at(-1).previousDialogue,[]);
 assert.deepEqual(inputs[1].previousDialogue,events.get('solo').dialogue.slice(-2));
 // An upgrade retains the old appraisal but needs a checked origin to reuse its intent.
 db.prepare("UPDATE journal_turns SET data=json_set(data,'$.contact',json(?)) WHERE id='missing'")
  .run(JSON.stringify({kind:'想一起商量',quote:'先问负责人'}));
 assert.equal((await book.expression(channel)).contact,null);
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

test('连续困扰需要跨周的独立原话，单次陪伴后仍持续，恢复要有连续活动',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const base=Date.UTC(2026,10,1,12);
 for(const name of ['temporary','sparse','active','sustained','repeated']){
  let now, input, answer;
  const channel=name, turns=new Map();
  const book=privateJournal(db,{binding:()=>({hash:name,audience:{kind:'private',key:'local-owner'}}),
   routeReady:()=>true,mood:()=>null,clock:()=>now,available:id=>turns.has(id),turn:id=>turns.get(id),
   model:wire=>{input=JSON.parse(wire[1].content[0].text);return JSON.stringify(answer(input));}});
  await book.configure(channel,true);
  async function play(day,owner,spoken,observations,state,expected){
   now=base+day*86400000;
   const id=name+'-'+day;
   turns.set(id,{channel,source:id,dialogue:[{role:'user',text:owner},{role:'assistant',text:spoken}]});
   answer=context=>({phase:'平常',feelingNow:day===15?'有些愉快':'有些低落',notice:null,contact:null,
    page:{quoteRef:1,body:'我想象海面亮了。',wish:'想自己留着',feeling:'日常'},
    observations:observations.map(([kind,line])=>({kind,turn:id,line,quote:line===1?owner:spoken})),
    longMood:{state,days:[...context.moodHistory.map(item=>item.day),context.moodDay]}});
   await book.enqueue(channel,id);await book.assess(channel);
   assert.equal((await book.expression(channel)).longMood,expected);
   assert.equal((await book.list(channel)).longMood,expected);
   assert.ok(!JSON.stringify(await book.expression(channel)).includes(spoken));
  }
  await play(0,'我看到你今天在码头拍了很久。','最喜欢出门拍船。',[['平常兴趣',2],['平常活动',1]],null,null);
  if(name==='temporary'){
   await play(1,'我在码头看见你拍完了一艘红船。','试映撤了我还难过，拍船我还是喜欢。',[['低落',2],['平常活动',1]],'一时低落','一时低落');
   continue;
  }
  for(let day=1;day<=14;day++){
   if(name==='sparse'&&day!==1&&day!==14)continue;
   if(name==='active'&&day!==1&&day!==14){
    await play(day,'我看到你出去了，拍下了第'+day+'号船。','还想去拍拍这一带。',[['平常活动',1]],null,null);
    continue;
   }
   const owner=name==='repeated'?'我看见你放下相机，没有拍。':'我在'+day+'号泊位看见你拍到一半停下。';
   const spoken=name==='repeated'?'我又不想拍了。':'试映撤了之后，'+day+'号泊位的船我今天也提不起兴致拍。';
   await play(day,owner,spoken,[['兴趣降低',2],['活动受阻',1]],'持续困扰',day===14&&name==='sustained'?'持续困扰':null);
  }
  if(name!=='sustained')continue;
  await play(15,'我愿意陪你一会儿。','谢谢，跟你坐着我轻松了一点。',[],null,'持续困扰');
  await play(16,'今天的场次也被让出去了。','有点失望。',[['低落',2]],null,'持续困扰');
  for(let day=17;day<=19;day++){
   // A model can cite an earlier setback along with the consecutive recovery days.
   const id=name+'-'+day, owner='我看见你今天拍完'+day+'号船。',spoken='我又想去拍'+day+'号船了。';
   now=base+day*86400000;
   turns.set(id,{channel,source:id,dialogue:[{role:'user',text:owner},{role:'assistant',text:spoken}]});
   answer=context=>({phase:'平常',feelingNow:'平稳',notice:null,page:null,
    observations:[{kind:day===19?'平常兴趣':'兴趣回归',turn:id,line:2,quote:spoken},{kind:'完成活动',turn:id,line:1,quote:owner}],
    longMood:{state:'逐步恢复',days:[...context.moodHistory.filter(item=>item.day>='2026-11-17').map(item=>item.day),context.moodDay]}});
   await book.enqueue(channel,id);await book.assess(channel);
   assert.equal((await book.expression(channel)).longMood,day===19?'逐步恢复':'持续困扰');
  }
 }
});
