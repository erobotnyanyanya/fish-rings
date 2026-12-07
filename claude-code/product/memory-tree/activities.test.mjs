import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {createCompanionState} from '../companion-state/index.mjs';
import {readDiary,activityDiary} from '../../../dist/plugin/claude-code/product/companion-state/diary.js';
import {createPostTurn} from '../companion-state/post-turn.mjs';
import {compareActivities} from '../../../dist/plugin/claude-code/product/companion-state/activity-choice.js';
import {recordExploration} from '../companion-state/activities.mjs';

function fixture(t, options = {}) {
  const db = new Database(':memory:'); let now = Date.UTC(2026, 10, 17, 6);
  const originals = new Map([['S1', {eventId: 'S1', text: '合成双方原话：想从摄影光线开始，先核对已有依据。', corrected: false}]]);
  const sources = {head: async () => 'head', original: async id => {
    const item = originals.get(id); if (!item || item.denied) throw Error('source_unavailable'); return item;
  }};
  let agency = createCompanionState({db, sources, clock: () => now, ...options});
  t.after(async () => { await agency.close(); db.close(); });
  return {db, originals, get agency() { return agency; }, advance: n => now += n,
    async reopen(extra = {}) { await agency.close(); agency = createCompanionState({db, sources, clock: () => now, ...options, ...extra}); },
    async interest(channel = 'A', operationId = 'observation-1') {
      await agency.acceptModel({channel, operationId, sourceIds: ['S1'], simulated: true,
        interestUpdates: [{key: 'photography', title: '观察光线', note: '有来源的好奇', signal: 'continue', confidence: 'medium'}]});
    },
    async adopt(channel = 'A') {
      const item = (await agency.interestPage({channel})).items[0];
      await agency.interestChoice({channel, key: item.key, action: 'adopt', expectedRevision: item.choice.revision});
      return (await agency.activityPage({channel})).items[0];
    },
    async start(job, extra = {}) {
      const r = await agency.activityStart({channel: 'A', id: job.id, expectedRevision: job.revision, operationId: 'start-'+job.revision, ...extra});
      if (!r.reason) await agency.activityWait(job.id);
      return agency.activityInspect({channel: 'A', id: job.id});
    },
  };
}

test('a running activity holds that conversation, including an agreed item; another conversation can still prepare', async t => {
  const x = fixture(t, {activityExecutor: () => new Promise(() => {}), activityTimeoutMs: 60000});
  const p = (await x.agency.state()).settings;
  await x.agency.configure({...p, expectedRevision: p.revision, quietStart: 0, quietEnd: 0});
  await x.interest();
  const job = await x.adopt();
  await x.agency.offer({channel:'A', operationId:'promise-a', kind:'promise', title:'已经约好的事', note:'等这次整理完', sourceIds:['S1']});
  await x.agency.offer({channel:'B', operationId:'intent-b', kind:'explore', title:'另一会话', note:'可以准备', sourceIds:['S1'], motives:{interest:.8}});
  await x.agency.activityStart({channel:'A', id:job.id, expectedRevision:0, operationId:'hold'});
  await x.agency.tick();
  assert.equal((await x.agency.state('A')).intents.find(i => i.title === '已经约好的事').status, 'waiting');
  assert.equal((await x.agency.state('B')).intents.find(i => i.title === '另一会话').status, 'ready');
});

test('an adopted interest proposes a real local worksheet once; actual output and owner feedback reach the next context', async t => {
  const x = fixture(t); await x.interest();
  assert.equal((await x.agency.activityPage({channel: 'A'})).items.length, 0);
  const job = await x.adopt(); assert.equal(job.status, 'suggested');
  assert.equal((await x.agency.activityPage({channel: 'B'})).items.length, 0);
  const done = await x.start(job); assert.equal(done.job.status, 'completed');
  assert.equal(done.job.result.sources[0].text, x.originals.get('S1').text);
  assert.equal(done.job.result.modelDispatched, false); assert.equal(done.attempts.length, 1);
  assert.match(done.job.result.completion, /不表示学会/);
  const fb = {channel: 'A', id: job.id, expectedRevision: done.job.revision, operationId: 'feedback-1', kind: 'helpful', note: '这张卡帮我分清原话和猜测。'};
  await x.agency.activityFeedback(fb); await x.agency.activityFeedback(fb);
  const view = await x.agency.context('A');
  assert.equal(view.activities[0].feedback.note, fb.note); assert.equal(view.activities[0].skillLearned, false);
  assert.equal((await x.agency.activityPage({channel: 'A'})).items.length, 1);
  assert.equal((await x.agency.interestPage({channel: 'A'})).items[0].observedTurns, 1, 'completion is not a fabricated new experience');
  await assert.rejects(x.agency.activityFeedback({...fb, note: 'different'}), /activity_conflict/);
});

test('adjustment creates one linked next step with feedback; helpful feedback alone does not create an endless task loop', async t => {
  const x = fixture(t); await x.interest(); const first = await x.adopt(), done = await x.start(first);
  const feedback = {channel: 'A', id: first.id, expectedRevision: done.job.revision, operationId: 'adjust', kind: 'adjust', note: '下一步先比较原话中对侧光和逆光的描述。'};
  await x.agency.activityFeedback(feedback); await x.agency.activityFeedback(feedback);
  const jobs = (await x.agency.activityPage({channel: 'A'})).items;
  assert.equal(jobs.length, 2); assert.equal(jobs[0].previousId, first.id); assert.equal(jobs[0].plan.question, feedback.note);
  // These receipts have the same timestamp. Replay must follow recorded event order.
  const flow=createPostTurn({db:x.db,sources:{},agency:x.agency});
  try{
    const day=await readDiary(x.db,{channel:'A'},async ref=>{
      if(ref.kind!=='activity')return [];
      const {job}=await x.agency.activityInspect({channel:'A',id:ref.id});
      return activityDiary(ref.action,job,[{speaker:'保存的原话',text:x.originals.get('S1').text}]);
    });
    assert.deepEqual(day.entries.map(e=>e.origin),['本地行动计划','完成回执','你的反馈','本地行动计划']);
    assert.equal(day.summary.outcomes,1); assert.equal(day.summary.review,feedback.note);
    assert.equal(day.summary.next,feedback.note); assert.equal(day.entries.at(-1).evidence[0].text,feedback.note);
  }finally{await flow.close();}
  const gated = await x.agency.activityStart({channel: 'A', id: jobs[0].id, expectedRevision: 0, operationId: 'next'});
  assert.equal(gated.reason, 'cooldown');
  x.advance(31*60000); const next = await x.start(jobs[0], {operationId: 'next-now'});
  assert.equal(next.job.status, 'completed'); assert.equal(next.attempts[0].request.feedback.note, feedback.note);
});

test('failure keeps its input; explicit retry succeeds without spending a second task slot or duplicating the result', async t => {
  const x = fixture(t); await x.interest(); const job = await x.adopt();
  const failed = await x.start(job, {rehearsal: 'fail_once'});
  assert.equal(failed.job.status, 'failed'); assert.equal(failed.attempts[0].error, 'activity_rehearsal_failure');
  const done = await x.start(failed.job); assert.equal(done.job.status, 'completed'); assert.equal(done.attempts.length, 2);
  assert.equal(x.db.prepare('SELECT COUNT(*) AS n FROM agency_preparations').get().n, 1);
  await x.reopen(); const persisted = await x.agency.activityInspect({channel: 'A', id: job.id});
  assert.deepEqual(persisted.job.result, done.job.result);
  assert.equal(persisted.history.filter(h => h.kind === 'completed').length, 1);
});

test('a received result is reused after interruption, while forged skill results and unlimited retries are rejected', async t => {
  let calls = 0, crash = true;
  const x = fixture(t, {activityExecutor: async args => { calls++; return recordExploration(args); }, activityCheckpoint: () => { if (crash) { crash = false; throw Error('simulated_restart'); } }});
  await x.interest(); const job = await x.adopt(), failed = await x.start(job);
  assert.equal(failed.job.status, 'failed'); assert.ok(failed.attempts[0].received);
  await x.reopen(); const done = await x.start(failed.job);
  assert.equal(done.job.status, 'completed'); assert.equal(calls, 1); assert.equal(done.attempts[1].reusedReceivedResult, true);
  const y = fixture(t, {activityExecutor: async () => ({completion: '已经学会摄影', modelDispatched: true})});
  await y.interest(); let bad = await y.adopt();
  for (let n=0;n<3;n++) { const r = await y.start(bad); bad = r.job; assert.equal(bad.status, 'failed'); }
  await assert.rejects(y.agency.activityStart({channel: 'A', id: bad.id, expectedRevision: bad.revision, operationId: 'too-many'}), /activity_retry_limit/);
});

test('cancel ignores a late result, and a hanging executor times out without blocking recovery', async t => {
  let release;
  const x = fixture(t, {activityExecutor: args => new Promise(resolve => { release = async () => resolve(await recordExploration({...args, signal: new AbortController().signal})); })});
  await x.interest(); const job = await x.adopt();
  const started = await x.agency.activityStart({channel: 'A', id: job.id, expectedRevision: 0, operationId: 'running'});
  while (!release) await new Promise(r=>setTimeout(r,1));
  await x.agency.activityCancel({channel: 'A', id: job.id, expectedRevision: started.revision, operationId: 'cancel'});
  await release(); await x.agency.activityWait(job.id);
  assert.equal((await x.agency.activityInspect({channel:'A',id:job.id})).job.result, null);
  assert.equal((await x.agency.context('A')).activities.length, 0);
  const y = fixture(t, {activityExecutor: () => new Promise(()=>{}), activityTimeoutMs: 20});
  await y.interest(); const j = await y.adopt(), r = await y.start(j);
  assert.equal(r.job.error, 'activity_timeout');
  await y.reopen({activityExecutor: recordExploration});
  assert.equal((await y.start(r.job)).job.status, 'completed');
});

test('interest pauses and corrected sources immediately hide work and stop new execution', async t => {
  const x=fixture(t); await x.interest(); const job=await x.adopt();
  await x.agency.interestChoice({channel:'A',key:'photography',action:'pause',expectedRevision:1});
  assert.equal((await x.agency.activityPage({channel:'A'})).items[0].contentUnavailable,true);
  await assert.rejects(x.agency.activityStart({channel:'A',id:job.id,expectedRevision:0,operationId:'paused'}),/activity_interest_paused/);
  await x.agency.interestChoice({channel:'A',key:'photography',action:'adopt',expectedRevision:2});
  const fresh=(await x.agency.activityPage({channel:'A'})).items[0]; assert.notEqual(fresh.id,job.id);
  x.originals.get('S1').corrected=true;
  assert.equal((await x.agency.activityInspect({channel:'A',id:fresh.id})).contentUnavailable,true);
  await assert.rejects(x.agency.activityStart({channel:'A',id:fresh.id,expectedRevision:0,operationId:'corrected'}));
});

test('explicit partner binding shares activities and feedback; detaching prevents a pending result reaching another scope', async t => {
  let release;
  const x=fixture(t,{activityExecutor:args=>new Promise(resolve=>{release=()=>recordExploration({...args,signal:new AbortController().signal}).then(resolve);})});
  for(const channel of ['A','B','C'])await x.agency.registerChannel({channel,audience:{kind:'private',key:'owner'},identityKey:'synthetic'});
  const partner=await x.agency.createPartner({channel:'A',label:'伙伴',expectedRevision:0,confirm:true});
  await x.agency.bindPartner({channel:'B',partnerId:partner.id,expectedRevision:0,confirm:true});
  await x.interest(); const job=await x.adopt();
  assert.equal((await x.agency.activityPage({channel:'B'})).items[0].id,job.id);
  assert.equal((await x.agency.activityPage({channel:'C'})).items.length,0);
  await assert.rejects(x.agency.activityInspect({channel:'C',id:job.id}),/activity_missing/);
  await x.agency.activityStart({channel:'B',id:job.id,expectedRevision:0,operationId:'shared'});
  while(!release)await new Promise(r=>setTimeout(r,1));
  await x.agency.bindPartner({channel:'A',partnerId:null,expectedRevision:1,confirm:true});
  await release(); await x.agency.activityWait(job.id);
  assert.equal((await x.agency.activityInspect({channel:'B',id:job.id})).contentUnavailable,true);
  assert.equal(x.db.prepare('SELECT json_extract(data,\'$.result\') AS result FROM companion_activities WHERE id=?').get(job.id).result,null);
});

test('选择活动时分别改变日记、上次结果和反馈，同样两个兴趣会得出不同顺序',()=>{
 const fresh=id=>({id,diaryQuestion:null,earlierQuestion:null,outcome:null,feedback:null,usesAdjustment:false});
 const a=fresh('a'),b=fresh('b'),pick=(...items)=>compareActivities(items);
 assert.equal(pick().selectedId,null);assert.equal(pick(a,b).selectedId,'a');assert.equal(pick(a,b).tied,true);
 assert.equal(pick(a,{...b,diaryQuestion:'试着记录节奏'}).selectedId,'b');
 const finished={...a,outcome:'completed',earlierQuestion:'上次的问题'};
 assert.equal(pick(finished,b).selectedId,'b');
 assert.equal(pick({...finished,feedback:{kind:'helpful',note:'这个办法行'}},b).selectedId,'a');
 const negative={...finished,feedback:{kind:'not_useful',note:'这样做没有用'}};
 assert.equal(pick(negative).selectedId,null);
 assert.equal(pick({...negative,diaryQuestion:finished.earlierQuestion}).selectedId,null);
 assert.equal(pick({...negative,diaryQuestion:'换一个问题'},b).selectedId,'a');
});

test('真实反馈使第二个兴趣优先，预览不执行，重启能核对，后台只执行选中的一张',async t=>{
 const x=fixture(t),channel='A';
 x.originals.set('S2',{eventId:'S2',text:'合成原话：下次想观察鸟鸣的节奏。'});
 await x.agency.acceptModel({channel,operationId:'bird-first',sourceIds:['S2'],simulated:true,
  interestUpdates:[{key:'birdsong',title:'辨认鸟鸣',note:'想继续听',signal:'spark',confidence:'high'}]});
 await x.agency.interestChoice({channel,key:'birdsong',action:'adopt',expectedRevision:0});
 await x.interest();await x.agency.interestChoice({channel,key:'photography',action:'adopt',expectedRevision:0});
 const first=await x.agency.activityChoose({channel});assert.ok(first.tied);
 assert.equal(first.ordered[0].title,'辨认鸟鸣');
 const photo=(await x.agency.activityPage({channel})).items.find(j=>j.interestKey==='photography');
 const done=await x.start(photo);
 const note='下次只比较侧光。';
 await x.agency.activityFeedback({channel,id:photo.id,expectedRevision:done.job.revision,operationId:'choose-adjust',kind:'adjust',note});
 const next=await x.agency.activityChoose({channel});assert.equal(next.ordered.length,2);
 assert.equal(next.ordered[0].question,note);assert.equal(next.ordered[0].feedback.note,note);
 assert.equal(next.ordered[0].completion,done.job.result.completion);
 assert.equal(next.ordered[1].source.excerpt,x.originals.get('S2').text);
 assert.equal((await x.agency.activityChoose({channel:'B'})).selectedId,null);
 assert.deepEqual(await x.agency.activityChoose({channel}),next);
 assert.equal(x.db.prepare('SELECT COUNT(*) AS n FROM agency_preparations').get().n,1);
 await x.reopen();const detail=()=>x.agency.activityInspect({id:next.selectedId,channel});
 assert.deepEqual((await detail()).comparison,next);
 assert.equal((await x.agency.context(channel)).activities[0].preferred,true);
 x.advance(31*60000);const settings=(await x.agency.state(channel)).settings;
 await x.agency.configure({...settings,expectedRevision:settings.revision,localActivities:true});
 await x.agency.tick();await x.agency.activityWait(next.selectedId);assert.equal((await detail()).job.status,'completed');
 await x.agency.tick();assert.equal((await detail()).attempts.length,1);
 assert.equal((await x.agency.activityInspect({id:first.selectedId,channel})).job.status,'suggested');
 x.originals.get('S2').denied=true;
 assert.equal((await detail()).comparison,undefined,'收回另一张卡的原话后，旧比较也应收起');
 assert.equal((await detail()).job.result.question,note);
});

test('等到第三天的兴趣能轮到新反馈前面，已暂缓的兴趣不会因等得久重新排入',async()=>{
 const {scheduledOrder,assignDays,calendarDay}=await import('../../../dist/plugin/claude-code/product/companion-state/activity-schedule.js');
 const day=86400000,today=calendarDay(Date.UTC(2026,10,19,4));
 const items=[{id:'new',level:5,why:'具体反馈',hash:'n'},{id:'old',level:2,why:'想试试',hash:'o'},{id:'held',level:0,why:'暂缓',hash:'h'}];
 const created=new Map([['new',today*day],['old',(today-3)*day],['held',(today-8)*day]]);
 assert.equal(scheduledOrder(items,created,today-1)[0].id,'new');
 const ordered=scheduledOrder(items,created,today);
 assert.deepEqual(ordered.map(i=>i.id),['old','new','held']);
 assert.match(ordered[0].why,/等了至少三天/);
 const days=assignDays(ordered,today,true);assert.equal(days[0].day,today+1);assert.equal(days[2].state,'held');assert.equal(days[2].day,null);
});

test('九项兴趣滚动安排七天，超出的候排，后台每天只做当天一件，重启不会重新占位',async t=>{
 const x=fixture(t),scope={channel:'A'},day=86400000;
 const titles=['鸟鸣','光线','云层','岩石','潮汐','花草','晚霞','月相','星座'];
 for(const [i,title] of titles.entries()){
  const key='interest-'+i;
  await x.agency.acceptModel({...scope,operationId:key,sourceIds:['S1'],simulated:true,interestUpdates:[{key,title,note:'想继续了解'+title,signal:'spark',confidence:'high'}]});
  await x.agency.interestChoice({...scope,key,action:'adopt',expectedRevision:0});
 }
 const plan=()=>x.agency.activitySchedule(scope),p=await plan();
 assert.deepEqual(p.entries.map(e=>e.title),titles);
 assert.equal(new Set(p.entries.slice(0,7).map(e=>e.day)).size,7);
 assert.equal(p.entries[0].day,'2026-11-17');assert.equal(p.entries[6].day,'2026-11-23');
 assert.ok(p.entries.slice(7).every(e=>e.state==='waiting'&&e.day===null));
 assert.deepEqual((await x.agency.activitySchedule({channel:'B'})).entries,[]);
 const n=()=>x.db.prepare('SELECT COUNT(*) n FROM companion_schedules').get().n;
 const before=n();await x.reopen();assert.deepEqual(await plan(),p);assert.equal(n(),before);
 const settings=(await x.agency.state('A')).settings;
 await x.agency.configure({...settings,expectedRevision:settings.revision,localActivities:true,quietStart:0,quietEnd:0});
 await x.agency.tick();await x.agency.activityWait(p.entries[0].id);
 x.advance(31*60000);await x.agency.tick();
 const all=async()=>(await x.agency.activityPage(scope)).items;
 assert.equal((await all()).filter(j=>j.status==='completed').length,1);
 assert.equal((await plan()).entries[0].day,'2026-11-18');
 await x.reopen();x.advance(day);await x.agency.tick();await x.agency.activityWait(p.entries[1].id);
 assert.equal((await all()).filter(j=>j.status==='completed').length,2);
 x.advance(day*3);const later=await plan();assert.match(later.entries[0].why,/等了至少三天/);
 assert.equal((await all()).length,9);assert.equal(later.entries[0].id,p.entries[2].id);
 const log=await x.agency.activityScheduleHistory({...scope,id:later.entries[0].id});
 assert.ok(log.items.some(m=>m.from!==m.to&&m.reason.includes('原定日期已过')));
 x.originals.get('S1').denied=true;assert.deepEqual((await plan()).entries,[]);
 assert.deepEqual((await x.agency.activityScheduleHistory({...scope,id:later.entries[0].id})).items,[]);
});

test('负面反馈之后维持同一做法时暂缓；后台不占名额也不重新执行',async t=>{
 const x=fixture(t);await x.interest();const photo=await x.adopt(),done=await x.start(photo);
 await x.agency.activityFeedback({channel:'A',id:photo.id,expectedRevision:done.job.revision,operationId:'unhelpful',kind:'not_useful',note:'这样没有帮到我。'});
 await x.interest('A','another-observation');
 const choice=await x.agency.activityChoose({channel:'A'});assert.equal(choice.ordered.length,1);
 assert.equal(choice.selectedId,null);assert.equal(choice.ordered[0].feedback.note,'这样没有帮到我。');
 x.advance(31*60000);const settings=(await x.agency.state('A')).settings;
 await x.agency.configure({...settings,expectedRevision:settings.revision,localActivities:true});await x.agency.tick();
 assert.equal(x.db.prepare('SELECT COUNT(*) AS n FROM agency_preparations').get().n,1);
});

test('北京零点后回顾，无反馈先等；迟到的肯定只产生一张后续卡，重开和跨天均不重复',async t=>{
 const x=fixture(t),channel='A',scope={channel},settings=(await x.agency.state(channel)).settings;
 await x.agency.configure({...settings,expectedRevision:settings.revision,quietStart:0,quietEnd:0});
 await x.interest();const first=await x.adopt();
 x.advance((9*60+59)*60000);const done=await x.start(first);
 const inspect=()=>x.agency.activityInspect({...scope,id:first.id}),list=async()=>(await x.agency.activityPage(scope)).items;
 await x.agency.tick();assert.equal((await inspect()).dailyReviews,undefined);
 x.advance(60000);await x.agency.tick();
 const [held]=(await inspect()).dailyReviews;assert.equal(held.action,'hold');
 assert.equal(held.evidence.some(q=>q.speaker==='你当时的反馈'),false);
 assert.equal((await list()).length,1);
 x.advance(86400000);await x.reopen();await x.agency.tick();
 assert.deepEqual((await inspect()).dailyReviews,[held]);
 const note='可以沿着这个问题继续。';
 const fb={...scope,id:first.id,expectedRevision:done.job.revision,operationId:'late-positive',kind:'helpful',note};
 await x.agency.activityFeedback(fb);await x.agency.activityFeedback(fb);await x.agency.tick();
 const notes=(await inspect()).dailyReviews;assert.equal(notes.length,2);assert.deepEqual(notes[0],held);
 assert.equal(notes[1].action,'continue');assert.ok(notes[1].evidence.some(q=>q.text===note));
 const cards=await list();assert.equal(cards.length,2);assert.equal(cards[0].plan.question,done.job.result.nextQuestions[0]);
 await x.reopen();x.advance(4*86400000);await x.agency.tick();await x.agency.tick();
 assert.equal((await list()).length,2);assert.deepEqual((await inspect()).dailyReviews,notes);
});

test('失败只留下回顾，重试成功才安排另一回顾；暂停期间不读来源、不提前执行',async t=>{
 const x=fixture(t);await x.interest();const first=await x.adopt(),fail=await x.start(first,{rehearsal:'fail_once'});
 const p=(await x.agency.state('A')).settings;await x.agency.configure({...p,expectedRevision:p.revision,paused:true});
 x.advance(86400000);await x.agency.tick();
 const inspect=()=>x.agency.activityInspect({channel:'A',id:first.id});
 assert.equal((await inspect()).dailyReviews,undefined);
 const paused=(await x.agency.state('A')).settings;await x.agency.configure({...paused,expectedRevision:paused.revision,paused:false});
 await x.agency.tick();assert.equal((await inspect()).dailyReviews[0].action,'hold');assert.equal((await inspect()).attempts.length,1);
 const done=await x.start(fail.job);
 assert.equal(done.job.status,'completed');
 x.advance(86400000);await x.agency.tick();
 assert.equal((await inspect()).dailyReviews.length,2);
 assert.match((await inspect()).dailyReviews[0].evidence[1].text,/失败/);
 assert.match((await inspect()).dailyReviews[1].evidence[1].text,/探索卡/);
 assert.equal((await x.agency.activityPage({channel:'A'})).items.length,1);
});

test('伙伴共享原卡时，隔天的判断仅在原聊天可见，暂停来源后收起后续卡',async t=>{
 let enabled=true;
 const x=fixture(t,{diaryEnabled:c=>c!=='A'||enabled});
 for(const channel of ['A','B'])await x.agency.registerChannel({channel,audience:{kind:'private',key:'owner'},identityKey:'synthetic'});
 const p=await x.agency.createPartner({channel:'A',label:'伙伴',expectedRevision:0,confirm:true});
 await x.agency.bindPartner({channel:'B',partnerId:p.id,expectedRevision:0,confirm:true});
 await x.interest();const first=await x.adopt(),done=await x.start(first);
 await x.agency.activityFeedback({channel:'A',id:first.id,expectedRevision:done.job.revision,operationId:'private-positive',kind:'helpful',note:'下一步先查依据。'});
 enabled=false;x.advance(86400000);await x.agency.tick();
 assert.equal((await x.agency.activityPage({channel:'A'})).items.length,1);
 enabled=true;x.advance(61000);await x.agency.tick();
 const [child]=(await x.agency.activityPage({channel:'A'})).items;assert.equal(child.previousId,first.id);
 assert.equal((await x.agency.activityInspect({channel:'B',id:first.id})).dailyReviews,undefined);
 await assert.rejects(x.agency.activityInspect({channel:'B',id:child.id}),/activity_missing/);
 enabled=false;
 assert.ok((await x.agency.activityInspect({channel:'A',id:child.id})).contentUnavailable);
 assert.equal((await x.agency.activityInspect({channel:'A',id:first.id})).dailyReviews,undefined);
 x.originals.get('S1').corrected=true;enabled=true;
 assert.equal((await x.agency.activityChoose({channel:'A'})).selectedId,null);
});

test('从上一版升级只接回最近的活动回执，既有调整卡沿用原编号',async t=>{
 const x=fixture(t);await x.interest();const first=await x.adopt();const done=await x.start(first);
 await x.agency.activityFeedback({channel:'A',id:first.id,expectedRevision:done.job.revision,operationId:'earlier-adjust',kind:'adjust',note:'先整理逆光。'});
 const [existing]=(await x.agency.activityPage({channel:'A'})).items;
 // Remove only the new tables from this in-memory fixture to model a pre-upgrade library.
 x.db.exec('DROP TABLE companion_review_queue; DROP TABLE companion_activity_reviews');
 await x.reopen();x.advance(86400000);await x.agency.tick();
 const jobs=(await x.agency.activityPage({channel:'A'})).items;assert.equal(jobs.length,2);assert.equal(jobs[0].id,existing.id);
 const note=(await x.agency.activityInspect({channel:'A',id:existing.id})).followup[0];assert.equal(note.action,'adjust');
 await x.reopen();await x.agency.tick();assert.deepEqual((await x.agency.activityInspect({channel:'A',id:existing.id})).followup,[note]);
});

test('all adopted interests receive proposals and recover them after restart beyond the five shown in chat',async t=>{
 const x=fixture(t);
 for(let n=1;n<=18;n++){
  const key='hobby-'+String(n).padStart(2,'0');
  await x.agency.acceptModel({channel:'A',operationId:key,sourceIds:['S1'],simulated:true,interestUpdates:[{key,title:key,note:'合成兴趣',confidence:'high',signal:'spark'}]});
  await x.agency.interestChoice({channel:'A',key,action:'adopt',expectedRevision:0});
 }
 const list=async()=>(await x.agency.activityPage({channel:'A'})).items;
 assert.equal((await list()).length,18);
 assert.equal((await x.agency.context('A')).interests.length,5);
 x.db.prepare('DELETE FROM companion_activities').run();
 await x.reopen();await x.agency.tick();assert.equal((await list()).length,16);
 x.advance(30000);await x.agency.tick();assert.equal((await list()).length,18);
 x.advance(30000);await x.agency.tick();assert.equal((await list()).length,18);
});

test('automatic local work is opt-in, shares the existing task budget, and obeys global pause and quiet hours',async t=>{
  const x=fixture(t);await x.interest();const job=await x.adopt();await x.agency.tick();
  assert.equal((await x.agency.activityInspect({channel:'A',id:job.id})).job.status,'suggested');
  let p=(await x.agency.state('A')).settings;
  await x.agency.configure({...p,expectedRevision:p.revision,localActivities:true,paused:true,dailyLimit:1});await x.agency.tick();
  assert.equal((await x.agency.activityInspect({channel:'A',id:job.id})).job.status,'suggested');
  p=(await x.agency.state('A')).settings;await x.agency.configure({...p,expectedRevision:p.revision,paused:false});
  p=(await x.agency.state('A')).settings;await x.agency.configure({...p,expectedRevision:p.revision,quietStart:13,quietEnd:15});await x.agency.tick();
  assert.equal((await x.agency.activityInspect({channel:'A',id:job.id})).job.status,'suggested');
  p=(await x.agency.state('A')).settings;await x.agency.configure({...p,expectedRevision:p.revision,quietStart:23,quietEnd:8});
  await x.agency.tick();await x.agency.activityWait(job.id);
  assert.equal((await x.agency.activityInspect({channel:'A',id:job.id})).job.status,'completed');
  const promise=await x.agency.offer({channel:'B',kind:'promise',title:'合成约定',note:'不越过共同预算',operationId:'promise'});
  assert.equal((await x.agency.prepare(promise.id,'B')).reason,'daily_limit');
});

test('source change during execution rejects the received result and keeps it out of future dialogue',async t=>{
 let release;const x=fixture(t,{activityExecutor:args=>new Promise(resolve=>{release=()=>recordExploration(args).then(resolve);})});
 await x.interest();const j=await x.adopt();await x.agency.activityStart({channel:'A',id:j.id,expectedRevision:0,operationId:'source-race'});
 while(!release)await new Promise(r=>setTimeout(r,1));x.originals.get('S1').corrected=true;await release();await x.agency.activityWait(j.id);
 assert.equal((await x.agency.activityInspect({channel:'A',id:j.id})).contentUnavailable,true);
 assert.equal((await x.agency.context('A')).activities.length,0);
 assert.equal(x.db.prepare('SELECT json_extract(data,\'$.status\') AS status FROM companion_activities WHERE id=?').get(j.id).status,'failed');
});

test('startup recovers interrupted work without automatic replay; reconciliation restores a missing proposal',async t=>{
 const x=fixture(t);await x.interest();const j=await x.adopt();
 // Simulate the durable state left before a process dies, without inventing a result.
 const data=JSON.parse(x.db.prepare('SELECT data FROM companion_activities WHERE id=?').get(j.id).data);data.status='running';data.attempts=1;data.revision=1;
 x.db.prepare('UPDATE companion_activities SET data=? WHERE id=?').run(JSON.stringify(data),j.id);
 await x.reopen();let r=await x.agency.activityInspect({channel:'A',id:j.id});assert.equal(r.job.status,'interrupted');assert.equal(r.attempts.length,0);
 await x.agency.tick();r=await x.agency.activityInspect({channel:'A',id:j.id});assert.equal(r.job.status,'interrupted');
 assert.equal((await x.start(r.job)).job.status,'completed');
 const y=fixture(t);await y.interest();await y.adopt();y.db.prepare('DELETE FROM companion_activities').run();
 await y.reopen();await y.agency.tick();assert.equal((await y.agency.activityPage({channel:'A'})).items[0].status,'suggested');
});
