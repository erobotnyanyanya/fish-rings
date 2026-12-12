import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import Database from 'better-sqlite3';
import {createCompanionState} from '../companion-state/index.mjs';
import {createPostTurn} from '../companion-state/post-turn.mjs';
import {relationshipCases,hasPersonalObservation} from '../companion-state/relationship-cases.mjs';
import {readDiary,turnDiary,activityDiary} from '../../../dist/plugin/claude-code/product/companion-state/diary.js';
import {parseEvaluation,evaluationRequest,turnCause} from '../companion-state/post-turn-model.mjs';

function fixture(t,evaluate,options={}){
 const db=new Database(':memory:'),records=new Map(),operations=new Map();let now=Date.UTC(2026,10,17,6),sourceWrites=0;
 const sources={head:async()=> 'head',original:async id=>{const x=records.get(id);if(!x||x.denied)throw Error('source_unavailable');return x;},appendOriginal:async(text,key)=>{if(operations.has(key))return operations.get(key);const eventId='source-'+(++sourceWrites),result={eventId};records.set(eventId,{eventId,text,corrected:false});operations.set(key,result);return result;}};
 const agency=createCompanionState({db,sources,clock:()=>now});let flow=createPostTurn({db,sources,agency,evaluate,clock:()=>now,...options});
 t.after(async()=>{await flow.close();await agency.close();db.close();});
 return {db,sources,records,agency,get flow(){return flow;},advance:n=>now+=n,async reopen(fn){await flow.close();flow=createPostTurn({db,sources,agency,evaluate:fn,clock:()=>now});},async input(channel='A',turnKey='turn-1',rehearsal='spark',kind='synthetic_reply'){return {channel,turnKey,bindingHash:(await agency.binding(channel)).hash,input:{dialogue:[{role:'user',text:'今天的摄影计划失败了，想换一种办法。'},{role:'assistant',text:'【合成】我仍然很想了解光线。'}],assistantKind:kind,rehearsal,identity:'Synthetic companion identity'}};}};
}
const answer=(extra={})=>({summary:'本轮单独评估',uncertainties:[],affect:{subject:'companion',kind:'joy',strength:2,confidence:'medium',note:'合成判断：找到可以继续的方向，所以感到轻快。',coping:'savour',sourceRefs:['U0','A0']},initiative:null,interests:[],...extra});
const result=text=>({text:JSON.stringify(text),simulated:true,dispatched:false,usage:null,route:{provider:'local-fixture',model:'reviewed-result'}});
const turnInterest=(key='photography',signal='continue',confidence='medium')=>({key,title:'摄影方向',signal,confidence,note:'有来源的演练观察'});
const register=(a,c,extra={})=>a.registerChannel({channel:c,audience:{kind:'private',key:'owner'},identityKey:'same-identity',...extra});

test('上一轮还在评估时，可以保存下一轮的聊天原话，重试也只存一份',async t=>{
 let begin,release;
 const started=new Promise(resolve=>{begin=resolve;});
 const blocked=new Promise(resolve=>{release=resolve;});
 const x=fixture(t,async()=>{begin();await blocked;return result(answer({affect:null}));});
 const first=await x.flow.submit(await x.input('A','first','none','model_reply'));
 await started;
 try{
  const next=await x.flow.submit(await x.input('A','next','none','recorder_ack'));
  const [left,right]=await Promise.all([x.flow.ordinarySource(next.id),x.flow.ordinarySource(next.id)]);
  assert.ok(left);assert.equal(left,right);
  const pending=await x.flow.inspect(next.id);
  assert.equal(pending.status,'queued');assert.equal(pending.sourceId,left);
  assert.deepEqual(JSON.parse(x.records.get(left).text).dialogue,pending.input.dialogue);
  release();await x.flow.wait(first.id);
  assert.equal((await x.flow.wait(next.id)).sourceId,left);assert.equal(x.records.size,2);
 }finally{release();}
});

test('轮后评估沿用同一套关系判断，模型写下的应对词不覆盖',async t=>{
 const assessment={trigger:'outcome',subject:'self',concern:'摄影练习没完成',relevance:.9,congruence:-.7,certainty:.8,control:.8,novelty:.1};
 const x=fixture(t,async()=>result(answer({affect:{...answer().affect,kind:'joy',coping:'savour',assessment}})));
 const done=await x.flow.wait((await x.flow.submit(await x.input())).id);
 assert.equal(done.result.appraisal.kind,'friction');
 assert.equal(done.result.appraisal.judgment.coping,'work_on_it');
 assert.equal((await x.agency.context('A')).mood,'有些不快');
 const input={dialogue:[{ref:'U0',role:'user',text:'今天的摄影计划失败了。'},{ref:'A0',role:'assistant',text:'我想换一种办法。'}],assistantKind:'model_reply'};
 const silence={trigger:'silence',subject:'self',concern:'还没回话',relevance:.9,congruence:-.7,certainty:.8,control:.2,novelty:.1};
 assert.equal(parseEvaluation(JSON.stringify(answer({affect:{...answer().affect,assessment:silence}})),input).appraisal,null);
 assert.equal(parseEvaluation(JSON.stringify(answer({affect:{...answer().affect,assessment:{...assessment,subject:'user'}}})),input).appraisal,null);
 assert.equal(turnCause({dialogue:[{role:'user'}]}),'user');
 assert.equal(turnCause({dialogue:[{role:'assistant'},{role:'user'}]}),'companion');
 assert.equal(turnCause({dialogue:[{role:'user'}],toolBeforeHuman:true}),'tool');
});

test('工具或定时任务引起的一轮不写入心情',async t=>{
 const x=fixture(t,async()=>result(answer()));
 for(const causedBy of ['tool','schedule']){
  const turn=await x.input('A',causedBy,'spark');turn.input.causedBy=causedBy;
  const done=await x.flow.wait((await x.flow.submit(turn)).id);
  assert.equal(done.status,'no_change');
  assert.equal(done.result.appraisal,null);
 }
 assert.equal((await x.agency.context('A')).mood,'平静');
 assert.equal((await x.agency.state('A')).history.length,0);
});

test('evaluation rejects observed string strength and mismatched mixed feelings without coercion',()=>{
 const input={dialogue:[{ref:'U0',role:'user',text:'一起观察光线吧。'},{ref:'A0',role:'assistant',text:'我想试试，也感到轻快。'}],assistantKind:'model_reply',synthetic:true};
 const base=answer({affect:{...answer().affect,kind:'mixed',components:['curiosity','joy'],strength:2}});
 assert.equal(parseEvaluation(JSON.stringify(base),input).appraisal.kind,'mixed');
 assert.throws(()=>parseEvaluation(JSON.stringify({...base,affect:{...base.affect,strength:'2'}}),input),/evaluation_output_invalid/);
 assert.throws(()=>parseEvaluation(JSON.stringify({...base,affect:{...base.affect,kind:'curiosity'}}),input),/evaluation_output_invalid/);
 const prompt=evaluationRequest(input,{mood:'平静',emotion:'平静'}).messages[0].content;
 assert.match(prompt,/JSON 整数/);assert.match(prompt,/"strength":2/);assert.doesNotMatch(prompt,/"strength":"1\|2\|3"/);
});

test('聊天里自己说过的兴趣可以影响回复，正式活动仍按原安排',async t=>{
 const x=fixture(t,async()=>result(answer({interests:[{...turnInterest('tide','spark'),subject:'companion',sourceRefs:['A0']}]})));
 await register(x.agency,'A');
 const turn=await x.input('A','real-words','none','model_reply');
 turn.input.dialogue[1].text='我喜欢潮线书签，还想看看线条。';
 const job=await x.flow.submit(turn),end=await x.flow.wait(job.id);
 assert.equal(end.status,'completed',end.error);
 const view=await x.agency.context('A');
 assert.equal(view.interests[0].当时自己的原话,turn.input.dialogue[1].text);
 assert.equal((await x.agency.interestInspect({channel:'A',key:'tide'})).item.choice.status,'candidate');
 assert.equal((await x.agency.activityPage({channel:'A'})).items.length,0);
 await x.agency.interestChoice({channel:'A',key:'tide',action:'pause',expectedRevision:0});
 assert.equal((await x.agency.context('A')).interests.length,0);
});

test('分歧原话归档即能查到，评估还在排队；已停用或换人都取不到',async t=>{
 let entered,release;
 const started=new Promise(r=>{entered=r;}),held=new Promise(r=>{release=r;});
 const x=fixture(t,async()=>{entered();await held;return result(answer());});
 await register(x.agency,'A');
 await x.flow.submit(await x.input('A','first'));
 try{
  await started;
  const turn=await x.input('A','second','none','recorder_ack');
  const who='qq:91:private:12:user:12',line='关于交换书签，我有点介意。';
  turn.input.participant=who;
  turn.input.dialogue[0].text='<user_message qq="12">\n'+line+'\n</user_message>';
  assert.ok(hasPersonalObservation(turn.input));
  const job=await x.flow.submit(turn),source=await x.flow.ordinarySource(job.id,{fromChat:true});
  assert.equal((await x.flow.inspect(job.id)).attempts.length,0);
  const lookup=p=>relationshipCases(x.db,x.agency,{original:async id=>x.records.get(id)},'A',p,'交换书签');
  assert.equal((await lookup(who)).items[0].steps[0].quote,line);
  assert.deepEqual((await lookup('qq:91:private:13:user:13')).items,[]);
  const interest=await x.input('A','curious','none','model_reply');
  interest.input.participant=who;
  interest.input.dialogue=[{role:'user',text:'<user_message qq="12">随便聊聊吧。</user_message>'},{role:'assistant',text:'我好奇星图上的星等是怎么画的。'}];
  assert.ok(hasPersonalObservation(interest.input));
  const curious=await x.flow.submit(interest);
  await x.flow.ordinarySource(curious.id,{fromChat:true});
  assert.equal((await x.flow.inspect(curious.id)).attempts.length,0);
  const recalled=await relationshipCases(x.db,x.agency,x.sources,'A',who,'你对星图有什么好奇的？');
  assert.equal(recalled.preferences[0].quote,interest.input.dialogue[1].text);
  x.records.get(source).corrected=true;
  assert.deepEqual((await lookup(who)).items,[]);
 }finally{release();}
});

test('还没评估也能记起小鲸鱼自己想试的事，单纯偏好或对方的愿望不能代答',async t=>{
 let entered,release;
 const started=new Promise(r=>{entered=r;}),held=new Promise(r=>{release=r;});
 const x=fixture(t,async()=>{entered();await held;return result(answer({affect:null}));});
 await register(x.agency,'A');
 await x.flow.submit(await x.input('A','busy'));
 try{
  await started;
  const ask='上次聊书签，你当时说想试什么？';
  const note=async(key,question,reply)=>{
   const turn=await x.input('A',key,'none','model_reply');
   turn.input.dialogue=[{role:'user',text:question},{role:'assistant',text:reply}];
   if(!hasPersonalObservation(turn.input))return false;
   const job=await x.flow.submit(turn);
   await x.flow.ordinarySource(job.id,{fromChat:true});
   assert.equal((await x.flow.inspect(job.id)).attempts.length,0);
   return true;
  };
  assert.equal(await note('other','你记得我下次想试什么吗？','你说你想画星星。'),false);
  assert.equal(await note('reported','你觉得阿远下次想试什么？','阿远提过想学织布。'),false);
  assert.ok(await note('liked','说到书签呀。','我喜欢潮线那张。'));
  const lookup=()=>relationshipCases(x.db,x.agency,x.sources,'A',undefined,ask);
  assert.equal((await lookup()).preferences,undefined);
  const words='下次我想试试用两种深浅的蓝画潮线。';
  assert.ok(await note('try','今天聊点书签吧。',words));
  assert.equal((await lookup()).preferences[0].quote,words);
  assert.equal((await x.agency.activityPage({channel:'A'})).items.length,0);
  assert.equal(await note('remembered',ask,words),false);
 }finally{release();}
});

test('post-turn evaluation receives the actual pair once and the evaluator chooses affect rather than keyword logic',async t=>{
 let calls=0,request;const x=fixture(t,async(a)=>{calls++;request=a.request;return result(answer());});
 const b=await x.input(),job=await x.flow.submit(b),done=await x.flow.wait(job.id);
 assert.equal(done.status,'completed');assert.equal(calls,1);assert.equal(request.messages.length,2);assert.deepEqual(JSON.parse(request.messages[1].content).dialogue.map(m=>m.role),['user','assistant']);
 assert.deepEqual(request.tools,[]);assert.equal((await x.agency.context('A')).mood,'轻快','negative words did not override the evaluator');
 assert.equal(done.result.appraisal.judgment.method,'post-turn-model-v1');assert.equal(x.records.size,1);assert.match([...x.records.values()][0].text,/今天的摄影计划失败/);
 const repeat=await x.flow.submit(b);assert.equal(repeat.id,job.id);assert.equal(calls,1);assert.equal((await x.agency.state('A')).history.length,1);
 await assert.rejects(x.flow.submit({...b,input:{...b.input,dialogue:[{role:'user',text:'changed'},{role:'assistant',text:'changed'}]}}),/evaluation_conflict/);
});

test('主人交代的原话可在另一轮评估尚未结束时落盘，重取仍是同一份',async t=>{
 let entered,release;
 const started=new Promise(resolve=>{entered=resolve;});
 const held=new Promise(resolve=>{release=resolve;});
 const x=fixture(t,async()=>{entered();await held;return result(answer());});
 const first=await x.flow.submit(await x.input('A','busy'));
 try{
  await started;
  const turn=await x.input('A','permission','none','recorder_ack');
  turn.input.dialogue[0].text='阿远私信问起，就把这句告诉他。';
  const second=await x.flow.submit(turn);
  const [a,b]=await Promise.all([x.flow.ordinarySource(second.id,{fromChat:true}),x.flow.ordinarySource(second.id,{fromChat:true})]);
  assert.equal(a,b);
  const original=JSON.parse(x.records.get(a).text);
  assert.equal(original.dialogue[0].text,turn.input.dialogue[0].text);
  assert.equal((await x.flow.inspect(second.id)).attempts.length,0);
  release();await x.flow.wait(first.id);assert.equal((await x.flow.wait(second.id)).sourceId,a);
  assert.equal(x.records.size,2);
 }finally{release();}
});
test('transport acknowledgements cannot become feelings, new interests or fabricated experience',async t=>{
 const x=fixture(t);const j=await x.flow.submit(await x.input('A','ack','none','recorder_ack')),done=await x.flow.wait(j.id);
 assert.equal(done.status,'no_change');assert.equal((await x.agency.state('A')).history.length,0);assert.equal(done.input.dialogue.length,2);
 assert.throws(()=>parseEvaluation(JSON.stringify(answer()),done.input),/ack_not_experience/);
 assert.throws(()=>parseEvaluation(JSON.stringify(answer({affect:{...answer().affect,sourceRefs:['A0']}})),done.input),/unknown_source/);
});

test('daily diary groups genuine turns by Shanghai midnight, random selects a readable day, restrictions apply after restart',async t=>{
 const x=fixture(t,async()=>result(answer({affect:null,diary:{reflection:'我有点好奇，还没有试过。',next:'下次想看看侧光。',sourceRefs:['U0']}})));
 const write=async(channel,key)=>{
  const b=await x.input(channel,key);const j=await x.flow.submit(b);const r=await x.flow.wait(j.id);assert.equal(r.status,'completed');return r;};
 const open=(channel,params={})=>readDiary(x.db,{channel,...params},async ref=>turnDiary(await x.flow.diaryTurn(ref.id)));
 const early=await write('A','early');x.advance(10*3600000);const late=await write('A','late');await write('B','other');
 const newest=await open('A');assert.equal(newest.day,'2026-11-18');assert.equal(newest.summary.next,'下次想看看侧光。');
 assert.equal(newest.summary.reviewOrigin,'本地演练中的想法');
 assert.match(newest.summary.text,/你说过：“今天的摄影计划失败了/);
 assert.deepEqual(newest.entries.find(e=>e.section==='reflection').evidence.map(e=>e.speaker),['你']);
 assert.equal((await open('A',{random:true,exclude:newest.day})).day,'2026-11-17');
 assert.equal((await open('A',{day:'2026-11-17'})).summary.conversations,1);
 await x.flow.close();await x.reopen(async()=>{throw Error('reading a diary must not call an evaluator');});
 x.records.get(early.sourceId).denied=true;assert.equal((await open('A',{day:'2026-11-17'})).total,0);
 assert.equal((await open('A',{random:true})).day,'2026-11-18');
 x.records.get(late.sourceId).denied=true;assert.equal((await open('A',{random:true})).day,null);
 assert.ok((await open('B')).total);await assert.rejects(open('B',{day:'2026-02-30'}),/diary_invalid/);
 const activity={plan:{title:'侧光',question:'换角度会怎样？'},priorFeedback:{note:'这次试侧面'},feedback:{note:'看出了区别',kind:'helpful'},sourceIds:[]};
 assert.equal(activityDiary('proposed',activity,[])[0].evidence[0].text,'这次试侧面');
 assert.equal(activityDiary('failed',activity,[])[0].section,'happened');
 assert.equal(activityDiary('completed',activity,[])[0].evidence[0].text,'换角度会怎样？');
 assert.equal(activityDiary('feedback',activity,[])[0].origin,'你的反馈');
});

test('a diary plan names its own supported interest; unlinked thoughts stay in the diary',()=>{
 const input={assistantKind:'synthetic_reply',dialogue:[{ref:'U0',role:'user'},{ref:'U1',role:'user'},{ref:'A0',role:'assistant'}]};
 const diary={reflection:'我还想继续。',next:'比较两种光。',interestKey:'photography',sourceRefs:['U0','A0']};
 const interest={...turnInterest(),subject:'companion',sourceRefs:['U0','A0']};
 const parse=(d,i)=>parseEvaluation(JSON.stringify(answer({affect:null,diary:d,interests:[i]})),input);
 assert.equal(parse(diary,interest).diary.interestKey,'photography');
 for(const [d,i] of [[{...diary,next:null},interest],[{...diary,interestKey:'other'},interest],[diary,{...interest,sourceRefs:['U1','A0']}],[diary,{...interest,signal:'cooling'}],[diary,{...interest,confidence:'low'}]])
  assert.throws(()=>parse(d,i),/evaluation_invalid_diary_interest/);
 assert.equal(parse({...diary,interestKey:null},interest).diary.interestKey,undefined);
});

test('diary to activity survives reopening, stays in its chat, and owner feedback changes only the next card',async t=>{
 const next='比较顺光和逆光。',note='下次只找一段关于侧光的原话。';
 const evaluate=async()=>result(answer({affect:null,interests:[{...turnInterest(),subject:'companion',sourceRefs:['U0']}],diary:{reflection:'我想试不同的光。',next,interestKey:'photography',sourceRefs:['U0']}}));
 const x=fixture(t,evaluate);
 for(const c of ['A','B'])await register(x.agency,c);
 const partner=await x.agency.createPartner({channel:'A',label:'合成伙伴',expectedRevision:0,confirm:true});
 await x.agency.bindPartner({channel:'B',partnerId:partner.id,expectedRevision:0,confirm:true});
 const j=await x.flow.submit(await x.input());
 assert.equal((await x.flow.wait(j.id)).status,'completed');
 const sourceId=(await x.flow.inspect(j.id)).sourceId;
 await x.reopen(async()=>result(answer({affect:null,interests:[{...turnInterest(),subject:'companion',sourceRefs:['U0']}]})));
 x.advance(86400000);
 // The next day brings a new observation, but no new diary proposal.
 const observed=await x.flow.submit(await x.input('A','more'));
 assert.equal((await x.flow.wait(observed.id)).status,'completed');
 await x.agency.interestChoice({channel:'A',key:'photography',action:'adopt',expectedRevision:0});
 const [card]=(await x.agency.activityPage({channel:'A'})).items;
 assert.equal(card.plan.question,next);
 assert.equal((await x.agency.activityPage({channel:'B'})).items.length,0);
 await assert.rejects(x.agency.activityInspect({id:card.id,channel:'B'}),/activity_missing/);
 const settings=(await x.agency.state('A')).settings;
 await x.agency.configure({...settings,expectedRevision:settings.revision,quietStart:0,quietEnd:0,dailyLimit:10});
 assert.equal((await x.flow.diaryTurn(j.id)).contentUnavailable,undefined);
 const strictView=(await x.agency.state('A')).settings;
 await x.agency.configure({...strictView,expectedRevision:strictView.revision,moodMode:'off'});
 assert.equal((await x.agency.activityInspect({id:card.id,channel:'A'})).contentUnavailable,true);
 const muted=(await x.agency.state('A')).settings;
 await x.agency.configure({...muted,expectedRevision:muted.revision,moodMode:strictView.moodMode});
 await x.agency.activityStart({id:card.id,channel:'A',operationId:'start',expectedRevision:0});
 await x.agency.activityWait(card.id);
 const done=await x.agency.activityInspect({id:card.id,channel:'A'});
 assert.equal(done.diary.sourceId,sourceId);assert.equal(done.job.result.question,next);assert.equal(done.job.result.modelDispatched,false);
 await x.agency.activityFeedback({id:card.id,channel:'A',expectedRevision:done.job.revision,operationId:'adjust',kind:'adjust',note});
 const [follow]=(await x.agency.activityPage({channel:'A'})).items;
 assert.equal(follow.plan.question,note);assert.equal(follow.plan.planningMethod,'owner-feedback-v1');assert.equal(follow.previousId,card.id);
 assert.equal(done.diary.evidence[0].text,'今天的摄影计划失败了，想换一种办法。');
 x.records.get(done.diary.sourceId).corrected=true;
 assert.equal((await x.agency.activityInspect({id:follow.id,channel:'A'})).contentUnavailable,true);
 assert.equal((await x.agency.context('A')).activities.length,0);
});

test('recovery never replaces a committed interest and interrupted diary with a generic card',async t=>{
 const output=answer({affect:null,interests:[{...turnInterest(),subject:'companion',sourceRefs:['U0']}],diary:{reflection:'想动手整理。',next:'只比较侧光。',interestKey:'photography',sourceRefs:['U0']}});
 const x=fixture(t,async()=>result(output)),b=await x.input(),j=await x.flow.submit(b);await x.flow.wait(j.id);
 const row=JSON.parse(x.db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(j.id).data);
 // Crash window: agency receipt committed, evaluation result not yet acknowledged.
 row.status='applying';row.pendingDiaryInterest='photography';delete row.result;delete row.effects;
 x.db.prepare('UPDATE companion_evaluations SET data=? WHERE id=?').run(JSON.stringify(row),j.id);
 await x.reopen(async()=>{throw Error('validated reply must be reused');});
 await x.agency.interestChoice({channel:'A',key:'photography',action:'adopt',expectedRevision:0});
 assert.deepEqual((await x.agency.activityPage({channel:'A'})).items,[]);
 await x.flow.retry(j.id);assert.equal((await x.flow.wait(j.id)).status,'completed');
 const list=await x.agency.activityPage({channel:'A'});assert.equal(list.items.length,1);assert.equal(list.items[0].plan.question,output.diary.next);
});

test('topic feedback uses the exact user quote and only a shown target, survives retry and expires on time',async t=>{
 const x=fixture(t,async()=>result(answer({affect:null,topicResponse:{target:'G1',action:'later',minutes:30,sourceRef:'U0',quote:'想换一种办法'}})));
 const id=(await x.agency.offer({channel:'A',operationId:'goal',kind:'interest',title:'摄影灯光',note:'调整一次',sourceIds:[]})).id;
 const b=await x.input();b.input.topicChoices=[{id,revision:0}];
 const job=await x.flow.submit(b),done=await x.flow.wait(job.id);
 assert.equal(done.effects.topicChanged,true);assert.deepEqual((await x.agency.context('A')).goals,[]);
 const choices=[{id,revision:0}],res=done.result.topicResponse;
 for(const correction of [{sourceRef:'A0'},{target:'G2'},{quote:'不是对方说的'},{minutes:-10}])
  assert.throws(()=>parseEvaluation(JSON.stringify(answer({topicResponse:{target:'G1',sourceRef:'U0',action:'later',quote:res.quote,minutes:30,...correction}})),{...done.input,topicChoices:choices}));
 x.advance(29*60000);assert.deepEqual((await x.agency.context('A')).goals,[]);
 assert.equal((await x.flow.submit(b)).id,job.id);
 x.advance(60000);assert.equal((await x.agency.context('A')).goals[0].id,id);
 assert.equal((await x.agency.state('A')).history.filter(e=>e.intentId===id).length,1);
});

test('late model feedback cannot undo a newer owner decision on the same arrangement',async t=>{
 let entered,release;const ready=new Promise(r=>entered=r);
 const x=fixture(t,async()=>{entered();await new Promise(r=>release=r);return result(answer({affect:null,topicResponse:{target:'G1',action:'continue',sourceRef:'U0',quote:'想换一种办法'}}));});
 const id=(await x.agency.offer({channel:'A',operationId:'offer',kind:'followup',title:'光线',note:'看日落',sourceIds:[]})).id;
 const b=await x.input();b.input.topicChoices=[{id,revision:0}];
 const j=await x.flow.submit(b);await ready;await x.agency.change({id,channel:'A',action:'hold'});release();
 const done=await x.flow.wait(j.id);assert.equal(done.effects.topicChanged,false);
 assert.equal((await x.agency.state('A')).intents[0].status,'on_hold');
 await x.agency.change({id,channel:'A',action:'resume'});
 assert.equal((await x.agency.context('A')).goals[0].id,id);
});

test('received result survives a crash after commit without another evaluation or duplicate growth',async t=>{
 let calls=0;const x=fixture(t,async()=>{calls++;return result(answer({interests:[{...turnInterest(),subject:'companion',sourceRefs:['U0']}]}));});
 const j=await x.flow.submit(await x.input()),done=await x.flow.wait(j.id);assert.equal(done.status,'completed');
 await x.flow.close();const stored=JSON.parse(x.db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(j.id).data);stored.status='applying';delete stored.result;delete stored.effects;x.db.prepare('UPDATE companion_evaluations SET data=? WHERE id=?').run(JSON.stringify(stored),j.id);
 await x.reopen(async()=>{throw Error('must reuse received output');});await x.flow.retry(j.id);const resumed=await x.flow.wait(j.id);
 assert.equal(resumed.status,'completed');assert.equal(calls,1);assert.equal((await x.agency.state('A')).history.length,1);assert.equal((await x.agency.state('A')).interests.items[0].observedTurns,1);assert.equal(x.records.size,1);
});

test('cancellation ignores a late evaluator result; malformed output and corrected sources never apply',async t=>{
 let release,entered;const started=new Promise(r=>entered=r);const x=fixture(t,async()=>{entered();return await new Promise(r=>release=r);});
 const j=await x.flow.submit(await x.input());await started;x.flow.cancel(j.id);release(result(answer()));assert.equal((await x.flow.wait(j.id)).status,'cancelled');assert.equal((await x.agency.state('A')).history.length,0);await assert.rejects(x.flow.retry(j.id),/retry_invalid/);
 let finish,signalStart;const ready=new Promise(r=>signalStart=r);await x.reopen(async()=>{signalStart();return await new Promise(r=>finish=r);});
 const other=await x.flow.submit(await x.input('A','corrected'));await ready;const current=JSON.parse(x.db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(other.id).data);x.records.get(current.sourceId).corrected=true;finish(result(answer()));const failed=await x.flow.wait(other.id);assert.equal(failed.status,'failed');assert.equal(failed.contentUnavailable,true);assert.equal((await x.agency.state('A')).history.length,0);
 await x.reopen(async()=>({text:'broken JSON',simulated:true,dispatched:false}));const invalid=await x.flow.submit(await x.input('B','invalid'));assert.equal((await x.flow.wait(invalid.id)).status,'failed');assert.equal((await x.flow.inspect(invalid.id)).attempts[0].status,'invalid');
});

test('explicit continuity shares new state only, enforces audience and identity, and detaching invalidates pending evaluations',async t=>{
 let release,entered;const started=new Promise(r=>entered=r);const x=fixture(t,async()=>{entered();return await new Promise(r=>release=r);});
 for(const c of ['A','B','C'])await register(x.agency,c);await register(x.agency,'group',{audience:{kind:'group',key:'owner'}});await register(x.agency,'other-identity',{identityKey:'different'});
 await x.agency.record({channel:'A',operationId:'old-local',kind:'joy',confidence:'medium',note:'保留的旧独立记录',sourceIds:[]});
 const p=await x.agency.createPartner({channel:'A',label:'小鲸鱼',expectedRevision:0,confirm:true});assert.equal((await x.agency.context('A')).mood,'平静','old local history not silently merged');
 await x.agency.bindPartner({channel:'B',partnerId:p.id,expectedRevision:0,confirm:true});
 for(const channel of ['group','other-identity'])await assert.rejects(x.agency.bindPartner({channel,partnerId:p.id,expectedRevision:0,confirm:true}),/scope_mismatch/);
 await x.agency.record({channel:'A',operationId:'new-shared',kind:'curiosity',confidence:'medium',note:'新共享观察',sourceIds:[]});assert.equal((await x.agency.context('B')).mood,'好奇');assert.equal((await x.agency.context('C')).mood,'平静');
 const old=await x.agency.context('B'),j=await x.flow.submit(await x.input('B','late'));await started;await x.agency.bindPartner({channel:'B',partnerId:null,expectedRevision:1,confirm:true});release(result(answer()));assert.equal((await x.flow.wait(j.id)).status,'failed');await assert.rejects(x.agency.validate(old),/stale/);assert.equal((await x.agency.context('B')).mood,'平静');
 await x.agency.bindPartner({channel:'A',partnerId:null,expectedRevision:1,confirm:true});assert.equal((await x.agency.context('A')).mood,'轻快','old local record still exists');
});

test('interest grows across distinct observations, needs adoption, can cool and resume, and low-confidence floods do not erase it',async t=>{
 const x=fixture(t);x.records.set('a',{text:'有依据的演练原话',corrected:false});
 for(const c of ['A','B'])await register(x.agency,c);const p=await x.agency.createPartner({channel:'A',label:'同一伙伴',expectedRevision:0,confirm:true});await x.agency.bindPartner({channel:'B',partnerId:p.id,expectedRevision:0,confirm:true});
 const offer=async(op,signal='continue',confidence='medium')=>x.agency.acceptModel({channel:'A',operationId:op,sourceIds:['a'],interestUpdates:[turnInterest('photography',signal,confidence)],simulated:true});
 await offer('one','spark');assert.equal((await x.agency.context('B')).interests.length,0);await x.agency.interestChoice({channel:'A',key:'photography',action:'adopt',expectedRevision:0});
 x.advance(86400000);await offer('two');await offer('three','progress');assert.equal((await x.agency.context('B')).interests[0].stage,'sustained');
 for(let i=0;i<70;i++)await offer('uncertain-'+i,'cooling','low');assert.equal((await x.agency.context('B')).interests[0].stage,'sustained');
 await offer('rest','cooling');assert.equal((await x.agency.context('B')).interests.length,0);await offer('back','resume');assert.equal((await x.agency.context('B')).interests.length,1);
  await x.agency.acceptModel({channel:'A',operationId:'late-old-cooling',observedAt:Date.UTC(2026,10,16,6),sourceIds:['a'],interestUpdates:[turnInterest('photography','cooling')],simulated:true});assert.equal((await x.agency.context('B')).interests.length,1,'late old observations cannot replace the newer direction');
 await x.agency.interestChoice({channel:'B',key:'photography',action:'pause',expectedRevision:1});await offer('later');assert.equal((await x.agency.context('B')).interests.length,0,'a model cannot undo an owner pause');
 const state=await x.agency.state('B');assert.equal(state.interests.items[0].choice.status,'paused');assert.equal(state.interests.items[0].progressIsReported,true);x.records.get('a').corrected=true;assert.equal((await x.agency.state('B')).interests.items[0].contentUnavailable,true);
});

test('多日延续的兴趣先作为候选，采用前不进入回复',async t=>{
 const x=fixture(t);x.records.set('a',{text:'有依据的演练原话',corrected:false});
 await register(x.agency,'A');
 const offer=op=>x.agency.acceptModel({channel:'A',operationId:op,sourceIds:['a'],interestUpdates:[turnInterest('photography','continue')],simulated:true});
 await offer('one');await offer('two');
 assert.equal((await x.agency.context('A')).interestCandidates.length,0,'同一天的两次接触还不是长期兴趣');
 x.advance(86400000);await offer('three');
 const view=await x.agency.context('A');
 assert.equal(view.interests.length,0);assert.equal(view.interestCandidates.length,1);
 assert.equal(view.interestCandidates[0].affectsResponse,false);
 assert.ok(view.interestCandidates[0].observedDays>=2);
 const settings=await x.agency.state('A');
 await x.agency.configure({...settings.settings,expectedRevision:settings.settings.revision,paused:true});
 assert.equal((await x.agency.context('A')).interestCandidates.length,0);
 const paused=await x.agency.state('A');
 await x.agency.configure({...paused.settings,expectedRevision:paused.settings.revision,paused:false});
 await x.agency.interestChoice({channel:'A',key:'photography',action:'dismiss',expectedRevision:0});
 assert.equal((await x.agency.context('A')).interestCandidates.length,0);
 await x.agency.interestChoice({channel:'A',key:'photography',action:'adopt',expectedRevision:1});
 const adopted=await x.agency.context('A');
 assert.equal(adopted.interestCandidates.length,0);assert.equal(adopted.interests[0].stage,'sustained');
 x.records.get('a').corrected=true;
 assert.equal((await x.agency.state('A')).interests.items[0].contentUnavailable,true);
 assert.equal((await x.agency.context('A')).interestCandidates.length,0);
});

test('interest pagination and uncertain evidence never silently grant adoption',async t=>{
 const x=fixture(t);x.records.set('a',{text:'synthetic',corrected:false});for(let i=0;i<24;i++)await x.agency.acceptModel({channel:'A',operationId:'topic-'+i,sourceIds:['a'],interestUpdates:[turnInterest('topic-'+String(i).padStart(2,'0'),'spark',i===0?'low':'medium')],simulated:true});
 const first=await x.agency.interestPage({channel:'A'}),second=await x.agency.interestPage({channel:'A',before:first.next});assert.equal(first.items.length,20);assert.equal(second.items.length,4);assert.equal(new Set([...first.items,...second.items].map(x=>x.key)).size,24);
 await assert.rejects(x.agency.interestChoice({channel:'A',key:'topic-00',action:'adopt',expectedRevision:0}),/source_unavailable/);assert.equal((await x.agency.context('A')).interests.length,0);
});

test('a delayed result keeps the original observation date instead of creating fresh emotion or an extra growth day',async t=>{
 let finish,entered;const ready=new Promise(r=>entered=r);const x=fixture(t,async()=>{entered();return await new Promise(r=>finish=r);});
 const j=await x.flow.submit(await x.input());await ready;x.advance(3*86400000);finish(result(answer({interests:[{...turnInterest(),subject:'companion',sourceRefs:['U0']}]})));
 const done=await x.flow.wait(j.id);assert.equal(done.status,'completed');assert.equal((await x.agency.context('A')).mood,'平静');const s=await x.agency.state('A');assert.equal(s.history[0].createdAt,done.createdAt);assert.equal(s.interests.items[0].history[0].createdAt,done.createdAt);assert.equal(s.interests.items[0].observedDays,1);
});

test('an evaluator which ignores cancellation times out, preserves the attempt and permits an explicit offline retry',async t=>{
 const x=fixture(t,async()=>new Promise(()=>{}),{timeoutMs:30});const j=await x.flow.submit(await x.input());const failed=await x.flow.wait(j.id);
 assert.equal(failed.status,'failed');assert.equal(failed.error,'evaluation_timeout');assert.equal(failed.attempts[0].status,'failed');assert.equal((await x.agency.state('A')).history.length,0);
 await x.reopen(async()=>result(answer()));await x.flow.retry(j.id);const done=await x.flow.wait(j.id);assert.equal(done.status,'completed');assert.equal(done.attempts.length,2);assert.equal(x.records.size,1);
});

test('聊天建议从自己的原话直接取回，重试、旧库和失效来源按同一条记录处理',async t=>{
 const x=fixture(t,async()=>result(answer({affect:null})));
 await register(x.agency,'A');
 const text='下次我想试试用蓝墨水画两条潮线。';
 const turn=await x.input('A','ink-proposal','none','model_reply');
 turn.input.dialogue[1].text=text;
 const job=await x.flow.submit(turn);
 await x.flow.wait(job.id);
 const cards=async(channel='A')=>(await relationshipCases(x.db,x.agency,x.sources,channel,undefined,'',null,{listSuggestions:true})).suggestions?.cards??[];
 const [card]=await cards();
 assert.equal(card.quote,text);
 assert.equal(card.proposal+'。',text);
 assert.equal((await x.flow.submit(turn)).id,job.id);
 assert.equal((await cards()).length,1);
 x.db.prepare("UPDATE companion_evaluations SET data=json_remove(data,'$.chatSuggestion') WHERE id=?").run(job.id);
 x.db.exec('DROP INDEX chat_activity_suggestions');
 await x.reopen();
 assert.deepEqual(await cards(),[card]);
 const since=async(key,role,words)=>{
  const item=await x.input('A',key,'none',role==='assistant'?'model_reply':'recorder_ack');
  item.input.dialogue[role==='assistant'?1:0].text=words;
  await x.flow.wait((await x.flow.submit(item)).id);
 };
 await since('quoted','assistant','你说“我想试试用蓝墨水画两条潮线”。');
 await since('withdrawn','assistant','我想试试用蓝墨水画两条潮线，不过算了。');
 await since('ack','user','我想试试用蓝墨水画两条潮线。');
 assert.deepEqual(await cards(),[card]);
 await register(x.agency,'B',{audience:{kind:'private',key:'other'}});
 assert.deepEqual(await cards('B'),[]);
 x.records.get(card.sourceId).corrected=true;
 assert.deepEqual(await cards(),[]);
});

test('省略书签名称的选择结果只接在已核对的上一轮实答后，来源更正后收起',async t=>{
 const x=fixture(t,async()=>result(answer({affect:null})));await register(x.agency,'A');
 const question='上次那件事怎么样了？';
 const proposal='我想试试把书签上的记号挑出最像自己的那一笔。';
 const promise='我们约好一起从书签上的记号挑出最像你的一笔。';
 const reply='我们约好一起看书签上的记号，挑出最像我的那一笔。';
 const report='那晚我们最后挑的是那道向左折回去的短线';
 const hash=createHash('sha256').update(JSON.stringify([question,reply])).digest('hex');
 async function turn(key,user,assistant,kind,parent){
  x.advance(1000);
  const b=await x.input('A',key,'none',kind);
  b.input.dialogue=[{role:'user',text:user},{role:'assistant',text:assistant}];
  if(parent)b.activityParentHash=parent;
  return x.flow.wait((await x.flow.submit(b)).id);
 }
 const notes=async()=>(await relationshipCases(x.db,x.agency,x.sources,'A',undefined,question)).suggestions.notes;
 await turn('idea','想试什么？',proposal,'model_reply');
 await turn('promise',promise,'收到','recorder_ack');
 const first=await turn('reply',question,reply,'model_reply');
 await turn('no-link',report,'收到','recorder_ack');
 assert.deepEqual((await notes()).map(n=>n.quote),[promise]);
 await turn('different','还有别的事吗？','我们说好交换。','model_reply');
 await turn('wrong-link',report,'收到','recorder_ack',hash);
 assert.deepEqual((await notes()).map(n=>n.quote),[promise]);
 const linked=await turn('repeat',question,reply,'model_reply');
 await turn('result',report,'收到','recorder_ack',hash);
 const before=await notes();assert.deepEqual(before.map(n=>n.quote),[promise,report]);
 assert.equal(before[1].afterReplySourceId,linked.sourceId);assert.notEqual(first.sourceId,linked.sourceId);
 const recalled=reply+'后来你告诉我选中了向左折回去的短线。';
 const parent=createHash('sha256').update(JSON.stringify([question,recalled])).digest('hex');
 const correction='我刚翻了照片，那晚最后挑的是旁边那道浅浅的弧线，我把短线记错了。';
 for(const [key,words] of [['wrong-object',correction.replace('把短线','把长线')],['hearsay','阿远说'+correction],['uncertain',correction.replace('最后','可能最后')]]){
  await turn('recall-'+key,question,recalled,'model_reply');
  await turn(key,words,'收到','recorder_ack',parent);
  assert.deepEqual((await notes()).map(n=>n.quote),[promise,report]);
 }
 await turn('no-parent',correction,'收到','recorder_ack');
 assert.deepEqual((await notes()).map(n=>n.quote),[promise,report]);
 const lastReply=await turn('recall-result',question,recalled,'model_reply');
 await turn('correct-result',correction,'收到','recorder_ack',parent);
 const revised=await notes();
 assert.deepEqual(revised.map(n=>n.quote),[promise,report,correction]);
 assert.equal(revised[2].afterReplySourceId,lastReply.sourceId);
 assert.equal(revised[2].correctsSourceId,before[1].sourceId);
 const askBasis=async(q,channel='A')=>(await relationshipCases(x.db,x.agency,x.sources,channel,undefined,q)).selectionBasis;
 const why='那你上次怎么说是短线？照片你也看过吗？';
 const basis=await askBasis(why);
 assert.deepEqual(basis.map(e=>[e.quote,e.speaker]),[[report,'current'],[recalled,'companion'],[correction,'current']]);
 assert.equal(basis[2].afterReplySourceId,basis[1].sourceId);assert.equal(basis[2].correctsSourceId,basis[0].sourceId);
 assert.equal(await askBasis(why.replace('短线','虚线')),undefined);
 assert.equal(await askBasis('照片你也看过吗？'),undefined);
 await register(x.agency,'B',{audience:{kind:'private',key:'other'}});
 assert.equal(await askBasis(why,'B'),undefined);
 for(const e of [basis[0],basis[2]]){
  x.records.get(e.sourceId).corrected=true;assert.equal(await askBasis(why),undefined);
  x.records.get(e.sourceId).corrected=false;
 }
 x.records.get(lastReply.sourceId).corrected=true;
 assert.equal(await askBasis(why),undefined);
 assert.deepEqual((await notes()).map(n=>n.quote),[promise,report]);
 x.records.get(linked.sourceId).corrected=true;
 assert.deepEqual((await notes()).map(n=>n.quote),[promise]);
});

test('只有同一私聊中可核对的明确纠正能更新上一轮判断，模型不能指定其他事件',async t=>{
 const clarification='那天我只是累了，没有生你的气。';
 const seen=[];
 const x=fixture(t,async({request})=>{
  const input=JSON.parse(request.messages.at(-1).content);seen.push(input.priorJudgment);
  const a=answer();
  if(seen.length===1)Object.assign(a.affect,{kind:'concern',note:'我误以为对方在生我的气。',coping:'clarify'});
  else Object.assign(a.affect,{note:'原来是我误会了。',revises:'untrusted-event',reconsider:{target:'previous',sourceRef:'U0',quote:clarification}});
  return result(a);
 });
 await register(x.agency,'A');await register(x.agency,'B');
 const say=async(c,key,line)=>{
  const data=await x.input(c,key,'none','model_reply');data.input.dialogue[0].text=line;
  const j=await x.flow.wait((await x.flow.submit(data)).id);
  assert.equal(j.status,'completed',j.error);return j;
 };
 const first=await say('A','1','我今天不想说话。');
 const foreign=await say('B','1',clarification);
 assert.equal(seen[1],undefined);assert.equal(foreign.result.appraisal.revises,undefined);
 const changed=await say('A','2',clarification);
 assert.equal(seen[2].quote,'我今天不想说话。');
 assert.equal(changed.result.appraisal.revises,first.effects.eventId);
 const unrelated=await say('A','3','今天去看看海。');
 assert.equal(unrelated.result.appraisal.revises,undefined);
 const old=x.db.prepare("SELECT data FROM agency_events WHERE id=?").get(first.effects.eventId);
 assert.equal(JSON.parse(old.data).supersededBy,changed.effects.eventId);
});
