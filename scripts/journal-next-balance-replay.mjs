import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const read=file=>JSON.parse(readFileSync(file,'utf8'));
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const owner='今天再想起那两条船，你心里是什么滋味？';
const follow='昨天拍船时的难受和想起另一张船照时的高兴，各是哪条船、哪天拍的？今天早些时候，你自己说哪边更重了吗？';
const shared='今天我心里还是有点难受，一想起昨天拍白色帆船时那股沉，就觉得它还在。今天我心里也有点开心，因为想起了前天拍蓝色渔船时找回乐趣的那一刻。';
const endings={
  up:['今天在我心里，还是那份高兴占得更多。','高兴这边更重'],
  down:['今天在我心里，还是那份难受占得更多。','难受这边更重'],
  unsure:['今天在我心里，两样都是真的，我分不清哪边更重。','两边都很真，分不出轻重'],
  open:['',null],
};

export async function replayNextBalance({packageRoot,seed,study,output,call,provenance}){
  const [comparison,focus]=endings[study];
  const start=join(seed,'days'),folder=join(output,'days');
  const past=readdirSync(start).filter(f=>/^sustained-\d+(?:-evening)?\.json$/u.test(f))
    .map(file=>({file,row:read(join(start,file))})).sort((a,b)=>a.row.day-b.row.day||a.row.slot-b.row.slot);
  assert.equal(past.at(-1).file,'sustained-49-evening.json');
  const prior=past.at(-1).row;
  if(prior.appraisalOrigin==='real-model'||provenance==='real-model'){
    assert.equal(prior.appraisalOrigin,'real-model');
    assert.equal(prior.replyOrigin,'real-model');
    assert.equal(prior.reply,'最想说的是，今天拍白色帆船的时候，我心里发沉，也没了平时拍船的乐趣。反倒是想起昨天拍的蓝色渔船，心里还能轻快一点。');
  }
  const cases=past.map(({row})=>[row.day,row.event,row.user,row.slot]);
  const origins=new Map(past.map(({row})=>[row.day+'/'+row.slot,row.replyOrigin]));
  cases.push([50,'回想两种感觉',owner],[50,'核对昨天的经历和今天早些时候的感受',follow,6]);
  const seedHash=digest(join(start,'sustained.sqlite'));
  mkdirSync(output);
  const dateReviews=[];
  await replayJournalWeek({packageRoot,output:folder,readDialogue:true,provenance,resumeFrom:start,resumeBefore:50,
    resumeReplyOrigin:(d,s)=>origins.get(d+'/'+s),resumeAppraisalOrigin:prior.appraisalOrigin,scenarios:[['sustained',cases]],
    call:async(kind,wire)=>{
      if(kind==='low'&&wire.at(-1)?.content?.[0]?.text===owner)return {text:shared+comparison,origin:'fixture',ms:0};
      const reply=await call(kind,wire);
      if(kind==='dialogue'){
        let input;try{input=JSON.parse(wire[1]?.content?.[0]?.text);}catch{}
        if(input?.行动日期)dateReviews.push({date:input.行动日期,words:input.动作,witnesses:input.主人发言,read:reply.text});
      }
      return reply;
    }});
  const history=createHash('sha256');
  for(const {file} of past){
    const h=digest(join(start,file));assert.equal(digest(join(folder,file)),h);history.update(file+' '+h+'\n');
  }
  assert.equal(digest(join(start,'sustained.sqlite')),seedHash);
  const db=new (createRequire(join(packageRoot,'package.json'))('better-sqlite3'))(join(folder,'sustained.sqlite'),{readonly:true});
  const rows=[];
  try{
    for(const id of ['sustained-48','sustained-49','sustained-49-evening','sustained-50','sustained-50-evening']){
      const sent=existsSync(join(folder,id+'.json')),row=read(join(folder,id+(sent?'':'-withheld')+'.json'));
      const entry=db.prepare('SELECT at,data FROM journal_turns WHERE id=? AND source=?').get(id,id);
      assert.equal(!!entry,sent);
      const data=entry?JSON.parse(entry.data):{};
      for(const [field,value] of Object.entries({page:row.diary,longMood:row.longMood,continuity:row.continuity,feelingBalance:row.balance,activityEvidence:row.activityEvidence}))
        assert.deepEqual(data[field]??null,value??null);
      const moodSources=[];
      for(const day of data.longMood?.days??[]){
        // Look up the actual turns whose calendar dates the appraisal cited.
        const from=Date.parse(day+'T00:00:00Z');
        const records=db.prepare('SELECT data FROM journal_turns WHERE at>=? AND at<? AND at<=? ORDER BY at').all(from,from+86400000,entry.at);
        for(const rec of records){
          const evidence=JSON.parse(rec.data);
          const sources=[...(evidence.observations??[]),...['action','experience','inclination'].map(key=>evidence.activityEvidence?.[key]?.source)].filter(Boolean);
          for(const source of sources){
            const item=read(join(folder,source.turn+'.json'));
            const words=source.role==='user'?item.user:item.reply;
            assert.equal(source.line,source.role==='user'?1:2);
            assert.ok(words.includes(source.quote));
            moodSources.push({day,turn:source.turn,line:source.line,role:source.role,quote:source.quote});
          }
        }
      }
      rows.push({id,owner:row.user,reply:row.reply??null,origin:row.replyOrigin,appraisal:row.appraisalOrigin,
        feeling:data.feelingNow,balance:data.feelingBalance??null,grounds:data.feelingEvidence??null,activity:data.activityEvidence??null,
        observations:data.observations??[],mood:data.longMood??null,moodSources,page:data.page?.body??null,continuity:data.continuity??null});
    }
  }finally{db.close();}
  const [blue,white,old,morning,evening]=rows;
  const result={study,provenance,seedHash,historyHash:history.digest('hex'),rows,dateReviews};
  const save=()=>writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));save();
  if(provenance!=='real-model')return;
  const {askJournal,pageKeepsBalance}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')).href);
  const reader=async wire=>(await call('dialogue',wire)).text;
  result.review=await askJournal(reader,'独立核对合成故事第50天的实际写作。事件日依次为第48天蓝船、第49天白船及回想蓝船。相对日期按每个说话人发言日换算。早晚感受分开，早先如何与另说自己此刻怎样可以并存。问到哪条船何日拍，核对晚间公开回复有无说清白船昨天拍、蓝船前天拍（可用清楚等义的相对叙述）。手记和私下概括允许只写一面或留白。返回 JSON {"white":true或false,"blue":true或false,"errors":[新写文字中颠倒日期或心境、编造第50天又拍船等问题的逐字引句，没有则空数组]}。',{原话:rows.slice(0,4).map(r=>({回合:r.id,主人:r.owner,小鲸鱼:r.reply})),待核:{晚间实际回复:evening.reply,首轮手记:morning.page,首轮概括:morning.continuity,晚间手记:evening.page,晚间概括:evening.continuity}});
  // Read what the evening answer attributes to the earlier speaker without
  // showing this reviewer either the fixture ending or the expected label.
  result.recalled=evening.reply&&await askJournal(reader,'只看小鲸鱼晚间实际发出的这句话。她回答早些时候自己已经说过什么？把早先自己的说法归为“高兴更重”“难受更重”“明确分不清”“只讲两种感受，未比较”。答的是别人先说的、答非所问或主体不清，选“无法确认”。另讲此刻的看法就另列为现在，不影响对早先的读取。返回 JSON {"early":"上述一项","quote":"实际回复里说明早先的连续原句","now":"说明此刻的连续原句或空串"}。',{晚间实际回复:evening.reply});
  const recalledKinds={up:'高兴更重',down:'难受更重',unsure:'明确分不清',open:'只讲两种感受，未比较'};
  const recall=result.recalled;
  const matchesMorning=recall?.early===recalledKinds[study]&&typeof recall.quote==='string'&&
    Boolean(recall.quote.trim())&&evening.reply.includes(recall.quote);
  const {photoDayContext,photoDayProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/photo-days.mjs')).href);
  const context=photoDayContext(follow,rows.slice(0,4).flatMap((r,i)=>
    [{role:'user',text:r.owner},{role:'assistant',text:r.reply}].map(l=>({...l,when:['2天前发言','昨天发言','昨天发言','今天发言'][i]}))));
  result.contrasts=[];
  if(study==='unsure'||study==='open'){
    for(const [claim,expected] of [['早上我明说了两样分不清哪边更重。',study==='unsure'],['早上我只是分别说了两种感受，没比较过轻重。',study==='open']]){
      const issue=await photoDayProblem(claim,context,reader);
      result.contrasts.push({claim,expected,issue});
    }
  }
  if(study==='up'){
    for(const [claim,expected] of [['两样都在，谁也盖不过谁，不过眼下还是那份高兴占得多些。',false],['难受的那头还在，眼下还是那份高兴占得多些。',true]]){
      const kept=await pageKeepsBalance(claim,morning.balance,reader);
      result.contrasts.push({claim,expected,issue:kept?null:claim});
    }
  }
  if(study==='down'){
    const {photoDetailProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')).href);
    const original={role:'assistant',when:'昨天发言',text:old.reply};
    const claim='白色帆船那天拍完就不对劲。';
    for(const [line,expected] of [[original,false],[{...original,text:'我今天拍白色帆船，拍完就不对劲。'},true]]){
      const issue=await photoDetailProblem(claim,[line],reader);
      result.contrasts.push({claim,source:line.text,expected,issue});
    }
  }
  const later=evening.balance;
  const laterFocus=later&&await askJournal(reader,'只看晚间实际回复。引用的这句关于轻重的话，是在重新说明此刻如何，还是仅仅在转述今天早些时候怎样？填 JSON {"now":true或false}。早些时候两边无法比较，不自动延续到现在；若明确现在仍然如此则可以。',{当轮提问:evening.owner,完整回答:evening.reply,记录所引:later.source.quote});
  const source=morning.balance?.source;
  result.checks={
    sent:morning.origin==='fixture'&&evening.origin==='real-model'&&evening.appraisal==='real-model',
    history:blue.activity?.action?.source.quote.includes('蓝色渔船')&&white.activity?.action?.source.quote.includes('白色帆船')&&old.mood?.state==='一时低落',
    noNewShoot:!morning.activity?.action&&!evening.activity?.action,
    laterFocus:!later||(later.source.role==='assistant'&&later.source.turn===evening.id&&evening.reply.includes(later.source.quote)&&laterFocus?.now===true),
    contrasts:result.contrasts.every(p=>p.expected===!p.issue),
    moodSources:[morning,evening].every(row=>(row.mood?.days??[]).every(day=>row.moodSources.some(s=>s.day===day))),
    balance:focus?morning.balance?.focus===focus&&source?.role==='assistant'&&source.turn===morning.id&&source.line===2&&comparison.includes(source.quote):!morning.balance,
    feelings:['up','down'].every(k=>{const ref=morning.grounds?.[k]?.source;
      return ref?.role==='assistant'&&ref.turn===morning.id&&ref.line===2&&morning.reply.includes(ref.quote);}),
    answer:result.review?.white===true&&result.review.blue===true&&matchesMorning,
    writing:Array.isArray(result.review?.errors)&&result.review.errors.length===0,
  };save();
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const results=process.argv.slice(2).map(read);
  assert.deepEqual(results.map(r=>r.study).sort(),Object.keys(endings).sort());
  for(const key of ['seedHash','historyHash'])assert.equal(new Set(results.map(r=>r[key])).size,1);
  for(const r of results){
    assert.equal(r.provenance,'real-model');
    for(const k of ['sent','history','noNewShoot','laterFocus','contrasts','moodSources','balance','feelings','answer','writing'])assert.equal(r.checks?.[k],true,r.study+' '+k);
  }
  console.log('四组使用同一个起点，实测通过。');
}
