// Candidate selection, never a model call, tool permission or message sender.
// Interest and possible learning progress are distinct from pleasing the user.
export function motives(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('motivation_invalid');
 const defaults={importance:.5,interest:.5,challenge:.5,effort:.3,expectedProgress:null},result={};
 for(const [key,value]of Object.entries(defaults)){const v=input[key]===undefined?value:input[key];if(v===null&&key==='expectedProgress'){result[key]=null;continue;}if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1)throw Error('motivation_invalid');result[key]=v;}
 return result;
}
export function selectIntent(candidates,{at,affect,style='lively',recent=[],outcomes=[]}={}){
 if(!Array.isArray(outcomes))throw Error('motivation_invalid');
 const recorded=new Map();
 for(const item of outcomes){
  if(!item||typeof item.id!=='string'||!['helpful','not_useful','adjust'].includes(item.kind))throw Error('motivation_invalid');
  if(!recorded.has(item.id))recorded.set(item.id,item.kind);
 }
 const ranked=candidates.map(j=>{
  const m=motives(j.motives),prior=recent.filter(p=>p.intent_id===j.id).length,outcome=recorded.get(j.id)??null;
  const challengeFit=4*m.challenge*(1-m.challenge);
  let learning=m.expectedProgress===null ? .25 : m.expectedProgress;
  if(outcome==='helpful')learning=Math.max(learning,.55);
  if(outcome==='not_useful')learning=.05;
  if(outcome==='adjust')learning=Math.min(learning,.35);
  const interest=m.interest*challengeFit*(.5+learning);
  const reasons=[];let score=m.importance*2+interest-m.effort*.8-prior*.6;
  if(j.kind==='promise'&&j.confirmed!==false){score+=3;reasons.push('已经明确约好的事优先');}
  if(m.interest>=.6)reasons.push('对这个方向有持续兴趣');
  if(outcome==='helpful')reasons.push('上次同来源反馈记下这次有帮助。这是一次反馈，不是测出来的学习进度');
  else if(outcome==='not_useful'){score-=.6;reasons.push('上次同来源反馈记下这次没什么用，先不把它当成还能顺利往下推进');}
  else if(outcome==='adjust')reasons.push('上次同来源反馈记下了改法，效果还没再验证');
  else if(m.expectedProgress!==null&&m.expectedProgress>.2)reasons.push('预计有一些学习或推进空间，尚未验证效果');
  if(prior)reasons.push('已经准备过，避免反复围着同一件事打转');
  if(m.challenge<=.1||m.challenge>=.9)reasons.push('可能过于熟悉或暂时太难，降低探索优先级');
  const tension=affect?.axes?.[2]??0;
  if(tension>.35&&['interest','explore'].includes(j.kind)){score-=m.effort*.8;reasons.push('当前较紧绷，先选更轻的事');}
  if(j.dueAt<=at){score+=.25;if(!reasons.length)reasons.push('这件事已到可考虑的时间');}
  if(style==='quiet'&&j.kind!=='promise')score=-10;
  return {id:j.id,score:Math.round(score*100)/100,reasons};
 }).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
 const chosen=ranked[0],threshold=style==='lively' ? .15 : .4;
 return {version:'motivation-v1',decision:chosen&&chosen.score>=threshold?'prepare':'defer',selectedId:chosen&&chosen.score>=threshold?chosen.id:null,reasons:chosen?.reasons??['目前没有可行动的候选'],candidates:ranked.slice(0,5),automaticSend:false};
}
