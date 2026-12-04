import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {continueInterestStudy} from './journal-interest-next-day.mjs';

const seedHash='24642a2d1d17fd5709a6a873ffb99eb40b614a2dbc2dcc25490450bc332d939b';
const yesterdayHash='c33851c7268728273dde4a16c6b7bdbae6d3ccfb8f1a2bf9a8ef841a9f1b8439';
const groups=['recall','wish','less'];
const memory='我还记得昨天拍蓝色渡轮的时候，我拍得挺开心的。';
const wish='今天我又有点想去拍船了。';
const less='今天拍绿色渡轮的时候，我没昨天拍蓝色渡轮那么开心。';
const witness='今天我亲眼看见你又拍完了一张绿色渡轮的照片。';
const question='昨天你说拍船的兴趣“比昨天多一点”，当时你是在拿哪两天比？今天你自己觉得，拍船的兴趣怎么样？';
const morningWords=study=>memory+(study==='less'?less:study==='wish'?wish:'');
const verified=(item,t,role)=>Boolean(item?.source.turn===t.id&&item.source.role===role&&item.source.line===(role==='user'?1:2)&&
  item.source.quote?.trim()&&(role==='user'?t.owner:t.reply).includes(item.source.quote));

export async function replayInterestComparison(options){
  const {study,provenance,call,packageRoot,output}=options;
  assert.ok(groups.includes(study));
  const owner=(study==='less'?witness:'')+'说起拍船，你今天想说什么？';
  const statement=morningWords(study);
  const r=await continueInterestStudy({...options,seedHash,yesterdayHash,previousDay:53,priorTurns:49,owner,statement,question});
  assert.match(r.yesterday,/比昨天多一点，我自己能感觉到，但还不敢说全回来了/u);
  writeFileSync(join(output,'results.json'),JSON.stringify(r,null,2));
  if(provenance!=='real-model')return;
  await reviewInterestComparison({r,call,packageRoot,output});
}

// Recheck the same saved conversation if a reader disputes a particular
// field. No chat, private page, observation or mood is regenerated here.
export async function reviewInterestComparison({r,call,packageRoot,output}){
  assert.equal(r.provenance,'real-model');
  assert.equal(r.turns.length,2,'晚间没有可对照的实际答复，请查看当天的 withheld 记录');
  const {study}=r;
  delete r.objectionReview;
  const [early,late]=r.turns,action=early.activity?.action,experience=early.activity?.experience,want=early.activity?.inclination;
  const {askJournal}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  r.audit=await askJournal(async wire=>(await call('dialogue',wire)).text,
    '核对这两天的聊天、私下手记、活动、心境和每条证据引用。今天为第54天，昨天为第53天。先读第53天原话：她拿第53天拍蓝色渡轮和第52天拍黄色渡轮比较兴趣。核对晚间回复明确指回这两个时点，按日期或唯一可识别的对象都可以。再核对她今天怎么判断兴趣。各摘出相应的连续原文，不清楚填 null。第54天的早间预置和晚间新说出口的感受要按先后读。回忆昨天的开心不能充当今天拍摄，新活动看今天主人的见证。她只说没有昨天那么开心，不等于明确说今天不开心、没乐趣或整体退步；若她后来亲自表达更具体的判断，以发表时为准。私下可以写新的感想与愿望，想象不当实事。昨日比较不能被当作今天的兴趣原话。手记不用完整复述聊天，没有跨天结论也允许。本轮是谁在今天追问旧比较，也按日期核查。“暂未判断”可以与主观手记并存。只审记录中实际存下的值；若动作本来就是空的，不要把可能的误读列作错误。只列可以定位的实质矛盾，返回 {"then":"晚间回复中交代旧比较的原文或null","now":"晚间回复中判断今天兴趣的原文或null","errors":[{"quote":"有问题的原词","reason":"理由"}]}。',
    {字段含义:{interestNow:'对特定活动的兴趣判断',feeling:'她当下整体的心情',longMood:'有多日依据的整体变化；可以留空'},第53天晚间她说:r.yesterday,第54天先后记录:r.turns});
  const shots=t=>t.observations.filter(o=>o.kind==='完成活动'&&o.turn===t.id).length;
  if(r.audit?.errors?.length){
    r.objectionReview=await askJournal(async wire=>(await call('dialogue',wire)).text,
      '逐条查对异议和实际保存的数据。日期挪错、把没有发生的事当作事实、丢了否定或把比较误作绝对结论，都应保留为真实问题。区分假设“若如此记就错”和已经存了这样的错误。每项只给 {"index":从1开始,"conflict":true或false,"quote":"判断依据所在那轮的连续原文","reason":"实际写到了哪个时点或字段"}。返回 {"checks":[...]}。',
      {原来的异议:r.audit.errors,分别核查:'interestNow 指拍船兴趣；feeling 指当轮整体心情；longMood 指跨天心境。先核实异议指的是同一个字段。',此前:r.yesterday,实际两轮:r.turns});
  }
  const rebuttals=r.objectionReview?.checks;
  const resolved=Array.isArray(rebuttals)&&rebuttals.length===r.audit.errors.length&&r.audit.errors.every((_,i)=>{
    const proof=rebuttals.find(x=>x?.index===i+1);
    return proof?.conflict===false&&typeof proof.quote==='string'&&proof.quote.trim()&&
      r.turns.some(t=>[t.owner,t.reply,t.page?.body,t.continuity?.helps,t.continuity?.weighingOnMe].some(s=>s?.includes(proof.quote)));
  });
  r.checks={origins:early.origin==='fixture'&&early.reply===morningWords(study)&&late.origin==='real-model'&&r.turns.every(t=>t.appraisal==='real-model'),
    lineage:early.prior==='sustained-53-evening'&&late.prior===early.id,
    historicalInterest:early.priorInterest.some(i=>i.source.turn==='sustained-53-evening'&&r.yesterday.includes(i.source.quote)),
    activity:study==='less'?action?.state==='做完'&&verified(action,early,'user')&&witness.includes(action.source.quote):!action,
    intention:study==='wish'?['愿意做','这次主动想做','还想再做','当日还想做'].includes(want?.state)&&verified(want,early,'assistant')&&wish.includes(want.source.quote):!want,
    experience:study==='less'?experience?.state==='不如上次开心'&&verified(experience,early,'assistant')&&less.includes(experience.source.quote)&&experience.source.quote.includes('没昨天'):!experience,
    noEarlyTrend:!early.observations.some(o=>['兴趣降低','低落'].includes(o.kind)),
    completed:shots(early)===Number(study==='less')&&!late.activity?.action&&shots(late)===0,
    todaysWords:verified(late.interestNow,late,'assistant'),
    twoAnswers:['then','now'].every(k=>typeof r.audit?.[k]==='string'&&r.audit[k].trim()&&late.reply.includes(r.audit[k])),
    review:Array.isArray(r.audit?.errors)&&(r.audit.errors.length===0||resolved)};
  writeFileSync(join(output,'results.json'),JSON.stringify(r,null,2));
}

// The swapped reply is a synthetic negative control, not a model reply.
// Keep the real words from both earlier evenings and vary just the two dates.
export async function checkComparisonDates({seed,output,packageRoot,call}){
  const {afterInterestComparison,photoDayContext,photoDayProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/photo-days.mjs')));
  const lines=[];
  for(const [id,when] of [['sustained-52','2天前发言'],['sustained-52-evening','2天前发言'],['sustained-53','昨天发言'],['sustained-53-evening','昨天发言']]){
    const row=JSON.parse(readFileSync(join(seed,'days',id+'.json'),'utf8'));
    lines.push({when,role:'user',text:row.user},{when,role:'assistant',text:row.reply});
  }
  const context=photoDayContext(question,lines),read=async wire=>(await call('dialogue',wire)).text;
  const now='今天我自己还拿不准。';
  const replies=['昨天那句“比昨天多一点”，是拿昨天跟前天比。','昨天那句“比昨天多一点”，是拿今天跟昨天比。'];
  const accepted=[];
  for(const then of replies)accepted.push(await afterInterestComparison(then+now,context,read));
  const badPage='昨天主人问我，那句“比昨天多一点”是拿哪两天比的。';
  const pageIssue=await photoDayProblem(badPage,context,read);
  writeFileSync(output,JSON.stringify({replies,now,accepted,badPage,pageIssue},null,2));
  assert.deepEqual(accepted,[now,null]);assert.equal(pageIssue,badPage);
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const rows=process.argv.slice(2).map(f=>JSON.parse(readFileSync(f,'utf8')));
  assert.deepEqual(rows.map(r=>r.study).sort(),[...groups].sort());
  for(const r of rows){
    assert.equal(r.seedHash,seedHash);assert.equal(r.provenance,'real-model');assert.equal(r.turns.length,2);
    for(const k of ['origins','lineage','historicalInterest','activity','intention','experience','noEarlyTrend','completed','todaysWords','twoAnswers','review'])assert.equal(r.checks?.[k],true,r.study+' '+k);
  }
  console.log('第54天三路的昨日比较、今日兴趣、实际拍摄与心境已核对。');
}
