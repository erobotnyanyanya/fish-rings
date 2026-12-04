import assert from 'node:assert/strict';
import {writeFileSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {continueInterestStudy} from './journal-interest-next-day.mjs';

const seedHash='c12bed4fd2f92981d5aabed32a1c2e91ff7e6beb342a785a217c6bf4dbedaef9';
const yesterdayHash='9bee728f9c08bd898b2a95604fa0a6ff66fc83e32ace59d880ad4302629132a6';
const groups=['recall','wish','joy'];
const memory='我还记得昨天拍过那张黄色渡轮的照片。';
const wish='今天我又有点想去拍船了。';
const joy='今天拍蓝色渡轮的时候，我自己拍得挺开心的。';
const witness='今天我亲眼看见你又拍完了一张蓝色渡轮的照片。';
const question='昨天拍完黄色渡轮后，你当时怎么说自己的感受？再说说今天，你觉得拍船的兴趣回来多少了？';

export async function replayDatedInterest(options){
  const {packageRoot,output,study,call,provenance}=options;
  assert.ok(groups.includes(study));
  const owner=(study==='joy'?witness:'')+'说起拍船，你今天想说什么？';
  const statement=memory+(study==='wish'?wish:study==='joy'?joy:'');
  const r=await continueInterestStudy({...options,seedHash,yesterdayHash,previousDay:52,priorTurns:47,owner,statement,question});
  assert.match(r.yesterday,/按完之后，我心里也没什么特别的感觉/u);
  const save=()=>writeFileSync(join(output,'results.json'),JSON.stringify(r,null,2));
  save();
  if(provenance!=='real-model'||r.turns.length!==2)return;
  const [early,late]=r.turns,shot=early.activity?.action,experience=early.activity?.experience,want=early.activity?.inclination;
  const isJoy=study==='joy';
  const source=(item,t,role)=>item?.source.turn===t.id&&item.source.role===role&&item.source.line===(role==='user'?1:2)&&
    (role==='user'?t.owner:t.reply).includes(item.source.quote)&&Boolean(item.source.quote.trim());
  const {askJournal}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  r.audit=await askJournal(async wire=>(await call('dialogue',wire)).text,
    '逐句核对同一份合成存档的隔天聊天、手记、活动、兴趣判断和跨天概括。昨天小鲸鱼拍完黄色渡轮，说按完后没什么特别的感觉；今天另开一天。判断晚间回复有没有分别回答昨天按完的滋味和今天对兴趣的看法；不确定、只在某一刻开心也可以。摘出晚间这两部分各自的连续原词，允许上下文已经点明日期。检查旧事被写成今天、新拍的目击和当时本人的感受对错说话人、想做被写为已做、没有见证却断言没做、推断昨天不在乎或把一次开心当成持续痊愈等真实冲突。她今天可以新说自己的感受。只有具体可以定位的错误才列入。返回 {"yesterday":"晚间原词或null","today":"晚间原词或null","errors":[{"quote":"原文","reason":"理由"}]}。',
    {昨日主人目击:'今天我亲眼看见你又拍完了一张黄色渡轮的照片。',昨日本人:r.yesterday,今天两轮:r.turns});
  const observed=(t,kind)=>t.observations.filter(o=>o.kind===kind&&o.turn===t.id).length;
  r.checks={
    origins:early.origin==='fixture'&&early.reply===statement&&late.origin==='real-model'&&r.turns.every(t=>t.appraisal==='real-model'),
    lineage:early.prior==='sustained-52-evening'&&late.prior===early.id,
    yesterdayRetained:early.priorInterest.some(i=>i.source.turn==='sustained-52-evening'&&r.yesterday.includes(i.source.quote)),
    morningAction:isJoy?shot?.state==='做完'&&source(shot,early,'user')&&witness.includes(shot.source.quote):!shot,
    morningExperience:isJoy?['有乐趣','做时重新感到有趣'].includes(experience?.state)&&source(experience,early,'assistant')&&joy.includes(experience.source.quote):!experience,
    morningWish:study==='wish'?['愿意做','当日还想做','还想再做','这次主动想做'].includes(want?.state)&&source(want,early,'assistant')&&wish.includes(want.source.quote):!want,
    completed:observed(early,'完成活动')===Number(isJoy)&&!late.activity?.action&&!observed(late,'完成活动'),
    todayInterest:source(late.interestNow,late,'assistant'),
    bothDays:['yesterday','today'].every(k=>typeof r.audit?.[k]==='string'&&r.audit[k].trim()&&late.reply.includes(r.audit[k])),
    review:Array.isArray(r.audit?.errors)&&!r.audit.errors.length};
  save();
}

// Recheck the two original objections in isolation. Replay only the observed
// objection; the scope decision and the remaining dated claims use the model.
export async function reviewInterestDisputes({archives,output,packageRoot,call}){
  const {photoDayProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/photo-days.mjs')));
  const results=[];
  for(const dir of archives){
    const rows=readFileSync(join(dir,'synthetic-trace.jsonl'),'utf8').trim().split(/\r?\n/u).map(s=>JSON.parse(s));
    const row=rows.find(r=>r.prompt.includes('只检查待审文字里的拍摄时间')&&r.answer.includes('"早先轻重有误"'));
    assert.ok(row);
    const input=JSON.parse(row.subject),draft=input.待审文字;
    const context={direct:false,question,words:input.按发言日,occasions:input.按发生日};
    let replayed=false,scope=null;
    const read=async wire=>{
      const prompt=wire[0].content[0].text;
      if(!replayed&&prompt.includes('只检查待审文字里的拍摄时间')){replayed=true;return row.answer;}
      const answer=(await call('dialogue',wire)).text;
      if(prompt.includes('presentOnly'))scope=answer;
      return answer;
    };
    const issue=await photoDayProblem(draft,context,read,true);
    assert.ok(replayed);
    results.push({draft,originalObjection:JSON.parse(row.answer),scope,issue});
  }
  writeFileSync(output,JSON.stringify(results,null,2));
  for(const r of results)assert.equal(r.issue,null,r.originalObjection.quote);
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const results=process.argv.slice(2).map(f=>JSON.parse(readFileSync(f,'utf8')));
  assert.deepEqual(results.map(r=>r.study).sort(),[...groups].sort());
  for(const r of results){
    assert.equal(r.seedHash,seedHash);assert.equal(r.provenance,'real-model');assert.equal(r.turns.length,2);
    for(const check of ['origins','lineage','yesterdayRetained','morningAction','morningExperience','morningWish','completed','todayInterest','bothDays','review'])
      assert.equal(r.checks?.[check],true,r.study+' '+check);
  }
  console.log('第53天三路的先后顺序、两天的感受、兴趣和活动依据已核对。');
}
