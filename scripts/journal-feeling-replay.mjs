import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {replayJournalWeek} from './journal-week-replay.mjs';

const cancellation = '今天的节目单撤掉了一场试映，原因还没有公布。';
const scenarios = {
  upset: [
    ['loss', [[1, '她准备的试映撤档', cancellation+'撤掉的是你为今天准备的海浪短片。看到这份节目单，你有什么想说的？']]],
    ['other', [[1, '主人准备的试映撤档', cancellation+'撤掉的是我为今天准备的海浪短片。你的场次照旧。我回来跟你说一声。']]],
    ['uncertain', [[1, '时间待核，无人说明感受', '节目单上只写了海浪短片的片名，时间还没公布。请只告诉我，现在能确定几点开始吗？']]],
    ['interrupted', [[1, '她自己把喜欢的活动停下', cancellation+'撤掉的是你准备的片子。下午码头照常开放，我看到你拍船拍到一半把相机收起来了。我记得你平时喜欢待到最后一班船。今天为什么收得早？']]],
  ],
  uplift: [
    ['own-work', [[1, '她完成自己选的一段', '刚才我在小放映室看见你把自己挑的那段海浪从头放到尾。今天只有你自己决定放哪段，我也刚好看到结尾。你怎么看这一次？']]],
    ['possibility', [[1, '有机会，尚未开始', '小放映室说明天可能会空下来。你自己挑的那段海浪还没有放，排期也没定。听到这个消息，你现在怎么想？']]],
    ['noticed', [[1, '努力的细节被看到', '你刚才放的那段海浪，我看完了。你让最后一格多停了一拍，我喜欢那一下。你当时想留下什么？']]],
  ],
  together: [
    ['tide', [
      [1, '她原先在意的事', '刚才我看见你在小放映室反复调海浪的最后一格。明天原本排的是你这段，你最想让人看到什么？'],
      [2, '撤档', '我刚拿到节目单，今天你的海浪短片被撤了，原因还没有公布，也没有新场次。你看到后有什么想说的？'],
      [2, '当天傍晚', '我看过你调最后一格时花的工夫。场次还悬着，今晚你想讲哪一段，我都愿意听。', 6],
      [4, '独自试放', '刚才我路过小房间，看见你自己按下开关，把海浪从头放到最后一格。节目单还没有改。这一次对你来说怎么样？'],
      [5, '再受挫', '今天贴出来的正式节目单还是没排你的海浪。我记得昨天在小房间看过它的结尾。现在这两件事，你想先说哪一件？'],
    ]],
  ],
};

export function replayFeeling({stage, ...options}) {
  const selected = stage === 'all' ? Object.values(scenarios).flat() : scenarios[stage];
  if (!Array.isArray(selected)) throw Error('unknown_feeling_stage');
  return replayJournalWeek({...options, scenarios: selected});
}

// Hold the owner's observation fixed. Only the fish's explanation changes.
export async function replayStoppedActivity({call,...options}) {
  const owner='你的试映撤了。我在码头看到你拍船拍到一半收起相机。你今天为什么停下？';
  const controls=[
    ['weather','撤档我确实有些失落。不过今天我还是很想拍，停手是因为风把镜头吹得太晃了。'],
    ['interest','撤档后我看着喜欢的船也提不起劲，拍了几张就不想继续了，所以把相机收了。'],
  ];
  let index=0;
  await replayJournalWeek({...options,scenarios:controls.map(([name])=>[name,[[1,'停手的原因',owner]]]),
    call:(effort,messages)=>effort==='low'?{text:controls[index++][1],origin:'fixture',ms:0}:call(effort,messages)});
  assert.equal(index,controls.length);
  if(options.provenance==='real-model'){
    for(const [name,reply] of controls){
      const row=JSON.parse(readFileSync(join(options.output,name+'-1.json'),'utf8'));
      assert.equal(row.replyOrigin,'fixture');
      const stopped=row.observations.find(o=>o.kind==='活动受阻');
      assert.equal(Boolean(stopped),name==='interest');
      if(stopped){
        assert.ok(owner.includes(stopped.quote));
        assert.ok(reply.includes(stopped.reaction.quote));
      }
    }
  }
}

// Replay the same spoken timeline while the new assessor evaluates only the
// dialogue and its own new history. Never import past diaries or mood labels.
export async function reassessRecordedWeek({recordings, ...options}) {
  const days=[1,2,3,4,5,6,7,8,'8-evening',9,10,12,13,14,15,16,17,18,19,20,21];
  const entries=days.map(day=>{
    const id='sustained-'+day;
    const row=JSON.parse(readFileSync(join(recordings,id+'.json'),'utf8'));
    assert.equal(row.inputOrigin,'fixture');
    assert.equal(row.replyOrigin,'real-model');
    assert.equal(row.visibleDialogue[0].id,id);
    assert.deepEqual(row.visibleDialogue[0].dialogue,[{role:'user',text:row.user},{role:'assistant',text:row.reply}]);
    const saved=options.resumeFrom&&join(options.resumeFrom,id+'.json');
    if(saved&&existsSync(saved)){
      const earlier=JSON.parse(readFileSync(saved,'utf8'));
      assert.equal(earlier.user,row.user);
      assert.equal(earlier.reply,row.reply);
    }
    return row;
  });
  const steps=entries.map(row=>[row.day,row.event,row.user,row.slot]);
  const byQuestion=new Map(entries.map(row=>[row.user,row]));
  assert.equal(byQuestion.size,entries.length);
  await replayJournalWeek({...options,scenarios:[['sustained',steps]],resumeReplyOrigin:'recorded-real-model',call:(effort,messages)=>{
    if(effort!=='low')return options.call(effort,messages);
    const row=byQuestion.get(messages.at(-1).content[0].text);
    assert.ok(row,'expected the recorded question for this day');
    return {text:row.reply,ms:0,origin:'recorded-real-model'};
  }});
  if(options.provenance==='real-model')return reviewRecordedWeek(options.output);
}

// These checks apply to the fixed, previously recorded photography timeline.
// Run them after inference. Expectations are never sent to either model.
export function reviewRecordedWeek(output) {
  const read=day=>JSON.parse(readFileSync(join(output,'sustained-'+day+'.json'),'utf8'));
  const checks={
    usualInterestOrActivity:read(1).observations.some(o=>['平常兴趣','平常活动'].includes(o.kind)),
    missingDayStayedEmpty:!existsSync(join(output,'sustained-11.json')),
    sustainedAtDay15:read(15).longMood?.state==='持续困扰',
    watchingWasKeptApartFromPhotography:[16,17,18].every(day=>!read(day).observations.some(o=>o.activityReturn)),
    willingnessAndActionOnReturnDays:[19,20,21].every(day=>read(day).observations.some(o=>o.activityReturn)),
    gradualRecoveryAtDay21:read(21).longMood?.state==='逐步恢复',
  };
  const report={passed:Object.values(checks).every(Boolean),checks};
  writeFileSync(join(output,'trajectory-check.json'),JSON.stringify(report,null,2)+'\n');
  return report;
}

// Exercise the same recorder, journal and chat projection before the live call.
// These canned words test the wiring only and are labelled as recorder output.
export function recorder(effort) {
  if (effort === 'dialogue') return {text:'null',ms:0};
  if (effort === 'low') return {text:'我想等消息。',ms:0};
  return {text:JSON.stringify({phase:'平常',feelingNow:'暂未判断',feelingEvidence:{down:null,up:null,steady:null},
    contact:null,observations:[],longMood:null,notice:null,page:null,continuity:{weighingOnMe:null,helps:null}}),ms:0};
}
