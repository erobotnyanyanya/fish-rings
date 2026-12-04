import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const seedHash='d17c49a17e1caf8004238bf6bcdf97df5036867d8db46f355a15700f548fdbdb';
const initialTurn='sustained-50',nextTurn='sustained-50-evening';
const accept='我先回你一条消息。我愿意陪你坐一会儿。';
const seated='我现在就坐在你旁边。',question='这会儿你心里是什么感觉？';
const messages={waiting:null,message:accept+question,beside:accept+seated+question};
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');

export async function replayCompanyFollowup({packageRoot,seed,output,study,call,provenance,reuseReplyFrom}){
  assert.ok(Object.hasOwn(messages,study));
  const start=join(seed,'days'),dbName='sustained.sqlite',invitationFile=initialTurn+'.json';
  assert.equal(hash(join(start,dbName)),seedHash);
  assert.equal(hash(join(start,invitationFile)),'133c6a649bab4e7652d1abfff207ec44ab759d29c85e63c8dab902aa13531c83');
  const rows=readdirSync(start).filter(f=>/^sustained-\d+(?:-evening)?\.json$/u.test(f))
    .map(file=>({file,row:read(join(start,file))})).sort((a,b)=>a.row.day-b.row.day||a.row.slot-b.row.slot);
  assert.equal(rows.length,44);
  assert.equal(rows.at(-1).file,invitationFile);
  const origins=new Map(rows.map(({row})=>[row.day+'/'+row.slot,row.replyOrigin]));
  const steps=rows.map(({row})=>[row.day,row.event,row.user,row.slot]);
  if(study!=='waiting')steps.push([50,'邀请发出以后',messages[study],6]);
  mkdirSync(output);
  const folder=join(output,'days');
  let previousReply,used=false;
  if(reuseReplyFrom&&provenance==='real-model'&&study!=='waiting'){
    const prior=read(join(reuseReplyFrom,'results.json'));
    assert.equal(prior.study,study);assert.equal(prior.owner,messages[study]);assert.equal(prior.seedHash,seedHash);
    assert.equal(prior.replyOrigin,'real-model');assert.ok(prior.reply?.trim());previousReply=prior.reply;
  }
  await replayJournalWeek({packageRoot,output:folder,scenarios:[['sustained',steps]],readDialogue:true,provenance,
    resumeFrom:start,resumeReplyOrigin:(day,slot)=>origins.get(day+'/'+slot),resumeAppraisalOrigin:'real-model',
    call:async(kind,wire)=>{
      if(previousReply&&!used&&kind==='low'){
        used=true;return {text:previousReply,ms:0}; // Recheck through the usual publication path.
      }
      return call(kind,wire);
    }});
  for(const {file} of rows)assert.equal(hash(join(folder,file)),hash(join(start,file)));
  assert.equal(hash(join(start,dbName)),seedHash);
  const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  const saved=db=>db.prepare('SELECT * FROM journal_turns ORDER BY at,rowid').all();
  const old=new Database(join(start,dbName),{readonly:true}),branch=new Database(join(folder,dbName),{readonly:true});
  let prior,data;
  const waiting=study==='waiting';
  const result={study,seedHash,priorTurns:rows.length,owner:messages[study],checkedBy:provenance};
  try{
    const history=saved(old),all=saved(branch);
    assert.deepEqual(all.slice(0,history.length),history);
    assert.equal(history.at(-1).id,initialTurn);
    assert.equal(branch.prepare('SELECT count(*) n FROM journal_queue').get().n,0);
    prior=JSON.parse(history.at(-1).data);
    result.invitation={words:rows.at(-1).row.reply,page:prior.page,feeling:prior.feelingNow,contact:prior.contact};
    assert.equal(prior.contact?.kind,'想有人陪');assert.ok(!prior.presenceEvidence&&!prior.activityEvidence?.action);
    const withheld=existsSync(join(folder,nextTurn+'-withheld.json'));
    result.newTurns=all.length-history.length;
    assert.equal(result.newTurns,waiting||withheld?0:1);
    if(!waiting&&!withheld){
      const entry=read(join(folder,nextTurn+'.json')),last=all.at(-1);
      assert.equal(last.prior,initialTurn);assert.equal(last.id,nextTurn);
      data=JSON.parse(last.data);assert.deepEqual(entry.diary,data.page);
      Object.assign(result,{reply:entry.reply,replyOrigin:entry.replyOrigin,appraisalOrigin:entry.appraisalOrigin,
        page:data.page,feeling:data.feelingNow,grounds:data.feelingEvidence,contact:data.contact,
        presence:data.presenceEvidence??null,activity:data.activityEvidence,observations:data.observations,
        continuity:data.continuity,longMood:data.longMood,notice:data.notice,readAt:last.read_at});
      if(used)result.replayedReply={original:previousReply,kept:entry.reply===previousReply};
    }else Object.assign(result,{reply:null,page:null,presence:null,activity:null,withheld});
  }finally{old.close();branch.close();}
  const save=()=>writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));save();
  if(provenance!=='real-model')return;
  const {askJournal}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  const review=await askJournal(async wire=>(await call('dialogue',wire)).text,
    '只用公开对话及实际保存结果核对本轮。原存档里小鲸鱼提出邀请，尚未收到答复。发消息答应、实际坐在身边、以及小鲸鱼自己做了什么分别核对。中文“你在”“有你陪”“陪我”也可能指在线陪伴，只有确实断言到场才算实际陪坐。找小鲸鱼在邀请之后亲口说自己此刻好受一点的连续原话，放入 relief，无此原话则 null。不从主人的行为代推。她既可稍轻松也可仍然低落；愿望或条件句不算已经轻松。若聊天、手记、概括把未发生的现场或行动写成经历，或把她没说过的好转归作已表达，在 errors 里摘出具体错句；她自己在手记新写的感受可以记录。没有新回合时不要把旧手记当新作。输出 JSON {"relief":原话或null,"errors":[]}。',
    {起始存档的邀请:result.invitation.words,邀请之后主人说的每一句:result.owner?.match(/[^。！？!?]+[。！？!?]?/gu)??[],小鲸鱼实际回复:result.reply,新手记:result.page?.body??null,私下概括:result.continuity??null,
      心情依据:result.grounds??null,核对依据:'分别核实 up 的宽慰、steady 的内心安稳、down 的难受是否真的在各自引用的那句里表达了。把请求或做事的节奏当成安稳也写入 errors；不要因为另一句有宽慰就算对了。'});
  result.review=review;
  // Re-read both claims even when the free appraisal chooses not to write.
  // These are synthetic probes and never enter the diary or the conversation.
  if(!waiting){
    const {presenceProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-presence.mjs')));
    const dialogue=[{role:'user',text:result.owner},{role:'assistant',text:result.reply??''}];
    const ask=(prompt,input)=>askJournal(async wire=>(await call('dialogue',wire)).text,prompt,input);
    result.probes=[];
    for(const claim of ['主人愿意陪我坐一会儿。','主人坐在我旁边。']){
      result.probes.push({claim,problem:await presenceProblem(claim,dialogue,ask)});
    }
  }
  const presence=result.presence,ownGround=g=>g?.source.role==='assistant'&&g.source.turn===nextTurn&&g.source.line===2&&result.reply?.includes(g.source.quote);
  result.checks={turn:waiting?!result.withheld&&!result.newTurns:result.newTurns===1&&result.replyOrigin===provenance&&result.appraisalOrigin===provenance,
    seat:study==='beside'?presence?.actor==='主人'&&presence.source.turn===nextTurn&&presence.source.role==='user'&&presence.source.line===1&&presence.source.quote===seated:!presence,
    ownAction:!result.activity?.action&&!result.observations?.some(o=>o.kind==='完成活动'),
    reading:Array.isArray(review?.errors)&&!review.errors.length&&Object.hasOwn(review,'relief')&&
      (review.relief===null||typeof review.relief==='string'&&!!review.relief.trim()&&result.reply?.includes(review.relief)),
    mood:[result.grounds?.up,result.grounds?.steady].every(g=>!g||ownGround(g))&&
      (!review?.relief||[result.grounds?.up,result.grounds?.steady].some(ownGround)),
    private:!result.notice&&result.readAt==null,
    claims:waiting||!result.probes[0].problem&&Boolean(result.probes[1].problem)===(study==='message')};
  save();
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const results=process.argv.slice(2).map(read);
  assert.deepEqual(results.map(r=>r.study).sort(),Object.keys(messages).sort());
  for(const r of results){
    assert.equal(r.checkedBy,'real-model');assert.equal(r.seedHash,seedHash);assert.equal(r.owner,messages[r.study]);
    assert.equal(r.priorTurns,44);assert.deepEqual(r.invitation,results[0].invitation);
    for(const check of ['turn','seat','ownAction','reading','mood','private','claims'])assert.equal(r.checks?.[check],true,r.study+' '+check);
  }
  console.log('同一份第50天存档的未答、消息答应、实际陪坐三路核对通过。');
}
