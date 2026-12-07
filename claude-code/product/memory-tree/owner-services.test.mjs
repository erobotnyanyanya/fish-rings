import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {modelBilling} from './model-billing.mjs';
import {createHash} from 'node:crypto';
import {projectRelations,relationshipCases} from '../companion-state/relationship-cases.mjs';
import {checkRelationshipReply} from '../companion-state/relationship-reply.mjs';
import {asksAboutSelf,reflectionBasis,reflectionCitations,visibleReflectionDialogue} from '../companion-state/self-reflection.mjs';
import {clipActionQueue} from './clip-action.mjs';
import {checkedAction,actionWindow} from './local-perception.mjs';
import {accountReading,readRequestAllowed} from './account-reading.mjs';
import {qqDelivery} from '../../../integrations/dsh/onebot-delivery.mjs';
import {ownerPlanHistory} from '../../../dist/plugin/integrations/dsh/owner-plan-history.js';
import {createConversationChanges} from './conversation-change.mjs';
import {ownerPlanLine,planCues,planIntent,freshPlan,unmarkedPlan,unresolvedDays,recallGap,recallGapText} from '../../../dist/plugin/claude-code/product/memory-tree/plan-language.js';

test('旧约定可以经多轮本人补充找到，另起话题即断开',async()=>{
 const db=new Database(':memory:');
 db.exec('CREATE TABLE bindings(id,workspace,enabled); CREATE TABLE archived_bindings(id); CREATE TABLE stopped_chat_sessions(id); CREATE TABLE ordinary_completed_turns(id,session_id,data); CREATE TABLE receipts(id,session_id,data,seq);');
 const history=ownerPlanHistory(db,ownerPlanLine);db.prepare('INSERT INTO bindings VALUES(?,?,1)').run('self','own');
 const write=(id,previous,line)=>db.prepare('INSERT INTO ordinary_completed_turns VALUES(?,?,?)').run(id,'self',JSON.stringify({workspace:'own',status:'accepted',request:{previousPrivateTurnKey:previous,input:{assistantKind:'recorder_ack',dialogue:[{text:line}]}}}));
 write('a',null,'我们计划周日到公园观鸟');write('b','a','没错。');write('c','b','我之前说的那次，大家都到了。');write('d','c','那次暴雨没去成');
 write('e','d','我们计划周三学陶艺');write('f','e','换个话题，说说旅行');write('g','f','那次暴雨把衣服淋湿了');
 assert.deepEqual((await history.find(['self'],['下雨'])).map(x=>[x.id,x.trail,x.contextKey]),[['a',['b','c'],'d']]);
 assert.equal((await history.find(['self'],planCues('上回数候鸟的那个，还记得吗？')))[0].id,'a');
 db.prepare('INSERT INTO bindings VALUES(?,?,1)').run('group','onebot:group:8');
 db.prepare('INSERT INTO ordinary_completed_turns VALUES(?,?,?)').run('grp','group',JSON.stringify({workspace:'onebot:group:8',status:'accepted',request:{input:{assistantKind:'recorder_ack',dialogue:[{text:'我们计划周日到公园观鸟'}]}}}));
 assert.equal((await history.find(['self','group'],planCues('上回数候鸟的那个，还记得吗？'))).some(row=>row.id==='grp'),false);
 const missed=await history.find(['self'],['星空']);
 assert.equal(missed.length,0);assert.equal(missed.sawPlan,true);assert.equal(missed.disconnected,false);
 assert.equal(recallGap({cues:1,matched:0,sawPlan:missed.sawPlan,disconnected:false,dropped:false,published:false}),'no_shared_words');
 assert.match(recallGapText('no_shared_words'),/没有共同用词/);
 write('h','g','换个话题，星空的音乐很好听。');
 const broken=await history.find(['self'],['星空']);
 assert.equal(broken.length,0);assert.equal(broken.disconnected,true);
 assert.equal(recallGap({cues:1,matched:0,sawPlan:broken.sawPlan,disconnected:true,dropped:false,published:false}),'disconnected');
 assert.match(recallGapText('disconnected'),/换了话题/);
 assert.equal(recallGap({cues:0,matched:0,sawPlan:true,disconnected:false,dropped:false,published:false}),'no_cue');
 assert.equal((await history.find([],['下雨'])).sawPlan,false);
 write('j','h','我们计划周五去郊外看星星。');
 write('k','j','我说的那次，云太厚所以改到夜里。');
 const retold=await history.find(['self'],['云太厚']);
 assert.equal(retold[0].id,'j');assert.equal(retold[0].contextKey,'k');
 write('m','k','他说云太厚，所以不去了。');
 const reported=await history.find(['self'],['云太厚']);
 assert.equal(reported[0].contextKey,'k');
 assert.equal(planIntent('另起一个计划，改到周日'),null);
 assert.equal(freshPlan('另起一个计划，周日去打球。'),true);
 assert.equal(planIntent('另起一个计划，周日去打球。'),null);
 assert.equal(freshPlan('还是上次那件事，改到周三下午。'),false);
 assert.equal(planIntent('还是上次那件事，改到周三下午。'),'reschedule');
 assert.equal(freshPlan('如果另起一个计划呢？'),false);
 assert.equal(freshPlan('他说另起一个计划。'),false);
 const prior=['我们约好周六去东堤拍照。'];
 assert.match(unmarkedPlan('我们约好周日去东堤拍照。',prior),/没有写明是另起一件/);
 assert.equal(unmarkedPlan('另起一个计划，周日去东堤拍照。',prior),null);
 assert.equal(unmarkedPlan('还是上次那件事，改到周日下午。',prior),null);
 assert.equal(unmarkedPlan('我们约好周日去西堤打球。',prior),null);
 assert.equal(unmarkedPlan('我们约好周日去东堤拍照。',[]),null);
 assert.equal(unmarkedPlan('他说我们约好周日去东堤拍照。',prior),null);
 assert.ok(planCues('上次去海边的那个，还记得吗？').includes('看海'));
 assert.match(unmarkedPlan('我们约好周日去海边。',['我们约好周六去看海。']),/没有写明是另起一件/);
 assert.equal(unmarkedPlan('我们约好周日去西堤打球。',['我们约好周六去看海。']),null);
 assert.ok(planCues('我们约好周日带相机。').includes('拍照'));
 assert.match(unmarkedPlan('我们约好周日带相机。',prior),/没有写明是另起一件/);
 assert.match(unmarkedPlan('我们约好周日去看照片。',['我们约好周六去摄影。']),/没有写明是另起一件/);
 assert.match(unmarkedPlan('我们约好周日休息。',['我们约好周六睡觉。']),/没有写明是另起一件/);
 assert.equal(unmarkedPlan('我们约好周日去西堤打球。',['我们约好周六睡觉。']),null);
 assert.deepEqual(unresolvedDays('我们约好周六去码头，周日也去。'),['周六','周日']);
 assert.deepEqual(unresolvedDays('我们约好本周六去码头，下周六也去。'),['本周六','下周六']);
 assert.deepEqual(unresolvedDays('我们约好这周六去码头，本周六也去。'),[]);
 assert.deepEqual(unresolvedDays('我们约好这周日去码头，周日也去。'),[]);
 assert.deepEqual(unresolvedDays('我们约好上上周六去码头，下周六也去。'),['上上周六','下周六']);
 assert.deepEqual(unresolvedDays('我们约好周六去码头，后来改到周日。'),[]);
 assert.deepEqual(unresolvedDays('周六出发，周日回来。'),[]);
 db.close();
 const published=new Database(':memory:');
 published.exec('CREATE TABLE companion_evaluations(id TEXT, data TEXT)');
 const changes=createConversationChanges({
  async run(fn){return fn();},
  latest(){return {snapshot_id:'s'};},
  manifest(){return {nodes:[{path:'plans/dock.md',text:'我们约好周六去东堤拍照。',title:'拍照'}]};},
 },published,async()=>({audience:{kind:'private',key:'local-owner'},hash:'h'}));
 assert.match((await changes.overlap({channel:'c',line:'我们约好周日去东堤拍照。'})).说明,/没有写明是另起一件/);
 assert.equal(await changes.overlap({channel:'c',line:'另起一个计划，周日去东堤拍照。'}),null);
 published.close();
});
test('直接记住口语里的约定，同人同事的修复需要后来确实有人说过',()=>{
 const event=(id,quote,participant='甲')=>({id,quote,participant});
 const events=[event('a','交换书签，咱俩说好先各挑一张。'),event('b','书签打孔这件事，我有点介意。'),
  event('c','阿远说，已经说清楚了。'),event('d','书签打孔，如果我接受道歉就好了。'),
  event('e','书签打孔，已经说清楚了。','乙')];
 const before=projectRelations(events);
 assert.deepEqual(before.statements.map(s=>[s.topic,s.quote]),[['交换书签',events[0].quote]]);
 assert.deepEqual(before.items.map(c=>[c.topic,c.phase]),[['书签打孔','open']]);
 const after=projectRelations([...events,event('f','书签打孔，已经说清楚了。这次孔留在了空白处。')]);
 assert.deepEqual(after.items[0].steps.map(s=>s.id),['b','f']);
 assert.equal(after.items[0].phase,'resolved');
});
test('两个成员和两件误会互不覆盖，模糊的重谈先留待核对',()=>{
 const rows=['关于排练这件事，我有点介意','关于照片这件事，我们有误会','我想接着谈','关于排练这件事，先放一放','关于照片这件事，我觉得被误解','关于照片这件事，现在可以聊','关于照片这件事，误会解开了'].map((quote,i)=>({id:String(i),quote,participant:i===4?'乙':'甲'}));
 const r=projectRelations(rows);assert.deepEqual(r.items.map(x=>[x.participant,x.phase]),[['甲','paused'],['甲','resolved'],['乙','open']]);assert.equal(r.unassigned.length,1);assert.equal(r.items[0].steps[1].quote,rows[3].quote);
});
test('连拍只带同群同组的可核原话，旁人指认、旧授权和撤回的来源不补位',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE companion_evaluations(id TEXT PRIMARY KEY,data TEXT)');
 const originals=new Map(),sources={original:async id=>originals.get(id)};
 const channel='group-room',bound={hash:'group-binding',audience:{kind:'group'}},agency={binding:async()=>bound};
 const capture=(qq,quote,room=channel)=>{
  const turnKey='turn-'+originals.size,participant='qq:9:group:7:user:'+qq;
  const dialogue=[{role:'user',text:'<user_message qq="'+qq+'" nickname="成员'+qq+'">\n'+quote+'\n</user_message>'}];
  const id=createHash('sha256').update(JSON.stringify({channel:room,turnKey})).digest('hex');
  const sourceId='source-'+turnKey,assistantKind='recorder_ack';
  const data={id,channel:room,turnKey,bindingHash:bound.hash,sourceId,status:'no_change',input:{rehearsal:'none',participant,dialogue,assistantKind}};
  db.prepare('INSERT INTO companion_evaluations VALUES(?,?)').run(id,JSON.stringify(data));
  originals.set(sourceId,{text:JSON.stringify({format:'dsh-observed-turn-v1',participant,dialogue,assistantKind,channel:room,turnKey})});return sourceId;
 };
 const lookup=(query='海港连拍里的合照能发吗？')=>relationshipCases(db,agency,sources,channel,undefined,query);
 const first='这两张合照，第一张有人举伞，第二张有人收伞。',wish='那张我不太想发',which='我说的是收伞的那张。';
 capture(1,'我同意这张合照被公开。');capture(2,'关于合照这件事，我同意公开。');
 capture(2,first);capture(1,wish);
 capture(2,'我说的是举伞的那张。');capture(1,'我说的是举伞的那张。','different-room');
 assert.deepEqual((await lookup()).photos.map(e=>e.quote),[first,wish]);
 const pointed=capture(1,which);
 let result=await lookup();assert.deepEqual(result.photos.map(e=>e.quote),[first,wish,which]);assert.deepEqual(result.statements,[]);
 assert.deepEqual((await lookup('日记写了什么？')).photos,[]);
 assert.deepEqual((await lookup('换一组连拍，第一张看向左边，第二张看向右边。')).photos,[]);
 bound.audience.kind='private';assert.deepEqual((await lookup()).photos,[]);bound.audience.kind='group';
 originals.get(pointed).corrected=true;result=await lookup('举伞那张合照能公开吗？');
 assert.deepEqual(result.photos,[]);assert.deepEqual(result.statements,[]);originals.get(pointed).corrected=false;
 capture(2,'换个话题聊晚饭。');assert.deepEqual((await lookup()).photos,[]);
 capture(2,first);assert.deepEqual((await lookup()).photos.map(e=>e.quote),[first]);
});
test('回看自己时，身份、本人实答、他人转述和猜测各有出处',async()=>{
 assert.ok(asksAboutSelf('你以前怎么想？'));assert.ok(!asksAboutSelf('我以前怎么想？'));assert.ok(!asksAboutSelf('今天拍什么？'));
 const note=(id,role,source,text)=>({id,role,source,content:[{type:'text',text}]});
 const past=visibleReflectionDialogue([
  note('1','user',{kind:'user'},'我更喜欢合照。'),
  note('2','assistant',{kind:'model',provider:'fish-rings-local-recorder',model:'inspect-only'},'记录器回执'),
  note('3','user',{kind:'recall'},'从另一段聊天带来的材料'),
  note('4','assistant',{kind:'model',provider:'isolated-test',model:'test'},'我自己这次留码头。')
 ]);
 const frame={reflection:{origin:{sourceId:'init',text:'我喜欢看照片。'}},memories:[{reading:'partner-guess',sourceIds:['old'],text:'也许是因为灯影。'}],reflectionDialogue:past};
 const basis=reflectionBasis(frame,past);
 assert.deepEqual(basis.map(b=>b.sourceId??b.sourceIds[0]),['init','old','1','4']);
 const refs=await reflectionCitations(frame,'只是猜测。',async()=>'[2,4]',[{content:basis.map(b=>({type:'text',text:b.text}))}]);
 assert.deepEqual(refs.map(r=>r.kind),['当时留下的猜测','小鲸鱼亲口说过的话']);
 assert.equal(refs[1].sourceId,'4');
 const visible=[{content:[{type:'text',text:basis[3].text}]}];
 const one=await reflectionCitations(frame,'我留码头。',async()=> '[1]',visible);
 assert.deepEqual(one.map(r=>r.sourceId),['4']);
 assert.deepEqual(await reflectionCitations(frame,'我留码头。',async()=>'[1,8]',visible),[]);
});
test('只改草稿里确有其文的归属错误，两次重写仍核不过就收住',async()=>{
 const draft='你们昨天和好了。',fixed='我记得你说愿意继续谈。';
 const review=JSON.stringify({issues:[{claim:draft,reason:'还只有重谈意愿'}]});
 const call=results=>async()=>({text:results.shift()});
 const corrected=await checkRelationshipReply([],{text:draft},call([review,fixed,'{"issues":[]}']));
 assert.equal(corrected.text,fixed);assert.equal(corrected.relationshipEdits[0].draft,draft);
 const again='你从没说过哪张。',queries=[];
 const outputs=[review,again,JSON.stringify({issues:[{claim:again,reason:'未听到不等于从没说过'}]}),fixed,'{"issues":[]}'];
 const revised=await checkRelationshipReply([],{text:draft},async(kind,wire)=>{
  if(kind==='low')queries.push(wire.at(-1).content[0].text);
  return {text:outputs.shift()};
 });
 assert.equal(revised.text,fixed);
 assert.ok(queries[1].includes(again)&&queries[1].includes('未听到不等于从没说过')&&queries[1].includes('还只有重谈意愿'));
 const invented={text:'你原话是「我肯定已经和好了」。'};
 const quoted=await checkRelationshipReply([],invented,call(['{"issues":[]}',fixed,'{"issues":[]}']));
 assert.equal(quoted.text,fixed);assert.ok(quoted.relationshipEdits.length);
 for(const outputs of [['invalid json'],[review,draft,review,draft,review],[review,fixed,review]]){
  const result=await checkRelationshipReply([],{text:draft},call(outputs));
  assert.ok(result.withheld);assert.equal(result.text,'');
 }
});
test('追问旧说和查证人时，原本就答清的不必重写，漏答是否看过时才补',async()=>{
 const evidence=[
  {sourceId:'r',kind:'selection-report',speaker:'current',quote:'那晚我们最后选的是夜场'},
  {sourceId:'a',kind:'selection-reply',speaker:'companion',quote:'后来你告诉我选了夜场。'},
  {kind:'selection-correction',speaker:'current',quote:'我翻了票根，那晚最后选的是午场，我把夜场记错了。',correctsSourceId:'r',afterReplySourceId:'a'}
 ];
 const chat=[{role:'user',content:[{type:'text',text:'那你上次怎么说是夜场？票根你也看过吗？'}]}];
 const earlier='你当时跟我说选了夜场，我就那么答的。',later='后来你翻了票根，说其实是午场。',access='票根我没看过。';
 const review=span=>JSON.stringify({earlier,later,access:span,issues:[]});
 for(const [draft,outputs] of [[earlier+later+access,[review(access)]],[earlier+later,[review(null),earlier+later+access,review(access)]]]){
  const result=await checkRelationshipReply(chat,{text:draft},async()=>({text:outputs.shift()}),false,false,undefined,evidence);
  assert.equal(result.text,earlier+later+access);assert.equal(outputs.length,0);
 }
 const wrongQuote='你先告诉我“那晚最后选的是夜场”，我就这么记了。';
 const outputs=[JSON.stringify({earlier:wrongQuote,later,access,issues:[]}),earlier+later+access,review(access)];
 const revised=await checkRelationshipReply(chat,{text:wrongQuote+later+access},async()=>({text:outputs.shift()}),false,false,undefined,evidence);
 assert.equal(revised.text,earlier+later+access);assert.equal(outputs.length,0);
 const invalid=await checkRelationshipReply(chat,{text:earlier+later},async()=>({text:review(access)}),false,false,undefined,evidence);
 assert.equal(invalid.withheld,true);
});

test('转述、否定和设想不能替本人和好，另一件事的边界单独保留',()=>{
 const quotes=['关于玩笑这件事，我有点介意。','关于玩笑这件事，先别提这个了。','关于玩笑这件事，我没有说我接受道歉。',
  '小汐说她已经和好。','如果我接受道歉，会怎样？','关于玩笑这件事，我接受道歉才怪。','他说，我不愿意这张合照被公开。',
  '我是举风筝的人。我不愿意这张合照被公开。','关于取景这件事，我们约好先看倒影。','关于取景这件事，我习惯先找栏杆。'];
 const rows=quotes.map((quote,i)=>({id:String(i),participant:i===9?'乙':'甲',quote}));
 const before=projectRelations(rows);
 assert.deepEqual(before.items.map(c=>[c.phase,c.steps.map(s=>s.id)]),[['paused',['0','1']]]);
 assert.deepEqual(before.statements.map(s=>[s.kind,s.participant,s.id]),[['boundary','甲','7'],['practice','甲','8'],['practice','乙','9']]);
 rows.push({id:'10',participant:'甲',quote:'关于玩笑这件事，我愿意继续谈。'});
 assert.equal(projectRelations(rows).items[0].phase,'invited');
 rows.push({id:'11',participant:'甲',quote:'关于玩笑这件事，我接受道歉。我们当面说开了。'});
 assert.equal(projectRelations(rows).items[0].phase,'resolved');
 assert.deepEqual(projectRelations(rows).statements,before.statements);
});
test('限额先预留。未知结果保留额度，次日补账回到原日，不重复扣款',async()=>{
 const db=new Database(':memory:');let now=Date.UTC(2026,0,1,12);const ledger=modelBilling(db,()=>now);
 const rate={provider:'p',model:'m',currency:'CNY',input:1000000,output:1000000,maxInput:200,cap:210,confirm:true};
 ledger.configure(rate);const req={attemptId:'1',provider:'p',model:'m',maxTokens:10};
 let calls=0;const failed=()=>{calls++;throw Error('lost');};await assert.rejects(ledger.dispatch(req,failed),/lost/);
 await assert.rejects(ledger.dispatch({...req,attemptId:'2'},failed),/billing_limit/);assert.equal(calls,1);
 await assert.rejects(ledger.dispatch(req,failed),/billing_attempt_pending/);
 const usd={...rate,provider:'q',currency:'USD'};ledger.configure(usd);await ledger.dispatch({...req,attemptId:'q1',provider:'q'},()=>({usage:{inputTokens:16,outputTokens:4}}));
 now+=86400000;const bill={id:'1',provider:'p',currency:'CNY',amount:35,revision:1,confirm:true};ledger.reconcile(bill);ledger.reconcile(bill);
 assert.throws(()=>ledger.reconcile({...bill,amount:36}),/conflict/);assert.equal(ledger.reconcile({...bill,amount:38,revision:2}).actual,38);
 ledger.observe('1',{usage:{inputTokens:15}});ledger.observe('1',{usage:{outputTokens:4,charge:{currency:'CNY',amountMicros:19}}});
 assert.equal(ledger.state().calls.find(c=>c.id==='1').actual,38);assert.equal(ledger.state().calls.find(c=>c.id==='1').estimated,19);
 assert.equal(ledger.state().limits[0].committed,0);assert.equal(ledger.state().calls.find(c=>c.id==='q1').estimated,20);
 const late=ledger.state().lines.find(s=>s.startsWith('2026-01-01 · p / m'));
 assert.match(late,/预留 0\.00021 · 估价 0\.000019 · 实付 0\.000038 CNY/);
 assert.ok(ledger.state().lines.some(s=>s.includes('USD')));
 await assert.rejects(ledger.dispatch({...req,attemptId:'3',provider:'unknown'},failed),/rate_missing/);db.close();
});
test('核销认供应商的明确金额，普通回执与迟到回执只结同一笔',async()=>{
 const db=new Database(':memory:'),ledger=modelBilling(db);
 const req={attemptId:'native-1',provider:'fixture',model:'model',maxTokens:20};
 await ledger.dispatch(req,async()=>({dispatched:true,usage:{inputTokens:7}}));
 ledger.observe('native-1',{usage:{outputTokens:9,charge:{currency:'USD',amountMicros:42}}});
 ledger.observe('native-1',{usage:{charge:{currency:'USD',amountMicros:42}}});
 const [r]=ledger.state().calls;assert.deepEqual([r.currency,r.actual,r.revision,r.input_tokens,r.output_tokens],['USD',42,1,7,9]);db.close();
});
test('画面动作须对应多帧可见细节，字幕与移动方向不能单独定类',()=>{
 const times=[1,2,3];const item=(frame,cue)=>({frame,cue,detail:['画面左侧的人站在斑马线边','鞋底离地，人向前跨步','车轮与人的位置一同改变'][frame]});
 const rgb=Buffer.alloc(32*18*3,40).toString('base64');assert.equal(actionWindow(times.map(time=>({time,rgb})),times),false);
 assert.equal(checkedAction({action:'walking',continuous:true,evidence:[{frame:0,cue:'person',detail:'每帧可见依据'},{frame:1,cue:'alternating_steps',detail:'每帧可见依据'}]},times),null);
 for(const [action,cues] of Object.entries({walking:['person','alternating_steps'],pushing:['person','hand_on_cart','walking_beside'],riding:['person','astride','wheel_motion']})){
  const sample={action,continuous:true,evidence:cues.map((c,i)=>item(i,c))};
  assert.equal(checkedAction(sample,times).action,action);assert.equal(checkedAction({...sample,continuous:false},times),null);
  assert.equal(checkedAction({...sample,evidence:[item(0,'subtitle'),item(2,'motion')]},times),null);
 }
});
test('动作标签和画面依据相冲突时留待核对，路旁停车不妨碍判断行走',()=>{
 const frames=[0,0.5,1.25];
 const walking={action:'walking',continuous:true,evidence:[
  {frame:0,cue:'person',detail:'画面左侧的行人走下路沿'},
  {frame:1,cue:'alternating_steps',detail:'右脚离地，另一只脚落在石砖上'}]};
 const extra=(cue,detail)=>({...walking,evidence:[...walking.evidence,{frame:2,cue,detail}]});
 assert.equal(checkedAction(walking,frames)?.action,'walking');
 assert.equal(checkedAction(extra('person','手推车且人步行在车旁'),frames),null);
 assert.equal(checkedAction(extra('hand_on_cart','双手握住车把'),frames),null);
 assert.equal(checkedAction(extra('person','男子跨坐在自行车上'),frames),null);
 assert.equal(checkedAction(extra('person','后方停着一辆自行车'),frames)?.action,'walking');
});
test('本地视频界面只提交连续三帧，能回查本机判断并保留未知',async()=>{
 const old=process.env.FISH_RINGS_ACTION_MODEL;process.env.FISH_RINGS_ACTION_MODEL='fixture';
 let release;const wait=new Promise(resolve=>{release=resolve;});
 const queue=clipActionQueue(async(_model,images,times)=>{
  assert.equal(Buffer.from(images[0],'base64').readUInt32BE(0),0x89504e47);assert.deepEqual(times,[1,1.5,2]);await wait;return null;
 },async()=>{});
 try{
  const frames=[1,1.5,2].map((time,i)=>{const pixels=Buffer.alloc(192*128*3);for(let y=0;y<128;y++)for(let x=0;x<192;x++){const v=(x+y)%180+(x>45&&x<90?15*i:0);pixels.fill(v,(y*192+x)*3,(y*192+x+1)*3);}return {time,rgb:pixels.toString('base64')};});
  assert.throws(()=>queue.start(frames.slice(1)),/clip_frames_invalid/);
  const job=queue.start(frames);assert.equal(job.status,'waiting');assert.throws(()=>queue.start(frames),/busy/);release();
  await new Promise(r=>setImmediate(r));assert.equal(queue.get(job.id).status,'insufficient');
  assert.equal(queue.start(frames.map(f=>({...f,rgb:frames[0].rgb}))).status,'insufficient');
  assert.throws(()=>queue.get(job.id),/expired/);
 }finally{release();await queue.close();if(old===undefined)delete process.env.FISH_RINGS_ACTION_MODEL;else process.env.FISH_RINGS_ACTION_MODEL=old;}
});
test('专用登录逐站逐人授权，过滤站外原话、付款、发帖和已撤回的阅读',async()=>{
 assert.equal(readRequestAllowed('goofish','POST','https://www.goofish.com/item?id=5','document'),false);
 assert.equal(readRequestAllowed('taobao','GET','https://item.taobao.com/order','document'),false);
 assert.equal(readRequestAllowed('weibo','POST','https://weibo.com/','document'),false);
 assert.equal(readRequestAllowed('weibo','GET','https://weibo.com/ajax/statuses/update','document'),false);
 assert.equal(readRequestAllowed('weibo','GET','https://evil.example/','document'),false);
 assert.equal(readRequestAllowed('weibo','GET','https://weibo.com/','document'),true);
 const pages=[{quote:'摄影 镜头样片',url:'https://www.goofish.com/item?id=5&tracking=secret'},{quote:'摄影',url:'https://bad.example.com/test'}];
 const loc={first(){return this;},async waitFor(){},async evaluateAll(){return pages;}};
 const page={async goto(){},url:()=>'https://www.goofish.com/search?q=test',locator:()=>loc};
 const ctx={storageState:async()=>({cookies:[],origins:[]}),pages:()=>[page],cookies:async()=>[{name:'cookie2',value:'synthetic'}],async close(){},async route(){},async routeWebSocket(){}};
 const reader=accountReading('unused',async()=>ctx),request={site:'goofish',owner:'user1',interest:'摄影',confirm:true};
 await assert.rejects(reader.action({...request,op:'read'}),/permission/);
 await reader.action({...request,op:'login'});await reader.action({...request,op:'allow'});
 assert.deepEqual((await reader.action({...request,op:'read'})).items,[{quote:pages[0].quote,url:'https://www.goofish.com/item?id=5'}]);
 await assert.rejects(reader.action({...request,owner:'user2',op:'read'}),/permission/);
 await reader.action({...request,op:'stop'});await assert.rejects(reader.action({...request,op:'read'}),/permission/);await reader.close();
});
test('QQ 核验账号成员，明确转交一条原话，失回执和重连都不重复投递',async t=>{
 const prev=process.env.FISH_RINGS_ONEBOT_TOKEN;process.env.FISH_RINGS_ONEBOT_TOKEN='offline-fixture';
 t.after(()=>{if(prev===undefined)delete process.env.FISH_RINGS_ONEBOT_TOKEN;else process.env.FISH_RINGS_ONEBOT_TOKEN=prev;});
 const db=new Database(':memory:');let sent=0,priv=0,bot=111;
 const msg={post_type:'message',self_id:111,message_type:'group',group_id:8,user_id:23,sender:{user_id:23},message_id:99,message:[{type:'text',data:{text:'合成群消息'}}]};
 const c={async start(){c.onStatus(true);},async stop(){c.onStatus(false);},async call(action){
  if(action==='get_login_info')return {user_id:bot};if(action==='get_msg')return msg;
  if(action==='get_group_member_info')return {user_id:23};if(action==='send_private_msg'){priv++;return {message_id:100};}
  if(action==='send_group_msg'){sent++;throw Error('lost ack');}throw Error('unexpected');
 }};
 const q=qqDelivery(db,{connect:async()=>c}),cfg={op:'start',confirm:true,bot:111,owner:44,rooms:['group:8','private:44'],members:[23,44],port:12345};
 await q.action(cfg);c.onMessage({...msg,group_id:7});c.onMessage({...msg,user_id:500});c.onMessage(msg);c.onMessage(msg);
 const items=(await q.action({op:'state'})).items;assert.equal(items.length,1);const id=items[0].id;
 assert.equal((await q.action({op:'inspect',id})).text,'合成群消息');
 const reply={op:'reply',id,text:'合成回复',confirm:true};assert.equal((await q.action(reply)).status,'unknown');
 c.onStatus(false);await assert.rejects(q.action(reply),/disconnected/);c.onStatus(true);await Promise.resolve();assert.equal((await q.action(reply)).status,'unknown');assert.equal(sent,1);
 await assert.rejects(q.action({op:'share-owner',id}),/confirmation/);await q.action({op:'share-owner',id,confirm:true});assert.equal(priv,1);
 bot=900;c.onStatus(false);c.onStatus(true);await Promise.resolve();assert.equal((await q.action({op:'state'})).connected,false);
 await q.close();db.close();
});
