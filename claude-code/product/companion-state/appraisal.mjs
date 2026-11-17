// Inspired by appraisal/coping models; these bounded mappings are our product
// hypotheses, not a reproduction of EMA or measurements of human feelings.
const unit=(x,negative=false)=>{if(x===null)return x;if(typeof x!=='number'||!Number.isFinite(x)||x<(negative?-1:0)||x>1)throw Error('appraisal_invalid');return x;};
export function assess(input){
 if(!input||!['conversation','outcome','reflection','initiative','system','silence'].includes(input.trigger)||!['self','user','other','unknown'].includes(input.subject)||typeof input.concern!=='string'||input.concern.length>160)throw Error('appraisal_invalid');
 const appraisal={trigger:input.trigger,subject:input.subject,concern:input.concern.trim(),relevance:unit(input.relevance),congruence:unit(input.congruence,true),certainty:unit(input.certainty),control:unit(input.control),novelty:unit(input.novelty)};
 if(['system','silence'].includes(appraisal.trigger)||appraisal.relevance===0)return {appraisal,effect:null,coping:'none',version:'appraisal-v1'};
 const {relevance,congruence,certainty,control,novelty}=appraisal;
 if(relevance===null||congruence===null||certainty===null)return {appraisal,effect:{kind:'mixed',components:['mixed'],strength:1},coping:'clarify',version:'appraisal-v1'};
 const components=[];let coping='none';
 if(congruence>.15){components.push('joy');coping='savour';}
 else if(congruence<-.15){
  if(control!==null&&control>=.6&&certainty>=.6){components.push('friction');coping='work_on_it';}
  else{components.push('concern');coping=certainty<.6||control===null?'clarify':'make_space';}
 }
 if(novelty!==null&&novelty>=.6){components.push('curiosity');if(coping==='none')coping='explore';}
 if(!components.length)return {appraisal,effect:null,coping:'none',version:'appraisal-v1'};
 const intensity=relevance*Math.max(Math.abs(congruence),novelty??0)*certainty;
 return {appraisal,effect:{kind:components.length>1?'mixed':components[0],components,strength:intensity>.65?3:intensity>.25?2:1},coping,version:'appraisal-v1'};
}

export const copingLabels={none:'暂时不需要做什么',clarify:'先弄清楚，再决定',work_on_it:'考虑一个可以尝试的补救办法',make_space:'先放一放，保留这件事',savour:'留意这次进展',explore:'考虑进一步了解'};
