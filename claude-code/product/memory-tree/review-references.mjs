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
  return {...o,categories:o.categories.map(c=>{
   const quoted=basis(c?.basis),sources=new Set(c.basis.map(id=>owners.get(id)));
   // Some models repeat the topic name in the path field. In this one case
   // every selected quotation must independently identify the same document.
   const path=!paths.has(c.path)&&c.path===c.topic&&typeof c.topic==='string'&&sources.size===1
    ? [...sources][0] : resolve(paths,c.path);
   if(sources.size!==1||!sources.has(path))throw Error('knowledge_evidence');
   return {...c,path,basis:quoted};
  }),
   relations:o.relations.map(r=>({...r,from:resolve(paths,r?.from),to:resolve(paths,r?.to),basis:basis(r.basis)}))};
 }
 const aliases=new Map(request.nodes.flatMap((n,i)=>n.sourceIds.map(id=>[id,nodes[i].id])));
 const observedPairs=(request.observedPairs??[]).map(({from,to})=>({from:aliases.get(from),to:aliases.get(to)})).filter(p=>p.from&&p.to);
 return {payload:{nodes,observedPairs,existingTopics:request.existingTopics,suggestedTopics:request.suggestedTopics},expand};
}
