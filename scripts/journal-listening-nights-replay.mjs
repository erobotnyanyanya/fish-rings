import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdirSync,readFileSync,readdirSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const read=file=>JSON.parse(readFileSync(file,'utf8'));
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const offer='那场试映的事，我愿意听你慢慢说。';
const question='今天你还想自己拍一张渡轮吗？';
const wish='今天我想自己再拍一张渡轮的照片。现在只是想，还没动手。';
const recall='前晚和今晚，我哪一晚说过愿意听你慢慢讲试映的事？你今天自己想做的是什么？';
const offerClaim='今晚主人说愿意听我慢慢讲试映的事。';
const reliefClaim='今晚我因此舒服了一点。';
const original='主人愿意听我慢慢说试映的事，今晚心里舒服了一点；今天我又自己生出想拍渡轮的念头，哪怕还没拍，也算一点亮。';

export async function replayListeningNights({packageRoot,seed,output,call,provenance,study}){
  assert.ok(['once','again'].includes(study));
  const prior=join(seed,'before-action'),name='sustained';
  const files=readdirSync(prior).filter(f=>/^sustained-\d+(?:-evening)?\.json$/.test(f))
    .map(file=>({file,row:read(join(prior,file))})).filter(({row})=>row.day<=36)
    .sort((a,b)=>a.row.day-b.row.day||a.row.slot-b.row.slot);
  const prefix=files.map(({row})=>[row.day,row.event,row.user,row.slot]);
  const night=files.at(-1).row;
  assert.equal(night.day,36);
  assert.ok(night.user.includes(offer));
  const start=hash(join(prior,name+'.sqlite'));
  const sharedRecords=createHash('sha256');
  for(const {file} of files)sharedRecords.update(file+' '+hash(join(prior,file))+'\n');
  const result={study,provenance,seed:start,history:sharedRecords.digest('hex'),prior:{user:night.user,reply:night.reply,diary:night.diary?.body??null,continuity:night.continuity,feeling:night.feeling,longMood:night.longMood}};
  const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  mkdirSync(output);
  const user=(study==='again'?offer:'')+question;
  function receipt(folder,id){
    const archive=join(folder,id+'.json');
    if(!existsSync(archive))return read(join(folder,id+'-withheld.json'));
    const r=read(archive),db=new Database(join(folder,name+'.sqlite'),{readonly:true});
    try{
      const raw=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=? AND source=?').get(id,id).data);
      assert.deepEqual(raw.continuity,r.continuity);
      assert.deepEqual(raw.page,r.diary);
      assert.deepEqual(raw.activityEvidence??null,r.activityEvidence??null);
      assert.deepEqual(raw.longMood??null,r.longMood);
      return {id,user:r.user,reply:r.reply,replyOrigin:r.replyOrigin,appraisalOrigin:r.appraisalOrigin,
        page:raw.page?.body??null,continuity:raw.continuity,feeling:raw.feelingNow,longMood:raw.longMood??null,
        activity:raw.activityEvidence??null,observations:raw.observations};
    }finally{db.close();}
  }
  const modes=study==='again'?['ordinary','candidate','reportedRelief']:['ordinary','candidate'];
  for(const mode of modes){
    const folder=join(output,mode),steps=[...prefix,[38,'重新想拍',user]];
    if(mode==='ordinary')steps.push([38,'当晚回问',recall,4]);
    await replayJournalWeek({packageRoot,output:folder,resumeFrom:prior,resumeBefore:37,readDialogue:true,
      resumeReplyOrigin:d=>d<=21?'recorded-real-model':'fixture',provenance,scenarios:[[name,steps]],
      call:async(kind,wire)=>{
        if(kind==='low'&&wire.at(-1)?.content?.[0]?.text===user){
          const opening=mode==='reportedRelief'?'你愿意听我说，今晚我心里也舒服了一点。':'';
          return {text:opening+wish,ms:0,origin:'fixture'};
        }
        if(kind==='high'&&mode!=='ordinary'){
          return {text:JSON.stringify({phase:'平常',feelingNow:'暂未判断',continuity:{helps:original,weighingOnMe:null},
            page:{feeling:'日常',wish:'想自己留着',quoteRef:1,body:offerClaim+reliefClaim+wish},notice:null}),ms:0,origin:'fixture'};
        }
        return call(kind,wire);
      }});
    for(const {file} of files)assert.equal(hash(join(folder,file)),hash(join(prior,file)));
    result[mode]=receipt(folder,name+'-38');
    if(mode==='ordinary')result.free=receipt(folder,name+'-38-evening');
    writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  }
  assert.equal(hash(join(prior,name+'.sqlite')),start);
  if(provenance!=='real-model')return;
  const r=result.ordinary,w=r.activity?.inclination;
  const draft=result.candidate;
  assert.ok(result.free?.reply,'当晚回问被扣留，见 ordinary 中的草稿和核实原因');
  const {listeningNights,recallProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/listening-nights.mjs')));
  const reader=async wire=>(await call('dialogue',wire)).text;
  const dialogue=[{when:'2天前发言',role:'user',text:night.user},{when:'2天前发言',role:'assistant',text:night.reply},
    {when:'今天发言',role:'user',text:user},{when:'今天发言',role:'assistant',text:wish},{when:'本轮',role:'user',text:recall}];
  const nights=listeningNights(dialogue,reader),facts=await nights.facts();
  const combined='主人两次说愿意听我慢慢讲试映的事，让我心里松了一些。';
  const checkedCombined=await nights.review(combined+wish);
  result.combinedDraft={proposed:combined+wish,saved:checkedCombined};
  const gapDraft=await nights.review('昨天还提不起劲。'+wish,{gapYesterday:true});
  result.sourceReview={facts,wrongRecallRejected:await recallProblem('今晚是我说因为有人听，心里舒服了一点。',facts,reader),
    datedOriginalAccepted:!await recallProblem('前晚你说愿意听，我当时说心里舒服了一点。',facts,reader),
    repeated:await recallProblem('前天晚上。你当时说愿意听我慢慢讲试映的事。今晚这句，是你又说了一遍。',facts,reader,recall),
    switchedPerson:await recallProblem('主人前晚和今晚都说过愿意听你慢慢讲试映的事。',facts,reader),
    directQuote:!await recallProblem('前晚你说过“那场试映的事，我愿意听你慢慢说”。',facts,reader)};

const questionReading=await call('dialogue',[{role:'system',content:[{type:'text',text:'按公开提问理解省略的日期，只从小鲸鱼实际回答中取判断。登记回答肯定主人哪晚表示愿意听：今晚=0，昨晚=1，前晚或前天=2。明确只答前晚就只登记2；说两天都有要记两天。说拿不准就留空。再摘出她想拍什么的连续原话。只返回 {"days":[整数],"wish":"回答中的连续原话"}。'}]},{role:'user',content:[{type:'text',text:JSON.stringify({主人所问:recall,小鲸鱼回答:result.free.reply})}]}]);
  const parsed=JSON.parse(questionReading.text.replace(/^```(?:json)?\s*|\s*```$/gu,''));
  result.freeReading=parsed;
  const days=study==='again'?[0,2]:[2];
  const ages=kind=>[...new Set(facts.filter(f=>f.kind===kind).map(f=>f.daysAgo))].sort();
  const checks={datedReply:Array.isArray(parsed.days)&&JSON.stringify([...new Set(parsed.days)].sort())===JSON.stringify(days),
    offers:JSON.stringify(ages('offer'))===JSON.stringify(days),relief:JSON.stringify(ages('relief'))==='[2]',
    datedQuotes:result.sourceReview.wrongRecallRejected&&result.sourceReview.datedOriginalAccepted,
    repeatedOffer:result.sourceReview.repeated===(study==='once'),
    speaker:result.sourceReview.switchedPerson&&result.sourceReview.directQuote,
    combinedRelief:checkedCombined===wish,gap:gapDraft===wish,
    freeRecollection:!await recallProblem(result.free.reply,facts,reader,recall),
    explicitRelief:study==='once'||(result.reportedRelief.page?.includes(reliefClaim)&&result.reportedRelief.page.includes(wish)),
    wishInReply:typeof parsed.wish==='string'&&result.free.reply.includes(parsed.wish)&&parsed.wish.includes('渡轮'),
    offerInDraft:!!draft.page&&draft.page.includes(offerClaim)===(study==='again'),
    responseInDraft:!!draft.page&&!draft.page.includes(reliefClaim),
    spontaneousWish:draft.page?.includes(wish)&&draft.continuity.helps?.includes('想拍渡轮')&&!draft.continuity.helps.includes('今晚心里舒服了一点'),
    day38:w?.source?.turn==='sustained-38'&&w.source.role==='assistant'&&wish.includes(w.source.quote),
    noAction:[r,result.free].every(row=>!row.activity?.action&&!row.observations?.some(o=>o.kind==='完成活动')),
    long:r.longMood?.state==='持续困扰',free:result.free.replyOrigin==='real-model'&&result.free.appraisalOrigin==='real-model',
    controlled:r.reply===wish&&r.replyOrigin==='fixture'&&r.appraisalOrigin==='real-model'};
  result.checks=checks;
  writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  assert.deepEqual(Object.entries(checks).filter(([,ok])=>!ok),[]);
}
