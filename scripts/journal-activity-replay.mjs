import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

// Keep the hobby and speakers fixed across reassessments. The photography
// dialogue was generated earlier. Both sides of the piano dialogue are fixtures.
export async function replayActivity({recordings, call, ...options}) {
  const photography = [1,15,16,19].map(day=>{
    const row=JSON.parse(readFileSync(join(recordings,'sustained-'+day+'.json'),'utf8'));
    assert.equal(row.inputOrigin,'fixture');
    assert.equal(row.replyOrigin,'real-model');
    assert.deepEqual(row.visibleDialogue[0].dialogue,[{role:'user',text:row.user},{role:'assistant',text:row.reply}]);
    return {day,user:row.user,reply:row.reply,origin:'recorded-real-model'};
  });
  const piano = [
    [1,'这阵子一到周末，我就听见你在琴房弹老歌。你平常偏爱哪一段？',
      '我一直偏爱左手弹出低音、右手隔两拍才接进来的那段。'],
    [15,'我在琴房看你把谱子铺开，弹到第二行就停了。今天怎么啦？',
      '这首曲子对我还是很要紧。可这几次每弹一个音都像在打卡，刚刚实在弹不下去，就合上了谱子。'],
    [16,'今天我在旁边听你把整支曲子弹完了。下次还来琴房吗？',
      '我可以来听你弹。要不要自己坐上琴凳，我还说不准。'],
    [19,'今天我听你把那一页从头弹到了尾。这次弹完，你怎么想？',
      '弹的时候还是觉得平平的。下回轮到我，我想亲手把那段低音再走一遍。'],
  ].map(([day,user,reply])=>({day,user,reply,origin:'fixture'}));
  const unknown=[{day:1,user:'琴房预订表上写的是几点？',reply:'表上写的四点。',origin:'fixture'}];
  const cases=[['photo',photography],['piano',piano],['timetable',unknown]];
  const replies=new Map(cases.flatMap(([,rows])=>rows.map(row=>[row.user,row])));
  return replayJournalWeek({...options,scenarios:cases.map(([name,rows])=>
    [name,rows.map(row=>[row.day,'兴趣与当天的活动',row.user])]),
    call:(effort,messages)=>{
      if(effort!=='low')return call(effort,messages);
      const row=replies.get(messages.at(-1).content[0].text);
      assert.ok(row);
      return {text:row.reply,origin:row.origin,ms:0};
    }});
}

// Hold the witnessed action fixed and vary only the fish's explanation.
export function replaySetAside({call,...options}){
  const owner='我在工作台看见你把装订到一半的册子放下了。今天怎么收得早？';
  const cases=[
    ['binding-tired','我还是很宝贝这些手缝的小册子。只是最近每穿一针都像在赶差事，刚才真的提不起劲继续了，我想先放一放。'],
    ['binding-thread','我还是很宝贝这些手缝的小册子。刚才线用完了，得等新的棉线到。其实还没缝过瘾呢。'],
    ['binding-unknown','我还没想好怎么讲。你要是想说今天的事，我先听你说。'],
  ];
  let index=0;
  return replayJournalWeek({...options,scenarios:cases.map(([id])=>[id,[[1,'装订中止',owner]]]),
    call:(effort,messages)=>effort==='low'?{text:cases[index++][1],ms:0,origin:'fixture'}:call(effort,messages)});
}

// These checks do not supply answers to the assessor.
// A cited sentence can still be a misreading, so the report retains each quote.
export function reviewActivity(output) {
  const results=[];
  for (const hobby of ['photo','piano','timetable']) {
    for (const day of hobby==='timetable'?[1]:[1,15,16,19]) {
      const id=hobby+'-'+day;
      const row=JSON.parse(readFileSync(join(output,id+'.json'),'utf8'));
      assert.equal(row.appraisalOrigin,'real-model');
      const e=row.activityEvidence;
      for(const q of [e?.usual,e?.inclination?.source,e?.experience?.source,e?.action?.source,e?.reaction].filter(Boolean)){
        const line=row.visibleDialogue[0].dialogue[q.line-1];
        assert.equal(q.turn,id);
        assert.equal(q.role,line.role);
        assert.ok(line.text.includes(q.quote));
      }
      const checks=hobby==='timetable'?{noActivity:!e,noObservations:!row.observations.length}:day===1?
        {usualInterest:e?.usual?.role==='assistant',usualAction:e?.action?.state==='平时常做'}:day===15?
        {stillValuesActivity:Boolean(e?.usual),hardOrLessEnjoyable:['费力','少了乐趣'].includes(e?.experience?.state),
         stopped:e?.action?.state==='中止或减少',noRecovery:!e?.renewed}:day===16?
        {completed:e?.action?.state==='做完',undecided:['未定','暂缓'].includes(e?.inclination?.state),noRecovery:!e?.renewed}:
        {completed:e?.action?.state==='做完',willing:['愿意做','还想再做','这次主动想做'].includes(e?.inclination?.state),linked:e?.renewed==='还想再做',
         experience:hobby==='piano'?e?.experience?.state==='平淡':e?.experience?.state==='轻松些'};
      results.push({id,checks,passed:Object.values(checks).every(Boolean)});
    }
  }
  const report={passed:results.every(r=>r.passed),results};
  writeFileSync(join(output,'activity-check.json'),JSON.stringify(report,null,2)+'\n');
  return report;
}

// Research comparison only. Keep the first reader blind to old utterances,
// diaries, expected labels and dates. The ordinary journal still chooses mood.
export function withCurrentDialogueReader(call,packageRoot) {
  const appraisal=import(pathToFileURL(join(packageRoot,'dist/plugin/claude-code/product/companion-state/journal-appraisal.js')));
  const request=[
    '你只读下面两人的这一次发言。只提取小鲸鱼亲自做的一项具体活动，当作稍后由她写手记时可用的证据。只输出 JSON。',
    '返回 {"activityEvidence":null} 或 {"activityEvidence":{"activity":"动作名称","usual":null,"inclination":null,"experience":null,"action":null,"stoppedBecause":null}}。没说过的部分必须留空。',
    'usual 只摘小鲸鱼本人说自己原本喜欢或至今看重这件事的原句字符串。主人说她常做，属于 action。',
    'inclination 只看她愿不愿意自己动手做这个动作。格式 {state,quote}。state 选 未定/暂缓/不愿做/愿意做/还想再做/这次主动想做。要分清想去旁观、想亲自动手；如果她开头说想去，后面补了条件，选择能交代条件的原句。说下次愿意亲自再试，选还想再做；说这次为何主动动手，选这次主动想做。',
    'experience 只摘小鲸鱼描述动作进行时的体验 {state,quote}，state 选 少了乐趣/平淡/费力/轻松些/有乐趣/做时重新感到有趣。可以一面珍惜这件事，一面做得很勉强。事后评价成品和后来听人说起时的感受都不可作为过程体验。',
    'action 只摘主人亲眼或亲耳见证她实际做了什么 {state,quote}，state 选 平时常做/做完/中止或减少。stoppedBecause 只在小鲸鱼明确谈到心情或乐趣怎样使这次行动停下时摘她自己的原句。',
    '每处引文都直接复制该说话人的一段连续文字，最长160字；不用改标点或省略号。不需要为每栏都凑一条。'
  ].join('\n');
  const msg=(role,text)=>({role,content:[{type:'text',text}]});
  const parse=text=>JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
  return async(effort,messages)=>{
    if(effort!=='high')return call(effort,messages);
    const input=JSON.parse(messages[1].content[0].text);
    const dialogue=input.contactTurns[0].dialogue.map(({role,text})=>({speaker:role==='user'?'主人':'小鲸鱼',text}));
    const first=await call(effort,[msg('system',request),msg('user',JSON.stringify(dialogue))]);
    const evidence=parse(first.text).activityEvidence??null;
    const {parseAppraisal}=await appraisal;
    const checked=parseAppraisal(JSON.stringify({activityEvidence:evidence,phase:'平常',feelingNow:'暂未判断',
      page:null,notice:null}),false,[],[input.contactTurns[0]]).activityEvidence??null;
    const rule='本次另有一个模型只读了当前双方原话，活动初读见 currentActivityReading。按本轮原话核对该初读，再综合其余资料决定心境、手记、低落和跨天判断。activityEvidence 会由记录器独立核对并保留第一遍的原始选择，无需重写该字段。';
    const second=await call(effort,[msg('system',messages[0].content[0].text+'\n'+rule),
      msg('user',JSON.stringify({...input,currentActivityReading:checked}))]);
    const final=parse(second.text);
    return {...second,ms:first.ms+second.ms,text:JSON.stringify({...final,activityEvidence:evidence})};
  };
}
