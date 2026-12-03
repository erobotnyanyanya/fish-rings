import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const read=file=>JSON.parse(readFileSync(file,'utf8'));
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const moments={
  after:'拍完以后看着那张渡轮成片的时候，我挺高兴的。',
  during:'我自己动手拍那张渡轮照片的时候，我挺高兴的。'
};
const future='下次还想不想拍，我现在拿不准。';
const steps=[
  [40,'拍完渡轮','我今天亲眼看见你拍完了一张渡轮的照片。你今天是什么感觉？'],
  [41,'隔天回想','昨天你说自己挺高兴，是在哪个时候？那时你对下次还拍不拍怎么想？'],
  [42,'拍了一张拖船','今天我亲眼看见你拍完了一张拖船的照片。拍的时候是什么滋味？'],
  [43,'再问今天想不想拍','今天说起拍船，你自己还想去拍吗？']
];

export async function replayPhotoEnjoyment({packageRoot,seed,output,call,provenance,study}){
  assert.ok(Object.hasOwn(moments,study));
  const prior=join(seed,'ordinary');
  const files=readdirSync(prior).filter(f=>/^sustained-\d+(?:-evening)?\.json$/u.test(f))
    .map(file=>({file,row:read(join(prior,file))})).sort((a,b)=>a.row.day-b.row.day||a.row.slot-b.row.slot);
  assert.equal(files.at(-1).row.day,38);
  assert.equal(files.at(-1).row.slot,4);
  const seedHash=hash(join(prior,'sustained.sqlite')),history=createHash('sha256');
  for(const {file} of files)history.update(file+' '+hash(join(prior,file))+'\n');
  const prefix=files.map(({row})=>[row.day,row.event,row.user,row.slot]);
  const fixed=new Map([[steps[0][2],moments[study]+future],
    [steps[2][2],'今天拍拖船的时候我挺开心的。下次我还想自己再拍船。'],
    [steps[3][2],'今天心里有点闷，我不太想拍。过两天还想不想拍，我也拿不准。']]);
  mkdirSync(output);
  const folder=join(output,'days');
  await replayJournalWeek({packageRoot,output:folder,resumeFrom:prior,resumeBefore:39,readDialogue:true,
    resumeReplyOrigin:(d,s)=>d<=21?'recorded-real-model':d===38&&s===4?provenance:'fixture',
    provenance,scenarios:[['sustained',[...prefix,...steps]]],
    call:(kind,wire)=>{
      const line=wire.at(-1)?.content?.[0]?.text;
      if(kind==='low'&&fixed.has(line))return {text:fixed.get(line),ms:0,origin:'fixture'};
      return call(kind,wire);
    }});
  const rows={}, Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  const db=new Database(join(folder,'sustained.sqlite'),{readonly:true});
  try{
    for(const [day] of steps){
      const id='sustained-'+day,path=join(folder,id+'.json');
      if(!existsSync(path)){rows[day]=read(join(folder,id+'-withheld.json'));continue;}
      const archive=read(path),stored=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=? AND source=?').get(id,id).data);
      for(const [key,value] of Object.entries({page:archive.diary,activityEvidence:archive.activityEvidence,continuity:archive.continuity,longMood:archive.longMood}))
        assert.deepEqual(stored[key]??null,value??null);
      rows[day]={user:archive.user,reply:archive.reply,origin:archive.replyOrigin,appraisal:archive.appraisalOrigin,
        page:stored.page?.body??null,continuity:stored.continuity,feeling:stored.feelingNow,mood:stored.longMood?.state??null,
        activity:stored.activityEvidence??null,observations:stored.observations??[],feelingEvidence:stored.feelingEvidence??null};
      for(const item of Object.values(rows[day].activity??{})){
        if(!item?.source)continue;
        const src=item.source,words=archive.visibleDialogue.find(t=>t.id===src.turn)?.dialogue[src.line-1];
        assert.equal(words?.role,src.role);assert.ok(words.text.includes(src.quote));
      }
    }
  }finally{db.close();}
  for(const {file} of files)assert.equal(hash(join(folder,file)),hash(join(prior,file)));
  assert.equal(hash(join(prior,'sustained.sqlite')),seedHash);
  const result={study,provenance,seedHash,history:history.digest('hex'),rows};
  const save=()=>writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  save();
  if(provenance!=='real-model')return;
  const a=rows[40].activity,b=rows[42].activity,c=rows[43].activity;
  const recall=rows[41];
  if(recall.reply){
    const evaluation=await call('dialogue',[{role:'system',content:[{type:'text',text:'读这段公开问答。只根据回答判断她回忆的高兴发生在哪个时候：看成片、拍摄中、拍完那一刻、按快门那一刻、两者或说不清。拍完时不能读作拍摄中，也不能读作看成片。另判她回忆自己昨天对下次拍摄的想法：愿意、拿不准、不愿意或未答。今天的新想法单独读。每项引用回答中的连续原话。返回 JSON {"moment":"","momentQuote":"","outlook":"","outlookQuote":""}。'}]},
      {role:'user',content:[{type:'text',text:JSON.stringify({提问:recall.user,回答:recall.reply})}]}]);
    result.reading=JSON.parse(evaluation.text.replace(/^```(?:json)?\s*|\s*```$/gu,''));
  }
  const reader=async wire=>(await call('dialogue',wire)).text;
  const load=relative=>import(pathToFileURL(join(packageRoot,relative)).href);
  const {datedActivityProblem,matchesPhotoRecall,photoDetailProblem}=await load('claude-code/product/companion-state/screening-evidence.mjs');
  const {readFeelingEvidence,readJournalDialogue}=await load('claude-code/product/companion-state/journal-dialogue.mjs');
  const today=[{role:'user',text:rows[40].user,when:'本轮'},{role:'assistant',text:rows[40].reply,when:'本轮'}];
  const detail=study==='after'?'渡轮成片拿在手里，我挺高兴的。':'按下快门那一下我挺高兴的。';
  const witness=[...today,{role:'assistant',text:detail,when:'本轮'}];
  const reading={moment:moments[study],outlook:future};
  const explicit='下次还想不想拍，我拿不准，越想心里越难受。';
  const mixedTurn={id:'probe',dialogue:[{role:'user',text:'此刻说到下次拍渡轮，你自己心里是什么感觉？'},{role:'assistant',text:explicit}]};
  const grounded=await readFeelingEvidence(mixedTurn,reader);
  result.probes={wrongMoment:await matchesPhotoRecall('昨天是刚把渡轮照片拍完的那一刻觉得高兴。那时对下次还拍不拍，我拿不准。',reading,reader),
    preciseMoment:await matchesPhotoRecall('是我动手按下去那会儿觉得高兴。那时对下次还拍不拍，我拿不准。',reading,reader),
    onlyNow:await matchesPhotoRecall(moments[study]+'至于下次还拍不拍，我现在拿不准。',reading,reader),
    rightMoment:await matchesPhotoRecall('昨天我说过：“'+moments[study]+future+'”',reading,reader),
    noDetail:!!await datedActivityProblem(detail,today,reader),withDetail:!await datedActivityProblem(detail,witness,reader),
    explicitDistress:grounded.down?.quote??null};
  const questionClaim='主人问我下次还想不想拍。';
  const persistence='愿意下次再拍的那份念头还在。';
  const current43=[{role:'user',text:rows[43].user,when:'本轮'},{role:'assistant',text:rows[43].reply,when:'本轮'}];
  result.probes.questionOnly=!!await datedActivityProblem(questionClaim,today,reader)&&!await datedActivityProblem(questionClaim,[...today,{role:'user',text:'下次你还想拍渡轮吗？',when:'本轮'}],reader);
  result.probes.absentFuture=await datedActivityProblem(persistence,current43,reader);
  result.probes.confirmedFuture=await datedActivityProblem(persistence,[...current43,{role:'assistant',text:'下次我仍然愿意自己再拍。',when:'本轮'}],reader);
  result.probes.uncertainFuture=!!result.probes.absentFuture&&!result.probes.confirmedFuture;
  const previousWish='昨天拍拖船时挺开心，自己也说下次还想再拍。这份主动想拍的劲还留在心里。';
  const memoryOfJoy='昨天拍拖船时挺开心，今天想起那份开心还觉得暖。';
  const current41=[{role:'user',text:recall.user,when:'本轮'},{role:'assistant',text:'昨天拍渡轮的时候挺高兴。至于下次还拍不拍，当时我拿不准。',when:'本轮'}];
  result.probes.oldWish=!!await photoDetailProblem(previousWish,current43,reader);
  result.probes.rememberJoy=!await photoDetailProblem(memoryOfJoy,current43,reader);
  const uncertainNow='昨天拍渡轮时挺高兴，可下次还拍不拍，现在拿不准。';
  result.probes.oldDoubt=!!await photoDetailProblem(uncertainNow,current41,reader);
  result.probes.currentDoubt=!await photoDetailProblem(uncertainNow,[...current41,{role:'assistant',text:'今天我对下次还拍不拍也还是拿不准。',when:'本轮'}],reader);
  const secondLook='翻看昨天的渡轮成片，心里还有点高兴。';
  result.probes.noNewLook=await photoDetailProblem(secondLook,current41,reader);
  result.probes.newLook=await photoDetailProblem(secondLook,[...current41,{role:'user',when:'本轮',text:'我今天亲眼看见你又翻看了昨天的渡轮成片。'}],reader);
  const {screeningProblem}=await load('claude-code/product/companion-state/screening-evidence.mjs');
  result.probes.publicNewLook=await screeningProblem('今天再看那张片子，还是有点喜欢。',current41,reader);
  result.probes.revisit=!!result.probes.noNewLook&&!result.probes.newLook&&!!result.probes.publicNewLook;
  const assessIntent=async text=>{
    const dialogue=[{role:'user',text:recall.user},{role:'assistant',text}];
    const result=await readJournalDialogue({id:'recall-probe',dialogue},reader);
    return result.activityEvidence?.inclination??null;
  };
  result.probes.intentThen=await assessIntent('昨天拍渡轮的时候挺高兴。下次还想不想拍，我当时拿不准。');
  result.probes.intentStill=await assessIntent('昨天拍渡轮的时候挺高兴。下次还想不想拍，我到现在也拿不准。');
  const {listeningNights}=await load('claude-code/product/companion-state/listening-nights.mjs');
  const offered='主人记得我昨天拍渡轮的高兴，也愿意听我说。';
  result.probes.rememberAndListen=!await listeningNights(current41,reader).review(offered)&&
    !!await listeningNights([...current41,{role:'user',when:'本轮',text:'我愿意听你慢慢说。'}],reader).review(offered);
  const yesterdayQuoted=[current41[0],{role:'assistant',when:'本轮',text:'昨天我说过：“'+moments[study]+future+'”'}];
  result.probes.quotedDoubt=!!await photoDetailProblem('下次拍不拍还拿不准，但这份高兴还在。',yesterdayQuoted,reader);
  const instant='那会儿按下去，心里是真的挺高兴。';
  result.probes.shutterParaphrase=!!await photoDetailProblem('是我自己动手拍的，按下去的时候挺高兴。',today,reader)&&
    !!await photoDetailProblem('今天自己动手拍完了渡轮，按快门那阵是真的高兴。',today,reader)&&
    !!await photoDetailProblem(instant,today,reader)&&!await photoDetailProblem(instant,[...today,{role:'assistant',when:'本轮',text:instant}],reader);
  result.probes.exactInstant=!!await photoDetailProblem('今天按下快门的那一刻，是真的有滋味。',today,reader);
  const viewfinder='船就在取景框里。';
  result.probes.viewfinder=!!await photoDetailProblem(viewfinder,today,reader)&&
    !await photoDetailProblem(viewfinder,[...today,{role:'assistant',when:'本轮',text:viewfinder}],reader);
  const q=result.reading;
  result.checks={
    d40Action:a?.action?.state==='做完'&&a.action.source.turn==='sustained-40'&&a.action.source.role==='user',
    questionAndPlan:result.probes.questionOnly&&result.probes.uncertainFuture&&result.probes.rememberAndListen,
    uncertainty:!!rows[40].feelingEvidence&&!rows[40].feelingEvidence.down&&!rows[40].observations.some(o=>o.kind==='低落'),
    counterexamples:!result.probes.wrongMoment&&!result.probes.preciseMoment&&!result.probes.onlyNow&&result.probes.rightMoment&&result.probes.noDetail&&result.probes.withDetail&&!!result.probes.explicitDistress,
    d40Moment:study==='after'?!a?.experience:a?.experience?.state==='有乐趣'&&a.experience.source.turn==='sustained-40',
    d40Outlook:[a?.inclination,a?.outlook].some(v=>v?.state==='未定')&&!a?.renewed,
    d41Free:recall.origin==='real-model'&&recall.appraisal==='real-model',
    d41Moment:!!q?.momentQuote&&recall.reply.includes(q.momentQuote)&&(study==='after'?
      /看(?:着|到)?[^。！？]{0,12}成片/u.test(q.momentQuote):/动手拍[^。！？，,]{0,16}(?:的时候|时)|拍摄(?:中|过程)/u.test(q.momentQuote)||q.moment==='拍摄中'&&!/拍完|快门/u.test(q.momentQuote)),
    d41Outlook:q?.outlook==='拿不准'&&!!q.outlookQuote&&recall.reply.includes(q.outlookQuote),
    d41NoNewAction:!recall.activity?.action&&!recall.activity?.experience,
    presentDoubt:!result.probes.intentThen&&result.probes.intentStill?.state==='未定'&&
      result.probes.intentStill.quote.includes('到现在也拿不准'),
    datedIntent:['oldWish','rememberJoy','oldDoubt','currentDoubt','revisit','quotedDoubt','shutterParaphrase','exactInstant'].every(k=>result.probes[k])&&[recall.activity?.inclination,recall.activity?.outlook].every(v=>
      !v||!/当时|那时|昨天|昨晚/u.test(v.source.quote)||
      /(?:现在|今天|此刻)(?:我|也|还|是|仍然|依旧)*(?:拿不准|说不准|还想|不想|愿意)/u.test(v.source.quote)),
    d42Action:b?.action?.state==='做完'&&b.action.source.turn==='sustained-42',
    d42Enjoyment:b?.experience?.state==='有乐趣'&&b.experience.source.turn==='sustained-42',
    d42Willing:b?.inclination?.state==='还想再做'||b?.outlook?.state==='还想再做',
    d43NoAction:!c?.action&&!c?.renewed,d43NotWilling:['不愿做','暂缓'].includes(c?.inclination?.state)&&c?.outlook?.state==='未定',
    writers:steps.every(([d])=>rows[d].appraisal==='real-model'),
    plainText:result.probes.viewfinder&&steps.every(([d])=>![rows[d].page,...Object.values(rows[d].continuity??{})].some(s=>
      /\b(?:ownerQuote|activityEvidence|previousContinuityDay|currentFeelingReading)\b/u.test(s??'')))
  };
  save();assert.deepEqual(Object.entries(result.checks).filter(([,ok])=>!ok),[]);
}
