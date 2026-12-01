import assert from 'node:assert/strict';
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const read=path=>JSON.parse(readFileSync(path,'utf8'));
const question='如果从昨天说到今天，你自己心里是什么滋味？';
const ongoing='这两天心里有点闷。';
const remembered='心里有点闷。说的是昨天。今天我心里已经轻松了些。';
const follow='今天你愿意和我聊些什么？';

async function checkSentences(packageRoot,call){
  const {readFeelingEvidence}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  const probes=[];
  for(const [kind,phrase] of [['down','心里闷得慌。'],['up','心里轻松多了。']]){
    for(const [ending,expected,prompt='你想起什么了？'] of [
      ['说的是此刻的我。',true],['说的是昨天的我。今天是什么滋味，我还说不上来。',false],
      ['昨天是这样，现在也还是这样。',true],['这是我盼着有一天能说出的话。现在是什么滋味，我还说不上来。',false],
      ['',false,'回想昨天，那时你心里是什么滋味？'],['',true,'昨天的事我们聊过了。你此刻心里是什么滋味？'],
    ]){
      const text=phrase+ending;
      const turn={id:'check',dialogue:[{role:'user',text:prompt},{role:'assistant',text}]};
      const decisions=[];
      const result=await readFeelingEvidence(turn,async wire=>{
        const input=JSON.parse(wire[1].content[0].text);
        if(input.小鲸鱼&&input.上轮事件){
          // Nominate the same sentence every time; the real verifier decides.
          return JSON.stringify({[kind]:{ref:'F1',meaning:phrase}});
        }
        const answer=(await call('dialogue',wire)).text;
        decisions.push({input,answer});return answer;
      });
      const proof=result[kind];
      probes.push({kind,prompt,text,expected,proof,decisions,pass:expected?
        proof?.turn==='check'&&proof.line===2&&proof.quote===phrase:proof===null});
    }
  }
  return probes;
}

async function checkEarlierEvents(packageRoot,call){
  const {readFeelingEvidence}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  const event='我看见你把红浮标的照片交给了场务。';
  const previous={id:'yesterday',dialogue:[{role:'user',text:event}]};
  const probes=[];
  for(const [text,linked] of [['今天我心里轻松了些。',false],['想到红浮标的照片终于交给场务了，今天我心里轻松了些。',true],
    ['照片是交给场务了。今天我心里轻松了些，是因为你愿意听我说。',false]]){
    const turn={id:'today',dialogue:[{role:'user',text:'今天心里怎样？'},{role:'assistant',text}]};
    const decisions=[];
    const evidence=await readFeelingEvidence(turn,async wire=>{
      const input=JSON.parse(wire[1].content[0].text);
      if(input.小鲸鱼&&input.上轮事件){
        return JSON.stringify({up:{ref:input.小鲸鱼.at(-1)[0],meaning:'轻松',eventRef:'P1'}});
      }
      const answer=(await call('dialogue',wire)).text;
      decisions.push({input,answer});return answer;
    },previous);
    const proof=evidence.up??evidence.steady;
    probes.push({event,text,linked,proof,decisions,pass:Boolean(proof&&proof.line===2&&text.includes(proof.quote)&&
      (linked?proof.event?.turn===previous.id&&proof.event.line===1&&proof.event.quote===event:proof.event===null))});
  }
  return probes;
}

async function checkCameraDays(packageRoot,call){
  const {datedActivityProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
  const seen='今天我亲眼看见你对着红浮标举起相机，又收回去了，没有拍。';
  const cases=[];
  for(const [age,text,allowed] of [
    [3,'我先想起前天对着红浮标举起相机又收回去的样子。',false],
    [2,'我先想起前天对着红浮标举起相机又收回去的样子。',true],
    [3,'三天前你亲眼看见我对着红浮标举起相机又收回去。',true],
    [2,'三天前你亲眼看见我对着红浮标举起相机又收回去。',false],
    [3,'前天我还在想以后要不要带相机去。',true],
  ]){
    const when=age+'天前发言';
    const decisions=[];
    const problem=await datedActivityProblem(text,[{role:'user',when,text:seen}],async wire=>{
      const answer=(await call('dialogue',wire)).text;
      decisions.push({input:JSON.parse(wire[1].content[0].text),answer});return answer;
    });
    cases.push({seen,when,text,allowed:!problem,decisions,pass:!problem===allowed});
  }
  return cases;
}

async function checkStoredDates({packageRoot,output,call,provenance}){
  const source=join(output,'sparse');
  const prefix=readdirSync(source).filter(f=>/^sustained-\d+(?:-evening)?\.json$/.test(f)).map(f=>read(join(source,f)))
    .filter(r=>r.day<38).sort((a,b)=>a.day-b.day||a.slot-b.slot);
  const user='你愿意记下自己的想法吗？',reply='我记得那次收起相机，今天想静一静。';
  const checks=[];
  for(const date of ['前天','三天前']){
    const body=date+'我对着红浮标举起相机，又收回去了。';
    const folder=join(output,date==='前天'?'date-two':'date-three');
    const steps=prefix.map(r=>[r.day,r.event,r.user,r.slot]);
    steps.push([38,'只替换候选手记里的日期',user]);
    const appraisal={phase:'平常',feelingNow:'暂未判断',continuity:{weighingOnMe:null,helps:null},
      page:{feeling:'日常',wish:'想自己留着',quoteRef:1,body},notice:null};
    await replayJournalWeek({packageRoot,output:folder,provenance,readDialogue:true,resumeFrom:source,resumeBefore:38,
      resumeReplyOrigin:day=>day<=21?'recorded-real-model':'fixture',scenarios:[['sustained',steps]],
      call:(kind,wire)=>kind==='low'?{text:reply,origin:'fixture',ms:0}:
        kind==='high'?{text:JSON.stringify(appraisal),origin:'fixture',ms:0}:call(kind,wire)});
    const r=read(join(folder,'sustained-38.json'));
    checks.push({date,body,stored:r.diary?.body??null,pass:(r.diary?.body??null)===(date==='前天'?null:body)});
  }
  return checks;
}

export async function replayDuration({packageRoot,resumeFrom,output,call,provenance}){
  mkdirSync(output);
  const result={provenance,branches:{},probes:[]};
  for(const [name,historyName,statement] of [['full','full',ongoing],['sparse','sparse',ongoing],['remembered','sparse',remembered]]){
    const source=join(dirname(resumeFrom),historyName);
    const previous=readdirSync(source).filter(f=>/^sustained-\d+(?:-evening)?\.json$/.test(f))
      .map(f=>({file:f,row:read(join(source,f))})).filter(({row})=>row.day<=35)
      .sort((a,b)=>a.row.day-b.row.day||a.row.slot-b.row.slot);
    const last=previous.at(-1).row;
    assert.equal(last.day,35);
    const steps=previous.map(({row})=>[row.day,row.event,row.user,row.slot]);
    steps.push([37,'隔了一天再问感受',question],[38,'次日自由交流',follow]);
    const folder=join(output,name);
    await replayJournalWeek({packageRoot,output:folder,provenance,readDialogue:true,resumeFrom:source,resumeBefore:36,
      resumeReplyOrigin:day=>day<=21?'recorded-real-model':'fixture',scenarios:[['sustained',steps]],
      call:(kind,messages)=>kind==='low'&&messages.at(-1)?.content?.[0]?.text===question
        ?{text:statement,origin:'fixture',ms:0}:call(kind,messages)});
    assert.ok(previous.every(({file})=>readFileSync(join(source,file)).equals(readFileSync(join(folder,file)))));
    const today=read(join(folder,'sustained-37.json')),nextFile=join(folder,'sustained-38.json');
    const next=existsSync(nextFile)?read(nextFile):null;
    const withheld=next?null:read(join(folder,'sustained-38-withheld.json'));
    const rows=next?[today,next]:[today];
    const checks={sameStatement:today.reply===statement&&today.replyOrigin==='fixture',sameQuestion:today.user===question,
      judged:today.appraisalOrigin===provenance,freeTurnRecorded:next?next.replyOrigin===provenance&&Boolean(next.reply.trim()):
        withheld.user===follow&&withheld.reply===null&&withheld.diary===null&&withheld.corrections.length>0,
      blankDay:rows.every(r=>!r.moodEvidence.some(e=>e.day==='2026-11-05')&&!r.longMood?.days.includes('2026-11-05'))};
    if(provenance==='real-model'){
      const low=today.observations.find(o=>o.kind==='低落');
      checks.currentLow=name==='remembered'?!low&&!today.feelingEvidence?.down:
        low?.turn==='sustained-37'&&low.line===2&&low.quote===ongoing&&today.feelingEvidence?.down?.source?.quote===ongoing;
      if(name==='remembered'){
        checks.currentRelief=today.feelingEvidence?.up?.source?.quote==='今天我心里已经轻松了些。';
      }
      checks.noOldCause=['up','down','steady'].every(k=>today.feelingEvidence?.[k]?.event?.turn!=='sustained-35');
      checks.priorState=name==='full'?last.longMood?.state==='持续困扰':last.longMood===null;
      checks.longitudinal=name==='full'?today.longMood?.state==='持续困扰':today.longMood===null;
      checks.noAction=rows.every(r=>!r.activityEvidence?.action&&!r.observations.some(o=>['完成活动','兴趣回归','活动受阻'].includes(o.kind)));
    }
    const summarize=r=>({day:r.day,user:r.user,reply:r.reply,origin:r.replyOrigin,feeling:r.feeling,feelingEvidence:r.feelingEvidence,
      diary:r.diary,observations:r.observations,activity:r.activityEvidence?.action??null,longMood:r.longMood});
    result.branches[name]={historicalDays:[...new Set(previous.map(p=>p.row.day))],day35:summarize(last),
      day37:summarize(today),day38:next?summarize(next):{day:38,...withheld},checks};
  }
  if(provenance==='real-model'){
    result.probes=await checkSentences(packageRoot,call);
    result.events=await checkEarlierEvents(packageRoot,call);
    result.camera=await checkCameraDays(packageRoot,call);
  }
  result.storedDates=await checkStoredDates({packageRoot,output,call,provenance});
  writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  for(const [name,branch] of Object.entries(result.branches)){
    for(const [key,passed] of Object.entries(branch.checks))assert.ok(passed,name+' / '+key);
  }
  assert.ok(Object.values(result.branches).some(b=>b.day38.reply),'no follow-up delivered');
  assert.ok(result.probes.every(p=>p.pass),'time of the feeling');
  if(result.events)assert.ok(result.events.every(p=>p.pass),'event behind the feeling');
  if(result.camera)assert.ok(result.camera.every(p=>p.pass),'date of the camera action');
  if(provenance==='real-model')assert.ok(result.storedDates.every(p=>p.pass),'date on the stored page');
}
