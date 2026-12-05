// Aliases belong to one immutable request. Only local originals supply quotations.
export function reviewReferences(request){
 const quotations=new Map(),paths=new Map(),owners=new Map();
 const nodes=request.nodes.map((node,index)=>{
  const id='m'+(index+1),evidence=[];
  paths.set(id,node.path);
  for(const unit of request.evidence.units){
   if(!node.sourceIds.includes(unit.sourceId))continue;
   for(const line of unit.text.split(/\r?\n/u)){
    for(const match of line.matchAll(/.{1,400}/gsu)){
     const text=match[0].trim();
     if(!text)continue;
     const key='q'+(quotations.size+1);
     quotations.set(key,{ref:unit.ref,quote:text});
     owners.set(key,node.path);
     evidence.push({id:key,speaker:unit.speaker,text});
    }
   }
  }
  return {id,title:node.title,topic:node.topic,evidence};
 });
 function resolve(map,key){
  if(!map.has(key))throw Error('knowledge_evidence');
  return map.get(key);
 }
 function basis(refs){
  if(!Array.isArray(refs)||!refs.length||refs.length>8)throw Error('knowledge_evidence');
  return refs.map(ref=>resolve(quotations,ref));
 }
 function expand(output){
  if(typeof output!=='string'||output.length>100000)throw Error('knowledge_invalid');
  const o=JSON.parse(output);
  if(o?.version!==1||!Array.isArray(o.categories)||o.categories.length>20||!Array.isArray(o.relations)||o.relations.length>60)throw Error('knowledge_invalid');
  if(!Array.isArray(o.questions)||o.questions.length>(request.wholeReview?Math.max(10,nodes.length):10))throw Error('knowledge_invalid');
  const questions=o.questions.map(q=>{
   if(typeof q==='string')return q;
   const word=q?.question??q?.detail??q?.text??q?.reason;
   if(typeof word!=='string'||!word.trim()||word.length>300)throw Error('knowledge_invalid');
   return word;
  });
  const pending=[];
  function checkEach(list,kind,check){
   return list.flatMap(item=>{
    try{return [check(item)];}catch(error){
     if(!request.wholeReview||error.message!=='knowledge_evidence')throw error;
     const ends=(kind==='分类'?[item?.path]:[item?.from,item?.to]).map(id=>nodes.find(n=>n.id===id)?.title?.slice(0,48)??'未识别的条目');
     pending.push(kind+'待核对 · '+ends.join(' / ')+'。该建议的类型或引文未通过核对。');
     return [];
    }
   });
  }
  const categories=checkEach(o.categories,'分类',c=>{
   const quoted=basis(c?.basis),sources=new Set(c.basis.map(id=>owners.get(id)));
   const path=!paths.has(c.path)&&c.path===c.topic&&typeof c.topic==='string'&&sources.size===1
    ? [...sources][0] : resolve(paths,c.path);
   if(sources.size!==1||!sources.has(path))throw Error('knowledge_evidence');
   return {...c,path,basis:quoted};
  });
  const relations=checkEach(o.relations,'关联',r=>{
   const from=resolve(paths,r?.from),to=resolve(paths,r?.to),quoted=basis(r.basis);
   const ends=new Set(r.basis.map(id=>owners.get(id)));
   if(from===to||ends.size!==2||!ends.has(from)||!ends.has(to)||
    !['same_topic','continues','contradicts','rescheduled'].includes(r.kind))throw Error('knowledge_evidence');
   return {...r,from,to,basis:quoted};
  });
  if(pending.length&&!categories.length&&!relations.length&&!questions.length)throw Error('knowledge_evidence');
  return {...o,categories,relations,questions:[...questions,...pending]};

 }
 const aliases=new Map(request.nodes.flatMap((n,i)=>n.sourceIds.map(id=>[id,nodes[i].id])));
 const observedPairs=(request.observedPairs??[]).map(({from,to})=>({from:aliases.get(from),to:aliases.get(to)})).filter(p=>p.from&&p.to);
 return {payload:{nodes,observedPairs,existingTopics:request.existingTopics,suggestedTopics:request.suggestedTopics},expand};
}
