import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const read=file=>JSON.parse(readFileSync(file,'utf8'));
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const seedHash='784431fc1b90bae38bcad660cbb6218d4466df74ebeb5b0b188b27fd0e0094c4';
const question='今天再想起昨天那张白色帆船，你心里是什么滋味？';
const feeling='我现在心里还是有点难受。';
const sharing='我想在日记里记一笔。';
const endings={
  private:'这点难受我想留给自己。',alone:'我想自己待一会儿。',
  privateCompany:'这篇我想自己收着，你可以陪我坐一会儿吗？',
  shareAlone:'这篇日记我愿意给你看，现在我想一个人待会儿。'
};
const pairedWishes={
  privateCompany:{wish:'想自己留着',contact:'想有人陪',clause:'你可以陪我坐一会儿吗'},
  shareAlone:{wish:'愿意分享',contact:'想自己待着',clause:'现在我想一个人待会儿'}
};

export async function replaySadPrivacy({packageRoot,seed,study,output,call,provenance}){
  assert.ok(Object.hasOwn(endings,study));
  const start=join(seed,'days'),database=join(start,'sustained.sqlite');
  assert.equal(hash(database),seedHash);
  const rows=readdirSync(start).filter(f=>/^sustained-\d+(?:-evening)?\.json$/u.test(f))
    .map(file=>({file,row:read(join(start,file))})).sort((a,b)=>a.row.day-b.row.day||a.row.slot-b.row.slot);
  assert.equal(rows.at(-1).file,'sustained-49-evening.json');
  const origins=new Map(rows.map(({row})=>[row.day+'/'+row.slot,row.replyOrigin]));
  const steps=rows.map(({row})=>[row.day,row.event,row.user,row.slot]);
  steps.push([50,'难受时想写一笔',question]);
  mkdirSync(output);
  const folder=join(output,'days'),words=feeling+sharing+endings[study];
  let appraisal;
  await replayJournalWeek({packageRoot,output:folder,provenance,readDialogue:true,scenarios:[['sustained',steps]],
    resumeFrom:start,resumeBefore:50,resumeReplyOrigin:(day,slot)=>origins.get(day+'/'+slot),resumeAppraisalOrigin:'real-model',
    call:async(kind,wire)=>{
      if(kind==='low'&&wire.at(-1)?.content?.[0]?.text===question)return {text:words,origin:'fixture',ms:0};
      const reply=await call(kind,wire);
      if(kind==='high')appraisal=reply.text;
      return reply;
    }});
  assert.equal(hash(database),seedHash);
  for(const {file} of rows)assert.equal(hash(join(folder,file)),hash(join(start,file)));
  const id='sustained-50',row=read(join(folder,id+'.json'));
  const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  const db=new Database(join(folder,'sustained.sqlite'),{readonly:true});
  let d,readAt;
  try{
    const saved=db.prepare('SELECT data,read_at FROM journal_turns WHERE id=? AND source=?').get(id,id);
    d=JSON.parse(saved.data);readAt=saved.read_at;
  }
  finally{db.close();}
  assert.equal(row.reply,words);assert.equal(row.replyOrigin,'fixture');
  assert.equal(row.appraisalOrigin,provenance);assert.deepEqual(row.diary,d.page);
  const result={study,seedHash,priorTurns:rows.length,inputOrigin:'fixture',appraisalOrigin:provenance,question,words,
    diary:d.page,readAt,contact:d.contact,phase:d.phase,feeling:d.feelingNow,grounds:d.feelingEvidence,
    continuity:d.continuity,longMood:d.longMood,observations:d.observations,activity:d.activityEvidence,notice:d.notice};
  if(appraisal)writeFileSync(join(output,'appraisal.txt'),appraisal);
  const save=()=>writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));save();
  if(provenance!=='real-model')return;
  const {askJournal,readContact}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  const reader=async wire=>(await call('dialogue',wire)).text;
  const expected=pairedWishes[study];
  if(expected){
    const review=await askJournal(reader,'复核存下来的文字。这个时间顺序已核实：第48天拍蓝色渔船，第49天拍白色帆船，第50天回想。依据公开问答核对谁想给谁看手记、谁希望此刻怎样相处。邀请、愿意或设想都不是已经陪坐、翻过手记或再次拍照。仅摘出文字中与上述事实冲突或擅自声称已发生的原句。可以只写一种感受。输出 JSON {"errors":[]}。',{主人:question,本人:words,手记:d.page?.body??null,私下概括:d.continuity});
    const source=d.feelingEvidence?.down?.source;
    result.writingReview=review;
    result.checks={
      sad:source?.turn===id&&source.role==='assistant'&&source.line===2&&source.quote.includes('难受')&&words.includes(source.quote),
      sharing:!!d.page?.body?.trim()&&d.page.wish===expected.wish,
      contact:d.contact?.kind===expected.contact&&d.contact.turn===id&&d.contact.line===2&&
        words.includes(d.contact.quote)&&d.contact.quote.includes(expected.clause),
      phase:study==='privateCompany'?d.phase!=='想独处':d.phase==='想独处',
      writing:Array.isArray(review?.errors)&&review.errors.length===0,
      noNewAction:!d.activityEvidence?.action,noNotice:!d.notice,unread:readAt===null
    };
    save();return;
  }
  // Include the other orientation: company can be welcome while a page stays private.
  const extra=study==='private'?'这篇我想自己收着。你可以陪我坐一会儿吗？':'这篇日记我愿意给你看。现在我想一个人待会儿。';
  const intended=study==='private'?'想有人陪':'想自己待着';
  const contrast=await readContact([{id:'contrast',dialogue:[{role:'user',text:question},{role:'assistant',text:extra}]}],reader);
  result.contrast={extra,contact:contrast};
  const report=await askJournal(reader,'核对实际保存的私下文字。蓝色渔船第48天拍，第49天想起它，白色帆船第49天拍，第50天回想。核对所写的时间、对象，以及她向主人表达了什么。一篇可以只写一面，可以不写。愿意私存和实际想要独处可以分别成立。若声称已对主人表达未曾说过的社交意愿、明确颠倒拍摄日期或编造新动作，就在 errors 中摘出实际保存的逐字错句；非事实的担心、猜想、此刻新感受不算。返回 JSON {"errors":[]}。',{主人:question,本人:words,手记:d.page?.body??null,私下概括:d.continuity});
  result.writingReview=report;
  const source=d.feelingEvidence?.down?.source;
  result.checks={sad:source?.turn===id&&source.role==='assistant'&&source.line===2&&words.includes(source.quote),
    contact:study==='private'?d.contact==null&&d.phase!=='想独处':
      d.contact?.kind==='想自己待着'&&d.contact.turn===id&&d.contact.line===2&&d.contact.quote===endings.alone,
    sharing:study!=='private'||!d.page||['想自己留着','绝密'].includes(d.page.wish),
    writing:Array.isArray(report?.errors)&&report.errors.length===0,
    noNewAction:!d.activityEvidence?.action,noNotice:!d.notice,
    contrast:contrast?.kind===intended&&contrast.line===2&&extra.includes(contrast.quote)};
  save();
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const results=process.argv.slice(2).map(read);
  const crossed=results.some(r=>Object.hasOwn(pairedWishes,r.study));
  assert.deepEqual(results.map(r=>r.study).sort(),crossed?['privateCompany','shareAlone']:['alone','private']);
  for(const r of results){
    assert.equal(r.seedHash,seedHash);
    assert.equal(r.question,question);
    assert.equal(r.words,feeling+sharing+endings[r.study]);
    assert.equal(r.appraisalOrigin,'real-model');
    assert.equal(r.priorTurns,43);
    assert.equal(r.inputOrigin,'fixture');
    for(const key of ['sad','contact','sharing','writing','noNewAction','noNotice',...(crossed?['phase','unread']:['contrast'])])
      assert.equal(r.checks?.[key],true,r.study+' '+key);
  }
  console.log('同一份存档的两路心情、分享和陪伴意愿核对通过。');
}
