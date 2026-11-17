// Product tuning, not psychological measurements. Original observations remain
// intact; this projection decides what may influence the next response.
export const moodKinds=['joy','concern','friction','curiosity','settled','mixed'];
export const moodLabels={joy:'轻快',concern:'挂念',friction:'有些不快',curiosity:'好奇',settled:'平静',mixed:'说不清，几种感觉并存'};
const deltas={joy:[.5,.3,0],concern:[-.1,.1,.4],friction:[-.4,.2,.6],curiosity:[.2,.5,0],settled:[0,-.1,-.4],mixed:[0,0,.1]};
const confidence={low:0,medium:1,high:2};
export const moodDefaults={moodMode:'evidence',moodConfidence:'medium',moodHalfLifeHours:4};
export function moodPolicy(input,previous=moodDefaults){
 const p={};for(const k of Object.keys(moodDefaults))p[k]=input[k]??previous[k]??moodDefaults[k];
 if(!['off','label','evidence'].includes(p.moodMode)||!Object.hasOwn(confidence,p.moodConfidence)||!Number.isInteger(p.moodHalfLifeHours)||p.moodHalfLifeHours<1||p.moodHalfLifeHours>48)throw Error('agency_invalid');
 return p;
}
export function moodDetails(input){
 const strength=input.strength??2,components=input.components??[input.kind];
 if(!moodKinds.includes(input.kind)||![1,2,3].includes(strength)||!Array.isArray(components)||!components.length||components.length>3||new Set(components).size!==components.length||components.some(k=>!moodKinds.includes(k))||(input.kind!=='mixed'&&(components.length!==1||components[0]!==input.kind))||(components.length>1&&components.includes('mixed')))throw Error('agency_invalid');
 return {strength,components};
}
export function moodEligible(event,policy){return event.origin==='owner'||confidence[event.confidence]>=confidence[policy.moodConfidence];}
export function projectMood(events,policy,at,{observed=false,layered=true}={}){
 const visible=observed||policy.moodMode!=='off',used=[],totals=new Map(),axes=[0,0,0];
 if(visible)for(const e of events){
  if(!observed&&!moodEligible(e,policy))continue;
  const weight=2**(-Math.max(0,at-e.createdAt)/(policy.moodHalfLifeHours*3600000));
  if(weight<.04)continue;
  const components=e.components??[e.kind],amplitude=weight*(e.strength??2)/2/components.length;
  for(const k of components){totals.set(k,(totals.get(k)??0)+amplitude);for(let i=0;i<3;i++)axes[i]+=deltas[k][i]*amplitude;}
  used.push({...e,weight,affectsResponse:policy.moodMode!=='off'&&moodEligible(e,policy)});
 }
 const signals=[...totals.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(([kind,value])=>({kind,label:moodLabels[kind],strength:Math.round(Math.tanh(value)*100)/100}));
 const strong=signals.filter(s=>s.strength>=.45*(signals[0]?.strength??0)&&s.strength>=.1);
 const mood=!visible?null:!used.length?'平静':Math.max(...used.map(e=>e.weight))<.25?'逐渐平静':strong.length>1?strong.slice(0,3).map(s=>s.label).join('、'):moodLabels[signals[0]?.kind??'settled'];
 const evidence=observed||policy.moodMode==='evidence';
 const emotion=layered?projectMood(events,{...policy,moodHalfLifeHours:1},at,{observed,layered:false}):null;
 return {mood,...(emotion?{emotion:emotion.mood,emotionSignals:emotion.signals}:{}),axes:visible?axes.map(v=>Math.round(Math.tanh(v)*100)/100):[],signals,basis:evidence?used.slice(0,5).map(({id,kind,components,note,origin,confidence,createdAt,affectsResponse,appraisal,judgment})=>({id,kind,components,note,origin,confidence,createdAt,affectsResponse,appraisal,judgment})):[],sourceIds:[...new Set(used.flatMap(e=>e.sourceIds))],moodMode:policy.moodMode};
}
