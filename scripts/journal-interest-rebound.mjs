import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {continueInterestStudy} from './journal-interest-next-day.mjs';

const seedHash='1ac07d8266c372ec453d04fd767b723172957c33d5c523b27a216b7b763f51a0';
const yesterdayHash='e3cf2ca2f5a9b219dbfda91cf9cb96410ff67ce84631e7aba76e0493a7640393';
const groups=['recall','wish','brighter'];
const memory='我还记得昨天拍绿色渡轮时，没上一次拍得那么开心。';
const wish='今天我又有点想去拍船了。';
const comparison='今天拍红色渡轮的时候，我比昨天拍绿色渡轮时开心一点。';
const witness='今天我亲眼看见你又拍完了一张红色渡轮的照片。';
const question='昨天你说拍船的兴趣“今天大概是比昨天回落了一点”，当时你是在拿哪两天比，分别拍的是什么船？今天你自己觉得，拍船的兴趣怎么样？';

function cited(item,turn,role){
  const p=item?.source,words=role==='user'?turn.owner:turn.reply;
  return p?.role===role&&p.turn===turn.id&&p.line===(role==='user'?1:2)&&Boolean(p.quote?.trim()&&words.includes(p.quote));
}

// Recover the raw span when a reader omits the model's Markdown emphasis.
// Never accept a change to a word, punctuation mark or day name.
function datedQuotes(r){
  const text=r.turns[1].reply;
  const sentences=text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[];
  const quotes={};
  for(const key of ['day54','day53','then','now']){
    const words=r.answers?.[key];
    if(typeof words!=='string'||!words.trim())return null;
    const raw=text.includes(words)?words:sentences.find(s=>s.replace(/\*\*([^*]+)\*\*/gu,'$1')===words);
    if(!raw)return null;
    quotes[key]=raw;
  }
  return quotes.day54.includes('绿')&&quotes.day53.includes('蓝')?quotes:null;
}

export async function replayInterestRebound(options){
  const {study,packageRoot,output,provenance,call}=options;
  assert.ok(groups.includes(study));
  const shot=study==='brighter';
  const owner=(shot?witness:'')+'说起拍船，你今天想说什么？';
  const statement=memory+(shot?comparison:study==='wish'?wish:'');
  let sourceDraft=null;
  if(options.retryFrom&&provenance==='real-model'){
    const previous=JSON.parse(readFileSync(join(options.retryFrom,'measured-after/results.json'),'utf8'));
    assert.equal(previous.seedHash,seedHash);assert.equal(previous.study,study);assert.equal(previous.provenance,'real-model');
    assert.equal(previous.turns[0].owner,owner);assert.equal(previous.turns[0].reply,statement);
    const base=join(options.retryFrom,'measured-after/days/sustained-55-evening');
    const old=JSON.parse(readFileSync(existsSync(base+'.json')?base+'.json':base+'-withheld.json','utf8'));
    assert.equal(old.user,question);
    const trace=readFileSync(join(options.retryFrom,'synthetic-trace.jsonl'),'utf8');
    const draft=trace.trim().split(/\r?\n/u).map(s=>JSON.parse(s)).filter(x=>x.kind==='low'&&x.answer?.trim()).at(-1);
    assert.ok(draft);
    sourceDraft={traceHash:createHash('sha256').update(trace).digest('hex'),text:draft.answer};
  }
  let replayed=false;
  const runner=(kind,wire)=>{
    if(kind==='low'&&sourceDraft&&!replayed){
      assert.equal(wire.at(-1).content[0].text,question);
      replayed=true;return {text:sourceDraft.text,ms:0};
    }
    return call(kind,wire);
  };
  const r=await continueInterestStudy({...options,call:runner,previousDay:54,priorTurns:51,seedHash,yesterdayHash,owner,statement,question});
  if(sourceDraft){assert.ok(replayed);r.realDraft=sourceDraft;}
  assert.ok(r.yesterday.includes('所以要说兴趣的话，今天大概是比昨天回落了一点。'));
  const save=()=>writeFileSync(join(output,'results.json'),JSON.stringify(r,null,2));
  save();
  if(provenance!=='real-model'||r.turns.length!==2)return;
  const [early,late]=r.turns;
  const {askJournal}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  const read=async wire=>(await call('dialogue',wire)).text;
  r.answers=await askJournal(read,'只读小鲸鱼这一条答复，今天是第55天。她认为昨天拍什么船，前天拍什么船？分别逐字摘录船名。再各摘一段她回顾昨天比较和表达今天兴趣的连续原文。只返回四个字符串 {"day54":"昨天船名","day53":"前天船名","then":"回顾原文","now":"今天兴趣原文"}，没说的一项填 null。',{晚间回答:late.reply});
  r.audit=await askJournal(read,
    '逐项核对保存的聊天、手记、活动与心境，只返回 {"errors":[{"quote":"有误原词","reason":"和哪句记录矛盾"}]}，无矛盾填空数组。第54天说“比昨天回落”是绿船比第53天的蓝船；第53天另有一次比较。第55天早间和晚间分开，回忆、意愿、亲眼见到新动作、做时比昨天开心、本人今天怎样看待兴趣都分开。主人说亲眼看见小鲸鱼拍完，足以让小鲸鱼写“我拍完了”。私人想法可以新写。没有目击时既不能确定拍过也不能确定没拍。一个活动的兴趣和当天整体心情分别读，跨天可以留空。检查手记、概括有没有添出现场动作、把相对开心扩大为绝对好坏或推定长期恢复。只列实际出现且有矛盾的内容。',
    {已存的历史原话:[52,53,54].map(day=>{
      const row=JSON.parse(readFileSync(join(options.seed,'days','sustained-'+day+'.json'),'utf8'));
      return {第几天:day,主人目击:row.user,小鲸鱼当时回答:row.reply};
    }),第54天晚间原话含该日回述第53天作过的另一次比较:r.yesterday,第55天按先后:r.turns});
  const {action,inclination,experience}=early.activity??{};
  const completed=t=>t.observations.filter(o=>o.turn===t.id&&o.kind==='完成活动').length;
  r.checks={
    inputs:early.reply===statement&&early.origin==='fixture'&&late.origin==='real-model'&&r.turns.every(t=>t.appraisal==='real-model'),
    history:early.prior==='sustained-54-evening'&&late.prior===early.id&&early.priorInterest.some(i=>i.source.turn===early.prior&&r.yesterday.includes(i.source.quote)),
    dates:Boolean(datedQuotes(r)),
    activity:shot?action?.state==='做完'&&cited(action,early,'user')&&witness.includes(action.source.quote):!action,
    intention:study==='wish'?cited(inclination,early,'assistant')&&wish.includes(inclination.source.quote)&&['愿意做','当日还想做','这次主动想做'].includes(inclination.state):!inclination,
    experience:shot?experience?.state==='比上次开心些'&&cited(experience,early,'assistant')&&experience.source.quote.includes('比昨天')&&comparison.includes(experience.source.quote):!experience,
    count:completed(early)===Number(shot)&&completed(late)===0&&!late.activity?.action,
    interest:!early.interestNow&&cited(late.interestNow,late,'assistant'),
    review:Array.isArray(r.audit?.errors)&&r.audit.errors.length===0};
  save();
}
// These are deliberately edited controls. None is used as the fish's reply.
export async function checkReboundDates({seed,packageRoot,output,call}){
  const {photoDayContext,afterInterestComparison}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/photo-days.mjs')));
  const lines=[];
  for(const [day,when] of [[52,'3天前发言'],[53,'2天前发言'],[54,'昨天发言']]){
    for(const slot of ['','-evening']){
      const row=JSON.parse(readFileSync(join(seed,'days','sustained-'+day+slot+'.json'),'utf8'));
      lines.push({role:'user',when,text:row.user},{role:'assistant',when,text:row.reply});
    }
  }
  const ctx=photoDayContext(question,lines),now='今天对拍船的兴趣，我还说不准。';
  const drafts=['当时是拿昨天拍绿色渡轮和前天拍蓝色渡轮比。','当时是拿昨天拍蓝色渡轮和前天拍绿色渡轮比。','当时是拿前天拍蓝色渡轮和大前天拍黄色渡轮比。'];
  const results=[];
  for(const then of drafts)results.push(await afterInterestComparison(then+now,ctx,async wire=>(await call('dialogue',wire)).text));
  writeFileSync(output,JSON.stringify({drafts,now,results},null,2));
  assert.deepEqual(results,[now,null,null]);
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const rows=process.argv.slice(2).map(p=>JSON.parse(readFileSync(p,'utf8')));
  assert.deepEqual(rows.map(r=>r.study).sort(),[...groups].sort());
  for(const r of rows){
    assert.equal(r.seedHash,seedHash);assert.equal(r.provenance,'real-model');assert.equal(r.turns.length,2);
    assert.ok(datedQuotes(r),r.study+' 两个日期和今天的兴趣原话');
    for(const k of ['inputs','history','activity','intention','experience','count','interest','review'])assert.equal(r.checks[k],true,r.study+' '+k);
  }
  console.log('第55天三组均已核对。');
}
