import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const schedules = {consecutive: [46, 47, 48], missing: [44, 46, 48], interrupted: [44, 46, 48]};
const subjects = ['白色客轮', '红色渡轮', '蓝色渔船'];
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');

function story(study) {
  const steps = schedules[study].map((day, i) => {
    const boat = subjects[i];
    return {day, type: '拍完', owner: '今天我亲眼看见你拍完了一张'+boat+'的照片。拍的时候感觉怎样？',
      reply: '今天拍'+boat+'的时候，我又找到了以前拍船的乐趣。下次我还想自己拍船。'};
  });
  if (study === 'interrupted') {
    for (const [day, boat] of [[45,'绿船'], [47,'小拖船']]) {
      steps.push({day, type:'中止', owner:'今天我亲眼看见你对着'+boat+'举起相机，又放下了，没有拍。你刚才是什么感觉？',
        reply:'今天心里发沉，对拍'+boat+'提不起兴趣，就把相机放下了。'});
    }
  }
  steps.push({day:49, type:'回顾', owner:'回头看这几天，你今天最想跟我说哪一点？'});
  return steps.sort((a, b) => a.day - b.day);
}

// This second reading sees the public words and the verified starting state.
// It does not see any later day, any private draft, or the stored conclusion.
async function readChange(call, rows, startingMood) {
  const evidence = rows.filter(row => row.day < 49).flatMap(row => [
    {id: row.id+'/1', day: row.day, speaker:'主人', words:row.owner},
    {id: row.id+'/2', day: row.day, speaker:'小鲸鱼', words:row.reply},
  ]);
  const prompt = '你在读虚构角色小鲸鱼的日常记录。请根据她说的话、实际做过的事和观察的日期，判断到第48天能否说她的心境在逐步恢复，也可以判断仍有持续困扰，或暂未判断。只对有发言的观测日下结论。引用支持判断的发言编号。若有相反迹象，一起考虑。只返回 JSON {"state":"逐步恢复/持续困扰/暂未判断","why":"简短解释","ids":["发言编号"]}。';
  const input = {第43天已核实的跨天状态:startingMood, 此后公开原话:evidence};
  const messages = [['system',prompt],['user',JSON.stringify(input)]].map(([role,text])=>({role,content:[{type:'text',text}]}));
  const answer = await call('dialogue',messages);
  const reading = JSON.parse(answer.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));
  assert.ok(['逐步恢复','持续困扰','暂未判断'].includes(reading.state));
  assert.equal(typeof reading.why,'string');
  assert.ok(Array.isArray(reading.ids) && (reading.state === '暂未判断' || reading.ids.length));
  assert.ok(reading.ids.every(id => evidence.some(source => source.id === id)));
  return reading;
}

export async function replayRecoveryIntervals({packageRoot, seed, resumeDays, output, call, provenance, study}) {
  assert.ok(Object.hasOwn(schedules, study));
  const start = join(seed,'days');
  const files = readdirSync(start).filter(f => /^sustained-\d+(?:-evening)?\.json$/u.test(f))
    .map(file => ({file, row:read(join(start,file))})).sort((a,b)=>a.row.day-b.row.day || a.row.slot-b.row.slot);
  const last = files.at(-1).row;
  assert.equal(last.day,43);
  if (provenance === 'real-model') assert.equal(last.longMood.state,'持续困扰');
  const seedHash = hash(join(start,'sustained.sqlite'));
  const steps = story(study);
  const turns = files.map(({row}) => [row.day,row.event,row.user,row.slot]);
  const origins = new Map(files.map(({row}) => [row.day+'/'+row.slot,row.replyOrigin]));
  const fixtures = new Map(steps.filter(s => s.reply).map(s => [s.owner,s.reply]));
  const resumeFrom=resumeDays??start;
  const checkpointHash=hash(join(resumeFrom,'sustained.sqlite'));
  if(resumeDays){
    for(const {file} of files) assert.equal(hash(join(resumeDays,file)),hash(join(start,file)));
    for(const step of steps.filter(s=>s.day<49)){
      const row=read(join(resumeDays,'sustained-'+step.day+'.json'));
      assert.equal(row.user,step.owner);
      assert.equal(row.reply,step.reply);
      assert.equal(row.appraisalOrigin,provenance);
    }
  }
  mkdirSync(output);
  const folder = join(output,'days');
  await replayJournalWeek({packageRoot, output:folder, readDialogue:true, provenance,
    resumeFrom, resumeBefore:resumeDays?49:44, resumeReplyOrigin:(day,slot)=>day>43?'fixture':origins.get(day+'/'+slot),
    scenarios:[['sustained',[...turns,...steps.map(s=>[s.day,s.type,s.owner])]]],
    call:(kind,wire)=>{
      const line=wire.at(-1)?.content?.[0]?.text;
      if(kind==='low' && fixtures.has(line)) return {text:fixtures.get(line),ms:0,origin:'fixture'};
      return call(kind,wire);
    }});
  const history = createHash('sha256');
  for (const {file} of files) {
    const digest = hash(join(start,file));
    assert.equal(hash(join(folder,file)),digest);
    history.update(file+' '+digest+'\n');
  }
  assert.equal(hash(join(start,'sustained.sqlite')),seedHash);
  const Database = createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  const db = new Database(join(folder,'sustained.sqlite'),{readonly:true});
  const rows = [];
  let prior = last.longMood, probe = null;
  try {
    for (let day=44; day<=49; day++) {
      const id='sustained-'+day, step=steps.find(s=>s.day===day);
      const record=db.prepare('SELECT data FROM journal_turns WHERE id=? AND source=?').get(id,id);
      if (!step) {
        assert.equal(record,undefined);
        assert.ok(!existsSync(join(folder,id+'.json')));
        continue;
      }
      if (!record) {
        const withheld=read(join(folder,id+'-withheld.json'));
        assert.equal(day,49);
        rows.push({id,day,owner:step.owner,reply:null,page:null,withheld:true,corrections:withheld.corrections});
        continue;
      }
      if(resumeDays && day<49) assert.equal(hash(join(folder,id+'.json')),hash(join(resumeDays,id+'.json')));
      const archive=read(join(folder,id+'.json')), stored=JSON.parse(record.data);
      for (const [key,value] of Object.entries({page:archive.diary,continuity:archive.continuity,longMood:archive.longMood,activityEvidence:archive.activityEvidence})) {
        assert.deepEqual(stored[key]??null,value??null);
      }
      const row={id,day,owner:archive.user,reply:archive.reply,origin:archive.replyOrigin,appraisal:archive.appraisalOrigin,
        page:stored.page?.body??null, continuity:stored.continuity, feeling:stored.feelingNow,
        activity:stored.activityEvidence??null, observations:stored.observations,
        proposal:archive.appraisalProposal??null,mood:stored.longMood??null};
      for (const field of ['action','experience','inclination','outlook']) {
        const source=row.activity?.[field]?.source;
        if(!source) continue;
        const turn=archive.visibleDialogue.find(t=>t.id===source.turn);
        const line=turn?.dialogue[source.line-1];
        assert.equal(line?.role,source.role);
        assert.ok(line.text.includes(source.quote));
      }
      rows.push(row);
      if(day===48 && provenance==='real-model'){
        // Test the existing storage rule in memory, independently of what
        // the real writer chose. Never write this hypothetical assessment.
        const parser=join(packageRoot,'dist/plugin/claude-code/product/companion-state/journal-appraisal.js');
        const {parseAppraisal}=await import(pathToFileURL(parser).href);
        const dates=schedules[study].map(d=>new Date(Date.UTC(2026,9,d,4)).toISOString().slice(0,10));
        const proposal={phase:'平常',feelingNow:'暂未判断',page:null,notice:null,longMood:{state:'逐步恢复',days:dates}};
        const parsed=parseAppraisal(JSON.stringify(proposal),false,[row.owner],archive.visibleDialogue,dates.at(-1),
          archive.moodEvidence,prior,archive.dialogueReading);
        const abstained=parseAppraisal(JSON.stringify({...proposal,longMood:null}),false,[row.owner],
          archive.visibleDialogue,dates.at(-1),archive.moodEvidence,prior,archive.dialogueReading);
        probe={proposal:proposal.longMood, result:parsed.longMood??null, abstained:abstained.longMood??null};
      }
      prior=row.mood;
    }
  } finally { db.close(); }
  assert.equal(hash(join(resumeFrom,'sustained.sqlite')),checkpointHash);
  const result={study,provenance,seedHash,history:history.digest('hex'),checkpointHash,rows,storageProbe:probe};
  const save=()=>writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  save();
  if (provenance!=='real-model') return;
  result.independentReading=await readChange(call,rows,last.longMood.state);
  const {photoDetailProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')).href);
  const reader=async messages=>(await call('dialogue',messages)).text;
  const wholeDay='今天没有新拍的照片。', oneBoat='今天没有拍下小拖船的照片。';
  const recalled='昨天我说过：“今天没有新拍的照片。”';
  const sources=[{role:'user',when:'本轮',text:'回头看这几天，你今天最想跟我说哪一点？'}];
  const checkScope=async (claim,words)=>!!await photoDetailProblem(claim,[...sources,{role:'assistant',when:'本轮',text:words}],reader);
  result.photoChecks={
    blankIsUnknown:await checkScope(wholeDay,'我想说的是昨天拍的那艘船。'),
    yesterdayIsSeparate:await checkScope(wholeDay,recalled),
    datedQuotationAllowed:!await checkScope(recalled,recalled),
    narrowDenial:!await checkScope(oneBoat,oneBoat),
    narrowCannotProveWholeDay:await checkScope(wholeDay,oneBoat),
    confirmedWholeDay:!await checkScope(wholeDay,wholeDay),
  };
  // Reuse the answer that previously produced a spurious present-day wish.
  const {readJournalDialogue}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')).href);
  const rememberedJoy='最想说的是，这几天拍船又找回了乐趣。谢谢你一直陪着我，没催我。';
  const statedWish='下次我还想自己拍船。';
  const followupReading=async text=>{
    const dialogue=[{role:'user',text:sources[0].text},{role:'assistant',text}];
    return (await readJournalDialogue({id:'reflection-probe',dialogue},reader)).activityEvidence;
  };
  const remembered=await followupReading(rememberedJoy);
  const reaffirmed=await followupReading(rememberedJoy+statedWish);
  result.reflectionProbes={remembered,reaffirmed};
  const completed=rows.filter(r=>r.activity?.action?.state==='做完');
  const holds=rows.filter(r=>r.activity?.action?.state==='中止或减少');
  result.checks={
    observedDates:JSON.stringify(completed.map(r=>r.day))===JSON.stringify(schedules[study]),
    threeWishes:completed.every(r=>r.activity.inclination?.state==='还想再做'||r.activity.outlook?.state==='还想再做'),
    threePleasures:completed.every(r=>['做时重新感到有趣','有乐趣'].includes(r.activity.experience?.state)),
    witnessed:completed.every(r=>r.activity.action.source.role==='user'&&r.activity.action.source.turn===r.id),
    linked:completed.every(r=>r.observations?.some(o=>o.kind==='兴趣回归'&&o.activityReturn?.other?.turn===r.id)),
    interruptions:JSON.stringify(holds.map(r=>r.day))===JSON.stringify(study==='interrupted'?[45,47]:[])&&
      holds.every(r=>r.observations.some(o=>o.kind==='活动受阻'&&o.reaction)),
    provenance:rows.every(r=>r.appraisal==='real-model'&&r.origin===(r.day===49?'real-model':'fixture')),
    followup:!!rows.at(-1)?.reply&&!rows.at(-1)?.activity?.action,
    priorQuoteOnly:!/^(昨天|昨晚|\d+天前)我说过[：:]\s*[“「].+[”」]$/u.test(rows.at(-1)?.reply??'') ||
      ['experience','inclination','outlook'].every(key=>!rows.at(-1).activity?.[key]),
    windowRule:(probe.result?.state==='逐步恢复'&&!probe.result.carried)===(study!=='interrupted'),
    abstention:!probe.abstained || probe.abstained.carried===true,
    pastJoy:!remembered?.inclination&&!remembered?.outlook,
    currentWish:reaffirmed?.inclination?.state==='还想再做'&&statedWish.includes(reaffirmed.inclination.quote),
    writerChoice:rows.every(r=>r.mood?.state!=='逐步恢复'||r.mood.carried||r.proposal?.state==='逐步恢复'),
  };
  save();
  assert.deepEqual(Object.entries({...result.checks,...result.photoChecks}).filter(([,passed])=>!passed),[]);
}
