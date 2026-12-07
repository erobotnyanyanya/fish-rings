// Candidate selection, never a model call, tool permission or message sender.
// Interest and possible learning progress are distinct from pleasing the user.
export function motives(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('motivation_invalid');
 const defaults={importance:.5,interest:.5,challenge:.5,effort:.3,expectedProgress:null},result={};
 for(const [key,value]of Object.entries(defaults)){const v=input[key]===undefined?value:input[key];if(v===null&&key==='expectedProgress'){result[key]=null;continue;}if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1)throw Error('motivation_invalid');result[key]=v;}
 return result;
}
const feedbackScore={helpful:1,adjust:.5,not_useful:0};
// Older half against newer half. This follows the learning-progress idea of
// comparing windows, using recorded feedback labels rather than a success rate.
function feedbackProgress(kinds){
 const cut=Math.floor(kinds.length/2);
 const mean=xs=>xs.reduce((sum,kind)=>sum+feedbackScore[kind],0)/xs.length;
 const delta=mean(kinds.slice(cut))-mean(kinds.slice(0,cut));
 if(delta>0)return '最近记下的结果比更早几次更有推进。这是反馈次序的比较，不是测出来的学习进度';
 if(delta<0)return '最近记下的结果没有比更早几次更有推进。这是反馈次序的比较，不是测出来的学习进度';
 return '几次反馈差不多，看不出推进。这是反馈次序的比较，不是测出来的学习进度';
}
export function selectIntent(candidates,{at,affect,style='lively',recent=[],outcomes=[]}={}){
 if(!Array.isArray(outcomes))throw Error('motivation_invalid');
 const recorded=new Map();
 for(const item of outcomes){
  const kinds=Array.isArray(item?.kinds)?item.kinds:item?.kind===undefined?null:[item.kind];
  if(!item||typeof item.id!=='string'||!kinds||!kinds.length||kinds.length>40||kinds.some(kind=>!Object.hasOwn(feedbackScore,kind)))throw Error('motivation_invalid');
  if(!recorded.has(item.id))recorded.set(item.id,kinds);
 }
 const ranked=candidates.map(j=>{
  const m=motives(j.motives),prior=recent.filter(p=>p.intent_id===j.id).length,series=recorded.get(j.id)??null,outcome=series?.at(-1)??null;
  const challengeFit=4*m.challenge*(1-m.challenge);
  let learning=m.expectedProgress===null ? .25 : m.expectedProgress;
  const progress=series&&series.length>1?feedbackProgress(series):null;
  if(!progress&&outcome==='helpful')learning=Math.max(learning,.55);
  if(!progress&&outcome==='not_useful')learning=.05;
  if(!progress&&outcome==='adjust')learning=Math.min(learning,.35);
  const interest=m.interest*challengeFit*(.5+learning);
  const reasons=[];let score=m.importance*2+interest-m.effort*.8-prior*.6;
  if(j.kind==='promise'&&j.confirmed!==false){score+=3;reasons.push('已经明确约好的事优先');}
  if(m.interest>=.6)reasons.push('对这个方向有持续兴趣');
  if(progress){if(progress.startsWith('最近记下的结果比'))score+=.35;else if(progress.startsWith('最近记下的结果没有'))score-=.5;reasons.push(progress);}
  else if(outcome==='helpful')reasons.push('上次同来源反馈记下这次有帮助。这是一次反馈，不是测出来的学习进度');
  else if(outcome==='not_useful'){score-=.6;reasons.push('上次同来源反馈记下这次没什么用，先不把它当成还能顺利往下推进');}
  else if(outcome==='adjust')reasons.push('上次同来源反馈记下了改法，效果还没再验证');
  else if(m.expectedProgress!==null&&m.expectedProgress>.2)reasons.push('预计有一些学习或推进空间，尚未验证效果');
  if(prior)reasons.push('已经准备过，避免反复围着同一件事打转');
  if(m.challenge<=.1||m.challenge>=.9)reasons.push('可能过于熟悉或暂时太难，降低探索优先级');
  const emotion=affect?.emotion,copingLive=!!emotion&&emotion!=='平静'&&emotion!=='逐渐平静';
  const coping=copingLive&&['none','clarify','work_on_it','make_space','savour','explore'].includes(affect?.basis?.[0]?.judgment?.coping)?affect.basis[0].judgment.coping:null;
  if(j.kind!=='promise'){
   if(coping==='make_space'&&['interest','explore'].includes(j.kind)){score-=8;reasons.push('当前倾向是先放一放，不另开探索');}
   else if(coping==='clarify'&&['followup','repair'].includes(j.kind)){score+=1.2;reasons.push('当前先想弄清楚，接着问或补救优先');}
   else if(coping==='clarify'&&['interest','explore'].includes(j.kind)){score-=.8;reasons.push('当前先想弄清楚，先不把新的探索放前面');}
   else if(coping==='work_on_it'&&j.kind==='repair'){score+=1.5;reasons.push('当前倾向是试试补救');}
   else if(coping==='savour'&&['interest','explore'].includes(j.kind)){score-=.4;reasons.push('先留意这次进展，不急着再开一件探索');}
  }
  const tension=affect?.axes?.[2]??0;
  if(tension>.35&&['interest','explore'].includes(j.kind)){score-=m.effort*.8;reasons.push('当前较紧绷，先选更轻的事');}
  if(j.dueAt<=at){score+=.25;if(!reasons.length)reasons.push('这件事已到可考虑的时间');}
  if(style==='quiet'&&j.kind!=='promise')score=-10;
  return {id:j.id,score:Math.round(score*100)/100,reasons};
 }).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
 const chosen=ranked[0],threshold=style==='lively' ? .15 : .4;
 return {version:'motivation-v1',decision:chosen&&chosen.score>=threshold?'prepare':'defer',selectedId:chosen&&chosen.score>=threshold?chosen.id:null,reasons:chosen?.reasons??['目前没有可行动的候选'],candidates:ranked.slice(0,5),automaticSend:false};
}
