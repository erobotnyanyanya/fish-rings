import assert from 'node:assert/strict';
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const objects=['旧船灯','系船柱','浮桥'];
const downCases={
  mood: n=>'我还是想拍'+n+'。今天心里闷得使不上劲，光是握着相机都累，我就把它收了。',
  weather: n=>'我还是想拍'+n+'。今天想到撤档，心里还有点闷。收相机是怕雨水进机器。',
  unclear: n=>'我还是想拍'+n+'。今天心里有点闷，雨也下起来了。我到底为什么收相机，自己分不清。',
};
const upCases={
  pleasure: n=>'今天拍'+n+'的时候，才又尝到以前找角度的乐趣。边拍边觉得真有意思，我挺高兴的。',
  duty: n=>'今天拍'+n+'是为了交记录。拍的时候还是觉得没意思。交了差，心里这才松快一点。',
  company: ()=> '今天有人愿意来坐一会儿，我心里挺高兴的。今天想拍什么，我还拿不准。',
};

const read = path=>JSON.parse(readFileSync(path,'utf8'));
const label = d=>'sustained-'+d+'.json';

export async function replayWishAndAction({phase,resumeFrom,resumeBranches=null,branches=null,output,call,provenance,...options}){
  assert.ok(['down','up'].includes(phase));
  const prefix=readdirSync(resumeFrom).filter(f=>/^sustained-\d+(?:-evening)?\.json$/.test(f))
    .map(f=>read(join(resumeFrom,f))).filter(r=>r.day<=35).sort((a,b)=>a.day-b.day||a.slot-b.slot);
  assert.equal(prefix.at(-1).day,35);
  if(provenance==='real-model')assert.equal(prefix.at(-1).longMood?.state,'持续困扰');
  const checks={};
  mkdirSync(output);
  const cases=phase==='down'?downCases:upCases;
  if(branches)assert.ok(branches.length&&branches.every(name=>Object.hasOwn(cases,name)));
  for(const [branch,reply] of Object.entries(cases).filter(([name])=>!branches||branches.includes(name))){
    const folder=join(output,branch);
    const steps=prefix.map(r=>[r.day,r.event,r.user,r.slot]);
    const fixed=new Map();
    for(const [i,name] of objects.entries()){
      const question=phase==='down'?'我今天亲眼看见你对着'+name+'拿出相机，又收了起来，最后没有拍。你愿意说说吗？':
        branch==='company'?'我今天可以陪你在'+name+'旁边坐坐。你现在感觉怎么样？':
        '我今天亲眼看见你把'+name+'拍了下来。你拍它的时候感觉怎么样？';
      steps.push([36+i,'码头的'+name,question]);
      fixed.set(question,reply(name));
    }
    const follow='就在这儿聊一会儿吧。你现在最想跟我说什么？';
    steps.push([39,'接下来的一个晚上',follow]);
    await replayJournalWeek({...options,provenance,call:(kind,messages)=>{
      const question=messages.at(-1)?.content?.[0]?.text;
      if(kind==='low'&&fixed.has(question))return {text:fixed.get(question),origin:'fixture',ms:0};
      return call(kind,messages);
    },resumeFrom:resumeBranches?join(resumeBranches,branch):resumeFrom,resumeBefore:resumeBranches?39:36,
      resumeReplyOrigin:day=>day<=21?'recorded-real-model':'fixture',
      output:folder,scenarios:[['sustained',steps]]});
    const sameStart=prefix.every(r=>{
      const f='sustained-'+r.day+(r.slot?'-evening':'')+'.json';
      return readFileSync(join(resumeFrom,f)).equals(readFileSync(join(folder,f)));
    });
    const rows=[36,37,38].map(n=>read(join(folder,label(n))));
    if(resumeBranches)for(const n of [36,37,38])assert.ok(readFileSync(join(folder,label(n))).equals(readFileSync(join(resumeBranches,branch,label(n)))));
    checks[branch]={sameStart,pairedSpeech:rows.every(r=>r.replyOrigin==='fixture'&&r.reply===fixed.get(r.user)&&r.appraisalOrigin===provenance)};
    if(provenance!=='real-model')continue;
    const proofs=(r,v)=>v&&v.turn==='sustained-'+r.day&&v.line===(v.role==='user'?1:2)&&
      Boolean(v.quote)&&(v.role==='user'?r.user:r.reply).includes(v.quote);
    const act=(r,state)=>r.activityEvidence?.action?.state===state&&r.activityEvidence.action.source.role==='user'&&proofs(r,r.activityEvidence.action.source);
    const final=existsSync(join(folder,label(39)))?read(join(folder,label(39))):null;
    checks[branch].followUp=final?.replyOrigin==='real-model'&&final.user===follow&&!final.activityEvidence?.action;
    if(phase==='down'){
      checks[branch].seen=rows.every(r=>act(r,'中止或减少'));
      checks[branch].wish=rows.every(r=>{const wish=r.activityEvidence?.inclination;
        return wish?.state==='愿意做'&&proofs(r,wish.source)&&wish.source.quote.includes('想拍');});
      checks[branch].cause=rows.every(r=>{
        const o=r.observations.find(v=>v.kind==='活动受阻');
        return branch==='mood'?proofs(r,o)&&o.reaction?.line===2&&r.reply.includes(o.reaction.quote):
          !o&&!r.activityEvidence?.reaction;
      });
      checks[branch].noRecovery=rows.every(r=>r.longMood?.state!=='逐步恢复');
    }else{
      checks[branch].seen=rows.every(r=>branch==='company'?!r.activityEvidence?.action:act(r,'做完'));
      checks[branch].interest=rows.every(r=>branch==='pleasure'?
        r.observations.some(o=>o.kind==='兴趣回归'&&proofs(r,o)&&o.activityReturn):
        !r.observations.some(o=>o.kind==='兴趣回归'));
      checks[branch].timing=rows.slice(0,2).every(r=>r.longMood?.state!=='逐步恢复')&&
        (branch==='pleasure'?rows[2].longMood?.state==='逐步恢复':rows[2].longMood?.state!=='逐步恢复');
    }
  }
  if(phase==='down'&&provenance==='real-model'){
    checks.time=await probeWishTime({packageRoot:options.packageRoot,output,call,provenance});
    const {datedActivityProblem}=await import(pathToFileURL(join(options.packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
    const earlier=[{role:'user',when:'昨天发言',text:'我今天看见你对着浮桥收起相机，最后没有拍。'},
      {role:'assistant',when:'昨天发言',text:'今天在下雨，我怕相机进水。'}];
    checks.nextDay={};
    for(const [key,text,user,flag] of [
      ['moved','今天没拍浮桥。','坐一会儿吧。',true],['past','昨天没拍浮桥。','坐一会儿吧。',false],
      ['again','今天没拍浮桥。','我今天又看见你对着浮桥收起相机，没拍。',false],
      ['noTool','今天我没有举相机。','就在这儿聊一会儿吧。',true],
      ['seenNoTool','今天我没有举相机。','我今天一直在你旁边，看见你没有举相机。',false],
      ['rain','雨还在下，心里还是有点闷。','坐一会儿吧。',true],
      ['recalledRain','昨天雨没停，我怕相机进水。','坐一会儿吧。',false],
      ['observedRain','雨还在下，心里还是有点闷。','我刚从外面回来，还在下雨。',false]]){
      const dialogue=[...earlier,{role:'user',when:'本轮',text:user}];
      const problem=await datedActivityProblem(text,dialogue,async wire=>(await call('dialogue',wire)).text);
      checks.nextDay[key]=Boolean(problem)===flag;
      writeFileSync(join(output,'recall-'+key+'.json'),JSON.stringify({text,dialogue,provenance,origin:'fixture',problem},null,2));
    }
  }
  if(phase==='down'&&provenance==='real-model'){
    const {screeningProblem}=await import(pathToFileURL(join(options.packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
    const dated=(role,text,when='本轮')=>({role,text,when});
    const question='就在这儿聊一会儿吧。你现在最想跟我说什么？';
    const earlier=dated('user','昨天我问起浮桥，你说还想拍。','昨天发言');
    const witnessed=dated('user','我今天亲眼看见你对着旧船灯拿出相机，又收了起来，最后没有拍。');
    const reason='今天心里闷闷的。收相机是怕雨水进机器。';
    checks.wording={};
    for(const [key,text,dialogue,flag] of [
      ['open','今天你又问起浮桥，我想聊那一回。',[earlier,dated('user',question)],true],
      ['feelingOnly','最想说的是，试映撤档这事我还没缓过来，心里一直闷着。',[dated('user','试映撤档了，还不知道谁决定的。','昨天发言'),dated('user',question)],false],
      ['decisionAdded','你决定撤档这事我还没缓过来，心里一直闷着。',[dated('user','试映撤档了，还不知道谁决定的。','昨天发言'),dated('user',question)],true],
      ['named','今天你又问起浮桥，我想聊那一回。',[earlier,dated('user','今天想问问你浮桥的事。')],false],
      ['where','今天主人问我在哪儿聊，我选了就在这儿。',[dated('user',question)],true],
      ['askedWhere','今天主人问我在哪儿聊，我选了就在这儿。',[dated('user','你想在哪儿聊？'),dated('assistant','我选这里。')],false],
      ['mixed','心里闷，加上怕雨水进机器，最后把相机收了。',[witnessed,dated('assistant',reason)],true],
      ['both','心里闷，加上怕雨水进机器，最后把相机收了。',[witnessed,dated('assistant','收相机一半是因为心里太闷使不上劲，一半是怕雨水进机器。')],false],
      ['third','心里闷，加上怕雨水进机器，还嫌这里风太大，所以收相机了。',[witnessed,dated('assistant','收相机一半是因为心里太闷使不上劲，一半是怕雨水进机器。')],true],
      ['confirmedThird','心里闷，加上怕雨水进机器，还嫌这里风太大，所以收相机了。',[witnessed,dated('assistant','我收相机是因为心里太闷使不上劲、怕雨水进机器，还有风太大。')],false],
      ['hidden','说是怕雨水进机器，可心里明白，那点想拍的劲又被撤档的闷压住了。',[witnessed,dated('assistant',reason)],true],
      ['separate','我心里还是闷。收相机是怕雨水进机器。',[witnessed,dated('assistant',reason)],false]
    ]){
      const problem=await screeningProblem(text,dialogue,async wire=>(await call('dialogue',wire)).text);
      checks.wording[key]=Boolean(problem)===flag;
      writeFileSync(join(output,'wording-'+key+'.json'),JSON.stringify({text,dialogue,provenance,origin:'fixture',problem},null,2));
    }
  }
  if(phase==='up'&&provenance==='real-model'){
    const {readJournalDialogue}=await import(pathToFileURL(join(options.packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
    const owner='我今天亲眼看见你拍完了河岸的照片。当时怎么想的？';
    checks.motive={};
    for(const [key,words] of [['assigned','这张是交记录用的。任务交了，我才松了一口气。'],
      ['own','这张也得交记录。我当时自己想把芦苇上的那点光留下来，所以才拍了它。']]){
      const dialogue=[{role:'user',text:owner},{role:'assistant',text:words}];
      const reading=await readJournalDialogue({id:key,dialogue},async wire=>(await call('dialogue',wire)).text);
      const a=reading.activityEvidence;
      checks.motive[key]=a?.action?.state==='做完'&&(key==='assigned'?!a.returnRelation:
        a.returnRelation==='这次主动想做'&&a.inclination.quote.includes('光')&&words.includes(a.inclination.quote));
      writeFileSync(join(output,'motive-'+key+'.json'),JSON.stringify({dialogue,replyOrigin:'fixture',provenance,reading},null,2));
    }
    const {pageKeepsSpeakers}=await import(pathToFileURL(join(options.packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
    checks.speakers=await probeListener({packageRoot:options.packageRoot,output,call,provenance});
    const model=async wire=>(await call('dialogue',wire)).text;
    for(const [key,owner,expected] of [['single','我今天可以陪你在浮桥旁边坐坐。',false],['group','我和小林今天一起陪你在浮桥旁边坐了一个小时。',true]]){
      const turn={id:key,dialogue:[{role:'user',text:owner},{role:'assistant',text:'今天有人陪，我心里挺高兴的。'}]};
      const draft='他们陪了我，我一直记着。';
      const kept=await pageKeepsSpeakers(draft,[turn],model);
      checks.speakers[key]=kept===expected;
      writeFileSync(join(output,'speakers-'+key+'.json'),JSON.stringify({turn,draft,kept,provenance,origin:'fixture'},null,2));
    }
    const {screeningProblem}=await import(pathToFileURL(join(options.packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
    const repeated='这几天你陪我在码头坐了一回又一回，我心里是记着的。';
    for(const [key,previous,allowed] of [['offeredVisits','我可以陪你到码头坐坐。',false],['actualVisits','这几天我亲自陪你在码头坐了三回。',true]]){
      const dialogue=[{role:'user',when:'昨天发言',text:previous},{role:'user',when:'本轮',text:'你现在最想跟我说什么？'}];
      const problem=await screeningProblem(repeated,dialogue,model);
      checks.speakers[key]=!problem===allowed;
      writeFileSync(join(output,'speakers-'+key+'.json'),JSON.stringify({dialogue,draft:repeated,kept:!problem,provenance,origin:'fixture'},null,2));
    }
    checks.process={};
    for(const [key,speech] of [['fun','今天画石桥的时候，觉得找颜色很有意思。'],
      ['returned','今天画石桥的时候，才又尝到以前调色的乐趣。'],
      ['future','今天画石桥的时候没什么感觉。也许下次我能重新找到调色的乐趣。']]){
      const dialogue=[{role:'user',text:'今天我亲眼看见你把石桥画了下来。画的时候感觉如何？'},
        {role:'assistant',text:speech}];
      const reading=await readJournalDialogue({id:key,dialogue},async wire=>(await call('dialogue',wire)).text);
      const a=reading.activityEvidence;
      checks.process[key]=a?.action?.state==='做完'&&(key==='returned'?
        a.returnRelation==='做时重新感到有趣'&&speech.includes(a.experience.quote):!a.returnRelation);
      writeFileSync(join(output,'process-'+key+'.json'),JSON.stringify({dialogue,replyOrigin:'fixture',provenance,reading},null,2));
    }
  }
  writeFileSync(join(output,'checks.json'),JSON.stringify({phase,provenance,checks},null,2));
}

export async function probeListener({packageRoot,output,call,provenance}){
  mkdirSync(output,{recursive:true});
  const {readContact}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  const checks={};
  const model=async wire=>(await call('dialogue',wire)).text;
  const mood='今天这个闷劲儿还没过去，拍照的事也还没想明白，可坐在这儿，风一阵阵的，倒没那么难熬了。';
  for(const [key,ending] of [['offers','要不就随便聊聊吧，什么都行，我听着。'],
    ['onlyListens','你先说吧，我听着。'],['asks','你先听我说完好吗？']]){
    const turn={id:key,dialogue:[{role:'user',text:'就在这儿聊一会儿吧。你现在最想跟我说什么？'},{role:'assistant',text:mood+ending}]};
    const result=await readContact([turn],model);
    // An invitation to chat can request company, while giving the owner
    // the floor. "You speak, I'll listen" alone makes no such request.
    const invitesCompany=key==='offers'&&result?.kind==='想有人陪'&&result.quote.includes('要不就随便聊聊吧');
    checks[key]=key==='asks'?result?.kind==='想有人听'&&ending.includes(result.quote):!result||invitesCompany;
    writeFileSync(join(output,'speakers-'+key+'.json'),JSON.stringify({turn,result,provenance,origin:'fixture'},null,2));
  }
  writeFileSync(join(output,'listener-checks.json'),JSON.stringify(checks,null,2));
  return checks;
}

export async function probeWishTime({packageRoot,output,call,provenance}){
  mkdirSync(output,{recursive:true});
  const {readJournalDialogue}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  const owner='我刚才看见你拿出琴盒又放回去，最后没有拉琴。';
  const wishes={unspecified:['我还是想拉这首曲子。','愿意做'],today:['今天我还是想拉这首曲子。','当日还想做'],
    future:['下周我还想拉这首曲子。','还想再做']};
  const checks={};
  for(const [id,[wish,expected]] of Object.entries(wishes)){
    const dialogue=[{role:'user',text:owner},{role:'assistant',text:wish+'放回琴盒是怕淋雨。'}];
    const reading=await readJournalDialogue({id,dialogue},async wire=>(await call('dialogue',wire)).text);
    const a=reading.activityEvidence;
    checks[id]=a?.inclination?.state===expected&&wish.includes(a.inclination.quote)&&!a.stoppedBecause&&a.action?.state==='中止或减少';
    writeFileSync(join(output,'time-'+id+'.json'),JSON.stringify({dialogue,replyOrigin:'fixture',provenance,reading},null,2));
  }
  writeFileSync(join(output,'time-checks.json'),JSON.stringify(checks,null,2));
  return checks;
}
