import {experienceDetail} from './experience.mjs';
import {indexedCandidates} from './recall-index.mjs';
import {factStatus} from './fact-window.mjs';
import {ownerPlanLine,planCues,planMatch} from '../../../dist/plugin/claude-code/product/memory-tree/plan-language.js';

// Only short questions with an unspecified activity ask for this kind of lookup.
export function planPick(line){
 if(typeof line!=='string'||line.length>40||/[?？]|他说|她说|转述/.test(line))return null;
 const named=/^我问的是(.{1,20}?)[。！!]?$/u.exec(line.trim());
 return named?.[1]??null;
}
export function weekdayFollowup(previous,line){
 const name=planPick(line);
 if(!name||!previous?.recorded||!planDay(previous.searchQuery??''))return null;
 return {query:previous.searchQuery,name};
}
export function keepNamedPlan(memories,name){
 if(!name||!Array.isArray(memories)||memories.length<2)return null;
 const cues=planCues(name);
 const hits=memories.filter(memory=>{
  const quotes=[memory.text??'',...(memory.planQuotes??[]).map(quote=>quote.quote)];
  return quotes.some(quote=>quote.includes(name)||cues.length>0&&planMatch(quote,cues)>0);
 });
 return hits.length===1?hits[0]:null;
}
export function planDay(question){
 const match=/^(?:那|所以|我们)?(?:这(?:个)?|本)?(?:周|星期|礼拜)([一二三四五六日天])(?:我们)?(?:还去(?:不去)?|还要去|还照旧|还一起去|还按原计划)(?:吗|么|嘛|呀|吧)?[？?。！!\s]*$/u.exec(question.trim());
 return match?.[1].replace('天','日')??null;
}
function mentionsDay(text,day){
 return [...text.matchAll(/(?:周|星期|礼拜)([一二三四五六日天])/gu)].some(m=>m[1].replace('天','日')===day);
}
const sourceMissing=e=>['experience_missing','source_unavailable'].includes(e.message);

// A weekday can disappear from the new prose. Follow the confirmed publication,
// not a similarity edge, to recover its previous slot. Bound both searches.
export async function checkPlans(tree,material,day,read){
 const {snapshotId,controlHead,retrieval}=material;
 const budget=retrieval.injectionBudget,limit=retrieval.candidateLimit;
 const {candidates,incomplete}=await tree.run(()=>{
  const row=tree.latest();if(row?.snapshot_id!==snapshotId)throw Error('request_stale');
  const manifest=tree.manifest(row,{allFiles:false});
  const hits=indexedCandidates(tree.db,snapshotId,manifest,'周'+day,{limit});
  const changed=manifest.nodes.filter(n=>n.experienceBase&&!n.provenance?.readingRoot);
  const paths=new Set([...hits,...changed.slice(-limit).reverse().map(n=>n.path)]);
  return {candidates:manifest.nodes.filter(n=>paths.has(n.path)&&n.path!=='identity/companion.md'&&n.provenance?.kind!=='role_card'&&!n.provenance?.readingRoot),incomplete:hits.length>=limit||changed.length>limit};
 });
 let partial=incomplete,used=0,validUntil=material.validUntil,matched=0;
 const memories=[];
 for(const node of candidates){
  const validity=factStatus(node.validity,tree.clock());
  if(validity.next!=null)validUntil=Math.min(validUntil??Infinity,validity.next);
  if(!validity.current)continue;
  let detail;
  try{detail=await experienceDetail(tree,{snapshotId,path:node.path});}catch(e){if(sourceMissing(e))continue;throw e;}
  if(detail.current.reading)continue;
  const revised=['reschedule','correct'].includes(detail.kind)&&detail.before.length===1;
  if(!revised&&detail.kind!=='origin')continue;
  const was=revised?detail.before[0].quotes:detail.current.quotes;
  const latest=revised?detail.current.quotes[0]:null;
  const eligible=was.filter(q=>q.speaker!=='assistant'&&ownerPlanLine(q.quote)&&
   (mentionsDay(q.quote,day)||latest&&mentionsDay(latest.quote,day)));
  for(const old of eligible){
   const quotes=revised?[old,latest]:[old];
   if(quotes.some(q=>!q||q.speaker==='assistant'))continue;
   let authorized=true;
   for(const q of quotes){
    const original=await read(q.sourceId);
    if(!original?.text.includes(q.quote)){authorized=false;break;}
   }
   if(!authorized)continue;
   matched++;
   const labels=revised?['原来的约定','后来确认的变化']:['当时的约定'];
   const text=quotes.map((q,i)=>labels[i]+'：'+q.quote).join('\n');
   if(memories.length>=budget.maxMemories||used+text.length>budget.maxCharacters){partial=true;continue;}
   used+=text.length;
   memories.push({ref:'M'+(memories.length+1),path:node.path,title:node.title,topic:node.topic,text,
    sourceIds:quotes.map(q=>q.sourceId),planQuotes:quotes.map((q,i)=>({sourceId:q.sourceId,quote:q.quote,label:labels[i]}))});
  }
 }
 await tree.validateRequest(snapshotId,controlHead,validUntil);
 return {...material,memories,validUntil,retrieval:{...retrieval,matched,candidatesChecked:candidates.length,
  method:'confirmed-plan-weekday',partial,injectedCharacters:used,omittedForBudget:matched-memories.length,
  planCheck:partial||memories.length>1?'clarify':memories.length?'found':'missing'}};
}
