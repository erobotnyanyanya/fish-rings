import {projectMemory,utterance,correctionDay} from './organize-enhancement.mjs';

// The graph and Doctor share the published source IDs. A plan is visible only
// through its own readable snapshot. Never resolve a citation from a chat log
// by matching a similar sentence, or use the preview batch as evidence.
function sourceFor(entry,citation){
 const original=entry.originals?.find(o=>o.eventId===citation.sourceId);
 if(!original||original.corrected||typeof original.text!=='string'||typeof citation.quote!=='string'||!citation.quote||!citation.scope)return;
 let words=original.text;
 if(words!==citation.quote){
  let data;
  try{data=JSON.parse(words);}catch{return;}
  if(data?.format!=='dsh-observed-turn-v1'||data.channel!==citation.scope||
     data.turnKey!==citation.roundKey||!Array.isArray(data.dialogue))return;
  words=data.dialogue.filter(row=>row?.role==='user'&&typeof row.text==='string').map(row=>row.text).join('\n');
  if(words!==citation.quote&&!(citation.role==='question'&&utterance(words)===citation.quote))return;
 }
 const envelope=words.match(/^[^<>\n]*<user_message ([^<>\n]+)>\r?\n[^<>]+\r?\n<\/user_message>$/u)?.[1];
 const mid=envelope?.match(/(?:^| )mid="(-?\d+)"/u)?.[1];
 const nickname=envelope?.match(/(?:^| )nickname="([^"]*)"/u)?.[1];
 return {sourceId:original.eventId,quote:utterance(words),at:citation.at,speaker:nickname||citation.speaker,
  messageId:mid??citation.messageId,role:citation.role};
}

export function publishedPlans(entries,{scope}={}){
 const nodes=[],refs=new Map(),cited=[];
 for(const e of entries){
  const p=e.provenance;
  if(e.status!=='ready'||p?.kind!=='organize_enhancement'||p.classification!=='plan'||
    !Array.isArray(p.cited)||!p.cited.length)continue;
  const channel=p.cited[0]?.scope;
  if(!channel||scope!=null&&channel!==scope||p.cited.some(c=>!c?.sourceId||c.nodePath!==e.path||c.scope!==channel))continue;
  const sources=p.cited.map(c=>sourceFor(e,c));
  if(sources.some(s=>!s)||new Set(sources.map(s=>s.sourceId)).size!==sources.length)continue;
  nodes.push({path:e.path,text:e.body,topic:e.topic,status:p.status});
  refs.set(e.path,{sources,channel,entry:e});
  cited.push(...p.cited);
 }
 const items=new Map(),links=[];
 if(!nodes.length)return {items:[],links};
 const projected=projectMemory({nodes,cited});
 const byId=new Map(projected.items.map(item=>[item.id,item]));
 const add=(path,title,role,at,group)=>{
  if(!items.has(path))items.set(path,{path,graphTitle:title,planRole:role,at,planGroup:group});
 };
 for(const edge of projected.edges){
  const target=refs.get(edge.to),current=byId.get(edge.to);
  if(!target||!current||current.status==='待确认')continue;
  const [first,...moves]=target.sources,last=moves.at(-1);
  if(first.role!=='history'||!last||moves.some(s=>s.role!=='correction'||!correctionDay(s.quote))||
    !current.text.includes(correctionDay(last.quote)))continue;
  const changed=edge.label==='改期',question=refs.get(edge.from);
  let sources=target.sources;
  if(changed){
   add(edge.from,first.quote,'原约定',first.at,edge.to);
  }else{
   if(question?.channel!==target.channel||question.sources.length!==1||question.sources[0].role!=='question'||
     byId.get(edge.from)?.status!=='待确认'||utterance(question.entry.body)!==question.sources[0].quote)continue;
   const ask=question.sources[0];
   sources=[...sources,ask];
   add(edge.from,ask.quote,'待确认',ask.at,edge.to);
  }
  add(edge.to,current.title,'当前计划',last.at,edge.to);
  const reason=changed?'原约定之后，发言人把时间改到'+correctionDay(last.quote)+'。':edge.reason;
  links.push({kind:changed?'plan_change':'plan_question',from:edge.from,to:edge.to,reason,
   proof:{plan:true,label:edge.label,from:edge.from,to:edge.to},
   basis:{title:current.title,reason,sources,paths:changed?[edge.to]:[edge.to,edge.from]}});
 }
 return {items:[...items.values()],links};
}

export async function planProof(tree,viewId,edge){
 const entries=[];
 for(const path of edge.basis.paths)entries.push({path,...await tree.readEntry(viewId,path)});
 const current=publishedPlans(entries).links.find(link=>link.from===edge.from&&link.to===edge.to&&link.kind===edge.kind);
 if(!current)throw Error('source_unavailable');
 return {kind:current.kind,verified:true,label:current.proof.label,scope:entries[0].provenance.cited[0].scope,...current.basis};
}
