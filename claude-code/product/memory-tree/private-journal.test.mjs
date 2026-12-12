import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {privateJournal} from '../companion-state/private-journal.mjs';
import {citedListeningWords} from '../companion-state/listening-nights.mjs';
import {datedInvitationProblem,interestPlan} from '../companion-state/interest-reading.mjs';
import {readInterest} from '../companion-state/journal-dialogue.mjs';

test('一次没上回开心的原话保存在体验里，留出今天整体兴趣的判断',async()=>{
 const {parseAppraisal}=await import('../../../dist/plugin/claude-code/product/companion-state/journal-appraisal.js');
 const owner='今天我亲眼看见你又拍完了一张绿色渡轮的照片。';
 const quote='今天拍绿色渡轮的时候，我没昨天拍蓝色渡轮那么开心。';
 const turn={id:'today',dialogue:[{role:'user',text:owner},{role:'assistant',text:quote}]};
 for(const state of ['少了乐趣','不如上次开心']){
   const activityEvidence={activity:'拍船',action:{state:'做完',quote:owner},experience:{state,quote}};
   const down={turn:'today',line:2,quote:'没昨天拍蓝色渡轮那么开心',meaning:'这次有些难受'};
   const assessment=parseAppraisal(JSON.stringify({activityEvidence,observations:[{kind:'低落',...down}],feelingEvidence:{down},
     phase:'平常',feelingNow:'有些低落',page:null,notice:null}),false,[owner],[turn],'2026-11-23');
   assert.equal(assessment.feelingNow,'暂未判断');
   assert.equal(assessment.activityEvidence.experience.state,'不如上次开心');
   assert.equal(assessment.activityEvidence.experience.source.quote,quote);
   assert.deepEqual(assessment.observations.map(o=>o.kind),['完成活动']);
 }
});

test('这次比上次开心，保留相对体验，另说的开心仍可作为当轮心情',async()=>{
 const {parseAppraisal}=await import('../../../dist/plugin/claude-code/product/companion-state/journal-appraisal.js');
 const owner='今天我亲眼看见你拍完了一张红色渡轮的照片。';
 const relative='今天拍红色渡轮的时候，我比昨天拍绿色渡轮时开心一点。';
 for(const separate of ['', '我现在心里挺高兴的。']){
   const turn={id:'today',dialogue:[{role:'user',text:owner},{role:'assistant',text:relative+separate}]};
   const up={turn:turn.id,line:2,quote:separate||'开心一点',meaning:'我挺高兴的'};
   const activityEvidence={activity:'拍船',action:{state:'做完',quote:owner},experience:{state:'做时重新感到有趣',quote:relative}};
   const assessment=parseAppraisal(JSON.stringify({activityEvidence,phase:'平常',feelingNow:'有些愉快',page:null,notice:null,
     feelingEvidence:{up}}),false,[owner],[turn],'2026-11-24');
   assert.equal(assessment.activityEvidence.experience.state,'比上次开心些');
   assert.equal(assessment.activityEvidence.renewed,null);
   assert.equal(assessment.feelingNow,separate?'有些愉快':'暂未判断');
 }
});

test('同一轮回顾昨天、再谈今天的兴趣时，昨日原句不能写入今日判断',async()=>{
 const past='昨天我分不清兴趣回来了多少。',today='今天我觉得兴趣回来一点了。';
 const turn={id:'now',dialogue:[{role:'user',text:'昨天怎么想？今天兴趣回来多少？'},{role:'assistant',text:past+today}]};
 const reader=ref=>async(_prompt,input)=>{
   assert.deepEqual(input.可选的本人原句,[['F2',today]]);
   return {ref,activity:'拍船'};
 };
 assert.equal(await readInterest(turn,reader('F1')),null);
 assert.equal((await readInterest(turn,reader('F2'))).source.quote,today);
});

test('对兴趣的自评取本人当轮原句，能说不准也能只留下行动意愿',async()=>{
 const quote='拍船的乐趣回来多少，我自己还说不准。';
 const dialogue=[{role:'user',text:'我看到你又拍船了。'},{role:'assistant',text:quote+'今天倒有点想去拍。'}];
 const assess=choice=>readInterest({id:'today',dialogue},async()=>choice);
 const result=await assess({activity:'拍船',ref:'F1'});
 assert.deepEqual(result.source,{turn:'today',line:2,role:'assistant',quote});
 assert.equal(await assess({activity:'拍船',ref:'O1'}),null);
 assert.equal(await assess({activity:'拍船',ref:'F3'}),null);
 const onlyWish='不过今天我自己又有点想去拍船了。';
 const question={role:'user',text:'今天拍船的兴趣回来多少？'};
 const proposed=async()=>({ref:'F1',activity:'拍船'});
 assert.equal(await readInterest({id:'wish',dialogue:[question,{role:'assistant',text:onlyWish}]},proposed,
   {inclination:{quote:'今天我自己又有点想去拍船了'}}),null);
 const answer='我自己也说不太准。';
 const undecided=await readInterest({id:'later',dialogue:[question,{role:'assistant',text:answer}]},
   async()=>({ref:'F1',activity:'拍船'}));
 assert.equal(undecided.source.quote,answer);
 const pause={state:'暂缓',quote:'我还不打算急着确定，想先这样待一会儿'};
 const reflecting=[{role:'user',text:'对拍船的兴趣回来多少？'},{role:'assistant',text:pause.quote}];
 assert.equal(await interestPlan('拍船',pause,reflecting,async()=>{throw Error('only deferring a judgment');}),null);
 const will={state:'愿意做',quote:'今天倒有点想去拍。'};
 assert.deepEqual(await interestPlan('拍船',will,dialogue,async()=>{throw Error('direct wish');}),will);
 const both='要说回来多少我还说不准，但今天我有点想去拍。';
 const reread=await interestPlan('拍船',{state:'未定',quote:both},[{role:'user',text:'兴趣呢？'},{role:'assistant',text:both}],
   async()=>({state:'愿意做',words:'今天我有点想去拍'}));
 assert.deepEqual(reread,{state:'愿意做',quote:'今天我有点想去拍'});
});

test('把邀请的发言日和隔天回忆的发言日分开',async()=>{
 const lines=[{role:'assistant',when:'2天前发言',text:'你能陪我坐一会儿吗？'},{role:'assistant',when:'昨天发言',text:'昨晚我问完还没等到回复。'}];
 for(const [word,age,issue] of [['昨晚',1,true],['前天',2,false]]){
   const text=word+'我问你能不能陪我坐会儿。';
   const actual=await datedInvitationProblem(text,lines,async(_prompt,input)=>input.句子?{age,quote:text}:
     {invite:input.当日小鲸鱼全部公开发言.includes(lines[0].text)?lines[0].text:null});
   assert.equal(actual,issue);
 }
 const wrong='昨晚问能不能陪我坐一会儿，还没等到答复。';
 assert.equal(await datedInvitationProblem(wrong,lines,async()=>null),true);
});

test('昨天的陪伴只看邀请之后的主人发言，今天可以另有感受',async()=>{
 const {yesterdayCompany,companyRecallProblem}=await import('../companion-state/journal-presence.mjs');
 const question='昨晚你问我陪你坐会儿，后来有没有人坐在旁边？';
 const invite='可以陪我坐一会儿吗？';
 const old=(role,text)=>({role,text,when:'昨天发言'});
 const before=[old('user','我愿意陪你坐一会儿。'),old('assistant',invite)];
 for(const [reply,event] of [[null,'未等到回复'],['我愿意陪你坐一会儿。','得到答复'],['我现在就坐在你旁边。','实际陪坐']]){
   const lines=reply?[...before,old('user',reply)]:before;
   const exchange=await yesterdayCompany(question,[...lines,{role:'user',text:'我现在就坐在你旁边。',when:'本轮'}],
     async prompt=>prompt.includes('开口请主人')?{line:2,quote:invite}:prompt.includes('回应了小鲸鱼')?{quote:reply}:null);
   assert.deepEqual(exchange.随后主人发言,reply?[reply]:[]);
   assert.equal(exchange.主人确认已在身边,event==='实际陪坐'?reply:null);
   const check=reading=>companyRecallProblem('今天我心里还有点沉。',exchange,async()=>({event:reading,lastFeeling:null}),question);
   assert.equal(await check(event),null);
   assert.ok(await check('未说明'));
 }
 assert.equal(await yesterdayCompany('今天想聊什么？',before),null);
 assert.equal(await yesterdayCompany('昨天心里发沉。今天想让我陪你坐一会儿吗？',before),null);
});

test('昨晚的宽慰在今天重述时也要核对感受所属的那一晚',async()=>{
 const {readFeelingEvidence}=await import('../companion-state/journal-dialogue.mjs');
 const text='昨晚等到你回我，后来心里就没那么堵了。';
 let checked=false;
 const result=await readFeelingEvidence({id:'today',dialogue:[{role:'assistant',text}]},wire=>{
   const input=JSON.parse(wire[1].content[0].text);
   if(input.小鲸鱼)return JSON.stringify({steady:{ref:'F1',meaning:'心里没那么堵了。'}});
   if(input.她的原句){checked=true;return JSON.stringify({now:null});}
   return JSON.stringify({subject:'她当下的内心',quote:'没那么堵了'});
 });
 assert.equal(checked,true);assert.equal(result.steady,null);
});

test('今早引用的昨晚原话从当下心情的选句中移出',async()=>{
 const {readFeelingEvidence}=await import('../companion-state/journal-dialogue.mjs');
 const today='今天还是有点闷。',text='昨晚我说过“我现在心里还是有点难受。”'+today;
 let choices;
 await readFeelingEvidence({id:'morning',dialogue:[{role:'assistant',text}]},wire=>{
   const input=JSON.parse(wire[1].content[0].text);
   if(input.小鲸鱼)choices=input.小鲸鱼;
   return '{}';
 });
 assert.ok(choices.some(([,q])=>q.includes(today)));
 assert.ok(!choices.some(([,q])=>q.includes('现在心里还是有点难受')));
});

test('隔夜答复保留模型今天原话，拒绝把旧句或未说的宽慰填进去',async()=>{
 const {datedCompanyAnswer}=await import('../companion-state/journal-presence.mjs');
 const then='有你在旁边，我心里松了一点。',now='今天我还是有点难受。';
 const exchange={邀请:'你可以陪我坐一会儿吗？',主人确认已在身边:'我现在就坐在你旁边。',昨晚本人说过:[then],回应后她说好受些:'松了一点'};
 const ask=(a,b)=>async prompt=>prompt.includes('选两段原话')?{then:a,now:b}:{fits:true};
 const q='昨晚等到回复了吗？昨晚心里好受些了吗？今天呢？';
 const accepted=await datedCompanyAnswer(exchange,q,now,ask(then,now));
 assert.ok(accepted.text.includes(exchange.主人确认已在身边));assert.ok(accepted.text.endsWith(now));
 assert.equal(await datedCompanyAnswer(exchange,q,now,ask('昨晚终于不难受了。',now)),null);
 assert.equal(await datedCompanyAnswer(exchange,q,now,ask(then,'今天我特别开心。')),null);
});

test('手记同一时刻有两句相反的比较时，一同对回原文',async()=>{
 const {pageKeepsBalance}=await import('../companion-state/journal-dialogue.mjs');
 const balance={focus:'高兴这边更重',source:{quote:'今天在我心里，还是那份高兴占得更多。'}};
 const page='两样都在，谁也盖不过谁，不过眼下还是那份高兴占得多些。';
 const read=conflict=>async()=>JSON.stringify({focus:balance.focus,conflict});
 assert.equal(await pageKeepsBalance(page,balance,read(['谁也盖不过谁','高兴占得多些'])),false);
 assert.equal(await pageKeepsBalance('难受还在，但高兴占得多些。',balance,read([])),true);
 assert.equal(await pageKeepsBalance('早上两边一样重，不过眼下高兴更多了。',balance,read([])),true);
});

test('引语里的今晚沿用原发言日期，并且核对实际说话的人',()=>{
 const facts=[{daysAgo:2,kind:'offer',quote:'我愿意听你慢慢讲。'},
   {daysAgo:2,kind:'relief',quote:'今晚我心里舒服了一点。'}];
 assert.equal(citedListeningWords('前晚你说过“我愿意听你慢慢讲”。',facts),'前晚你说过那句话。');
 assert.equal(citedListeningWords('也是前晚，我说了“今晚我心里舒服了一点”。',facts),'也是前晚，我说了那句话。');
 for(const unsupported of ['今晚你说过“我愿意听你慢慢讲”。','前晚我说过“我愿意听你慢慢讲”。','前晚你说过“我愿意听你慢慢讲，不着急”。'])
   assert.equal(citedListeningWords(unsupported,facts),unsupported);
});

test('回想指定的两天时取回当日公开原话，并重新检查可读范围',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const turns=new Map(),available=new Set();
 let now=0;
 const book=privateJournal(db,{clock:()=>now,readDialogue:true,routeReady:()=>true,mood:()=>null,
   binding:()=>({hash:'relative-days',audience:{kind:'private',key:'local-owner'}}),
   available:id=>available.has(id),turn:id=>turns.get(id),
   model:async(_messages,_id,purpose)=>purpose==='dialogue'?'null':
     JSON.stringify({phase:'平常',feelingNow:'暂未判断',continuity:{weighingOnMe:null,helps:null},page:null,notice:null})});
 await book.configure('owner',true);
 for(const day of [1,2,3,4]){
   now=Date.UTC(2026,10,day,4);
   const id='turn-'+day;available.add(id);
   turns.set(id,{channel:'owner',source:id,dialogue:[{role:'user',text:'今天听音乐心情怎样？'},{role:'assistant',text:'这是第'+day+'天我自己说的话。'}]});
   await book.enqueue('owner',id);await book.assess('owner');
 }
 now+=86400000;
 const view=await book.expression('owner');
 const words='这是第1天我自己说的话。';
 assert.ok(!(await book.publicDialogue('owner',view)).some(l=>l.text===words));
 const question='四天前和前天，说到听音乐，你那两天分别是什么心情？';
 const asked=await book.publicDialogue('owner',view,question);
 assert.deepEqual(asked.find(l=>l.text===words),{role:'assistant',text:words,when:'4天前发言'});
 assert.ok(!(await book.publicDialogue('owner',view,'四天前和前天都聊过音乐。你今天心情怎样？')).some(l=>l.text===words));
 available.delete('turn-1');
 await assert.rejects(book.publicDialogue('owner',view,question),/journal_scope/u);
});

test('以后意愿由第二次阅读找到时，核对它自己引用的那句话',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const later='下次还想不想拍，我拿不准。';
 const turn={id:'second-reading',dialogue:[{role:'user',text:'下次还想去拍船吗？'},
   {role:'assistant',text:'今天不太想拍。'+later}]};
 let verified=false;
 const result=await readJournalDialogue(turn,wire=>{
   const input=JSON.parse(wire[1].content[0].text);
   if(input.小鲸鱼自己的话)return JSON.stringify({activity:'拍船'});
   if(input.她的答复&&input.主人的提问)return JSON.stringify({ref:'F2',state:'未定',words:'我拿不准'});
   if(input.用作未定的原句){
     assert.equal(input.用作未定的原句,later);
     verified=true;return JSON.stringify({kind:'做不做',words:'下次还想不想拍'});
   }
   return 'null';
 });
 assert.ok(verified);
 assert.equal(result.activityEvidence.inclination.state,'未定');
});

test('私下概括里只保留她写给自己的话',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const page='这份高兴我想记下来。';
 const input={channel:'owner',source:'source',dialogue:[{role:'user',text:'今天过得怎样？'},{role:'assistant',text:'我挺高兴。'}]};
 const book=privateJournal(db,{clock:()=>Date.UTC(2026,9,5),binding:()=>({hash:'plain',audience:{kind:'private',key:'local-owner'}}),
  available:()=>true,turn:()=>input,mood:()=>null,routeReady:()=>true,readDialogue:true,
  model:async(_wire,_id,purpose)=>purpose==='dialogue'?'null':JSON.stringify({phase:'平常',feelingNow:'平稳',page:null,notice:null,
   continuity:{helps:page+'ownerQuote 里写了主人的问话。',weighingOnMe:null}})});
 await book.configure('owner',true);await book.enqueue('owner','today');await book.assess('owner');
 const saved=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=?').get('today').data);
 assert.equal(saved.continuity.helps,page);
});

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
test('补写按原日期核对，校验失败不丢轮次，同一天重试不重复写',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const draft={index:1,body:'今天我很开心。',feeling:'开心',wish:'绝密',effect:'有些愉快',selfQuote:'我很开心'};
 const replies=[draft,{},draft,{page:true,mood:true},draft,{page:false,mood:false}];
 let at=Date.UTC(2026,11,3,6);
 const j=privateJournal(db,{binding:()=>({hash:'a',audience:{kind:'private',key:'local-owner'}}),available:async()=>true,
   routeReady:()=>true,clock:()=>at,model:async()=>JSON.stringify(replies.shift()),mood:()=> '平静',
   turn:async id=>({channel:'owner',source:'src'+id,dialogue:[{role:'user',text:'合成对话。'},{role:'assistant',text:'我很开心。'}]})});
 await j.configure('owner',true);
 await j.enqueue('owner','one');at+=1000;await j.enqueue('owner','two');at+=86400000;await j.enqueue('owner','three');
 db.prepare("UPDATE journal_queue SET hold='backlog'").run();
 await assert.rejects(j.recoverDay('owner','one'),/journal_invalid/);
 assert.equal((await j.list('owner')).held,3);
 const res=await j.recoverDay('owner','one');
 assert.ok(res.written&&res.grounded);assert.equal(res.settled,2);
 assert.equal((await j.recoverDay('owner','one')).stale,true);
 assert.equal((await j.recoverDay('owner','three')).written,false);
 const list=await j.list('owner');assert.equal(list.held,0);assert.equal(list.items.length,1);
 assert.equal((await j.page('owner','one',true)).quote,'合成对话。');
});
test('升级后保留卡住的整段队列，新发言先评，补评按原时间写且并发重试只落一次',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE journal_queue(id TEXT PRIMARY KEY,scope TEXT,channel TEXT,epoch TEXT,at INTEGER,retry INTEGER NOT NULL DEFAULT 0)');
 const s=JSON.stringify(['owner','synthetic-a']);
 db.exec('CREATE TABLE journal_settings(scope TEXT PRIMARY KEY,enabled INTEGER,epoch TEXT)');
 db.prepare('INSERT INTO journal_settings VALUES(?,1,?)').run(s,'old');
 const add=db.prepare("INSERT INTO journal_queue VALUES(?,?,'owner','old',?,?)");
 for(let i=0;i<145;i++)add.run('old-'+i,s,i-200,i===0?1:0);
 const f=fixture(db),j=f.j;
 await j.assess('owner');assert.equal(f.inputs.length,0);
 assert.equal((await j.list('owner')).held,145);
 await f.event('today',result('平常','平稳',day('今天的手记。','日常')));
 const current=await j.expression('owner');
 assert.deepEqual(current.evidence,['today']);
 f.replies.push(result('想独处','有些低落',day('以前的手记。','伤心')));
 await Promise.allSettled([j.assess('owner',true,'old-0'),j.assess('owner',true,'old-0')]);
 const again=fixture(db);
 await again.j.assess('owner',true,'old-0');
 const list=await again.j.list('owner');
 assert.equal(list.held,144);assert.equal(again.inputs.length,0);assert.equal(f.inputs.length,2);
 assert.deepEqual(list.items.map(x=>x.id),['today','old-0']);
 assert.equal(list.items[1].at,-200);
 assert.deepEqual(await again.j.expression('owner'),current);
 assert.equal(f.inputs[1].previousDialogue.length,0);
 assert.equal(f.inputs[1].currentMood,null);
 // Only the test recorder opts into replaying all 144 remaining turns.
 for(let i=1;i<145;i++){
  again.replies.push(result('平常','平稳',day('第'+i+'段合成手记。','日常')));
  await again.j.assess('owner',true,'old-'+i);
 }
 const reopened=fixture(db);
 for(let i=0;i<145;i++)await reopened.j.assess('owner',true,'old-'+i);
 assert.equal(reopened.inputs.length,0);
 assert.equal((await reopened.j.list('owner')).pending,0);
 assert.deepEqual(db.prepare('SELECT id FROM journal_page_index ORDER BY at').all().map(r=>r.id),
  [...Array.from({length:145},(_,i)=>'old-'+i),'today']);
 assert.deepEqual(await reopened.j.expression('owner'),current);
});
test('一轮未通过不能阻塞后一轮，后台不重试失败请求，来源暂不可读保留原任务',async t=>{
 const f=fixture();t.after(()=>f.db.close());const {j}=f;
 await j.configure('owner',true);
 await j.enqueue('owner','bad');await j.enqueue('owner','next');await j.enqueue('owner','held');
 f.stopped.add('source-held');
 f.replies.push({},result('平常','平稳',day('新的一页。','日常')));
 await assert.rejects(j.assess('owner'));await j.assess('owner');await j.assess('owner');
 assert.equal(f.inputs.length,2);
 const list=await j.list('owner');
 assert.deepEqual(list.items.map(x=>x.id),['next']);
 assert.deepEqual(list.catchUp.map(x=>x.hold),['review','source']);
});
test('亲笔手记保留原评估，尊重分享范围、来源撤回和重复保存',async t=>{
 const f=fixture();t.after(()=>f.db.close());const {j}=f;
 await j.configure('owner',true);await f.event('first',result('平常','平稳',day('我有自己的想法。','日常')));
 const input={id:'first',body:'我想继续想一会儿。',quote:'合成对话。'};
 const saved=await j.writePage('owner',input,async()=>{});
 assert.equal((await j.writePage('owner',input,async()=>{})).id,saved.id);
 assert.deepEqual((await j.list('owner')).items.map(i=>i.authored),[true,false]);
 assert.equal((await j.page('owner',saved.id,false)).warning,true);
 const own=await j.page('owner',saved.id,true);assert.equal(own.body,input.body);
 await j.shown('owner',saved.id,own.ticket);
 assert.deepEqual((await j.list('owner')).items.map(i=>i.read),[true,false]);
 assert.equal((await j.expression('owner',null,true,'刚写的日记')).pageBoundary.id,saved.id);
 await assert.rejects(j.writePage('owner',{...input,body:'中断时不写'},()=>{throw Error('remapped');}),/remapped/);
 f.stopped.add('source-first');assert.deepEqual((await j.list('owner')).items,[]);
 await assert.rejects(j.page('owner',saved.id,true),/journal_scope/);
});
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
test('问到最近一页只取分享意愿，换页、换人和撤回来源都要再核对',async t=>{
 const f=fixture();t.after(()=>f.db.close());
 const ask='想聊拍照，也想看你刚写的那篇日记。';
 await f.j.configure('owner',true);
 await f.event('one',result('平常','平稳',day('私下才知道的旋律。','日常')));
 await f.event('two',result('平常','平稳'));
 const view=await f.j.expression('owner',null,true,ask);
 assert.deepEqual(view.pageBoundary,{id:'one',wish:'绝密'});
 assert.ok(!JSON.stringify(view).includes('旋律'));
 assert.equal((await f.j.expression('owner',null,true,'下次拍什么？')).pageBoundary,undefined);
 await f.j.verify('owner',view);
 await f.event('three',result('平常','平稳',{...day('另一首歌。','日常'),wish:'想自己留着'}));
 await assert.rejects(f.j.verify('owner',view),/journal_scope/);
 const newer=await f.j.expression('owner',null,true,ask);
 assert.deepEqual(newer.pageBoundary,{id:'three',wish:'想自己留着'});
 f.switchOwner(false);assert.equal(await f.j.expression('owner',null,true,ask),null);
 f.switchOwner(true);f.stopped.add('source-three');
 await assert.rejects(f.j.verify('owner',newer),/journal_scope/);
 assert.equal(await f.j.expression('owner',null,true,ask),null);
});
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

test('自动日记可以直接写自己的心事，愿不愿意给人看和是否引用主人各自判断',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const own='我还是有点难受，也想给那点开心留个地方。';
 const {readContact}=await import('../companion-state/journal-dialogue.mjs');
 const wish=async text=>readContact([{id:'wish',dialogue:[{role:'assistant',text}]}],
   async wire=>JSON.stringify(JSON.parse(wire[1].content[0].text).待核句?
     {choice:1,quote:text}:{act:'自己待一会',ref:'S1'}));
 assert.equal(await wish('我想把这点开心悄悄写给自己留着。'),null);
 assert.equal(await wish('这点难受我想留给自己。'),null);
 assert.equal((await wish('我想自己待一会儿。')).kind,'想自己待着');
 const input={channel:'owner',source:'s',dialogue:[{role:'assistant',text:own}]};
 let page={body:own,feeling:'五味杂陈',wish:'想自己留着'};
 const book=privateJournal(db,{binding:()=>({hash:'test',audience:{kind:'private',key:'local-owner'}}),
  routeReady:()=>true,available:()=>true,turn:()=>input,mood:()=>null,
  model:async()=>JSON.stringify(result('平常','暂未判断',page))});
 await book.configure('owner',true);
 await book.enqueue('owner','a');await book.assess('owner');
 const saved=await book.page('owner','a',true);
 assert.equal(saved.body,own);assert.equal(saved.quote,null);
 assert.deepEqual(await book.page('owner','a',false),{warning:true,wish:'想自己留着'});
 const view=await book.expression('owner','hello');assert.equal(view.words,null);assert.equal(view.longMood,null);
 const {parseAppraisal}=await import('../../../dist/plugin/claude-code/product/companion-state/journal-appraisal.js');
 const parse=(changes,quotes=[])=>parseAppraisal(JSON.stringify(result('平常','暂未判断',{...page,...changes})),false,quotes);
 assert.equal(parse({wish:'绝密',quoteRef:null}).page.quote,null);
 assert.throws(()=>parse({quote:'主人没说过。'}),/quote_unmatched/);
 assert.equal(parse({quoteRef:1}).page.quote,null);
 assert.throws(()=>parse({quoteRef:9},['愿听你说。']),/quote_unmatched/);
 assert.throws(()=>parse({quoteRef:1,quote:'主人没说过。'}),/quote_unmatched/);
 assert.equal(parse({wish:'愿意分享'}).page.quote,null);
 assert.equal(parse({wish:'愿意分享',quoteRef:1},['愿听你说。']).page.quote,'愿听你说。');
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
 for(const name of ['temporary','sparse','active','sustained','repeated','external']){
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
    observations:observations.map(([kind,line])=>({kind,turn:id,line,quote:line===1?owner:spoken,
     ...(kind==='活动受阻'&&name!=='external'&&{reaction:{turn:id,line:2,quote:spoken}})})),
    longMood:{state,days:[...context.moodHistory.map(item=>item.day),context.moodDay]}});
   await book.enqueue(channel,id);await book.assess(channel);
   assert.equal((await book.expression(channel)).longMood,expected);
   assert.equal((await book.list(channel)).longMood,expected);
   if(name==='external'){
    const saved=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=?').get(id).data);
    assert.ok(!saved.observations.some(item=>item.kind==='活动受阻'));
   }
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
   const owner=name==='external'?'今天'+day+'号的场次又被撤了。':name==='repeated'?'我看见你放下相机，没有拍。':'我在'+day+'号泊位看见你拍到一半停下。';
   const spoken=name==='repeated'?'我又不想拍了。':'试映撤了之后，'+day+'号泊位的船我今天也提不起兴致拍。';
   await play(day,owner,spoken,[['兴趣降低',2],['活动受阻',1]],'持续困扰',day===14&&name==='sustained'?'持续困扰':null);
  }
  if(name!=='sustained')continue;
  await play(15,'我愿意陪你一会儿。','谢谢，跟你坐着我轻松了一点。',[],null,'持续困扰');
  await play(16,'今天的场次也被让出去了。','有点失望。',[['低落',2]],null,'持续困扰');
  for(let day=17;day<=22;day++){
   // A model can cite an earlier setback along with the consecutive recovery days.
   const id=name+'-'+day,owner='我看见你今天拍完'+day+'号船。';
   const watching=day<=19;
   const spoken=watching?'我只想看'+day+'号船，拍不拍再说。':'我又想去拍'+day+'号船了。';
   now=base+day*86400000;
   turns.set(id,{channel,source:id,dialogue:[{role:'user',text:owner},{role:'assistant',text:spoken}]});
   answer=context=>({phase:'平常',feelingNow:'平稳',notice:null,page:null,
    observations:[{kind:day===22?'平常兴趣':'兴趣回归',turn:id,line:2,quote:spoken},
     {kind:'完成活动',turn:id,line:1,quote:owner}],
    activityReturn:watching&&day!==19?null:{completed:{kind:'完成活动',turn:day===19?name+'-18':id,line:1},
     interest:{kind:day===22?'平常兴趣':'兴趣回归',turn:id,line:2},relation:'还想再做',meaning:'她重新想拍，主人也看到了她拍完。'},
    longMood:{state:'逐步恢复',days:[...context.moodHistory.filter(item=>item.day>='2026-11-17').map(item=>item.day),context.moodDay]}});
   await book.enqueue(channel,id);await book.assess(channel);
   assert.equal((await book.expression(channel)).longMood,day===22?'逐步恢复':'持续困扰');
  }
 }
});

test('计划和模型自述不成为活动，私下想象不回流，保留已确认的行动原话',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const channel='owner',turns=new Map();
 const privateImage='我想象自己又站上放映台，幕布上有一只紫色海马。';
 let stamp=Date.UTC(2026,10,1,12);
 const inputs=[];
 const book=privateJournal(db,{binding:()=>({hash:'one',audience:{kind:'private',key:'local-owner'}}),
  routeReady:()=>true,mood:()=>null,clock:()=>stamp,available:id=>turns.has(id),turn:id=>turns.get(id),
  model:wire=>{
   const context=JSON.parse(wire[1].content[0].text);
   inputs.push(context);
   const turn=context.contactTurns[0];
   // Deliberately propose activity from generated dialogue. The last case also
   // supplies an independently confirmed action in the owner's own words.
   const line=turn.id==='confirmed'?1:2;
   return JSON.stringify({phase:'平常',feelingNow:'平稳',contact:null,notice:null,longMood:null,
    observations:[{kind:'完成活动',turn:turn.id,line,quote:turn.dialogue[line-1].text}],
    page:turn.id==='imagined'?{quoteRef:1,body:privateImage,wish:'想自己留着',feeling:'日常'}:null});
  }});
 await book.configure(channel,true);
 const scenarios=[
  ['planned','你先想想什么时候去问负责人。','我打算去问负责人。',0],
  ['imagined','试映还是没有排期。','我在想下一次放映会是什么样。',0],
  ['claimed','你最近怎么样？','我昨晚睡不好，今天已经去问过负责人了。',0],
  ['confirmed','我在场，看见你刚问完负责人，他说下周才有答复。','那现在就先等吧。',1],
  ['check','你还想聊刚才的事吗？','已经问过了，答复要等下周。',0],
 ];
 for(const [id,owner,assistant,expected] of scenarios){
  stamp+=86400000;
  turns.set(id,{channel,source:id,dialogue:[{role:'user',text:owner},{role:'assistant',text:assistant}]});
  await book.enqueue(channel,id);await book.assess(channel);
  const row=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=?').get(id).data);
  assert.ok(!JSON.stringify(inputs.at(-1)).includes(privateImage));
  assert.ok(!JSON.stringify(await book.expression(channel)).includes(privateImage));
  assert.equal(row.observations.length,expected);
 }
 assert.equal((await book.page(channel,'imagined',true)).body,privateImage);
 const [day]=inputs.at(-1).moodHistory;
 assert.equal(day.observations[0].quote,'我在场，看见你刚问完负责人，他说下周才有答复。');
 assert.equal(day.observations[0].role,'user');
});

test('一天内分两轮确认喜欢和做完，只连接当天核对过的两份依据',async()=>{
 const {parseAppraisal}=await import('../../../dist/plugin/claude-code/product/companion-state/journal-appraisal.js');
 assert.throws(()=>parseAppraisal('我是小鲸鱼。',false,[]),/journal_invalid/);
 const date='2026-10-20',owner='我看见你洗出了底片。',spoken='刚才显影那一步很有意思，明天我还想接着试。';
 const done={kind:'完成活动',role:'user',turn:'morning',line:1,quote:owner};
 const history=[{day:date,observations:[done]}];
 const turns=[{id:'evening',at:date+'T12:00:00Z',dialogue:[{role:'assistant',text:spoken}]}];
 const proposal={phase:'平常',feelingNow:'暂未判断',page:null,notice:null,
  observations:[{kind:'兴趣回归',turn:'evening',line:1,quote:spoken}],
  activityReturn:{completed:{kind:'完成活动',turn:'morning',line:1},interest:{kind:'兴趣回归',turn:'evening',line:1},
   relation:'还想再做',meaning:'她洗出了底片，也想再试显影。'}};
 const assess=day=>parseAppraisal(JSON.stringify(proposal),false,[],turns,day,history);
 assert.deepEqual(assess(date).observations[0].activityReturn.other,{turn:'morning',line:1,quote:owner});
 assert.equal(assess('2026-10-21').observations[0].activityReturn,undefined);
 assert.equal(done.activityReturn,undefined);
});

test('把平常喜爱、当下意愿、做时感受和已见行动分别对回说话人',async()=>{
 const {parseAppraisal}=await import('../../../dist/plugin/claude-code/product/companion-state/journal-appraisal.js');
 const dialogue=[{role:'user',text:'刚才我看你把谱子弹完了。'},
  {role:'assistant',text:'我一直喜欢这首曲子。这几次弹都觉着没意思。下回还想再试一次。'}];
 const turn={id:'music',at:'2026-10-19T04:00:00Z',dialogue};
 const evidence={activity:'自己弹琴',usual:'我一直喜欢这首曲子。',inclination:{state:'还想再做',quote:'下回还想再试一次。'},
  experience:{state:'少了乐趣',quote:'这几次弹都觉着没意思。'},action:{state:'做完',quote:dialogue[0].text}};
 const assess=overrides=>parseAppraisal(JSON.stringify({activityEvidence:{...evidence,...overrides},
  phase:'平常',feelingNow:'暂未判断',page:null,notice:null}),false,[dialogue[0].text],[turn],'2026-10-19');
 const both=assess({});
 assert.equal(both.activityEvidence.experience.source.quote,'这几次弹都觉着没意思。');
 assert.equal(both.activityEvidence.usual.quote,'我一直喜欢这首曲子。');
 assert.ok(both.observations.some(o=>o.kind==='兴趣降低'));
 assert.equal(both.observations.find(o=>o.kind==='完成活动').activityReturn.other.quote,'下回还想再试一次。');
 const unknown=assess({action:{state:'做完',quote:evidence.usual},inclination:{state:'还想再做',quote:'没说过的事。'},usual:dialogue[0].text});
 assert.equal(unknown.activityEvidence.usual,null);
 assert.equal(unknown.activityEvidence.action,null);
 assert.equal(unknown.activityEvidence.inclination,null);
 assert.deepEqual(unknown.observations.map(o=>o.kind),['兴趣降低']);
 const undecided=assess({inclination:{state:'未定',quote:evidence.inclination.quote}});
 assert.equal(undecided.activityEvidence.renewed,null);
 assert.ok(undecided.observations.some(o=>o.kind==='完成活动'));
});

test('见证只读主人原话，两人的选择各自保留到当轮日记评估',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const {parseAppraisal}=await import('../../../dist/plugin/claude-code/product/companion-state/journal-appraisal.js');
 const turn={id:'binding',at:'2026-10-02T10:00:00Z',dialogue:[
  {role:'user',text:'我看到你把装订到一半的册子放下了。'},
  {role:'assistant',text:'我一直喜欢自己缝书。这两天每一针都像交差，今天想先歇歇。你可以先说，我听着。'}]};
 const [owner,fish]=turn.dialogue;
 const extract=async (evidence,actionRef='O1')=>{
  const inputs=[];
  const reading=await readJournalDialogue(turn,wire=>{
   const input=JSON.parse(wire[1].content[0].text);inputs.push(input);
   if(input.本人原话)return JSON.stringify({choice:1,ref:evidence.stoppedBecause});
   if(input.过程原句)return JSON.stringify({state:'少了乐趣',words:'每一针都像交差'});
   if(input.指定活动)return JSON.stringify({
    usual:{ref:evidence.usual,words:'我一直喜欢自己缝书。'},
    inclination:{ref:'F2',state:'暂缓',words:'今天想先歇歇'},
    experience:{ref:'F2',state:'少了乐趣',words:'这两天每一针都像交差',phase:'进行中'}
   });
   return JSON.stringify(inputs.length===1?{activity:'手缝书',state:'中止或减少',ref:actionRef}:evidence);
  });
  assert.deepEqual(inputs[0],[['O1',owner.text]]);
  assert.equal(inputs[1].小鲸鱼自己的话[2][1],'你可以先说，我听着。');
  return parseAppraisal(JSON.stringify({phase:'平常',feelingNow:'暂未判断',page:null,notice:null,
   contact:{kind:'想有人听',when:'现在',turn:'binding',line:2,quote:'你可以先说，我听着。',speaker:'主人',listener:'小鲸鱼'}}),
   false,[owner.text],[turn],'2026-10-02',[],null,reading);
 };
 const words={activity:'手缝书',usual:'F1',inclination:{state:'暂缓',ref:'F2'},experience:{state:'少了乐趣',ref:'F2'},stoppedBecause:'F2',low:'F2'};
 const result=await extract(words);
 assert.equal(result.contact,null);
 assert.equal(result.activityEvidence.usual.quote,'我一直喜欢自己缝书。');
 assert.equal(result.activityEvidence.inclination.state,'暂缓');
 assert.equal(result.observations.find(o=>o.kind==='活动受阻').reaction.quote,'这两天每一针都像交差，今天想先歇歇。');
 assert.ok(fish.text.includes(result.activityEvidence.experience.source.quote));
 const crossed=await extract({...words,usual:'O1',stoppedBecause:'O1'},'F1');
 assert.equal(crossed.activityEvidence.action,null);
 assert.equal(crossed.activityEvidence.usual,null);
 assert.ok(!crossed.observations.some(o=>o.kind==='活动受阻'));
 const fallback=parseAppraisal(JSON.stringify({phase:'平常',feelingNow:'暂未判断',page:null,notice:null,
  observations:[{kind:'活动受阻',turn:'binding',line:1,quote:owner.text,
    reaction:{turn:'binding',line:2,quote:'这两天每一针都像交差，今天想先歇歇。'}}]}),false,[owner.text],[turn],
  '2026-10-02',[],null,{activityEvidence:null,observations:[{kind:'低落',turn:'binding',line:2,quote:'今天想先歇歇。'}]});
 assert.equal(fallback.observations.find(o=>o.kind==='活动受阻').role,'user');
});

test('当轮心境可并存、可偏向一边，也可无从判断；原话和私下理解有各自出处',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const channel='owner',turns=new Map(),stopped=new Set();
 let answer;
 const book=privateJournal(db,{
  binding:()=>({hash:'two-feelings',audience:{kind:'private',key:'local-owner'}}),
  available:id=>turns.has(id)&&!stopped.has(id),turn:id=>turns.get(id),mood:()=>null,routeReady:()=>true,
  model:()=>JSON.stringify(answer),
 });
 await book.configure(channel,true);
 const owner='重排还没定。我看见你自己放完了海浪。';
 const reply='没排上还是可惜。最后那一格我很喜欢。';
 const down='没排上还是可惜。',up='最后那一格我很喜欢。';
 const cases=[
  ['mixed','喜忧参半','喜忧参半'],['mostly-down','有些低落','有些低落'],
  ['mostly-up','明显愉快','明显愉快'],['bad-event','喜忧参半','暂未判断'],
  ['wrong-turn','有些低落','暂未判断'],['missing','有些愉快','暂未判断'],
  ['owner-ground','有些低落','有些低落'],['flat','平稳','暂未判断'],
 ];
 for(const [id,proposed,expected] of cases){
  turns.set(id,{source:id,channel,dialogue:[{role:'user',text:owner},{role:'assistant',text:reply}]});
  const negative={turn:id,line:2,quote:down,meaning:'我仍舍不得那一次机会。',event:{turn:id,line:1,quote:'重排还没定。'}};
  const positive={turn:id,line:2,quote:up,meaning:'做出来的最后一格合我心意。',event:{turn:id,line:1,quote:'我看见你自己放完了海浪。'}};
  if(id==='bad-event')positive.event.quote='全部重排了。';
  if(id==='wrong-turn')negative.turn='mostly-down';
  if(id==='owner-ground')Object.assign(negative,{line:1,quote:'重排还没定。',event:null});
  answer={phase:'平常',feelingNow:proposed,page:null,notice:null,
   feelingEvidence:id==='missing'?null:{down:negative,up:positive,steady:null}};
  await book.enqueue(channel,id);await book.assess(channel);
  const view=await book.expression(channel);
  assert.equal(view.effect,expected);
  assert.ok(!JSON.stringify(view).includes(negative.meaning));
  const saved=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=?').get(id).data);
  if(id==='bad-event')assert.equal(saved.feelingEvidence.up,null);
  if(id==='wrong-turn')assert.equal(saved.feelingEvidence.down,null);
  if(id==='owner-ground')assert.equal(saved.feelingEvidence.down.source.role,'user');
  if(id==='mixed'){
   assert.equal(saved.feelingEvidence.down.source.role,'assistant');
   assert.equal(saved.feelingEvidence.up.event.quote,'我看见你自己放完了海浪。');
  }
 }
 stopped.add('mixed');
 assert.equal(await book.expression(channel),null);
});

test('陪坐和慢慢写只交代安排，同轮另说的宽慰可以单独留下',async()=>{
 const {readFeelingEvidence}=await import('../companion-state/journal-dialogue.mjs');
 const seat='我现在就坐在你旁边。',relief='你坐过来了，我心里松了一点。';
 const request='你就在旁边坐着，我慢慢写，行吗？';
 const turn={id:'company',dialogue:[{role:'user',text:seat},{role:'assistant',text:relief+request}]};
 const attempts=[{up:{ref:'F1',meaning:'我松了一点。'},steady:{ref:'F2',meaning:'我可以慢慢写，已经安稳。'}},
   {subject:'她当下的内心',quote:'我心里松了一点'}];
 const reader=()=>{assert.ok(attempts.length);return JSON.stringify(attempts.shift());};
 const found=await readFeelingEvidence(turn,reader);
 assert.equal(found.up.quote,relief);assert.equal(found.steady,null);
 const ownerOnly=await readFeelingEvidence(turn,()=>JSON.stringify({up:{ref:'O1',meaning:'他来了，她就好了。'}}));
 assert.equal(ownerOnly.up,null);
 const plan='我想就这样坐一会儿，把日记里那笔写下来。';
 const samples=[{steady:{ref:'F1',meaning:'她平静了一些。'}},{subject:'她当下的内心',quote:plan},{felt:null,plan}];
 const alone=await readFeelingEvidence({id:'plan',dialogue:[{role:'assistant',text:plan}]},()=>JSON.stringify(samples.shift()));
 assert.equal(alone.steady,null);assert.equal(samples.length,0);
});

test('只按本轮句子编号保存喜悦，环境安静不能冒充自己的平静',async()=>{
 const {readFeelingEvidence}=await import('../companion-state/journal-dialogue.mjs');
 const turn={id:'screening:night',dialogue:[{role:'user',text:'你把短片放完了。'},
   {role:'assistant',text:'片子适合安静地看。你听出来了，我挺高兴的。'}]};
 const picks={up:{ref:'F2',meaning:'被听懂很开心。',eventRef:'O1'},steady:{ref:'F1',meaning:'她安静了。'}};
 const answers=[picks,{subject:'她当下的内心',quote:'我挺高兴的'},{subject:'作品或环境',quote:null}];
 const found=await readFeelingEvidence(turn,()=>JSON.stringify(answers.shift()));
 assert.deepEqual(found.up,{meaning:'被听懂很开心。',turn:turn.id,line:2,quote:'你听出来了，我挺高兴的。',
   event:{turn:turn.id,line:1,quote:'你把短片放完了。'}});
 assert.equal(found.steady,null);assert.equal(answers.length,0);
 const stale=await readFeelingEvidence(turn,()=>JSON.stringify({up:{ref:'F7',meaning:'之前有些开心。'}}));
 assert.equal(stale.up,null);
 const optional=[{up:{ref:'F2',meaning:'被听懂很开心。',eventRef:'  '}},{subject:'她当下的内心',quote:'我挺高兴的'}];
 const withoutEvent=await readFeelingEvidence(turn,()=>JSON.stringify(optional.shift()));
 assert.equal(withoutEvent.up.quote,found.up.quote);assert.equal(withoutEvent.up.event,null);
 const previous={id:'previous',dialogue:[{role:'user',text:'你做完了那段短片。'}]};
 const older=await readFeelingEvidence(turn,()=>JSON.stringify({up:{ref:'P1',meaning:'当时的好消息。'}}),previous);
 assert.equal(older.up,null);
 const calm={id:'quiet',dialogue:[{role:'assistant',text:'那段片子适合安静地看。我心里也安静下来了。'}]};
 const reread=[{up:{ref:'F2',meaning:'她放松了。'},steady:{ref:'F1',meaning:'很安静。'}},
   {subject:'未表达',quote:null},{kind:'平静或踏实',words:'我心里也安静下来了'},
   {subject:'作品或环境',quote:null}];
 const corrected=await readFeelingEvidence(calm,()=>JSON.stringify(reread.shift()));
 assert.equal(corrected.up,null);
 assert.equal(corrected.steady.quote,'我心里也安静下来了。');
 assert.equal(corrected.steady.meaning,'我心里也安静下来了');
});

test('手记换了动手人时核对双方原句，并区分两次试放',async()=>{
 const {pageKeepsActors}=await import('../companion-state/journal-dialogue.mjs');
 const text='今晚我看见你放完了短片。',body='今晚主人放完了短片。';
 const turns=[{id:'show',dialogue:[{role:'user',text}]}];
 const finding={result:'同次换人',line:1,spoken:text,diary:body};
 const conflict=[finding,{otherOccasion:null,spokenClause:'你放完了短片',diaryClause:'主人放完了短片'}];
 assert.equal(await pageKeepsActors(body,turns,()=>JSON.stringify(conflict.shift())),false);
 const yesterday='昨晚主人放完了短片。';
 const different=[{...finding,diary:yesterday},{publicId:null,diaryId:null}];
 assert.equal(await pageKeepsActors(yesterday,turns,()=>JSON.stringify(different.shift())),true);
 const unquoted={...finding,spoken:'我看见他们一起放完了。'};
 assert.equal(await pageKeepsActors(body,turns,()=>JSON.stringify(unquoted)),true);
 const ownerLine='我把你挑的短片放了。',page='今天主人把我挑的短片放了。';
 const matched={result:'同次换人',line:1,spoken:ownerLine,diary:page};
 const answers=[matched,{spokenClause:'我挑',diaryClause:'主人把我挑',otherOccasion:null}];
 const swapped=[{id:'other',dialogue:[{role:'user',text:ownerLine}]}];
 assert.equal(await pageKeepsActors(page,swapped,()=>JSON.stringify(answers.shift())),true);
 const feeling='撤档这件事，我心里放下了。',memory='昨晚聊着舒服些了。撤档我心里放下了。';
 const reread=[{result:'同次换人',line:1,spoken:feeling,diary:memory},
   {spokenClause:null,diaryClause:null,feelingOnly:{spoken:'心里放下了',diary:'心里放下了'}}];
 assert.equal(await pageKeepsActors(memory,[{dialogue:[{role:'assistant',text:feeling}]}],()=>JSON.stringify(reread.shift())),true);
});

test('只有想再做也能带到下一天，并继续区分计划与亲历',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const turns=new Map(),clockStart=Date.UTC(2026,10,1,12),contexts=[];
 let now=clockStart;
 const book=privateJournal(db,{binding:()=>({hash:'plans',audience:{kind:'private',key:'local-owner'}}),
  available:id=>turns.has(id),turn:id=>turns.get(id),routeReady:()=>true,mood:()=>null,clock:()=>now,
  readDialogue:true,model:(messages,id,purpose)=>{
   const input=JSON.parse(messages[1].content[0].text);
   if(purpose==='dialogue'&&input.指定活动)return JSON.stringify({inclination:{state:'愿意做',ref:'F1',words:'我想再印一张版画。'}});
   if(purpose==='dialogue')return JSON.stringify(!Array.isArray(input)&&id==='first'?
    {activity:'印版画',inclination:{state:'愿意做',ref:'F1'}}:null);
   contexts.push(input);
   return JSON.stringify({phase:'平常',feelingNow:'暂未判断',page:null,notice:null});
  }});
 await book.configure('owner',true);
 for(const [id,user,spoken] of [['first','你想好周末做什么了吗？','我想再印一张版画。'],['next','今天天气怎么样？','我还没看。']]){
  turns.set(id,{source:id,channel:'owner',dialogue:[{role:'user',text:user},{role:'assistant',text:spoken}]});
  await book.enqueue('owner',id);await book.assess('owner');now+=86400000;
 }
 const [day]=contexts[1].moodHistory;
 assert.deepEqual(day.observations,[]);
 assert.equal(day.activityReadings[0].inclination.source.quote,'我想再印一张版画。');
 assert.equal(day.activityReadings[0].action,null);
 assert.ok(!JSON.stringify(await book.expression('owner')).includes('印版画'));
});

test('核对是谁在听，保留实际说话的原句和行号',async()=>{
 const {readContact}=await import('../companion-state/journal-dialogue.mjs');
 for(const [quote,wireAnswer,expected] of [['你先说，我听着。','{"choice":2}',null],
  ['你先听我说完好吗？','{"choice":1}','想有人听'],['你先听我说完好吗？','{"choice":0}',null],
  ['你先说，我听着。','无法判定。',null]]){
  const turns=[{id:'now',dialogue:[{role:'assistant',text:quote},{role:'user',text:'好。'}]}];
  const answers=[JSON.stringify({act:'请对方先听自己说',ref:'S1'}),wireAnswer];
  const actual=await readContact(turns,()=>answers.shift());
  assert.equal(answers.length,0);
  assert.deepEqual(actual,expected?{kind:expected,turn:'now',line:1,quote}:null);
 }
});

test('希望晚点再讲时只用她直接表达独处的原句记下独处意愿',async()=>{
 const {readContact}=await import('../companion-state/journal-dialogue.mjs');
 for(const [text,check,expected] of [
  ['我想缓一缓。',{choice:0,quote:null},null],
  ['我想缓一缓。',{choice:1,quote:'自己待着'},null],
  ['我想自己待一会儿。',{choice:1,quote:'自己待一会儿'},'想自己待着']]){
  const replies=[{act:'自己待一会',ref:'S1'},check];
  const result=await readContact([{id:'pace',dialogue:[{role:'assistant',text}]}],()=>JSON.stringify(replies.shift()));
  assert.equal(result?.kind??null,expected);
 }
});

test('复核跨日状态时保留弃判，只允许模型选已有选项',async()=>{
 const {checkMoodChoice}=await import('../companion-state/journal-dialogue.mjs');
 const context={longMoodChoices:['一时低落','持续困扰'],previousLongMood:null,
  moodHistory:[],moodDay:'2026-11-15',currentActivityReading:{},contactTurns:[{dialogue:[]}]};
 const draft=state=>JSON.stringify({longMood:state?{state}:null,page:null});
 assert.equal(await checkMoodChoice(draft(null),context,()=>assert.fail()),draft(null));
 assert.equal(await checkMoodChoice(draft('一时低落'),context,()=>assert.fail()),draft('一时低落'));
 for(const choice of [0,3,-1,'2']){
  assert.equal(JSON.parse(await checkMoodChoice(draft('逐步恢复'),context,()=>JSON.stringify({choice}))).longMood,null);
 }
 const checked=JSON.parse(await checkMoodChoice(draft('逐步恢复'),context,()=>JSON.stringify({choice:2})));
 assert.deepEqual(checked.longMood,{state:'持续困扰',days:'全部有关观察'});
 assert.equal(checked.observations,undefined);
});

test('愿意去听与是否再上台的判读冲突时，保留她对上台的犹豫',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const turn={id:'recital',dialogue:[{role:'user',text:'今天我听你弹完了这首歌。'},
  {role:'assistant',text:'下次我想去听。要不要自己上台，我还没拿定主意。'}]};
 const answers=[{activity:'弹奏',state:'做完',ref:'O1'},
  {activity:'弹奏',inclination:{state:'还想再做',ref:'F1'}},
  {inclination:{state:'未定',ref:'F2',words:'要不要自己上台，我还没拿定主意。'}},
  {choice:2,words:'下次我想去听'},
  {choice:3,words:'要不要自己上台，我还没拿定主意。'},{same:true,attitude:'未定'},{scope:'时间不明',cue:null},{same:false,attitude:'想做'}];
 const {activityEvidence}=await readJournalDialogue(turn,()=>JSON.stringify(answers.shift()));
 assert.equal(activityEvidence.action.state,'做完');
 assert.equal(activityEvidence.returnRelation,null);
 assert.deepEqual(activityEvidence.inclination,{state:'未定',quote:'要不要自己上台，我还没拿定主意。'});
});

test('以两人的原句对照手作动作，下一件作品单独记意愿',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const witness='我看见你捏完了一只小猫。',wish='现在我还想再捏一只。';
 const turn={dialogue:[{role:'user',text:witness},{role:'assistant',text:wish}]};
 for(const same of [false,true]){
  const responses=[{activity:'捏猫',state:'做完',ref:'O1'},{activity:'捏猫'},{activity:'捏猫'},
   {choice:2,words:wish},{same,attitude:'想做'},...(same?[{scope:'当日',cue:'现在'}]:[])];
  const {activityEvidence}=await readJournalDialogue(turn,wire=>{
   const input=JSON.parse(wire[1].content[0].text);
   if(input.主人的见证){assert.equal(input.主人的见证,witness);assert.equal(input.引文,wish);}
   return JSON.stringify(responses.shift());
  });
  assert.equal(responses.length,0);
  assert.equal(activityEvidence.inclination?.quote??null,same?wish:null);
  assert.equal(activityEvidence.returnRelation,same?'当日还想做':null);
 }
});

test('想去码头的原话不能给再次拍照登记意愿',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const turn={id:'boat',dialogue:[{role:'user',text:'我看见你拍完了拖船。'},
  {role:'assistant',text:'明天我想去码头，至于拍不拍，到时候再看。'}]};
 const replies=[
  {activity:'拍拖船',state:'做完',ref:'O1'},{activity:'拍拖船'},
  {activity:'拍拖船',inclination:{ref:'F1',state:'还想再做',words:'明天我想去码头'}},
  {choice:2,words:'明天我想去码头'},
  {choice:3,words:'至于拍不拍，到时候再看'},{same:true,attitude:'未定'},{scope:'时间不明',cue:null},{same:false,attitude:'想做'}];
 const reading=await readJournalDialogue(turn,()=>JSON.stringify(replies.shift()));
 assert.deepEqual(reading.activityEvidence.inclination,{state:'未定',quote:'至于拍不拍，到时候再看。'});
 assert.equal(reading.activityEvidence.returnRelation,null);
 assert.equal(reading.activityEvidence.action.state,'做完');
 assert.equal(replies.length,0);
});

test('明天想去看不能承接今天完成的拍摄，即使读者把两项看成同类',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const turn={dialogue:[{role:'user',text:'我看见你拍完了桥。明天还想去看看吗？'},{role:'assistant',text:'明天……想去看。'}]};
 const answers=[{activity:'拍桥',state:'做完',ref:'O1'},{activity:'拍桥'},{activity:'拍桥'},
  {choice:2,words:'想去看'},{same:true,attitude:'想做'}];
 const {activityEvidence}=await readJournalDialogue(turn,()=>JSON.stringify(answers.shift()));
 assert.equal(activityEvidence.action.state,'做完');
 assert.equal(activityEvidence.inclination,null);
 assert.equal(activityEvidence.returnRelation,null);
 assert.equal(answers.length,0);
});

test('回述做的时候犹豫也能同时说清当次动手的目的',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const witness='今天我看见你修好了那个木箱。',goal='之前的盖子太松，我想把缝隙缩小一点。';
 const turn={dialogue:[{role:'user',text:witness},{role:'assistant',text:'修的时候其实有点犹豫。'+goal}]};
 const results=[{activity:'修木箱',state:'做完',ref:'O1'},{activity:'修木箱'},{activity:'修木箱'},
  {choice:3,words:'有点犹豫'},{choice:2,words:'我想把缝隙缩小一点'},{same:true,attitude:'未定'},
  {same:true,attitude:'未定'},{ref:1,words:'我想把缝隙缩小一点'}];
 const {activityEvidence}=await readJournalDialogue(turn,()=>JSON.stringify(results.shift()));
 assert.deepEqual(activityEvidence.inclination,{state:'这次主动想做',quote:goal});
 assert.equal(activityEvidence.returnRelation,'这次主动想做');
 assert.equal(results.length,0);
});

test('还没决定是否继续同类活动，回到两个动作原词复核',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const witness='我听见你拉完了那首曲子。',wish='以后还要不要继续拉琴，我没拿定主意。';
 const turn={dialogue:[{role:'user',text:witness},{role:'assistant',text:wish}]};
 for(const considering of ['拉琴','听别人演奏']){
  const agree=wish.includes(considering);
  const answers=[{activity:'拉曲子',state:'做完',ref:'O1'},{activity:'拉曲子'},{activity:'拉曲子'},
   {choice:3,words:wish},{same:false,attitude:'未定'},{same:true,done:'拉',considering},
   ...(agree?[{scope:'以后',cue:'以后'}]:[{belongs:false}])];
  const {activityEvidence}=await readJournalDialogue(turn,()=>JSON.stringify(answers.shift()));
  assert.equal(activityEvidence.outlook?.state??null,agree?'未定':null);
  assert.equal(activityEvidence.returnRelation,null);
  assert.equal(answers.length,0);
 }
});

test('是否继续一项爱好，可以用本轮亲手完成的实例对照',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const witness='今天我看见你拍下那艘白船。';
 for(const [practice,belongs] of [['摄影',true],['剪辑',false]]){
  const wish='以后还要不要继续'+practice+'，我还拿不准。';
  const turn={dialogue:[{role:'user',text:witness},{role:'assistant',text:wish}]};
  const answers=[{activity:'拍白船',state:'做完',ref:'O1'},{activity:'拍白船'},{activity:'拍白船'},
   {choice:3,words:'还拿不准'},{same:false,attitude:'未定'},{same:false,done:'拍',considering:null},{belongs},
   ...(belongs?[{scope:'以后',cue:'以后'}]:[])];
  const {activityEvidence}=await readJournalDialogue(turn,wire=>{
   const input=JSON.parse(wire[1].content[0].text);
   if(Object.hasOwn(input,'活动名称'))assert.deepEqual(input,{具体行动:witness,活动名称:practice});
   return JSON.stringify(answers.shift());
  });
  assert.equal(activityEvidence.outlook?.quote??null,belongs?wish:null);
  assert.equal(activityEvidence.returnRelation,null);
  assert.equal(answers.length,0);
 }
});

test('已经拍完的一件和此刻想拍的下一件可以分别核对',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const witness='今天我看见你拍完了老树。';
 for(const [wish,kind,time,expected] of [
  ['今天我想把树叶一片片拍下来。','当日另做','今天','当日还想做'],
  ['以后我想把树叶一片片拍下来。','以后再做','以后','还想再做'],
  ['我想把树叶一片片拍下来。','以后再做','以后','愿意做'],
  ['我想把树叶一片片拍下来。','愿意时间未明',null,'愿意做'],
  ['我最近老想着傍晚的那些叶子。','以后再做','最近','愿意做']]){
  const turn={dialogue:[{role:'user',text:witness},{role:'assistant',text:wish}]};
  const answers=[{activity:'拍老树',state:'做完',ref:'O1'},{activity:'拍老树'},{activity:'拍老树'},
   {choice:2,words:wish},{same:true,attitude:'想做'},{scope:kind==='当日另做'?'当日':kind==='以后再做'?'以后':'时间不明',cue:time}];
  const {activityEvidence}=await readJournalDialogue(turn,()=>JSON.stringify(answers.shift()));
  assert.equal(activityEvidence.inclination.state,expected);
  assert.equal(activityEvidence.returnRelation,expected==='愿意做'?null:expected);
  assert.equal(activityEvidence.outlook?.state??null,expected==='还想再做'?expected:null);
 }
});

test('换了想拍的对象时保留明确的动作，没说哪天就留空',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const wish='有点想把树叶一片片拍下来。';
 const turn={dialogue:[{role:'user',text:'今天我看见你拍完了老树。'},{role:'assistant',text:wish}]};
 for(const [same,scope] of [[false,'时间不明'],[true,'本次目的']]){
  const answers=[{activity:'拍老树',state:'做完',ref:'O1'},{activity:'拍老树'},{activity:'拍老树'},
   {choice:2,words:wish},{same,attitude:'想做'},{scope,cue:null}];
  const {activityEvidence}=await readJournalDialogue(turn,()=>JSON.stringify(answers.shift()));
  assert.deepEqual(activityEvidence.inclination,{state:'愿意做',quote:wish});
  assert.equal(activityEvidence.returnRelation,null);
  assert.equal(activityEvidence.outlook,undefined);
 }
});

test('手记中以前就想动手的说法须有同一时段和同一活动的原话',async()=>{
 const {pageKeepsEarlierWish}=await import('../companion-state/journal-dialogue.mjs');
 const want='我最近老想画这些树。',thought='我最近老想着这些树。';
 const page='最近老想画这些树。',activity={inclination:{state:'当日还想做'}};
 for(const [original,expected] of [[want,true],[thought,false]]){
  const turn={dialogue:[{role:'assistant',text:original+'今天有点想画下来。'}]};
  const results=[{past:true,when:'最近',action:'画这些树'},{ref:1,time:'最近',intent:'想画这些树'}];
  assert.equal(await pageKeepsEarlierWish(page,[turn],()=>JSON.stringify(results.shift()),activity),expected);
 }
});

test('手记中的语法主语与公开原话的真实发言人分别核对',async()=>{
 const {pageKeepsSpeakers}=await import('../companion-state/journal-dialogue.mjs');
 const turns=[{dialogue:[{role:'user',text:'今天有什么消息？'},{role:'assistant',text:'我还没问。你那边有消息吗？'}]}];
 const testPage=async(subject,refs)=>{
  const body=subject+'问对方有没有听到说法。';
  const cited=refs[0];
  const answers=[[{clause:body,subject,act:'发问',topic:'听者有没有听到说法'}],[{claim:1,refs}],cited?{...cited,line:2}:null];
  return pageKeepsSpeakers(body,turns,wire=>{
   if(answers.length===2)assert.ok(!JSON.stringify(JSON.parse(wire[1].content[0].text).待核).includes(body));
   return JSON.stringify(answers.shift());
  });
 };
 const fish={line:'L2',quote:'你那边有消息吗？'};
 assert.equal(await testPage('主人',[fish]),false);
 assert.equal(await testPage('对方',[fish]),false);
 assert.equal(await testPage('我',[fish]),true);
 assert.equal(await testPage('主人',[{...fish,quote:'你听到什么？'}]),true);
 assert.equal(await testPage('我',[]),true);
});

test('手记把次数记到主人名下时，见证拍完和见证按了几下分别核对',async()=>{
 const {pageKeepsSpeakers}=await import('../companion-state/journal-dialogue.mjs');
 const body='主人说看见我按了好几下。',reply='今天我按了好几下。';
 for(const [text,valid] of [['我看见你拍完了。',false],['我看见你按了好几下。',true]]){
  const turn={dialogue:[{role:'user',text},{role:'assistant',text:reply}]};
  assert.equal(await pageKeepsSpeakers(body,[turn],wire=>{
   const input=JSON.parse(wire[1].content[0].text);
   if(input.转述){
    assert.deepEqual(input.主人原话,[['L1',text]]);
    return JSON.stringify({line:'L1',words:'按了好几下'});
   }
   return '[]';
  }),valid);
 }
});

test('手记的明确主语可以排除读者误选的持有人或询问人',async()=>{
 const {pageKeepsPublicFacts}=await import('../companion-state/journal-facts.mjs');
 const turns=[{id:'now',dialogue:[{role:'user',text:'我拿着信封。我看见你刚去问过前台。'}]}];
 const body='信封还在她那儿，我已经去问过前台。';
 const read=wire=>{
  const input=JSON.parse(wire[1].content[0].text);
  if(!input.问题)return '[]';
  return JSON.stringify(input.问题.map(q=>({id:q.id,value:q.问题.startsWith('现有持有人')?'去向未知':'已询问',
   quote:q.问题.startsWith('现有持有人')?'信封还在她那儿':'我已经去问过前台'})));
 };
 assert.equal(await pageKeepsPublicFacts(body,turns,read),true);
});

test('收起归属存疑的手记时仍保存当轮有原话的感受',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const owner='今天还去散步吗？',spoken='我有点失落。你听到消息了吗？',body='主人问我有没有听到消息。';
 const input={channel:'owner',source:'now',dialogue:[{role:'user',text:owner},{role:'assistant',text:spoken}]};
 let now=Date.UTC(2026,9,4,12);
 const book=privateJournal(db,{clock:()=>now,binding:()=>({hash:'attribution',audience:{kind:'private',key:'local-owner'}}),
  available:()=>true,turn:()=>input,mood:()=>null,routeReady:()=>true,readDialogue:true,
  model:async(wire,id,purpose)=>{
   const data=JSON.parse(wire[1].content[0].text);
   if(purpose==='dialogue'){
    if(data?.原句===spoken.split('。')[0]+'。')return JSON.stringify({kind:'自己当下的反应',words:'有点失落'});
    if(data?.正文)return JSON.stringify([{clause:body,subject:'主人',act:'发问',topic:'听者是否听到消息'}]);
    if(data?.备查发言)return JSON.stringify({line:'L2',quote:'你听到消息了吗？'});
    return JSON.stringify(data?.待核?[{claim:1,refs:[{line:'L2',quote:'你听到消息了吗？'}]}]:null);
   }
   return JSON.stringify({phase:'平常',feelingNow:'有些低落',notice:null,continuity:{helps:null,weighingOnMe:null},
    feelingEvidence:{down:{meaning:'我有些失落。',turn:'now',line:2,quote:'我有点失落。'}},
    page:{body,quoteRef:1,feeling:'失望',wish:'想自己留着'}});
  }});
 await book.configure('owner',true);await book.enqueue('owner','now');await book.assess('owner');
 const saved=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=?').get('now').data);
 assert.equal(saved.page,null);
 assert.equal(saved.feelingNow,'有些低落');
 assert.equal(saved.feelingEvidence.down.source.quote,'我有点失落。');
 assert.deepEqual((await book.list('owner')).items,[]);
 const visible=await book.publicDialogue('owner',await book.expression('owner'));
 assert.deepEqual(visible,input.dialogue);
 assert.ok(!JSON.stringify(visible).includes(body));
 now+=86400000;
 const nextDay=await book.publicDialogue('owner',await book.expression('owner'));
 assert.deepEqual(nextDay,input.dialogue.map(line=>({...line,when:'昨天发言'})));
});

test('保留已经核实的轻微遗憾，旁人猜测不能补成她自己的低落',async()=>{
 const {readFeelingEvidence,checkMoodChoice}=await import('../companion-state/journal-dialogue.mjs');
 const turn={id:'now',dialogue:[{role:'user',text:'你是不是很难受？'},{role:'assistant',text:'没排上还是可惜。'}]};
 const proof={turn:'now',line:2,quote:'没排上还是可惜。'};
 const grounds=await readFeelingEvidence(turn,async()=>'null',null,[{kind:'低落',...proof}]);
 assert.equal(grounds.down.quote,proof.quote);
 turn.dialogue[1].text='是你放完的。';
 const guessed={...proof,quote:turn.dialogue[1].text,meaning:'因为在旁边所以低落。'};
 const raw=JSON.stringify({feelingEvidence:{down:guessed},observations:[{kind:'低落',...guessed}]});
 const checked=JSON.parse(await checkMoodChoice(raw,{contactTurns:[turn],currentFeelingReading:{down:null}},async()=>'null'));
 assert.equal(checked.feelingEvidence.down,null);assert.deepEqual(checked.observations,[]);
});

test('喜忧各有缘由而未比较时，单侧感受和转述早先的选择都不能作新的轻重依据',async()=>{
 const {readFeelingBalance}=await import('../companion-state/journal-dialogue.mjs');
 for(const [text,choice] of [['一想起昨天那件事，今天心里还有点难受。','此句没有比较'],['今天早些时候我说过，那份难受占得更多。','只说早先']]){
   const turn={id:'later',dialogue:[{role:'user',text:'今天感觉如何？'},{role:'assistant',text}]};
   const answers=[{focus:'难受这边更重',ref:'F1',words:text},{choice}];
   assert.equal(await readFeelingBalance(turn,{up:{},down:{}},async()=>JSON.stringify(answers.shift())),null);
   assert.equal(answers.length,0);
 }
});

test('喜忧轻重各自对回本轮自述；不可引用对方、旧句或改写后的话',async()=>{
 const {readFeelingBalance}=await import('../companion-state/journal-dialogue.mjs');
 const turn={id:'night',dialogue:[{role:'user',text:'我还是很难过。'},{role:'assistant',text:'没排上还是可惜。眼下更让我高兴的是终于做完了。'}]};
 const both={up:{},down:{}},focus='高兴这边更重',quote='眼下更让我高兴的是终于做完了。';
 const read=(evidence,ref,words,choice=focus)=>readFeelingBalance(turn,evidence,async()=>JSON.stringify({ref,words,focus:choice}));
 assert.deepEqual(await read(both,'F2','更让我高兴'),{focus,source:{role:'assistant',turn:'night',line:2,quote}});
 for(const ref of ['F3','P2','O1'])assert.equal(await read(both,ref,'更让我高兴'),null);
 assert.equal(await read(both,'F2','我比昨天开心'),null);
 const {readJournalJson}=await import('../companion-state/journal-dialogue.mjs');
 assert.deepEqual(await readJournalJson(async()=>'{choice:"两边都很真，分不出轻重"}',[]),{choice:'两边都很真，分不出轻重'});
 const paraphrase=[{focus,ref:'F2',words:'眼下高兴的是终于做完了'},{choice:focus}];
 assert.equal((await readFeelingBalance(turn,both,async()=>JSON.stringify(paraphrase.shift()))).source.quote,quote);
 assert.equal(paraphrase.length,0);
 assert.equal(await read({up:{}},'F2','更让我高兴'),null);
 assert.equal(await read({},'F2','更让我高兴'),null);
 assert.equal(await read(both,'F2','更让我高兴','快乐七成'),null);
 const unsure={id:'later',dialogue:[{role:'assistant',text:'具体几分钟我不确定。'}]};
 const answers=[{focus:'此刻还说不上来',ref:'F1',words:'不确定'},{target:'外部事实或行动'}];
 assert.equal(await readFeelingBalance(unsure,{},async()=>JSON.stringify(answers.shift())),null);
 assert.equal(answers.length,0);
 for(const [said,target,object,expected] of [
  ['我分不清两种滋味哪边更重。','两种已知感受的轻重','哪边更重',null],
  ['剪完还说不好，要再听一遍。','作品效果或质量','好不好',null],
  ['我还辨不清自己是安心还是失落。','自己此刻的心情','是安心还是失落','此刻还说不上来']
 ]){
  const replies=[{focus:'此刻还说不上来',ref:'F1',words:said},{target,object}];
  const outcome=await readFeelingBalance({id:'focus',dialogue:[{role:'assistant',text:said}]},{},
   async()=>JSON.stringify(replies.shift()));
  assert.equal(outcome?.focus??null,expected);
 }
});

test('核对试放时只在公开见证里找出处，疑问和重复自己的草稿不能作证',async()=>{
 const {screeningProblem}=await import('../companion-state/screening-evidence.mjs');
 const draft='我把短片放到了最后。';
 const lines=[{role:'assistant',text:'我自己放过一次。'},{role:'user',text:'你试放了吗？我看见你按下播放，一直放到了片尾。'}];
 const check=support=>screeningProblem(draft,lines,async wire=>{
  const input=JSON.parse(wire[1].content[0].text);
  if(input.正文)return JSON.stringify({claims:[{line:1,action:'小鲸鱼播放短片'}]});
  if(input.小鲸鱼各句)return JSON.stringify({sentences:[{line:1,status:'外部事实都有依据',refs:[2]}]});
  assert.deepEqual(input.主人原话.map(r=>r.原话),['你试放了吗？','我看见你按下播放，一直放到了片尾。']);
  return JSON.stringify({support});
 });
 assert.equal(await check(2),null);
 for(const missing of [1,null,3])assert.ok(await check(missing));
 assert.ok(await screeningProblem(draft,lines,async()=> 'null'));
 const edit=[{role:'user',text:'我只看见你调过短片的最后一格。谁放过它？'}];
 const omitted=async()=>JSON.stringify({claims:[]});
 assert.ok(await screeningProblem('后来我按下播放，把它从头放到了片尾。',edit,omitted));
 assert.equal(await screeningProblem('以后我想把它从头放到尾。',edit,omitted),null);
});

test('回忆的活动有自己的日期，今天仍惦记可以保留',async()=>{
 const {datedActivityProblem}=await import('../companion-state/screening-evidence.mjs');
 const old={role:'user',when:'2天前发言',text:'今天我看见你举起了相机，最后没有拍。'};
 const today={role:'user',when:'本轮',text:'明天想去码头吗？'};
 const draft='今天那根缆绳没拍成，心里还惦记着。';
 const claimed=()=>JSON.stringify({when:'今天',words:'那根缆绳没拍成'});
 assert.ok(await datedActivityProblem(draft,[old,today],claimed));
 assert.equal(await datedActivityProblem('今天还在想前天没拍成的那根缆绳。',[old,today],()=>assert.fail('想起旧事的日期清楚')),null);
 const witnessed={role:'user',when:'本轮',text:'今天我亲眼看见你把水闸拍了下来。'};
 assert.equal(await datedActivityProblem('刚才按快门的时候，我其实没想太多。',[old,witnessed],
   ()=>assert.fail('刚才按快门的时点和这轮目击均已明确')),null);
 assert.ok(await datedActivityProblem('今天拍花圃的时候，那种感觉还在。',[old,witnessed],()=>JSON.stringify({ref:null})));
 assert.equal(await datedActivityProblem(draft,[{...old,when:'本轮'}],()=>assert.fail('没有跨天回忆')),null);
 const fresh={role:'user',when:'本轮',text:'今天我又看见你在缆绳边举起相机，没有拍。'};
 assert.equal(await datedActivityProblem(draft,[old,fresh],()=>JSON.stringify({ref:1})),null);
});

test('昨天没拍的对象和当时的雨各自需要今天的见证',async()=>{
 const {datedActivityProblem}=await import('../companion-state/screening-evidence.mjs');
 const prior=[{role:'user',when:'昨天发言',text:'今天我看见你对着吊桥举起相机又收回去，没有拍。'},
  {role:'assistant',when:'昨天发言',text:'天在下雨。'}];
 const silent=[...prior,{role:'user',when:'本轮',text:'我们坐一会儿。'}];
 assert.ok(await datedActivityProblem('今天没拍吊桥。',silent,()=> '{"ref":null}'));
 assert.ok(await datedActivityProblem('雨还在下，心里松了些。',silent,()=> '{"judgement":true,"ref":null}'));
 const observed=[...prior,{role:'user',when:'本轮',text:'我刚从外边进来，雨还在下。'}];
 assert.equal(await datedActivityProblem('雨还在下，心里松了些。',observed,()=> '{"judgement":true,"ref":1}'),null);
 assert.equal(await datedActivityProblem('昨天雨没停。',silent,()=> '{"judgement":false}'),null);
 assert.ok(await datedActivityProblem('今天我没有举相机。',silent,()=>'null'));
 const current=[...prior,{role:'user',when:'本轮',text:'我今天在你身边看见你没有举相机。'}];
 assert.equal(await datedActivityProblem('今天我没有举相机。',current,()=>JSON.stringify({ref:1,proof:'没有举相机'})),null);
});

test('日期错的句子扣住以后，仍能用她自己的原句回答此刻想说什么和明天的打算',async()=>{
 const {generatePublicReply}=await import('../../../integrations/dsh/ordinary-memory.mjs');
 for(const [question,good] of [['明天想带相机吗？','想带。'],['你现在最想跟我说什么？','我想和你坐一会儿。']]){
  const frame={publicDialogue:[{role:'user',when:'2天前发言',text:'今天我看见你收起相机。'}],
    currentDialogue:[{role:'user',text:question}]};
  const bad='今天那根缆绳没拍成。';
  let retainedWasReviewed=false;
  const result=await generatePublicReply(frame,[],async(kind,messages)=>{
    if(kind==='low')return {text:good+bad};
    const prompt=messages[0].content[0].text;
    if(prompt.includes('物理现场'))return {text:'{"claims":[]}'};
    if(prompt.includes('最能直接回答')){
      const choices=JSON.parse(messages[1].content[0].text).原句;
      assert.ok(choices.length&&choices.every(([,q])=>q===good));
      return {text:'{"ref":1}'};
    }
    if(prompt.includes('逐项当前状态')){
      if(JSON.parse(messages[1].content[0].text).待审回答===good)retainedWasReviewed=true;
      return {text:'{"problems":[]}'};
    }
    return {text:'null'};
  });
  assert.equal(result.text,good);
  assert.equal(result.corrections.length,2);
  assert.equal(retainedWasReviewed,true);
 }
});

test('另有心事时，收起工具的直接原因可以单独留空',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const observed='今天我在河边看见你把画板收起来，最后没有画。';
 const spoken='展览撤了，我心里有些闷。收画板只因为雨太大，我怕纸湿。';
 const turn={id:'rain',dialogue:[{role:'user',text:observed},{role:'assistant',text:spoken}]};
 let checked=false;
 const result=await readJournalDialogue(turn,wire=>{
  const input=JSON.parse(wire[1].content[0].text);
  if(Array.isArray(input))return JSON.stringify({activity:'画画',state:'中止或减少',ref:'O1'});
  if(input.小鲸鱼自己的话)return JSON.stringify({activity:'画画',stoppedBecause:'F1'});
  if(input.主人见证&&input.本人原话){checked=true;return JSON.stringify({choice:2,ref:'F2'});}
  return 'null';
 });
 assert.ok(checked);
 assert.equal(result.activityEvidence.action.quote,observed);
 assert.equal(result.activityEvidence.stoppedBecause,null);
});

test('仍想做与未能动手分别核对时间和缘由',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 for(const [wish,state,cue] of [['我还是想画河岸。','愿意做','还是'],['今晚我想画河岸。','当日还想做','今晚'],['下周我想画河岸。','还想再做','下周']]){
  const owner='今天我看见你打开画板又合上，最后没有动笔。';
  const spoken=wish+'我心里有点闷。也可能是风太大，我说不清为什么停手。';
  const turn={id:'bank',dialogue:[{role:'user',text:owner},{role:'assistant',text:spoken}]};
  const result=await readJournalDialogue(turn,wire=>{
   const q=JSON.parse(wire[1].content[0].text);
   if(Array.isArray(q))return JSON.stringify({activity:'画河岸',state:'中止或减少',ref:'O1'});
   if(q.小鲸鱼自己的话)return JSON.stringify({activity:'画河岸',stoppedBecause:'F2'});
   if(q.指定活动)return JSON.stringify({inclination:{ref:'F1',words:wish,state:'还想再做'}});
   if(q.她的原句)return JSON.stringify({scope:'以后',cue});
   if(q.本人原话)return JSON.stringify({choice:0,ref:'F2'});
   return 'null';
  });
  assert.deepEqual(result.activityEvidence.inclination,{state,quote:wish});
  assert.equal(result.activityEvidence.stoppedBecause,null);
  assert.equal(result.activityEvidence.action.quote,owner);
 }
});

test('原话点明没能做的活动时，把意愿对回那件事',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 for(const [outcome,related,activity] of [['拉琴',true,'收琴盒'],['拉琴',true,'拿出琴盒又放回去，没有拉琴'],['说话',false,'收琴盒']]){
  const owner='我刚才看见你拿出琴盒又放回去，最后没有'+outcome+'。';
  const turn={id:'case',dialogue:[{role:'user',text:owner},{role:'assistant',text:'我还是想拉那首曲子。'}]};
  const reading=await readJournalDialogue(turn,wire=>{
   const q=JSON.parse(wire[1].content[0].text);
   if(Array.isArray(q))return JSON.stringify({activity,state:'中止或减少',ref:'O1'});
   if(q.未完成事项){assert.equal(q.未完成事项,outcome);return JSON.stringify({same:related});}
   return 'null';
  });
  assert.equal(reading.activityEvidence.activity,related?'拉琴':'收琴盒');
  assert.equal(reading.activityEvidence.action.quote,owner);
 }
});

test('已说今天亲眼所见，追问当时感受不改变行动日期',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const witness='我今天在排练室看见你拿起琴，又放回了琴盒。';
 const turn={id:'today',dialogue:[{role:'user',text:witness+'你当时是怎么想的？'}]};
 const reading=await readJournalDialogue(turn,wire=>{
  const input=JSON.parse(wire[1].content[0].text);
  assert.ok(!input.用于登记的原话);
  return JSON.stringify({activity:'拉琴',state:'中止或减少',ref:'O1'});
 });
 assert.deepEqual(reading.activityEvidence.action,{state:'中止或减少',quote:witness});
});

test('旧事在今晚提起，日记作者补提的完成活动仍核对同一次行动',async()=>{
 const {readJournalDialogue,checkMoodChoice}=await import('../companion-state/journal-dialogue.mjs');
 const old='我看过你调最后一格时花的工夫。',now='今晚我看见你又动手调了最后一格。';
 const turn={id:'evening',dialogue:[{role:'user',text:old+now}]};
 const read=async wire=>{
  const input=JSON.parse(wire[1].content[0].text);
  if(Array.isArray(input))return JSON.stringify({state:'做完',ref:'O1',activity:'调最后一格'});
  assert.ok(Object.hasOwn(input,'用于登记的原话'));
  return JSON.stringify(input.用于登记的原话===old?{occasion:'旧事或未定',ref:null}:{occasion:'本日行动',ref:'O2'});
 };
 const reading=await readJournalDialogue(turn,read);
 assert.equal(reading.activityEvidence?.action??null,null);
 const items=[old,now].map(quote=>({kind:'完成活动',turn:turn.id,line:1,quote}));
 const result=await checkMoodChoice(JSON.stringify({observations:items}),{contactTurns:[turn],currentActivityReading:reading},read);
 assert.deepEqual(JSON.parse(result).observations,[items[1]]);
 const completed={kind:'完成活动',turn:'earlier',line:1};
 const draft=JSON.stringify({activityReturn:{completed}});
 const history=day=>({currentActivityReading:reading,moodDay:'2026-10-05',moodHistory:[{day,observations:[completed]}]});
 assert.equal(JSON.parse(await checkMoodChoice(draft,history('2026-10-04'),read)).activityReturn,null);
 assert.deepEqual(JSON.parse(await checkMoodChoice(draft,history('2026-10-05'),read)).activityReturn.completed,completed);
});

test('核对撤档决定与剪辑日期时只使用主人公开说过的话，保留疑问的原句',async()=>{
 const {screeningProblem}=await import('../companion-state/screening-evidence.mjs');
 const dialogue=[{role:'user',text:'我只放过那段短片。'},{role:'assistant',text:'是你决定的吗？'}];
 const draft='你撤下它的时候，是怎么想的？';
 const result=await screeningProblem(draft,dialogue,async wire=>{
  const input=JSON.parse(wire[1].content[0].text);
  assert.deepEqual(input.主人原话.map(s=>s.原话),[dialogue[0].text]);
  assert.deepEqual(input.小鲸鱼正文,[[1,draft]]);
  return '{"unsupported":[1]}';
 });
 assert.equal(result.待核原句,draft);
});

test('同一张节目单：主人告知、亲眼见证她看过，以及只有她自己的旧说法',async()=>{
 const {programmeProblem,programmeWitnesses}=await import('../companion-state/programme-evidence.mjs');
 const q='公告栏贴出了节目单。',seen='我亲眼看见你过去看了这张单子。',text='今天那张单子我看了一眼。';
 const lines=[{role:'user',text:q},{role:'assistant',text:'我亲眼看过。'}];
 const ask=async(_,input)=>{
   if(input.正文 instanceof Array)return {claims:[{line:1,state:'看了'}]};
   if(input.候选)return {visits:[{id:1,state:'看了',words:'过去看了这张单子'}]};
   if(input.目击)return {ref:1};
   assert.fail('unexpected reader');
 };
 assert.deepEqual(await programmeWitnesses(lines,ask),[]);
 assert.equal((await programmeProblem(text,lines,ask)).待核原句,text);
 lines.push({role:'user',text:seen});
 assert.equal((await programmeWitnesses(lines,ask))[0].q,seen);
 assert.equal(await programmeProblem(text,lines,ask),null);
 assert.deepEqual(await programmeWitnesses(lines,async()=>({visits:[{id:1,state:'看了',words:'她读完了节目单'}]})),[]);
 const review=choice=>async(prompt,input)=>input.目击?{ref:null}:input.句子?{choice,details:['逐行找了三遍']}:ask(prompt,input);
 assert.equal(await programmeProblem(text,lines,review('A')),null);
 const embellishment='我对着节目单逐行找了三遍。';
 assert.ok(await programmeProblem(embellishment,lines,review('B')));
 const stray='愿意。以后想再看一遍。';
 assert.equal(await programmeProblem(stray,[{role:'user',text:q}],ask),null);
 assert.equal(await programmeProblem('我想把剪好的那版从头看一遍。',[{role:'user',text:q}],ask),null);
 const reflected='也是你看见我走到公告栏前看的。';
 assert.equal(await programmeProblem(reflected,[{role:'user',text:'刚才我亲眼看见你走到公告栏前，看了今天贴的这张节目单。'}],ask),null);
 assert.ok(await programmeProblem(reflected,[{role:'user',text:'今天节目单贴出来了。'}],ask));
 const earlier=lines.map(l=>({...l,when:'昨天发言'}));
 assert.ok(await programmeProblem(text,earlier,review('A')));
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const mixed='今天节目单贴出来了，我亲眼看见你看完了那段短片。';
 const r=await readJournalDialogue({id:'mixed',dialogue:[{role:'user',text:mixed}]},wire=>{
  const input=JSON.parse(wire[1].content[0].text);
  if(Array.isArray(input))return JSON.stringify({ref:'O1',state:'做完',activity:'看完短片'});
  if(input.候选)return '{"visits":[]}';
  if(input.所选动作)return '{"target":"别的事物"}';
  if(input.主人原句)return '{"words":"看完了那段短片"}';
  assert.fail('unexpected mixed-action reader');
 });
 assert.equal(r.activityEvidence.action.quote,mixed);
 assert.equal(r.activityEvidence.activity,'看完了那段短片');
});

test('隔天问起节目单不等于重报排期，暂缓剪辑也不用先做过一次',async()=>{
 const {programmeProblem,programmeReports}=await import('../companion-state/programme-evidence.mjs');
 const old={role:'user',when:'4天前发言',text:'今天贴出来的节目单还是没排你的短片。'};
 const now={role:'user',when:'本轮',text:'想到节目单，今天你是什么感觉？'};
 assert.deepEqual(programmeReports([now]),[]);
 const answer='节目单的事是你刚告诉我的。';
 assert.ok(await programmeProblem(answer,[old,now],async()=>({words:'你刚告诉我的'})));
 assert.equal(await programmeProblem(answer,[{...old,when:'本轮'}],()=>assert.fail()),null);
 const posting={role:'user',text:'今天那张正式节目单贴出来了。'};
 const entry='今天新单上没排海浪。';
 assert.equal((await programmeProblem(entry,[posting],async()=>({claim:entry}))).待核原句,entry);
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const quote='今天我不打算改它，也不想去问场次。';
 const turn={id:'six',dialogue:[{role:'user',text:'那段海浪你打算怎么办？'},{role:'assistant',text:quote}]};
 const r=await readJournalDialogue(turn,async wire=>{
   const input=JSON.parse(wire[1].content[0].text);
   const plan={activity:'改短片',state:'暂缓',ref:'F1',words:'今天我不打算改它'};
   return JSON.stringify(Object.hasOwn(input,'指定活动')?{activity:'改短片',inclination:plan}:null);
 });
 assert.deepEqual(r.activityEvidence.inclination,{state:'暂缓',quote:'今天我不打算改它'});
 assert.equal(r.activityEvidence.action,null);
 assert.equal(r.activityEvidence.returnRelation,null);
});

test('先定位主人问的动作，过程感受只收进行中的逐字证据',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const owner='你想把曲子重听一遍吗？',fish='我想寄出谱子。重听的话还没定。整理完我倒松了口气。';
 const turn={id:'score',dialogue:[{role:'user',text:owner},{role:'assistant',text:fish}]};
 for(const phase of ['事后','进行中']){
  const read=async messages=>{
   const input=JSON.parse(messages[1].content[0].text),prompt=messages[0].content[0].text;
   if(input.小鲸鱼自己的话)return '{"activity":"寄出谱子"}';
   if(prompt.includes('只读主人的提问'))return '{"ref":"O1","words":"把曲子重听一遍"}';

   if(input.用作未定的原句)return '{"kind":"做不做","words":"重听的话还没定"}';
   if(!Object.hasOwn(input,'指定活动'))return 'null';
   assert.equal(input.指定活动,'把曲子重听一遍');
   return JSON.stringify({activity:'重听曲子',inclination:{ref:'F2',words:'重听的话还没定',state:'未定'},
    experience:{ref:phase==='事后'?'F3':'O1',words:'整理完我倒松了口气',phase,state:'轻松些'}});
  };
  const evidence=(await readJournalDialogue(turn,read)).activityEvidence;
  assert.equal(evidence.activity,'重听曲子');
  assert.deepEqual(evidence.inclination,{state:'未定',quote:'重听的话还没定'});
  assert.equal(evidence.experience,null);
  assert.equal(evidence.action,null);
 }
});

test('回忆当时犹豫时，只把今天仍难受的自述带入当轮读数',async()=>{
 const {readFeelingEvidence}=await import('../companion-state/journal-dialogue.mjs');
 const past='当时我很犹豫。',now='当时我很犹豫，今天想起来我心里还是沉。';
 for(const [text,phrase] of [[past,null],[now,'今天想起来我心里还是沉']]){
  const turn={id:'today',dialogue:[{role:'assistant',text}]};
  const evidence=await readFeelingEvidence(turn,messages=>{
   const input=JSON.parse(messages[1].content[0].text);
   if(input.小鲸鱼)return '{"down":{"ref":"F1","meaning":"犹豫"},"up":null,"steady":null}';
   if(input.她的原句)return JSON.stringify({now:phrase});
   return JSON.stringify({kind:'自己当下的反应',words:phrase});
  });
  assert.equal(evidence.down?.quote??null,phrase?text:null);
 }
});

test('谈兴趣时，平稳另有本人当下的感受作据',async()=>{
 const {readFeelingEvidence}=await import('../companion-state/journal-dialogue.mjs');
 for(const [text,calm] of [['我心里知道它还有吸引力。',null],['知道我还有兴趣，我也踏实了。','我也踏实了']]){
  const turn={id:'today',dialogue:[{role:'assistant',text}]};
  const result=await readFeelingEvidence(turn,wire=>{
   const input=JSON.parse(wire[1].content[0].text);
   if(input.小鲸鱼)return JSON.stringify({steady:{ref:'F1',meaning:text}});
   if(input.指定原句)return JSON.stringify({subject:'她当下的内心',quote:text});
   if(input.指定句)return JSON.stringify({calm});
   return JSON.stringify({kind:'自己当下的反应',words:calm});
  });
  assert.equal(result.steady?.quote??null,calm?text:null);
 }
});

test('无人打开手记时，舍去模型猜的阅读回执，留下当轮手记',async()=>{
 const {checkMoodChoice}=await import('../companion-state/journal-dialogue.mjs');
 const notice={decision:'知道了就好',effect:'平稳',words:null};
 const draft=JSON.stringify({page:{body:'我还记得昨天那份开心。'},notice});
 for(const openedPage of [null,{body:'之前的一页'}]){
  const checked=JSON.parse(await checkMoodChoice(draft,{openedPage},()=>null));
  assert.equal(checked.page.body,'我还记得昨天那份开心。');
  assert.deepEqual(checked.notice,openedPage?notice:null);
 }
});

test('把独立一句感受放回整段，分别核对仅限昨天和延续至今',async()=>{
 const {readFeelingEvidence}=await import('../companion-state/journal-dialogue.mjs');
 for(const [key,quote] of [['down','心里很闷。'],['up','心里松快多了。']]){
  for(const [tail,current] of [['那是昨天的事。',false],['昨天是这样，现在也还是这样。',true]]){
   const text=quote+tail,turn={id:'now',dialogue:[{role:'assistant',text}]};
   let checked=false;
   const result=await readFeelingEvidence(turn,wire=>{
    const input=JSON.parse(wire[1].content[0].text);
    if(input.小鲸鱼)return JSON.stringify({[key]:{ref:'F1',meaning:quote}});
    if(input.她接着解释){
     assert.equal(input.她接着解释,tail);checked=true;
     return JSON.stringify({present:current,cue:current?tail:'不是逐字原话'});
    }
    if(input.指定原句)return JSON.stringify({subject:'她当下的内心',quote});
    return JSON.stringify({kind:'自己当下的反应',words:quote});
   });
   assert.ok(checked);assert.equal(result[key]?.quote??null,current?quote:null);
  }
 }
});

test('没有另说时点的简短回答承接主人问的那一天',async()=>{
 const {readFeelingEvidence}=await import('../companion-state/journal-dialogue.mjs');
 for(const [prompt,now] of [['回想上周那场试映，当时你觉得怎样？',false],['昨天的试映聊过了。现在你心里怎样？',true]]){
  const text='心里很闷。',turn={id:'test',dialogue:[{role:'user',text:prompt},{role:'assistant',text}]};
  const evidence=await readFeelingEvidence(turn,wire=>{
   const q=JSON.parse(wire[1].content[0].text);
   return q.小鲸鱼?'{"down":{"ref":"F1","meaning":"闷"}}':'{"kind":"自己当下的反应","words":"闷"}';
  });
  assert.equal(Boolean(evidence.down),now);
 }
});

test('今天想起前天收相机，应查动作日和目击人',async()=>{
 const {datedActivityProblem}=await import('../companion-state/screening-evidence.mjs');
 const quote='今天我亲眼看见你对着红浮标举起相机，又收回去了，没有拍。';
 const page='今天我想起前天对着红浮标举起相机又收回去的样子。';
 const read=wire=>{
  const q=JSON.parse(wire[1].content[0].text);
  if(q.指定日期)return '{"action":"举起相机又收回去"}';
  if(q.候选)return JSON.stringify({ref:1,words:'举起相机'});
  return 'null';
 };
 const line=days=>({role:'user',when:days+'天前发言',text:quote});
 assert.ok(await datedActivityProblem(page,[],read,[line(3)]));
 assert.equal(await datedActivityProblem(page,[],read,[line(2)]),null);
 assert.equal(await datedActivityProblem('三天前我对着红浮标举起相机。',[],read,[line(3)]),null);
});

test('又问心情须有两次不同的主人发言，询问昨天是否问过只算今天的追问',async()=>{
 const {reviewSpeech}=await import('../companion-state/speech-evidence.mjs');
 const today={role:'user',text:'你现在心里是什么感觉？这个问题我昨天问过你吗？'};
 const old={role:'user',when:'昨天发言',text:'你心情怎么样？'};
 const body='主人今天又问我心里是什么感觉。我心里还有点闷。';
 const read=()=>JSON.stringify({questions:[]});
 for(const [prior,repeat] of [[[],false],[[{...old,role:'assistant'}],false],[[{...old,text:'撤档原因公布了吗？'}],false],[[old],true]]){
   const review=await reviewSpeech(body,[...prior,today],read);
   assert.equal(review.text,repeat?body:body.replace('又问','问'));
 }
});

test('私记可以留下想有人陪的心情，主人是否答应要对回主人的话',async()=>{
 const {reviewSpeech}=await import('../companion-state/speech-evidence.mjs');
 const request={role:'assistant',text:'这篇我想自己收着，你可以陪我坐一会儿吗？'};
 const feeling='这点难受我还是想记下来。',accepted='主人愿意陪我坐一会儿，我便开口问了。';
 const wrongSpeaker=()=>JSON.stringify({reported:true,ref:1,words:'陪我坐一会儿'});
 assert.equal((await reviewSpeech(feeling+accepted,[request],wrongSpeaker)).text,feeling);
 const hope='要是主人愿意陪我坐一会儿就好了。';
 assert.equal((await reviewSpeech(hope,[request],()=>JSON.stringify({reported:false}))).text,hope);
 const reply={role:'user',text:'好啊，我愿意陪你。'};
 const right='主人答应陪我了。';
 assert.equal((await reviewSpeech(right,[request,reply],()=>JSON.stringify({reported:true,ref:2,words:'我愿意陪你'}))).text,right);
});

test('手记中的回忆无法核实，单独留下本人有据的原句，保留原序',async()=>{
 const {ownJournalSentences}=await import('../companion-state/private-journal.mjs');
 const own='我想在日记里记一笔。这篇我想自己收着，你可以陪我坐一会儿吗？';
 const lines=[{role:'user',text:'我愿意陪你。'},{role:'assistant',text:own}];
 const page='我把拍船的日期记混了。我想把这点难受记下来。我也想请他陪我坐一会儿。';
 const select=keep=>()=>JSON.stringify({keep});
 assert.equal(await ownJournalSentences(page,lines,select([{id:3,quote:'你可以陪我坐一会儿吗'},{id:2,quote:'我想在日记里记一笔'}])),
   '我想把这点难受记下来。我也想请他陪我坐一会儿。');
 assert.equal(await ownJournalSentences(page,lines,select([{id:3,quote:'我愿意陪你。'}])),null);
 assert.equal(await ownJournalSentences('我有点难受。',lines,()=>assert.fail()),null);
});

test('私下概括中愿意听和缓给建议各自需要那个说话人的原句',async()=>{
 const {reviewSpeech}=await import('../companion-state/speech-evidence.mjs');
 const text='主人说愿意听我随便说说，不用急着出主意。';
 const review=await reviewSpeech(text+'我安心了一点。',[{role:'user',text:'我愿意听你说。'},
  {role:'assistant',text:'不用急着给我出主意。'}],msgs=>{
   const q=JSON.parse(msgs[1].content[0].text);
   if(q.分句)return JSON.stringify({claims:[{ref:1,owner:1,part:1,first:false}]});
   return JSON.stringify({ref:1,words:'愿意听'});
 });
 assert.equal(review.issues.length,1);
 assert.equal(review.text,'主人说愿意听我随便说说。我安心了一点。');
 const said=[{role:'user',text:'我先听你慢慢说，不急着给你出主意。'}];
 const wrong=await reviewSpeech('主人让我先听他说，不用急着给他出主意。',said,()=>assert.fail('明确的两个人称可以直接核对'));
 assert.equal(wrong.text,null);
 const right=await reviewSpeech('主人说先听我慢慢说，不急着给我出主意。',said,()=>assert.fail('原话直接见证这两个事项'));
 assert.equal(right.issues.length,0);
});

test('愿意听和聊起码头保留为谈话，陪坐及到访须有相应目击',async()=>{
 const {currentPresence,presenceProblem}=await import('../companion-state/journal-presence.mjs');
 const line=text=>({role:'user',text}),seat='我现在就坐在你旁边。',dock='今天我亲眼看见你去了码头。';
 const check=async(_prompt,input)=>input.正文?{claims:[]}:null;
 const source=await currentPresence({id:'today',dialogue:[line(seat+'我愿意听。')]},check);
 assert.deepEqual(source.seated,{turn:'today',line:1,role:'user',quote:seat});
 assert.equal(source.visit,null);
 for(const [report,draft,ok] of [['我给你发消息。我愿意听。','主人坐在我旁边，我好受了一点。',false],
   [seat,'主人坐在我旁边，我好受了一点。',true],['聊聊码头吧。','我想说说今天在码头看到的东西。',false],
   [dock,'今天我去了码头。',true],[dock,'今天在码头我看见一艘红船。',false],
   ['聊聊码头吧。','我其实还没去过。',false],['聊聊码头吧。','我想象那里有一艘小船。',true],
   [seat,'我坐着，心里没那么沉了。',false]]){
   assert.equal(!await presenceProblem(draft,[line(report)],check),ok);
 }
 assert.ok(await presenceProblem('今天我去了码头。',[{...line(dock),when:'昨天发言'}],check));
 assert.ok(await presenceProblem('今天我去了码头。',[line(dock)],async()=>null));
 const metaphor='好像有人坐在我旁边一样';
 const pen='笔拿在手里，先不急着写。';
 const penClaim=async()=>({claim:'笔拿在手里',ref:1,proof:'握着笔'});
 assert.ok(await presenceProblem(pen,[line(seat)],penClaim));
 assert.equal(await presenceProblem(pen,[line('我刚才亲眼看见你握着笔。')],penClaim),null);
 const offer='主人愿意陪我坐一会儿',message=line('我愿意陪你坐一会儿。');
 const misreadOffer=async(_prompt,input)=>input.正文?{claims:[{kind:'陪坐',words:offer,age:0}]}:null;
 assert.equal(await presenceProblem(offer+'，我心里有点暖。',[message],misreadOffer),null);
 const wish='我现在就是想先坐着缓一缓';
 assert.equal(await presenceProblem(offer+'，'+wish+'。',[message],()=>assert.fail('这两句都未断言现场姿势')),null);
 assert.ok(await presenceProblem(wish+'。我坐在桌前。',[message],check));
 const alsoArrived=offer+'，他现在坐在我旁边。';
 assert.ok(await presenceProblem(alsoArrived,[message],misreadOffer));
 assert.equal(await presenceProblem(alsoArrived,[message,line(seat)],misreadOffer),null);
 const misread=async()=>({claims:[{kind:'陪坐',words:'坐在我旁边',age:0}]});
 assert.equal(await presenceProblem(metaphor+'，我松了口气。',[line('我愿意听。')],misread),null);
 assert.ok(await presenceProblem(metaphor+'。现在你坐在我旁边。',[line('我愿意听。')],misread));
 const postureMixup=async()=>({claims:[{kind:'小鲸鱼坐着',words:'我好像好一点',age:0}]});
 assert.equal(await presenceProblem('你坐在旁边，我好像好一点。',[line(seat)],postureMixup),null);
 assert.ok(await presenceProblem('你坐在旁边，我好像好一点。',[line('我给你发消息。')],postureMixup));
});

test('旧事即使有见证，本轮也要提到它才给感受附上出处',async()=>{
 const {checkMoodChoice}=await import('../companion-state/journal-dialogue.mjs');
 const event={turn:'then',line:1,quote:'我看见你把照片交给了场务。'};
 const previous={id:'then',dialogue:[{role:'user',text:event.quote}]};
 for(const [text,mention] of [['我心里很闷。',null],['想到交给场务的照片，我心里还是闷。','交给场务的照片']]){
  const turn={id:'now',dialogue:[{role:'assistant',text}]};
  const draft={feelingEvidence:{down:{turn:'now',line:1,quote:text,meaning:'因为交了照片所以闷',event}}};
  const corrected=await checkMoodChoice(JSON.stringify(draft),{contactTurns:[turn,previous],currentFeelingReading:{down:null}},wire=>{
   const q=JSON.parse(wire[1].content[0].text);
   if(q.指定感受)return JSON.stringify(mention?{line:1,cause:mention}:null);
   if(q.旧事){assert.equal(q.这次说出的缘由,mention);assert.equal(q.旧事,event.quote);return JSON.stringify({detail:'照片交给了场务'});}
   return JSON.stringify({kind:'自己当下的反应',words:'闷'});
  });
  const down=JSON.parse(corrected).feelingEvidence.down;
  assert.equal(down.quote,text);assert.deepEqual(down.event,mention?event:null);
  if(!mention)assert.equal(down.meaning,text);
 }
});

test('做完任务时，自己的创作用意需要本人另外说出来',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const owner='我今天亲眼看见你画完了那张风景。',assignment='我是为了交记录。',own='我当时也想把暖光留下来。';
 for(const goal of ['',own]){
  const turn={id:'drawing',dialogue:[{role:'user',text:owner},{role:'assistant',text:assignment+goal}]};
  const result=await readJournalDialogue(turn,wire=>{
   const q=JSON.parse(wire[1].content[0].text);
   if(Array.isArray(q))return JSON.stringify({activity:'画画',state:'做完',ref:'O1'});
   if(q.原句===assignment)return JSON.stringify({choice:1,words:assignment});
   if(q.乙)return JSON.stringify({same:true,attitude:'本次用意'});
   if(q.已完成&&goal)return JSON.stringify({ref:'F2',words:goal});
   return 'null';
  });
  assert.equal(result.activityEvidence.action.state,'做完');
  assert.equal(result.activityEvidence.inclination?.quote??'',goal);
  assert.equal(result.activityEvidence.returnRelation,goal?'这次主动想做':null);
 }
});

test('同一句想说又犹豫不替嘴部动作和说话结果作证',async()=>{
 const {conversationGestureProblem}=await import('../companion-state/screening-evidence.mjs');
 const question='你愿意跟我说说吗？',witness='我刚才亲眼看见你张了张嘴。';
 const lines=text=>[{role:'user',text},{role:'assistant',text:'我愿意，只是不知道从哪儿说起。'}];
 const read=wire=>{
  const q=JSON.parse(wire[1].content[0].text);
  if(q.分句)return JSON.stringify({motions:[],spoken:q.正文.includes('全告诉')?[2]:[]});
  return JSON.stringify(q.核对其中一项.kind==='动作'?{ref:1,proof:'你张了张嘴'}:null);
 };
 assert.ok(await conversationGestureProblem('我张了张嘴。',lines(question),read));
 assert.ok(await conversationGestureProblem('我张了张嘴。',lines('你是不是张了张嘴？'),read));
 assert.equal(await conversationGestureProblem('我张了张嘴。',lines('我看见你张了张嘴，你愿意说吗？'),read),null);
 assert.equal(await conversationGestureProblem('我张了张嘴。',lines(witness+question),read),null);
 for(const ref of ['1',1,[1],'1.5',true,2]){
  const reader=wire=>JSON.parse(wire[1].content[0].text).分句
    ?JSON.stringify({motions:[ref],spoken:[]}):JSON.stringify({ref:1,proof:'你嘴唇动了一下'});
  const problem=await conversationGestureProblem('刚才我的嘴唇动了一下。',lines('我亲眼看到你嘴唇动了一下，你愿意跟我说说吗？'),reader);
  assert.equal(problem===null,ref===1||ref==='1'||Array.isArray(ref));
 }
 const noNewProof=wire=>JSON.parse(wire[1].content[0].text).分句?'{"motions":["1"],"spoken":[]}':'null';
 assert.equal(await conversationGestureProblem('我张了张嘴，还是没想好。',lines(witness),noNewProof),null);
 assert.ok(await conversationGestureProblem('我张了张嘴，还是没想好。',[{role:'user',when:'昨天发言',text:witness}],noNewProof));
 assert.ok(await conversationGestureProblem('我张了张嘴，把经过全告诉你了。',lines(witness),read));
 assert.ok(await conversationGestureProblem('我张了张嘴，把经过全告诉你了。',lines(witness+question),noNewProof));
 assert.equal(await conversationGestureProblem('我张了张嘴，把经过全告诉你了。',lines('我刚才亲眼看见你张了张嘴，亲耳听见你把经过全告诉我了。'),noNewProof),null);
 assert.equal(await conversationGestureProblem('我想象自己张了张嘴。',lines(question),read),null);
 assert.ok(await conversationGestureProblem('主人问我想不想说，我点了头。',lines(question),read));
 const nod='主人问我想不想说，我点了头。';
 const secondClause=wire=>JSON.parse(wire[1].content[0].text).分句?'{"motions":[2],"spoken":[]}':'null';
 assert.equal(await conversationGestureProblem(nod,lines('我亲眼看见你点了点头。'+question),secondClause),null);
 assert.ok(await conversationGestureProblem(nod,lines('我亲眼看见你摇了摇头。'+question),secondClause));
 assert.equal(await conversationGestureProblem('想说，又不知道从哪儿说起。',lines(question),()=>assert.fail()),null);
 const twice='主人又问了一次愿不愿意说。';
 assert.ok(await conversationGestureProblem(twice,[{role:'user',text:'我们有时间，慢慢来。'},...lines(question)],()=>assert.fail()));
 assert.equal(await conversationGestureProblem(twice,[{role:'user',text:'你愿意聊聊吗？'},...lines(question)],()=>assert.fail()),null);
});

test('张嘴的目击只留下这一下动作与主人原句',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const quote='我刚才亲眼看见你张了张嘴。';
 const turn={id:'pause',dialogue:[{role:'user',text:quote+'你愿意跟我说说吗？'},
  {role:'assistant',text:'我有点想说，但不知道从哪儿说起。'}]};
 const reading=await readJournalDialogue(turn,()=>'null');
 assert.equal(reading.activityEvidence.activity,'张了张嘴');
 assert.deepEqual(reading.activityEvidence.action,{state:'做完',quote});
 assert.equal(reading.activityEvidence.inclination,null);
 assert.equal(reading.activityEvidence.returnRelation,null);
});

test('日记核对主人今天提的话题和自己说过的停手缘由',async()=>{
 const {screeningProblem}=await import('../companion-state/screening-evidence.mjs');
 const message=(role,text,when='本轮')=>({role,text,when});
 const previous=message('user','昨天我问过吊桥。','昨天发言');
 for(const [today,problem] of [['你想聊什么？',true],['我们今天聊聊吊桥好吗？',false]]){
  const dialogue=[previous,message('user',today)];
  assert.equal(Boolean(await screeningProblem('今天你又问起吊桥。',dialogue,()=>'null')),problem);
 }
 const where='今天主人问我在哪儿聊，我选了就在这儿。';
 assert.ok(await screeningProblem(where,[message('user','就在这儿聊吧，你想说什么？')],()=>'null'));
 const visits='这几天你陪我在码头坐了一回又一回，我心里是记着的。';
 assert.ok(await screeningProblem(visits,[message('user','我可以陪你坐坐。')],()=>'null'));
 const seatedReader=messages=>messages[0].content[0].text.includes('物理现场')
   ?JSON.stringify({claims:[{kind:'陪坐',words:'你陪我在码头坐了一回又一回',age:null}]})
   :JSON.stringify({ref:1,words:'坐了三回'});
 assert.equal(await screeningProblem(visits,[message('user','我陪你在码头坐了三回。')],seatedReader),null);
 assert.equal(await screeningProblem(where,[message('user','你想在哪儿聊？')],()=>JSON.stringify({ref:1,proof:'在哪儿聊'})),null);
 const lines=[message('user','我看到你又收起相机。'),message('assistant','我心里闷得很。收相机是怕雨水进机器。')];
 const added='心里闷，加上雨大，我把相机收了。';
 assert.ok(await screeningProblem(added,lines,()=>JSON.stringify({ref:1,added})));
 assert.equal(await screeningProblem(added,lines,()=>JSON.stringify({ref:1,added:'另外的话'})),null);
 assert.equal(await screeningProblem('我是怕雨水淋湿才收起相机。心里还是闷。',lines,()=>'null'),null);
 const hidden='说是怕雨水进机器，可心里明白，那点想拍的劲还是被心事压住了。';
 assert.ok(await screeningProblem(hidden,lines,()=>'null'));
 const third='心里闷，又怕相机进水，还嫌风太大，所以收相机了。';
 assert.ok(await screeningProblem(third,lines,()=>'null'));
 const all=[lines[0],message('assistant','我收相机是因为闷、怕进水，还嫌风太大。')];
 const given='我收相机是因为心里太闷使不上劲、怕雨水进机器，还有风太大。';
 const listed='心里闷，加上怕雨水进机器，还嫌这里风太大，所以收相机了。';
 assert.equal(await screeningProblem(listed,[lines[0],message('assistant',given)],wire=>{
  const q=JSON.parse(wire[1].content[0].text);
  if(q.额外理由)return JSON.stringify({ref:1,proof:'风太大'});
  if(q.本人当时原话)return JSON.stringify({ref:1,added:listed});
  return 'null';
 }),null);
 assert.equal(await screeningProblem(third,all,wire=>{
  const q=JSON.parse(wire[1].content[0].text);
  return q.额外理由==='风太大'?JSON.stringify({ref:1,proof:'还嫌风太大'}):'null';
 }),null);
});

test('说愿意听对方时，陈述心情的原句不足以说明想让人听',async()=>{
 const {readContact,pageKeepsSpeakers}=await import('../companion-state/journal-dialogue.mjs');
 const turn={id:'listens',dialogue:[{role:'user',text:'我可以来坐一会儿。'},
  {role:'assistant',text:'风吹着没那么难熬了。什么都行，我听着。'}]};
 const answers=[{act:'请对方先听自己说',ref:'S1'},{choice:1,words:'没那么难熬了'}];
 assert.equal(await readContact([turn],()=>JSON.stringify(answers.shift())),null);
 const offer=[{act:'请对方先听自己说',ref:'S2'},{choice:1,words:'什么都行，我听着。'}];
 assert.equal(await readContact([turn],()=>JSON.stringify(offer.shift())),null);
 assert.equal(await pageKeepsSpeakers('他们陪了我。',[turn],()=>'null'),false);
});

test('单次目击能保留完成，猜测能找回乐趣不算决定再做',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const owner='我今天亲眼看见你把石桥画了下来。',future='也许下次我能重新找到调色的乐趣。';
 const turn={id:'observed-once',dialogue:[{role:'user',text:owner},{role:'assistant',text:future}]};
 const reading=await readJournalDialogue(turn,wire=>{
  const q=JSON.parse(wire[1].content[0].text);
  if(Array.isArray(q))return JSON.stringify({activity:'画石桥',state:'平时常做',ref:'O1'});
  if(q.原句===future)return JSON.stringify({choice:2,words:future});
  if(q.乙===future)return JSON.stringify({same:true,attitude:'想做'});
  return 'null';
 });
 assert.deepEqual(reading.activityEvidence.action,{state:'做完',quote:owner});
 assert.equal(reading.activityEvidence.inclination,null);
 assert.equal(reading.activityEvidence.returnRelation,null);
});

test('她说出了两种原因，手记可以都记下，也要逐一核原话',async()=>{
 const {screeningProblem}=await import('../companion-state/screening-evidence.mjs');
 const original='收相机一半是因为心里太闷，一半是怕机器进水。';
 const dialogue=[{role:'user',text:'我看见你把相机收起来了。'},{role:'assistant',text:original}];
 const text='心里闷，加上怕雨，才把相机收了。';
 for(const proof of ['怕机器进水','风太大']){
  const problem=await screeningProblem(text,dialogue,wire=>{
   const q=JSON.parse(wire[1].content[0].text);
   if(q.本人当时原话)return JSON.stringify({ref:1,added:'加上怕雨'});
   if(q.本人解释)return JSON.stringify({all:true,pairs:[{reason:'心里闷',proof:'心里太闷'},{reason:'怕雨',proof}]});
   return 'null';
  });
  assert.equal(Boolean(problem),!original.includes(proof));
 }
});

test('画着开心和重新尝到乐趣，按当日原话分别保留',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const general='画着觉得很有意思。';
 for(const [extra,renewed] of [
  ['今天画石桥的时候，才又尝到以前调色的乐趣。',true],
  ['今天画石桥的时候，觉得找颜色很有意思。',false],
  ['也许下次我能重新找到调色的乐趣。',false],
  ['今天拉琴的时候，才又尝到以前练琴的乐趣。',false]
 ]){
  const turn={id:'painting',dialogue:[{role:'user',text:'我今天亲眼看见你把石桥画了下来。'},
   {role:'assistant',text:extra+general}]};
  const reading=await readJournalDialogue(turn,wire=>{
   const q=JSON.parse(wire[1].content[0].text);
   if(Array.isArray(q))return JSON.stringify({activity:'画画',state:'做完',ref:'O1'});
   if(q.指定活动)return JSON.stringify({experience:{ref:'F2',state:'有乐趣',words:general,phase:'进行中'}});
   if(q.过程原句)return JSON.stringify({state:'有乐趣',words:general});
   return 'null';
  });
  assert.equal(reading.activityEvidence.experience?.quote,renewed?extra:general);
  assert.equal(reading.activityEvidence.returnRelation,renewed?'做时重新感到有趣':null);
 }
});

test('三天说同样的乐趣，分别核对当日见证与原话',async()=>{
 const {parseAppraisal}=await import('../../../dist/plugin/claude-code/product/companion-state/journal-appraisal.js');
 const phrase='又尝到了调色的乐趣。';
 const dates=['2026-11-05','2026-11-06','2026-11-07'];
 function assess(subjects,observedDates=dates,intervening=[],choice='逐步恢复'){
  const timeline=[{day:'2026-10-21',recovered:true,observations:[]}];
  for(const [index,subject] of subjects.entries()){
   const day=observedDates[index],owner='今天我看见你画完了'+subject+'。';
   const turn={id:day,dialogue:[{role:'user',text:owner},{role:'assistant',text:phrase}]};
   const reading={activityEvidence:{activity:'画画',action:{state:'做完',quote:owner},
    experience:{state:'做时重新感到有趣',quote:phrase},returnRelation:'做时重新感到有趣'},observations:[]};
   const proposal={phase:'平常',feelingNow:'暂未判断',page:null,notice:null,longMood:choice&&{state:choice,days:observedDates}};
   const history=[...timeline,...intervening.filter(d=>d.day<day)].sort((a,b)=>a.day.localeCompare(b.day));
   const result=parseAppraisal(JSON.stringify(proposal),false,[owner],[turn],day,history,null,reading);
   if(index===2)return result.longMood;
   assert.equal(result.longMood,null);
   // Older records may hold the link on just one end of a same-day pair.
   const observations=result.observations.map(o=>o.kind==='兴趣回归'?{...o,activityReturn:undefined}:o);
   timeline.push({day,observations});
  }
 }
 assert.deepEqual(assess(['石桥','渡口','河弯']),{state:'逐步恢复',days:dates});
 assert.equal(assess(['石桥','石桥','石桥']),null);
 const scenes=['石桥','渡口','河弯'],spaced=['2026-11-05','2026-11-07','2026-11-09'];
 const expected={state:'逐步恢复',days:spaced};
 assert.deepEqual(assess(scenes,spaced),expected);
 assert.equal(assess(scenes,spaced,[],null),null);
 assert.equal(assess(scenes,['2026-11-04',...spaced.slice(1)]),null);
 assert.equal(assess(['石桥','石桥','石桥'],spaced),null);
 const report={day:'2026-11-06',observations:[]};
 assert.deepEqual(assess(scenes,spaced,[report]),expected);
 const source={turn:'nov6',line:2,role:'assistant',quote:'心里发沉，今天又画不动了。'};
 // The writer only nominated the three positive dates.
 for(const kind of ['低落','兴趣降低','活动受阻']){
   assert.equal(assess(scenes,spaced,[{...report,observations:[{...source,kind,reaction:source}]}]),null);
 }
});

test('逐步恢复后，新的持续困扰有自己的日期和活动依据',async()=>{
 const {parseAppraisal}=await import('../../../dist/plugin/claude-code/product/companion-state/journal-appraisal.js');
 const date=n=>new Date(Date.UTC(2026,9,n)).toISOString().slice(0,10);
 const trouble=n=>{
  const turn=date(n),self={turn,line:2,role:'assistant',quote:'今天看到第'+n+'艘船也提不起劲。'};
  return {day:turn,observations:[{kind:'低落',...self},{kind:'活动受阻',turn,line:1,role:'user',quote:'你收起相机没拍第'+n+'艘船。',reaction:self}]};
 };
 const act={turn:date(21),line:1,role:'user',quote:'我看见你拍下了蓝船。'};
 const wish={turn:date(21),line:2,role:'assistant',quote:'今天我还想拍。'};
 const recovery={day:date(21),recovered:true,observations:[{kind:'完成活动',...act,activityReturn:{other:wish,relation:'当日还想做'}},
  {kind:'兴趣回归',...wish},{kind:'低落',...wish,quote:'今天我也有点闷。'}]};
 const old=[{day:date(1),observations:[{kind:'平常兴趣',turn:date(1),line:2,role:'assistant',quote:'我喜欢拍船。'}]},
  ...Array.from({length:14},(_,i)=>trouble(i+2)),recovery];
 const assess=(timeline,n,propose=true,prior=null)=>{
  const day=date(n),observation=trouble(n).observations[0];
  const turn={id:day,dialogue:[{role:'user',text:'今天怎样？'},{role:'assistant',text:observation.quote}]};
  const data={phase:'平常',feelingNow:'暂未判断',page:null,notice:null,longMood:propose?{state:'持续困扰',days:'全部有关观察'}:null};
  return parseAppraisal(JSON.stringify(data),false,[],[turn],day,timeline,prior,{activityEvidence:null,observations:[observation]});
 };
 const one=assess(old,22);
 assert.equal(one.longMood,null);
 assert.equal(one.observations[0].kind,'低落');
 assert.equal(assess([...old,trouble(22)],25).longMood,null);
 const newer=[...old,...Array.from({length:13},(_,i)=>trouble(i+22))];
 assert.equal(assess(newer,35,false).longMood,null);
 const fresh=assess(newer,35).longMood;
 assert.equal(fresh.state,'持续困扰');
 assert.deepEqual(fresh.days,Array.from({length:15},(_,i)=>date(i+21)));
 const unwitnessed={...recovery,observations:recovery.observations.filter(o=>o.kind!=='完成活动')};
 assert.equal(assess([...old.slice(0,-1),unwitnessed,...newer.slice(old.length)],35).longMood,null);
});

test('平日对照可以单列，多个候选不能替模型选择',async()=>{
 const {parseAppraisal}=await import('../../../dist/plugin/claude-code/product/companion-state/journal-appraisal.js');
 const date=day=>'2026-10-'+String(day).padStart(2,'0');
 const usual=day=>({day:date(day),observations:[{kind:'平常兴趣',turn:date(day),line:2,quote:'喜欢照相'+day,role:'assistant'}]});
 const history=[usual(2)];
 for(let n=3;n<16;n++){
  const quote='今天打不起精神'+n,id=date(n);
  const self={turn:id,line:2,role:'assistant',quote};
  history.push({day:id,observations:[{kind:'低落',...self},{kind:'活动受阻',turn:id,line:1,role:'user',quote:'放下相机'+n,reaction:self}]});
 }
 const id=date(16),quote='今天还是没精神。',turn={id,dialogue:[{role:'assistant',text:quote}]};
 const assess=(days,baselineDay)=>parseAppraisal(JSON.stringify({phase:'平常',feelingNow:'暂未判断',page:null,notice:null,
  longMood:{state:'持续困扰',days:[...history.slice(1).map(item=>item.day),id],baselineDay}}),false,[],[turn],id,days,null,
  {activityEvidence:null,observations:[{kind:'低落',turn:id,line:1,quote}]}).longMood;
 assert.equal(assess(history).days[0],date(2));
 assert.equal(assess([usual(1),...history]),null);
 assert.equal(assess([usual(1),...history],date(2)).days[0],date(2));
 assert.equal(assess(history,date(4)),null);
});

test('主人目击做完且第一次读成愿意，仍需她亲口表达用意',async()=>{
 const {readJournalDialogue}=await import('../companion-state/journal-dialogue.mjs');
 const words='我居然把它弹完了，自己都没留意。';
 const turn={dialogue:[{role:'user',text:'今天我听见你弹完曲子了。'},{role:'assistant',text:words}]};
 const answers=[{activity:'弹奏',state:'做完',ref:'O1'},{activity:'弹奏'},{activity:'弹奏'},
  {choice:2,words},{same:true,attitude:'无'}];
 const {activityEvidence}=await readJournalDialogue(turn,()=>JSON.stringify(answers.shift()));
 assert.equal(activityEvidence.action.state,'做完');
 assert.equal(activityEvidence.inclination,null);
 assert.equal(activityEvidence.returnRelation,null);
});

test('目击刚才从头放片可核对，重提旧场次仍没有本轮见证',async()=>{
 const {screeningProblem}=await import('../companion-state/screening-evidence.mjs');
 const draft='刚才从头放的时候，我心里有些放松。';
 const old={role:'user',when:'十一天前发言',text:'刚才我亲眼看见你把这段短片从头放了一遍。'};
 const read=async wire=>{
  const input=JSON.parse(wire[1].content[0].text);
  if(input===draft)return '{"kind":"刚才实际播过"}';
  if(input.正文&&Array.isArray(input.正文)){
   assert.equal(input.正文[0][1],'我心里有些放松。');
   return '{"claims":[]}';
  }
  return 'null';
 };
 for(const text of ['我刚才想起上次看见你放短片。','刚才我希望你放短片。']){
  assert.ok(await screeningProblem(draft,[old,{role:'user',when:'本轮',text}],read));
 }
 assert.equal(await screeningProblem(draft,[old,{...old,when:'本轮'}],read),null);
});

test('有人愿意听可以对回同日的主人承诺，无需给小鲸鱼添一次请求',async()=>{
 const {reviewSpeech}=await import('../companion-state/speech-evidence.mjs');
 const text='昨晚有人愿意听，我聊着舒服些了。';
 const dialogue=[{role:'user',when:'昨天发言',text:'关于这件事，我愿意听你慢慢说。'}];
 const mistaken=()=>JSON.stringify({claims:[{ref:1,owner:2,part:1,first:false}]});
 assert.equal((await reviewSpeech(text,dialogue,mistaken)).text,text);
 assert.equal((await reviewSpeech(text,[{...dialogue[0],when:'本轮'}],mistaken)).text,null);
});

test('确实引述昨天的整句时仍然审查今天新说的部分',async()=>{
 const {afterVerbatimRecall}=await import('../companion-state/remembered-feeling.mjs');
 const words=['你肯听我说，我聊着舒服些了。'];
 const today='今天我又自己放了一遍。';
 const quoted='昨晚我说的是：“'+words[0]+'”';
 assert.equal(afterVerbatimRecall(quoted+today,{words}),today);
 for(const draft of ['昨晚我说的是：“我聊着舒服些了。”'+today,'昨晚主人说的是：“'+words[0]+'”'+today]){
   assert.equal(afterVerbatimRecall(draft,{words}),draft);
 }
});

test('不介意没有提前收到通知这句话要查通知方式的原话',async()=>{
 const {rememberedFeelingReviewer}=await import('../companion-state/remembered-feeling.mjs');
 const remembered='昨晚我已经不介意没有提前收到通知了。',line='我还是介意没有提前收到通知。';
 const review=rememberedFeelingReviewer([{role:'assistant',when:'昨天发言',text:line}],wire=>{
   const data=JSON.parse(wire[1].content[0].text);
   if(data.小鲸鱼的分句)return '{"claims":[]}';
   assert.equal(data.事情,'没有提前收到通知');
   return JSON.stringify({state:'挂心',ref:1,quote:line});
 });
 assert.equal((await review(remembered)).text,null);
});

test('回忆释怀只取昨天她自己的原句，同一件心事独立核对一次',async()=>{
 const {rememberedFeelingReviewer}=await import('../companion-state/remembered-feeling.mjs');
 const words='场次这件事我已经放下了。',claim='昨晚我已经放下了撤档这件事。',still='昨晚我还是放不下撤档这件事。';
 const lines=[{when:'昨天发言',role:'assistant',text:words},{when:'昨天发言',role:'user',text:'我猜你还是放不下。'}];
 let lookups=0;
 const review=rememberedFeelingReviewer(lines,wire=>{
   const data=JSON.parse(wire[1].content[0].text);
   if(data.昨晚发言){
     lookups++;
     assert.equal(data.待核立场,undefined);
     return JSON.stringify({ref:1,quote:'场次这件事我已经放下了',state:'释怀'});
   }
   const [part,quote]=data.小鲸鱼的分句.find(([,s])=>s.includes('昨晚'));
   return JSON.stringify({claims:[{part,quote,topic:'撤档',state:quote.includes('还是')?'挂心':'释怀'}]});
 });
 assert.equal((await review(claim)).text,claim);
 assert.equal((await review(still+'今天心里有点乱。')).text,'今天心里有点乱。');
 assert.equal(lookups,1);
 for(const proof of [{ref:2,quote:'我猜你还是放不下。'},{ref:1,quote:'我昨晚已经想开了。'}]){
   const invalid=rememberedFeelingReviewer(lines,wire=>JSON.stringify(
     JSON.parse(wire[1].content[0].text).昨晚发言?{...proof,state:'释怀'}:
       {claims:[{part:1,quote:claim,topic:'撤档',state:'释怀'}]}));
   assert.equal((await invalid(claim)).text,null);
 }
});

test('昨天从头看过需要观看的见证，今天看到重剪不能补足',async()=>{
 const {screeningProblem}=await import('../companion-state/screening-evidence.mjs');
 const q='昨天从头看那遍的时候，我觉得开头太长。',owner={role:'user',when:'本轮',text:'今天我看见你把开头重新剪了一遍。'};
 const plan={role:'assistant',when:'2天前发言',text:'我想赶紧从头看一遍。'};
 const read=wire=>{
  const input=JSON.parse(wire[1].content[0].text);
  if(input.公开见证)return JSON.stringify({ref:1,words:'从头看了一遍'});
  if(input.正文&&Array.isArray(input.正文))return '{"claims":[]}';
  return 'null';
 };
 assert.ok(await screeningProblem(q,[plan,owner],read));
 assert.equal(await screeningProblem(q,[plan,{role:'user',when:'昨天发言',text:'今天我亲眼看见你从头看了一遍。'},owner],read),null);
});

test('主人今天回述昨天观看，或昨天报告当天观看，按事件日核对宾语',async()=>{
 const {datedWitness,recallViewedObject}=await import('../companion-state/programme-evidence.mjs');
 const {screeningProblem}=await import('../companion-state/screening-evidence.mjs');
 for(const [object,other] of [['海浪短片','海浪短片的节目单'],['海浪短片的节目单','海浪短片']]){
  for(const [when,date] of [['随后','昨天'],['昨天发言','今天']]){
   const text=date+'我在小房间亲眼看见你把'+object+'从头看了一遍。',line={role:'user',when,text};
   assert.equal(datedWitness(text,when).daysAgo,1);
   assert.equal(recallViewedObject([{role:'user',text:'你看的是什么？'}],[line]).object,object);
   const draft=name=>'昨天我把'+name+'从头看了一遍。';
   const read=async wire=>{const v=JSON.parse(wire[1].content[0].text);return v.正文?'{"claims":[]}':'null';};
   assert.equal(await screeningProblem(draft(object),[line],read),null);
   assert.ok(await screeningProblem(draft(other),[line],read));
   const question={role:'user',when:'本轮',text:'你当时看的是什么？'};
   assert.equal(await screeningProblem('我这次看的是'+object+'。',[line,question],read),null);
   assert.equal(await screeningProblem('我记得当时看的是'+object+'。',[line,question],read),null);
   assert.ok(await screeningProblem('我那次看的是'+other+'。',[line,question],read));
   const {answersViewedObject}=await import('../companion-state/programme-evidence.mjs');
   const proof=datedWitness(text,when);
   for(const answer of ['我当时看的是'+object+'。','记得，看的是'+object+'，从头看了一遍。'])assert.equal(answersViewedObject(answer,proof),true);
   for(const answer of ['我看的是'+other+'。','我前天看的是'+object+'。','看的是'+object+'，上面没有它。','我看的是'+object+'，从头放到最后一格。'])assert.equal(answersViewedObject(answer,proof),false);
   const next=[{...line,when:'昨天发言',text:'昨天我在小房间亲眼看见你把'+object+'从头看了一遍。'},
    {...question,text:'咱们昨天说起的那一遍，你记得当时自己看的是哪样东西吗？'}];
   assert.ok(await screeningProblem('主人又提起昨天那一眼，我照实说看的是'+object+'。',next,read));
   assert.equal(await screeningProblem('我记得当时看的是'+object+'。',next,read),null);
  }
 }
});

test('只问观看对象的两轮没有新心境依据，额外的关怀或感受仍可判读',async()=>{
 const {onlyIdentifiesView}=await import('../companion-state/programme-evidence.mjs');
 const witness='昨天我在小房间亲眼看见你把海浪短片从头看了一遍。';
 const turn=(text,reply)=>[{role:'user',text},{role:'assistant',text:reply}];
 const reply='那次我看的是海浪短片。';
 const question='你当时看的是什么？';
 assert.equal(onlyIdentifiesView(turn(witness+question,reply),[]),true);
 assert.equal(onlyIdentifiesView(turn('咱们昨天说起的那一遍，你记得当时自己看的是哪样东西吗？',reply),[{role:'user',text:witness,when:'昨天发言'}]),true);
 assert.equal(onlyIdentifiesView(turn(witness+'我挺担心你。'+question,reply),[]),false);
 assert.equal(onlyIdentifiesView(turn(witness+'我陪着你，你当时看的是什么？',reply),[]),false);
 assert.equal(onlyIdentifiesView(turn(witness+question,reply+'我还惦记撤档那件事。'),[]),false);
});

test('节目单仍然缺席只证明这次排期，第二次撤档要有对应原话',async()=>{
 const {programmeProblem}=await import('../companion-state/programme-evidence.mjs');
 const old={role:'user',text:'节目单上原定的那场撤了。'};
 const current={role:'user',text:'新节目单上还是没有这部短片。'};
 const again={role:'user',text:'恢复排期后，今天又撤下来了。'};
 const claim='可撤了两次都没人说原因。';
 const evidence=(report,words)=>async(_prompt,input)=>typeof input==='string'?{kind:'已再次撤档'}:{report,words};
 assert.equal((await programmeProblem(claim,[old,current],evidence(null,null))).待核原句,claim);
 assert.ok(await programmeProblem(claim,[old,current],evidence(2,again.text)));
 assert.equal(await programmeProblem(claim,[old,again],evidence(2,again.text)),null);
 assert.equal(await programmeProblem('我怕以后又被撤。',[old,current],async()=>({kind:'没有断言'})),null);
});
