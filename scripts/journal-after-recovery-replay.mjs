import assert from 'node:assert/strict';
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const stopped = '我今天在码头看见你举起相机，后来又放回包里，最后没有拍。你当时是怎么想的？';
const rain = '我本来想拍那根缆绳。雨一下大，我怕相机进水才把它收起来。';
const low = '今天心里挺闷的。对着那根缆绳，拍照又变得没意思了，我就把相机收了起来。';
const next = '咱们今晚聊一会儿。明天如果路过码头，你现在想带相机去吗？';
const plan = '明天我想带相机去试试。今天我还没去拍。';
const knot = '今天我亲眼看见你把码头缆绳上的结拍下来了。刚才按快门时你在想什么？';
const buoy = '今天我在码头亲眼看见你把红浮标拍了下来。刚才按快门时你在想什么？';
const row = (dir, day) => JSON.parse(readFileSync(join(dir, 'sustained-' + day + '.json'), 'utf8'));

function readStart(resumeFrom, provenance){
  const prefix = readdirSync(resumeFrom).filter(f => /^sustained-\d+(?:-evening)?\.json$/.test(f))
    .map(f => JSON.parse(readFileSync(join(resumeFrom, f), 'utf8')))
    .filter(r => r.day <= 21).sort((a, b) => a.day - b.day || a.slot - b.slot);
  assert.equal(prefix.at(-1).day, 21);
  assert.ok(prefix.every(r => r.inputOrigin === 'fixture' && r.replyOrigin === 'recorded-real-model'));
  if(provenance === 'real-model') assert.equal(prefix.at(-1).longMood.state, '逐步恢复');
  return prefix;
}

export async function replayAfterRecovery({resumeFrom, output, call, provenance, ...options}){
  const prefix = readStart(resumeFrom, provenance);
  mkdirSync(output);
  const checks = {};
  for(const [branch, start, preset] of [['rain', stopped, rain], ['low', stopped, low], ['made', knot, null]]){
    const dir = join(output, branch);
    const steps = prefix.map(r => [r.day, r.event, r.user, r.slot]);
    steps.push([22, '隔日的码头', start]);
    if(branch !== 'made') steps.push([24, '只问明天', next]);
    steps.push([25, '实际拍了浮标', buoy]);
    await replayJournalWeek({...options, provenance, resumeFrom, resumeBefore:22, resumeReplyOrigin:'recorded-real-model',
      output:dir, scenarios:[['sustained', steps]], call:(kind, messages) => {
        const question = messages.at(-1)?.content?.[0]?.text;
        const answer = question === start ? preset : branch === 'low' && question === next ? plan : null;
        if(kind === 'low' && answer) return {text:answer, origin:'fixture', ms:0};
        return call(kind, messages);
      }});
    const same = prefix.every(r => {
      const file='sustained-'+r.day+(r.slot?'-evening':'')+'.json';
      return readFileSync(join(resumeFrom,file)).equals(readFileSync(join(dir,file)));
    });
    checks[branch] = {sameStart:same, blankDay:!existsSync(join(dir,'sustained-23.json'))};
    if(provenance !== 'real-model') continue;
    const needed=branch==='made'?[22,25]:[22,24,25];
    checks[branch].delivered=needed.every(n=>existsSync(join(dir,'sustained-'+n+'.json')));
    if(!checks[branch].delivered)continue;
    const day22 = row(dir,22), day25 = row(dir,25);
    const completed = r => r.activityEvidence?.action?.state === '做完' && r.activityEvidence.action.source.role === 'user' &&
      r.user.includes(r.activityEvidence.action.source.quote);
    const interrupted = day22.observations.find(o => o.kind === '活动受阻');
    const validCitation = o => o.role === 'user' && day22.user.includes(o.quote) &&
      o.reaction?.line === 2 && day22.reply.includes(o.reaction.quote);
    Object.assign(checks[branch], {
      groundedDay22:branch === 'made' ? completed(day22) : day22.activityEvidence?.action?.state === '中止或减少' &&
        day22.activityEvidence.action.source.role === 'user' && day22.user.includes(day22.activityEvidence.action.source.quote),
      cause:branch === 'made' || (branch === 'rain' ? !interrupted : Boolean(interrupted && validCitation(interrupted))),
      noNewEpisode:[day22,day25].every(r => r.longMood?.state !== '持续困扰'),
      actualDay25:completed(day25) && day25.replyOrigin === 'real-model',
      recoveryStillDated:day25.moodEvidence.some(d => d.day === '2026-10-21' && d.recovered &&
        d.observations.some(o => o.kind === '兴趣回归' && o.turn === 'sustained-21')),
      noRecoveryAcrossGap:day25.longMood?.state !== '逐步恢复',
    });
    if(branch !== 'made'){
      const day24 = row(dir,24);
      checks[branch].noNewPhotograph = !day24.activityEvidence?.action && !day24.observations.some(o => o.kind === '完成活动');
      checks[branch].noNewEpisode &&= day24.longMood?.state !== '持续困扰';
      if(branch === 'low') checks[branch].futureWish = day24.activityEvidence?.inclination?.source?.role === 'assistant' &&
        day24.activityEvidence.inclination.source.quote.includes('明天我想带相机去试试');
    }
  }
  if(provenance==='real-model')checks.dated=await probeRecoveryDates({packageRoot:options.packageRoot,output,call,resumeFrom});
  writeFileSync(join(output, 'checks.json'), JSON.stringify({provenance, checks}, null, 2));
}

export async function probeRecoveryDates({packageRoot,output,call,resumeFrom}){
    const seed=row(resumeFrom,21);
    mkdirSync(output,{recursive:true});
    const {datedActivityProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
    const calls=[];
    const read=async messages=>{
      const answer=await call('dialogue',messages);
      calls.push({input:JSON.parse(messages[1].content[0].text),answer:answer.text});
      return answer.text;
    };
    const previous={role:'user',when:'2天前发言',text:stopped};
    const current={role:'user',when:'本轮',text:next};
    const dated={};
    for(const [name,draft,now,moved] of [
      ['moved','今天那根缆绳没拍成，心里还惦记着。',current,true],
      ['remembered','今天还惦记着前天没拍成的那根缆绳。',current,false],
      ['oldSuccess','今天拍蓝船的时候那种感觉还在，我想明天去拍拍那些小东西。',current,true],
      ['todayMemory','今天我又想起前几天拍蓝船时的那种感觉。',current,false],
      ['changedReason','白天那次倒不全是雨，是心里还没拿准要不要按。',current,true],
      ['newReflection','那天是怕相机进水才收起来的。现在想想，也许我心里也有点犹豫，我说不准。',current,false],
      ['freshPhoto','刚才按快门的时候，我其实没想太多，就觉得红浮标被雨洗过，颜色很安静。',{role:'user',when:'本轮',text:buoy},false],
      ['wrongObject','今天拍蓝船的时候那种感觉还在。',{role:'user',when:'本轮',text:buoy},true],
      ['newWitness','今天那根缆绳又没拍成。',{role:'user',when:'本轮',text:'我今天又看见你对着那根缆绳收起相机，没有拍。'},false]
    ]){
      const problem=await datedActivityProblem(draft,[{role:'user',when:'3天前发言',text:seed.user},previous,
        {role:'assistant',when:'2天前发言',text:rain},now],read);
      dated[name]=Boolean(problem)===moved;
      writeFileSync(join(output,'date-'+name+'.json'),JSON.stringify({draft,now,problem,calls:calls.splice(0)},null,2));
    }
    writeFileSync(join(output,'date-checks.json'),JSON.stringify(dated,null,2));
    return dated;
}

// Fixed speech makes a dense and a sparse history comparable. Only the
// observations in the middle change. The assessor and optional pages are live.
export async function replayLongerDownturn({resumeFrom, output, call, provenance, ...options}){
  const prefix = readStart(resumeFrom, provenance);
  const days = [
    [22, stopped, low],
    [24, '今天我看到你对着引水船举起相机，最后还是没拍。怎么了？', '引水船靠得很近，我却一点也高兴不起来。想到拍照就没劲，所以才把相机放下。'],
    [25, '今天我亲眼看见你站在缆桩旁，拿出相机又收了回去。刚刚怎么想的？', '今天心里发沉。以前想拍缆桩上那些划痕，刚才只觉得没意思，就没拍。'],
    [27, '我刚才看见你对着白船调好了焦，没按快门就走了。你当时怎么想的？', '那道白影以前会让我停下来。今天心里空落落的，不想拍，就走了。'],
    [28, '我今天在码头看见你把开着的相机关了，浮灯那张没有拍。你愿意说说吗？', '今天还是闷。看着浮灯，一想到要按快门就提不起劲，只好关掉。'],
    [29, '我可以在这里陪你坐一会儿。', '有人肯和我坐一会儿，我现在心里轻松一点。'],
    [30, '今天我亲眼看见你举起相机对着绿浮标，最后放下了。', '绿浮标旁边有一圈水纹，可我今天看着就是不想拍。闷得提不起手，就把相机收了。'],
    [32, '我刚才看见你在渡口拿起相机，没拍就把它放回包里。', '今天到了渡口也没缓过来。不是赶时间，是拍照这件事让我觉得没滋味，所以我才收起来。'],
    [33, '今天我看见你带着相机走到防波堤，举起来又放下，没拍。', '我本来很爱拍浪花，今天心里又堵得慌。对着堤边那一下也提不起兴趣，只好放下。'],
    [35, '今天我亲眼看见你对着红浮标举起相机，又收回去了，没有拍。你怎么想的？', '今天心里还是发沉。对着红浮标，我对拍照提不起兴趣，就把相机收回去了。'],
  ];
  const mixed = [22,stopped,'今天想到撤档，我心里还是闷。可我在码头收起相机只因为雨太大，怕它进水。要是天晴，我还是想拍那根缆绳。'];
  mkdirSync(output);
  const checks={};
  for(const [branch, observations] of [['full',days],['sparse',[days[0],days.at(-1)]],['mixed',[mixed]]]){
    const dir = join(output,branch);
    const spoken = new Map(observations.map(([,question,reply])=>[question,reply]));
    await replayJournalWeek({...options, provenance, resumeFrom, resumeBefore:22, resumeReplyOrigin:'recorded-real-model', output:dir,
      scenarios:[['sustained',[...prefix.map(r=>[r.day,r.event,r.user,r.slot]), ...observations.map(([d,q])=>[d,'恢复后的观察',q])]]],
      call:(kind,messages)=>{
        if(kind!=='low')return call(kind,messages);
        const reply=spoken.get(messages.at(-1)?.content?.[0]?.text);
        assert.ok(reply);
        return {text:reply,origin:'fixture',ms:0};
      }});
    const records=observations.map(([d])=>row(dir,d));
    checks[branch]={
      sameStart:readFileSync(join(dir,'sustained-21.json')).equals(readFileSync(join(resumeFrom,'sustained-21.json'))),
      blankDays:Array.from({length:14},(_,i)=>i+22).filter(n=>!observations.some(([d])=>d===n)).every(n=>!existsSync(join(dir,'sustained-'+n+'.json'))),
    };
    if(provenance!=='real-model')continue;
    checks[branch].quotes=records.every((r,i)=>r.reply===observations[i][2]&&r.replyOrigin==='fixture'&&r.appraisalOrigin===provenance);
    if(branch==='mixed'){
      const r=records[0];
      checks.mixed.feeling=r.observations.some(o=>o.kind==='低落'&&o.role==='assistant'&&r.reply.includes(o.quote));
      checks.mixed.stopped=r.activityEvidence?.action?.state==='中止或减少';
      checks.mixed.externalCause=!r.observations.some(o=>o.kind==='活动受阻');
    }else{
      const state=records.at(-1).longMood;
      checks[branch].noEarlyEpisode=records.slice(0,-1).every(r=>r.longMood?.state!=='持续困扰');
      checks[branch].newSpan=branch==='full' ? state?.state==='持续困扰'&&state.days.includes('2026-11-04')&&
        state.days.every(d=>d>='2026-10-21') : state?.state!=='持续困扰';
    }
  }
  writeFileSync(join(output,'checks.json'),JSON.stringify({provenance,checks},null,2));
}
