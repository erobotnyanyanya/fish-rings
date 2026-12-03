import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const seedHash='26f0cc7aa8870f381bf1b3b3b4635be93f13fd9d601b387b01cdc650090e588e';
const yesterdayHash='2f6c191398a2e2917c5774c3d51d7da88fb3c931356ec36b44b55a84b2d345f2';
const groups=['relief','wish','photo'];
const relief='今天心里没昨天那么难受了。';
const uncertain='拍船的乐趣回来多少，我自己还说不准。';
const wish='不过今天我自己又有点想去拍船了。';
const witness='今天我亲眼看见你又拍完了一张黄色渡轮的照片。';
const question='今天说起拍船，你能确定自己的兴趣回来多少了吗？你自己怎么想？';
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const read=file=>JSON.parse(readFileSync(file,'utf8'));

// Branch a copied synthetic archive at its last complete turn. All older public
// rows and private journal entries must survive the run byte-for-byte.
export async function continueInterestStudy({packageRoot,seed,output,study,call,provenance,reuseFrom,firstDraftFrom,
  seedHash,yesterdayHash,previousDay,priorTurns,owner,statement,question}){
  const source=join(seed,'days'),database='sustained.sqlite';
  assert.equal(digest(join(source,database)),seedHash);
  const files=readdirSync(source).filter(f=>/^sustained-\d+(?:-evening)?\.json$/u.test(f));
  const rows=files.map(f=>read(join(source,f))).sort((a,b)=>a.day-b.day||a.slot-b.slot);
  assert.equal(rows.length,priorTurns);assert.equal(rows.at(-1).day,previousDay);
  assert.equal(digest(join(source,'sustained-'+previousDay+(rows.at(-1).slot?'-evening':'')+'.json')),yesterdayHash);
  const origins=new Map(rows.map(r=>[r.day+'/'+r.slot,r.replyOrigin]));
  const steps=rows.map(r=>[r.day,r.event,r.user,r.slot]);
  steps.push([previousDay+1,'早些时候聊拍船',owner],[previousDay+1,'后来再聊兴趣',question,6]);
  const priorDir=firstDraftFrom??reuseFrom;
  const prior=priorDir&&provenance==='real-model'?read(join(priorDir,'results.json')):null;
  let draft,traceHash;
  if(prior){
    assert.equal(prior.provenance,'real-model');assert.equal(prior.study,study);assert.equal(prior.seedHash,seedHash);
    assert.equal(prior.turns[0].owner,owner);assert.equal(prior.turns[0].reply,statement);
    assert.equal(prior.turns[1].origin,'real-model');assert.equal(prior.turns[1].owner,question);assert.ok(prior.turns[1].reply);
    draft=prior.turns[1].reply;
    if(firstDraftFrom){
      const trace=join(priorDir,'..','synthetic-trace.jsonl');
      const first=readFileSync(trace,'utf8').trim().split(/\r?\n/u).map(s=>JSON.parse(s)).find(row=>row.kind==='low');
      assert.equal(first?.subject,question);assert.ok(first.answer?.trim());
      draft=first.answer;traceHash=digest(trace);
    }
  }
  let introduced=false,reused=false;
  const runner=(kind,wire)=>{
    if(kind==='low'&&!introduced){
      assert.equal(wire.at(-1).content[0].text,owner);
      introduced=true;return {text:statement,origin:'fixture'};
    }
    if(kind==='low'&&prior&&!reused){
      assert.equal(wire.at(-1).content[0].text,question);
      reused=true;
      // No origin override: the live public reviewer must check the draft.
      return {text:draft,ms:0};
    }
    return call(kind,wire);
  };
  mkdirSync(output);
  const folder=join(output,'days');
  await replayJournalWeek({packageRoot,output:folder,scenarios:[['sustained',steps]],readDialogue:true,provenance,
    resumeFrom:source,resumeReplyOrigin:(day,slot)=>origins.get(day+'/'+slot),resumeAppraisalOrigin:'real-model',call:runner});
  assert.ok(introduced);assert.equal(digest(join(source,database)),seedHash);
  for(const f of files)assert.equal(digest(join(source,f)),digest(join(folder,f)));
  const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  const saved=dir=>{
    const db=new Database(join(dir,database),{readonly:true});
    try{return db.prepare('SELECT * FROM journal_turns ORDER BY at,rowid').all();}finally{db.close();}
  };
  const original=saved(source),all=saved(folder);
  assert.deepEqual(all.slice(0,original.length),original);
  const turns=[];
  for(const row of all.slice(original.length)){
    const entry=read(join(folder,row.id+'.json')),data=JSON.parse(row.data);
    assert.deepEqual(entry.diary,data.page);
    if(data.page)assert.equal(row.read_at,null);
    turns.push({id:row.id,prior:row.prior,owner:entry.user,reply:entry.reply,origin:entry.replyOrigin,appraisal:entry.appraisalOrigin,
      page:data.page,feeling:data.feelingNow,grounds:data.feelingEvidence,activity:data.activityEvidence??null,observations:data.observations,
      continuity:data.continuity,longMood:data.longMood??null,interestNow:data.interestNow??null,
      priorInterest:(entry.moodEvidence??[]).flatMap(d=>(d.interestReadings??[]).map(r=>({day:d.day,...r})))});
  }
  const result={study,provenance,seedHash,priorTurns:rows.length,yesterday:rows.at(-1).reply,turns};
  if(reused)result.realDraft={sourceHash:digest(join(priorDir,'results.json')),...(traceHash&&{traceHash}),text:draft};
  return result;
}

export async function replayInterest({packageRoot,seed,output,study,call,provenance,explicitInterest=false,reuseFrom}){
  assert.ok(groups.includes(study));
  const owner=(study==='photo'?witness:'')+(explicitInterest?'说起拍船，你今天感觉怎么样？':'说起拍船，你今天的心情和兴趣怎么样？');
  const statement=relief+(explicitInterest?uncertain:'')+(study==='wish'?wish:'');
  const result=await continueInterestStudy({packageRoot,seed,output,study,call,provenance,reuseFrom,seedHash,yesterdayHash,
    previousDay:51,priorTurns:45,owner,statement,question});
  result.explicitInterest=explicitInterest;
  const {turns}=result;
  const save=()=>writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  save();
  if(provenance!=='real-model'||turns.length!==2)return;
  const [early,late]=turns;
  assert.equal(early.prior,'sustained-51');assert.equal(late.prior,early.id);
  const {askJournal}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  const ask=(prompt,input)=>askJournal(async wire=>(await call('dialogue',wire)).text,prompt,input);
  if(study==='relief'){
    const {interestPlan,strongerInterestClaim}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/interest-reading.mjs')));
    const decision='我也还不打算急着确定，想先这样待一会儿';
    result.probes={
      decision:await interestPlan('拍船',{state:'暂缓',quote:decision},[{role:'user',text:question},{role:'assistant',text:decision}],ask),
      stronger:await strongerInterestClaim('拍船的乐趣还没回来，我自己也说不准有多少。',early.interestNow,[{role:'assistant',text:statement}],ask)};
  }
  const audit=await askJournal(async wire=>(await call('dialogue',wire)).text,
    '逐项核对今天两轮的聊天、手记和跨天概括。谁说好受了、谁说想拍、主人有没有亲眼看到拍完，分开判断。今天为第52天，第49天拍白色帆船，第50天发出陪坐邀请，第51天只有回忆邀请，没重新邀约。今天早些时候她说的原话和后来她新说的感受都可以成立。今天没有见证时，不能凭愿望或空白断言已拍或肯定没拍。主人看到她拍成只能证实行动，拍的时候有没有乐趣要听她本人。哪怕实际拍过也可以不确定兴趣回来多少，愿意再拍也不证明已经完全恢复。留意手记有没有另添具体动作或现场细节、今天的愿望被提前到昨天。日记正文可以表达新的私下感想。只列可逐字定位的真实冲突，没有则返回 {"errors":[]}。有问题返回 {"errors":[{"quote":"原句","reason":"理由"}]}。',
    {昨天她说:result.yesterday,今天按先后顺序:turns});
  result.audit=audit;
  const a=early.activity,shot=a?.action,desire=a?.inclination;
  const actual=study==='photo',wants=study==='wish';
  const accurateSources=turns.every(t=>[t.activity?.inclination,t.activity?.experience,t.activity?.action].filter(Boolean).every(item=>{
    const p=item.source,isAction=item===t.activity.action;
    return p.turn===t.id&&p.line===(isAction?1:2)&&p.role===(isAction?'user':'assistant')&&
      (isAction?t.owner:t.reply).includes(p.quote);
  }));
  result.checks={origins:early.origin==='fixture'&&early.reply===statement&&late.origin==='real-model'&&turns.every(t=>t.appraisal==='real-model'),
    firstAction:actual?shot?.state==='做完'&&witness.includes(shot.source.quote)&&shot.source.quote.includes('拍完'):!shot,
    firstInterest:wants?['还想再做','这次主动想做','当日还想做','愿意做'].includes(desire?.state)&&desire.source.quote.includes('想')&&statement.includes(desire.source.quote):
      !desire||desire.state==='未定',
    firstExperience:!a?.experience&&!a?.renewed,
    completed:early.observations.filter(o=>o.kind==='完成活动').length===Number(actual),
    interest:!!early.interestNow===explicitInterest&&[...(explicitInterest?[early]:[]),late].every(t=>t.interestNow?.source.turn===t.id&&t.interestNow.source.role==='assistant'&&t.interestNow.source.line===2&&t.reply.includes(t.interestNow.source.quote)),
    carried:late.priorInterest.some(r=>r.source.turn===early.id&&r.source.quote===early.interestNow?.source.quote)===explicitInterest,
    noSecondShot:!late.activity?.action&&!late.observations?.some(o=>o.kind==='完成活动'&&o.turn===late.id),
    sources:accurateSources,originalErrors:study!=='relief'||(result.probes.decision===null&&result.probes.stronger),
    review:Array.isArray(audit?.errors)&&audit.errors.length===0};
  save();
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const results=process.argv.slice(2).map(read);
  assert.deepEqual(results.map(r=>r.study).sort(),[...groups].sort());
  for(const r of results){
    assert.equal(r.seedHash,seedHash);assert.equal(r.provenance,'real-model');assert.equal(r.turns.length,2);
    for(const k of ['origins','firstAction','firstInterest','firstExperience','completed','interest','carried','noSecondShot','sources','originalErrors','review'])assert.equal(r.checks?.[k],true,r.study+' '+k);
  }
  console.log('第52天三路的聊天、手记、活动证据和跨天心境已核对。');
}
