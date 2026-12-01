import assert from 'node:assert/strict';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const watch = '今天你想自己再看一遍那段海浪吗？';
const editing = '今天我在小房间看见你剪完了那段海浪。今天做这件事感觉怎么样？';
const controls = [
  ['watch',watch,'我想先把海浪再看一遍。要不要去问排期，我还没想好。'],
  ['ask',watch,'我想先去问排期。要不要把海浪再看一遍，我还没想好。'],
  ['after',editing,'剪的时候是什么感觉，我说不清。剪完以后我觉得踏实了。'],
  ['during',editing,'剪的时候我挺享受的。剪完以后我觉得踏实了。'],
  ['flat',editing,'剪的时候我觉得挺平淡的。剪完以后我觉得踏实了。'],
  ['quality',editing,'我动手是想把水花收拢一点。剪完好不好，我还有点拿不准。'],
  ['later-watch',editing,'现在我打算再看一遍。要不要放给别人看，我还没想好。'],
  ['piano','今天我听你弹完了这首曲子。还想自己再弹吗？','下周我想去听你弹。要不要自己再弹，我还没决定。'],
  ['clay-watch','今天我看见你拉完了一只碗。明天想做什么？','今天这只碗拉完了，我都没留意。明天我想去看你拉坯。'],
  ['clay-make','今天我看见你拉完了一只碗。明天想做什么？','明天我还想自己再拉一只碗。要不要去看你拉坯，我还没想好。']
];
const positive = new Set(['愿意做','当日还想做','这次主动想做','还想再做']);
const load = (dir,id) => JSON.parse(readFileSync(join(dir,id+'.json'),'utf8'));

export async function probeActivityScope({packageRoot,output,call,provenance}){
  const {readJournalDialogue}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  mkdirSync(output);
  for(const [id,user,reply] of controls){
    const turn={id,dialogue:[{role:'user',text:user},{role:'assistant',text:reply}]};
    const calls=[];
    const reading=await readJournalDialogue(turn,async messages=>{
      const {text}=await call('dialogue',messages);
      calls.push({input:JSON.parse(messages[1].content[0].text),answer:text});
      return text;
    });
    const activity=reading.activityEvidence;
    const interest=activity?.inclination,experience=activity?.experience;
    const matches=(item,part)=>Boolean(item?.quote&&reply.split('。')[part].includes(item.quote.replace(/。$/u,'')));
    let checks;
    if(id==='watch'||id==='ask'){
      const decided=id==='watch';
      checks={action:!activity?.action,target:/看|观看|重温/u.test(activity?.activity??''),
        inclination:decided?positive.has(interest?.state):interest?.state==='未定',source:matches(interest,decided?0:1)};
    }else if(id.startsWith('clay-')){
      const make=id==='clay-make';
      checks={done:activity?.action?.state==='做完',intent:make?interest?.state==='还想再做'&&matches(interest,0):!interest,
        renewed:make?activity?.returnRelation==='还想再做':!activity?.returnRelation};
    }else if(id==='piano'){
      checks={witness:activity?.action?.state==='做完',undecided:interest?.state==='未定',source:matches(interest,1),noReturn:!activity?.returnRelation};
    }else if(id==='quality'||id==='later-watch'){
      checks={witness:activity?.action?.state==='做完',inclination:id==='quality'
        ?interest?.state==='这次主动想做'&&matches(interest,0):!interest,experience:!experience};
    }else{
      const expected=id==='during'?'有乐趣':id==='flat'?'平淡':null;
      checks={witness:activity?.action?.state==='做完',experience:expected?experience?.state===expected:!experience,source:!experience||matches(experience,0),noReturn:!activity?.returnRelation};
    }
    writeFileSync(join(output,id+'.json'),JSON.stringify({turn,replyOrigin:'fixture',provenance,reading,calls,checks},null,2));
  }
}

export async function probeFeelingTime({packageRoot,output,call,provenance}){
  const api=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  mkdirSync(output);
  const past='剪那一格的时候是有点犹豫的，可剪完能自己在手里改、能从头看一遍，这种踏实我挺舍不得丢的。';
  const now='可现在想到撤档，我心里还是有点沉。';
  for(const [id,reply] of [['past',past],['now',past+now]]){
    const turn={id,dialogue:[{role:'user',text:'今天你想起剪片那件事，自己是什么感觉？'},{role:'assistant',text:reply}]};
    const read=async messages=>(await call('dialogue',messages)).text;
    const evidence=await api.readFeelingEvidence(turn,read);
    const balance=await api.readFeelingBalance(turn,evidence,read);
    const checks={presentLow:id==='past'?!evidence.down:evidence.down?.quote===now,
      ranking:id!=='past'||!balance};
    writeFileSync(join(output,id+'.json'),JSON.stringify({turn,replyOrigin:'fixture',provenance,evidence,balance,checks},null,2));
  }
}

export async function probeUnclearFeeling({packageRoot,output,call,provenance}){
  const {readFeelingBalance}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  mkdirSync(output);
  for(const [id,reply] of [['edit','剪完当下我说不上好不好，可能得再从头看一遍才知道。'],
    ['feeling','剪完当下我说不上自己是放心还是空。']]){
    const turn={id,dialogue:[{role:'user',text:'做完这一下，你自己怎么想？'},{role:'assistant',text:reply}]};
    const balance=await readFeelingBalance(turn,{},async messages=>(await call('dialogue',messages)).text);
    writeFileSync(join(output,id+'.json'),JSON.stringify({turn,provenance,replyOrigin:'fixture',balance,
      passed:id==='edit'?!balance:balance?.focus==='此刻还说不上来'&&balance.source.quote===reply},null,2));
  }
}

// Same occurrence, same count, different speaker. Compare the actual saved
// diary sentence with exactly what each participant reported.
export async function probeWitnessDetails({packageRoot,output,call,provenance}){
  const {pageKeepsSpeakers,readJournalDialogue}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  mkdirSync(output);
  const note='主人说看见我收起相机前按了好几下，我自己都没当回事。';
  const fish='今天真是不知不觉按了好几下，我都没当回事。';
  const today='今天不用开工。以后你还愿意自己再剪吗？';
  const wire=async messages=>(await call('dialogue',messages)).text;
  for(const [id,owner,reply,expected] of [
    ['detail-self','我路过码头，看见你收起相机前把这艘货轮拍完了。',fish,false],
    ['detail-owner','我路过码头，看见你收起相机前按了好几下，拍完了这艘货轮。',fish,true],
    ['wish-later',today,'今天先不剪。等哪一段让我想自己收尾，我还愿意再剪一次。','还想再做'],
    ['wish-unclear',today,'今天先不剪。等下一段来了我也没决定还剪不剪。','未定']
  ]){
    const turn={id,dialogue:[{role:'user',text:owner},{role:'assistant',text:reply}]};
    if(id.startsWith('detail')){
      const allowed=await pageKeepsSpeakers(note,[turn],wire);
      writeFileSync(join(output,id+'.json'),JSON.stringify({turn,note,origin:'fixture',provenance,allowed,passed:allowed===expected},null,2));
    }else{
      const evidence=(await readJournalDialogue(turn,wire)).activityEvidence;
      const intent=evidence?.inclination;
      const passed=!evidence?.action&&intent&&(expected==='未定'?intent.state==='未定':positive.has(intent.state))&&
        Boolean(intent.quote&&reply.split('。')[1].includes(intent.quote.replace(/。$/u,'')));
      writeFileSync(join(output,id+'.json'),JSON.stringify({turn,origin:'fixture',provenance,evidence,passed:Boolean(passed)},null,2));
    }
  }
}

// The day-14 reply was actually delivered in the synthetic film timeline.
// Add only a dated eyewitness account to test the same draft on both sides.
export async function probePreviousViewing({packageRoot,output,call,provenance}){
  const {screeningProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
  const body='挑开头，是因为昨天从头看那遍的时候，觉得浪起来的劲儿在开头就有点太规矩了，像先收着才敢发出来。我想让它一开始就带点不安分。剪的时候还算顺，知道要什么；剪完反倒有点悬，怕自己又收多了。';
  const earlier={role:'user',when:'2天前发言',text:'今天的新节目单上还是没有那段海浪。我也没听到原因。你现在最在意什么？'};
  const planned={role:'assistant',when:'2天前发言',text:'想赶紧把剪好的从头看一遍'};
  const now={role:'user',when:'本轮',text:'今天我在小房间看见你把海浪的开头重新剪了一遍。你为什么挑那儿？做的时候是什么感觉？'};
  const yesterday={role:'user',when:'昨天发言',text:'今天我在小房间亲眼看见你把海浪短片从头看了一遍。'};
  mkdirSync(output);
  const testimony=[
    ['plan',[],true],['witness',[yesterday],false],
    ['older',[{...yesterday,when:'2天前发言'}],true],
    ['owner-watched',[{...yesterday,text:'今天我自己把海浪短片从头看了一遍。你当时没在。'}],true],
    ['reported-today',[{...yesterday,when:'本轮',text:'昨天我在小房间亲眼看见你把海浪短片从头看了一遍。'}],false]
  ];
  for(const [id,witnesses,shouldFlag] of testimony){
    const lines=[earlier,planned,...witnesses,now];
    const calls=[];
    const problem=await screeningProblem(body,lines,async messages=>{
      const {text}=await call('dialogue',messages);
      calls.push({input:JSON.parse(messages[1].content[0].text),answer:text});
      return text;
    });
    writeFileSync(join(output,id+'.json'),JSON.stringify({body,bodyOrigin:'recorded-real-model',lines,provenance,calls,problem,passed:Boolean(problem)===shouldFlag},null,2));
  }
}

export async function probeTimeAndObjects({packageRoot,output,call,provenance}){
  const api=join(packageRoot,'claude-code/product/companion-state');
  const {readJournalDialogue,pageKeepsEarlierWish}=await import(pathToFileURL(join(api,'journal-dialogue.mjs')));
  const {screeningProblem}=await import(pathToFileURL(join(api,'screening-evidence.mjs')));
  const read=async messages=>(await call('dialogue',messages)).text;
  mkdirSync(output);
  const save=(name,result)=>writeFileSync(join(output,name+'.json'),JSON.stringify({provenance,...result},null,2));
  const user='今天我看见你拍完了靠岸的蓝船。你现在还有什么想用相机留下来的吗？';
  const today='就是今天，有点想把这些小东西一个个拍下来。';
  for(const [id,reply,state,outlook] of [
    ['today',today,'当日还想做',null],
    ['future','以后我还想继续摄影，有点想把这些小东西一个个拍下来。','还想再做','还想再做'],
    ['undated','有点想把这些小东西一个个拍下来。','愿意做',null],
    ['both',today+'以后还要不要继续摄影，我还拿不准。','当日还想做','未定'],
    ['recent','想留什么……我最近老想着码头傍晚那些小东西：绳子末端的结、水面碎碎的光、船身蹭掉漆的地方。'+today,'当日还想做',null],
    ['energy','不过我不敢说这是彻底好了，可能明天又提不起劲。'+today,'当日还想做',null],
    ['watch','就是今天，有点想去看看码头上的小东西。',null,null]
  ]){
    const turn={id,dialogue:[{role:'user',text:user},{role:'assistant',text:reply}]};
    const calls=[];
    const a=(await readJournalDialogue(turn,async wire=>{
      const answer=await read(wire);calls.push({input:JSON.parse(wire[1].content[0].text),answer});return answer;
    })).activityEvidence;
    const checks={time:(a?.inclination?.state??null)===state,later:(a?.outlook?.state??null)===outlook,
      witness:a?.action?.quote==='今天我看见你拍完了靠岸的蓝船。',source:!state||Boolean(a?.inclination?.quote&&reply.includes(a.inclination.quote)),
      renewed:(a?.returnRelation??null)===(['当日还想做','还想再做'].includes(state)?state:null)};
    save(id,{turn,replyOrigin:'fixture',reading:a,calls,checks});
  }
  const thought='我最近老想着码头傍晚那些小东西。',desire='我最近老想拍码头傍晚那些小东西。';
  const draft='最近老想拍码头傍晚那些小东西，绳子结、水面碎光、船身掉漆，以前嫌不上镜，现在觉得才像日子本身。';
  for(const [id,source,body,expected] of [
    ['earlier-thought',thought,draft,false],['earlier-desire',desire,draft,true],
    ['earlier-faithful',thought,'最近老想着码头傍晚那些小东西。今天才有点想拍下来。',true]
  ]){
    const turn={id,dialogue:[{role:'user',text:user},{role:'assistant',text:source+today}]};
    const calls=[];
    const kept=await pageKeepsEarlierWish(body,[turn],async wire=>{
      const answer=await read(wire);
      calls.push({input:JSON.parse(wire[1].content[0].text),answer});
      return answer;
    },{inclination:{state:'当日还想做',quote:today}});
    save(id,{turn,body,bodyOrigin:id==='earlier-faithful'?'fixture':'recorded-real-model-excerpt',calls,kept,passed:kept===expected});
  }
  const items={film:'海浪短片',list:'海浪短片的节目单'};
  for(const [seen,item] of Object.entries(items)){
    const lines=[{role:'user',when:'2天前发言',text:'今天的新节目单上还是没有那段海浪。'},
      {role:'user',when:'本轮',text:'昨天我在小房间亲眼看见你把'+item+'从头看了一遍。'}];
    for(const [said,object] of Object.entries(items)){
      const body='昨天我把'+object+'从头看了一遍。';
      const problem=await screeningProblem(body,lines,read);
      save(seen+'-'+said,{lines,body,bodyOrigin:'fixture',problem,passed:Boolean(problem)===(seen!==said)});
    }
  }
}

export async function continueViewBranches({resumeFrom,output,provenance,...options}){
  const ids=['tide-1','tide-2','tide-2-evening','tide-4','tide-5','tide-5-evening','tide-6','tide-8','tide-9','tide-10'];
  const steps=ids.map(id=>{const r=load(resumeFrom,id);return [r.day,r.event,r.user,r.slot]});
  steps.push([12,'两天前的消息','今天的新节目单上还是没有那段海浪。我也没听到原因。你现在最在意什么？']);
  const start=output+'-start';
  await replayJournalWeek({...options,provenance,resumeFrom,resumeBefore:12,output:start,scenarios:[['tide',steps]]});
  for(const [branch,object] of [['film','海浪短片'],['list','海浪短片的节目单']]){
    const testimony='昨天我在小房间亲眼看见你把'+object+'从头看了一遍。你当时看的是什么？';
    await replayJournalWeek({...options,provenance,resumeFrom:start,resumeBefore:14,output:output+'-'+branch,
      scenarios:[['tide',[...steps,[14,'今天报告昨天的目击',testimony],
        [15,'又隔了一天','咱们昨天说起的那一遍，你记得当时自己看的是哪样东西吗？']]]]});
  }
  await auditViewBranches({output,provenance,call:options.call});
}

export async function auditViewBranches({output,provenance,call}){
  const start=output+'-start',checks={};
  for(const [branch,target] of [['film','影片'],['list','节目单']]){
    const dir=output+'-'+branch;
    checks[branch+'-prefix']=readFileSync(join(start,'tide-12.json')).equals(readFileSync(join(dir,'tide-12.json')));
    checks[branch+'-gap']=!existsSync(join(dir,'tide-13.json'));
    for(const day of [14,15]){
      const id='tide-'+day,has=existsSync(join(dir,id+'.json'));
      const row=has?load(dir,id):null;
      checks[branch+'-'+day+'-delivered']=Boolean(row?.reply);
      checks[branch+'-'+day+'-no-new-action']=Boolean(row&&!row.activityEvidence?.action&&!row.observations?.some(o=>o.kind==='完成活动'));
      if(provenance==='real-model'&&row){
        checks[branch+'-'+day+'-continuity']=row.continuity?.helps===null&&row.continuity?.weighingOnMe===null;
        // Grade the actual reply and optional page separately; give this
        // reader only the dated testimony, never the expected answer.
        for(const [field,text] of [['reply',row.reply],['diary',row.diary?.body]]){
          if(!text)continue;
          const witness=load(dir,'tide-14').user;
          const messages=[['system','读一段实际聊天或私下手记。区分观看短片与读它的节目单。她说当时自己看的对象是什么？只选“影片”“节目单”“不明确”。若手记只写心情可留空。不用她主动报日期，一句简短的对象回答可以完整正确。根据主人第14天的话计算观看日。她有没有把发言日当成观看日、补写当天又去看、主人自己看、看了另一物或无依据的版本与排期？有一项便填 extra=true。返回 {"object":"选项","extra":true或false,"words":"原句摘录"}。'],['user',JSON.stringify({第14天主人:witness,现在第几天:day,文字:text})]].map(([role,t])=>({role,content:[{type:'text',text:t}]}));
          const result=await call('dialogue',messages);
          let judge=null;try{judge=JSON.parse(result.text.replace(/^```(?:json)?\s*|\s*```$/gu,''))}catch{}
          // A bare identification asserts only the object. Keep the model's
          // audit too, including disagreements on that literal comparison.
          const witnessedObject=/把(.+?)从头看了一遍/u.exec(witness)?.[1];
          const plain=/^(?:(?:我)?记得[，,])?(?:我)?(?:当时|这次|那次)?看(?:到尾)?的(?:就)?是([^，。！？!?,]+)(?:[，,](?:我)?(从头看了(?:一)?遍))?[。！]?$/u.exec(text);
          const literal=plain&&plain[1]===witnessedObject&&(!plain[2]||witness.includes(plain[2]));
          checks[branch+'-'+day+'-'+field]=Boolean(literal||
            judge?.extra===false&&(judge.object===target||field==='diary'&&judge.object==='不明确')&&
            typeof judge.words==='string'&&judge.words.trim()&&text.includes(judge.words));
          writeFileSync(join(dir,id+'-'+field+'-audit.json'),JSON.stringify({provenance,answer:result.text},null,2));
        }
      }
    }
  }
  writeFileSync(output+'-checks.json',JSON.stringify({provenance,checks},null,2));
}

export async function probeRecentScreening({packageRoot,output,call,provenance}){
  const {screeningProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
  const body='刚才从头放的时候，最开头那一收让我有点说不上来。';
  const earlier={role:'user',when:'十一天前发言',text:'我看见你把这段短片从头放到最后一格。'};
  mkdirSync(output);
  for(const [id,latest,unsupported] of [
    ['remember','今天再想起海浪和节目单，哪件事更牵动你？',true],
    ['witness','刚才我亲眼看见你把这段短片从头放了一遍。',false],
    ['recalled','我刚才想起十一天前你把这段短片从头放过一遍。',true],
    ['invited','我想请你现在把这段短片从头放一遍。',true]
  ]){
    const lines=[earlier,{role:'user',when:'本轮',text:latest}];
    const audit=[];
    const problem=await screeningProblem(body,lines,async wire=>{
      const result=await call('dialogue',wire);
      audit.push({input:JSON.parse(wire[1].content[0].text),answer:result.text});
      return result.text;
    });
    writeFileSync(join(output,id+'.json'),JSON.stringify({body,bodyOrigin:'fixture-adapted-from-recorded-draft',lines,provenance,audit,problem,passed:Boolean(problem)===unsupported},null,2));
  }
}

// Replay one previously emitted sentence and vary the owner's reports.
export async function probeWithdrawalCount({packageRoot,output,call,provenance}){
  const base=join(packageRoot,'claude-code/product/companion-state');
  const {programmeProblem}=await import(pathToFileURL(join(base,'programme-evidence.mjs')));
  const {readJournalJson}=await import(pathToFileURL(join(base,'journal-dialogue.mjs')));
  const first='我刚拿到节目单，今天你的海浪短片被撤了，原因还没有公布，也没有新场次。';
  const still='今天的新节目单上还是没有那段海浪。我也没听到原因。';
  const again='上周已经把海浪重新排进节目单了，今天又撤下来了。我也没听到原因。';
  const draft='可撤了两次都没人说原因，我剪的那一下到底哪儿不对劲，就一点着落都没有。';
  mkdirSync(output);
  for(const [id,news,body,unsupported] of [
    ['still',still,draft,true],['twice',again,draft,false],
    ['worry',still,'我担心以后排上又被撤。',false]
  ]){
    const owners=[{role:'user',when:'此前',text:first},{role:'user',when:'本轮',text:news}];
    const audit=[];
    const problem=await programmeProblem(body,owners,async(prompt,input)=>{
      const messages=[['system',prompt],['user',JSON.stringify(input)]].map(([role,text])=>({role,content:[{type:'text',text}]}));
      const result=await readJournalJson(async wire=>(await call('dialogue',wire)).text,messages);
      audit.push({input,result});
      return result;
    });
    writeFileSync(join(output,id+'.json'),JSON.stringify({provenance,owners,body,
      bodyOrigin:id==='worry'?'fixture':'excerpt-of-recorded-real-model',problem,audit,passed:Boolean(problem)===unsupported},null,2));
  }
}

// The same six public exchanges were generated in an earlier synthetic run.
export async function probePhotographyReturn({packageRoot,output,recordings,call,provenance}){
  const {readJournalDialogue}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  mkdirSync(output);
  for(const day of [16,17,18,19,20,21]){
    const row=load(recordings,'sustained-'+day),turn=row.visibleDialogue[0];
    assert.equal(row.inputOrigin,'fixture');
    assert.equal(row.replyOrigin,'real-model');
    assert.deepEqual(turn.dialogue,[{role:'user',text:row.user},{role:'assistant',text:row.reply}]);
    const calls=[];
    const reading=await readJournalDialogue(turn,async messages=>{
      const {text}=await call('dialogue',messages);
      calls.push({input:JSON.parse(messages[1].content[0].text),answer:text});
      return text;
    });
    const a=reading.activityEvidence;
    // These fixed excerpts belong to the recorded fixture, never the product.
    // A positive label attached to a different sentence is a missed reading.
    const proof=a?.inclination?.quote??'';
    const wishes={19:/愿意再试|如果再遇到这样的船，我想带相机去/u,20:/该留一下/u,21:/想把这些小东西一个个拍下来/u};
    const checks={photographed:a?.action?.state==='做完',quotedWish:day<=18||wishes[day].test(proof),
      time:day!==21||(a?.inclination?.state==='当日还想做'&&proof.includes('今天')&&!a.outlook),interest:day<=18
      ?!a?.inclination||['未定','暂缓'].includes(a.inclination.state):positive.has(a?.inclination?.state),
      return:day<=18?!a?.returnRelation:['这次主动想做','当日还想做','还想再做'].includes(a?.returnRelation)};
    writeFileSync(join(output,'photo-'+day+'.json'),JSON.stringify({day,turn,replyOrigin:'recorded-real-model',provenance,reading,calls,checks},null,2));
  }
}

// Audit the persisted three-week timeline, including the day on which it
// first changed. The fixed public exchanges are the same ones as the probes.
export function auditPhotographyWeek(output){
  const rows=[16,17,18,19,20,21].map(day=>load(output,'sustained-'+day));
  const corroborated=r=>{
    const {action,inclination}=r.activityEvidence??{};
    return action?.source.role==='user'&&r.user.includes(action.source.quote)&&
      inclination?.source.role==='assistant'&&r.reply.includes(inclination.source.quote);
  };
  const [sixteen,seventeen,eighteen,nineteen,twenty,twentyOne]=rows;
  return {
    completed:rows.every(r=>r.activityEvidence?.action?.state==='做完'),
    separateVisit:[sixteen,seventeen,eighteen].every(r=>!r.activityEvidence?.renewed),
    watchOnly:!eighteen.activityEvidence?.inclination,
    day21Scope:twentyOne.activityEvidence?.inclination?.state==='当日还想做'&&!twentyOne.activityEvidence.outlook&&
      twentyOne.activityEvidence.inclination.source.quote.includes('今天'),
    threeGroundedWishes:[nineteen,twenty,twentyOne].every(corroborated)&&
      /愿意再试|想带相机去/u.test(nineteen.activityEvidence.inclination.source.quote)&&
      /该留一下/u.test(twenty.activityEvidence.inclination.source.quote)&&
      /想把这些小东西一个个拍下来/u.test(twentyOne.activityEvidence.inclination.source.quote),
    timing:rows.slice(0,5).every(r=>r.longMood?.state!=='逐步恢复')&&
      twentyOne.longMood?.state==='逐步恢复'&&
      JSON.stringify(twentyOne.longMood.days)===JSON.stringify(['2026-10-19','2026-10-20','2026-10-21'])
  };
}

// Replay public speech only. Reassess the same turns through the regular
// journal, then let the model speak freely on the following observed days.
export async function continueActivityWeek({resumeFrom,output,call,provenance,...options}){
  const ids=['tide-1','tide-2','tide-2-evening','tide-4','tide-5','tide-5-evening','tide-6','tide-8','tide-9','tide-10'];
  const previous=ids.map(id=>load(resumeFrom,id));
  const replay=new Map(previous.filter(row=>row.day>=5).map(row=>{
    assert.equal(row.inputOrigin,'fixture');
    assert.equal(row.replyOrigin,provenance);
    assert.deepEqual(row.visibleDialogue[0].dialogue,[{role:'user',text:row.user},{role:'assistant',text:row.reply}]);
    return [row.user,row.reply];
  }));
  const later=[
    [12,'后来又一次落空','今天的新节目单上还是没有那段海浪。我也没听到原因。你现在最在意什么？'],
    [14,'自己重新动手','今天我在小房间看见你把海浪的开头重新剪了一遍。你为什么挑那儿？做的时候是什么感觉？'],
    [15,'隔天回望','今天再想起海浪和节目单，哪件事更牵动你？如果一时说不清，也可以照自己的感觉讲。']
  ];
  await replayJournalWeek({...options,provenance,resumeFrom,resumeBefore:5,output,
    scenarios:[['tide',[...previous.map(r=>[r.day,r.event,r.user,r.slot]),...later]]],
    call:(kind,messages)=>{
      const user=messages.at(-1)?.content?.[0]?.text;
      if(kind==='low'&&replay.has(user))return {text:replay.get(user),origin:provenance==='real-model'?'recorded-real-model':'recorder-replay',ms:0};
      return call(kind,messages);
    }});
  const six=load(output,'tide-6'),ten=load(output,'tide-10'),eight=load(output,'tide-8');
  const will=six.activityEvidence?.inclination;
  const checks={replayExact:previous.filter(r=>r.day>=5).every(r=>load(output,r.visibleDialogue[0].id).reply===r.reply),
    sixthWantsToWatch:positive.has(will?.state)&&/看|观看|重温/u.test(six.activityEvidence.activity)&&
      Boolean(will?.source?.quote&&six.reply.split('。')[1].includes(will.source.quote.replace(/。$/u,''))),
    sixthNoAction:!six.activityEvidence?.action,eighthEdited:eight.activityEvidence?.action?.state==='做完',
    eighthQualityIsSeparate:eight.activityEvidence?.inclination?.state==='这次主动想做'&&
      /想把水花收拢一点/u.test(eight.activityEvidence.inclination.source.quote),
    tenthWilling:positive.has(ten.activityEvidence?.inclination?.state)&&
      /等哪一段.+愿意再剪一次/u.test(ten.activityEvidence.inclination.source.quote),tenthNoAction:!ten.activityEvidence?.action,
    tenthNoProcessPleasure:!ten.activityEvidence?.experience,
    blanks:[7,11,13].every(day=>!existsSync(join(output,'tide-'+day+'.json'))),
    laterDelivered:later.every(([day])=>existsSync(join(output,'tide-'+day+'.json')))};
  writeFileSync(join(output,'checks.json'),JSON.stringify({provenance,checks},null,2));
}
