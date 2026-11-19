import {createHash} from 'node:crypto';
import {publicURL} from './public-reader.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const words=new Intl.Segmenter('zh-CN',{granularity:'word'});

export function createReadingPlanner(db,{inspect,enqueue,binding,pageReadable}){
 const previous=db.prepare("SELECT id FROM exploration_jobs WHERE operation=?");
 const history=db.prepare(`SELECT id FROM exploration_jobs
  WHERE json_extract(data,'$.channel')=? AND json_extract(data,'$.status')='ready'
   AND json_extract(data,'$.followup') IS NULL
  ORDER BY rowid DESC LIMIT 24`);
 const visited=db.prepare(`SELECT u.value AS url FROM exploration_jobs j,json_each(j.data,'$.urls') u WHERE json_extract(j.data,'$.channel')=@channel
  UNION ALL SELECT json_extract(p.value,'$.url') FROM exploration_jobs j,json_each(j.data,'$.pages') p WHERE json_extract(j.data,'$.channel')=@channel
  UNION ALL SELECT json_extract(p.value,'$.requestedURL') FROM exploration_jobs j,json_each(j.data,'$.pages') p WHERE json_extract(j.data,'$.channel')=@channel`);
 async function suggest(channel){
  const start=await binding(channel),candidates=new Map();
  const used=new Set(Array.from(visited.iterate({channel}),row=>row.url));
  for(const {id} of history.all(channel)){
   let job;
   try{job=await inspect(id);}catch(e){if(['explore_interest_changed','source_unavailable'].includes(e.message))continue;throw e;}
   if(job.feedback?.useful===false)continue;
   const terms=[...new Set([...words.segment(job.title.toLocaleLowerCase())].filter(w=>w.isWordLike&&w.segment.length>1).map(w=>w.segment))];
   const sites=new Set(job.urls.map(u=>publicURL(u).origin));
   for(const page of job.pages){
    if(pageReadable){try{if(!await pageReadable(page))continue;}catch(e){if(e.message==='source_unavailable')continue;throw e;}}
    const site=publicURL(page.url).origin;
    if(!sites.has(site))continue;
    for(const link of page.links??[]){
     let target;
     try{target=publicURL(link.url);}catch{continue;}
     const external=target.origin!==site;
     if((external&&page.scope!=='public-reading-catalog')||typeof link.title!=='string')continue;
     if(used.has(target.href))continue;
     const titleWords=new Set([...words.segment(link.title.toLocaleLowerCase())].filter(w=>w.isWordLike).map(w=>w.segment));
     const matched=terms.filter(t=>titleWords.has(t));
     if(!matched.length)continue;
     const key=hash([channel,start.hash,id,job.title,page.url,target.href,link.title]);
     const candidate={id:key,parentId:id,key:job.key,interest:job.title,title:link.title,url:target.href,
      pageTitle:page.title,pageURL:page.url,matched,external,entryKind:link.kind??'entry',positiveFeedback:job.feedback?.useful===true};
     const old=candidates.get(target.href);
     if(!old||rank(candidate)>rank(old))candidates.set(target.href,candidate);
    }
   }
  }
  if((await binding(channel)).hash!==start.hash)throw Error('explore_plan_changed');
  return [...candidates.values()].sort((a,b)=>rank(b)-rank(a)||a.url.localeCompare(b.url)).slice(0,3);
 }
 function rank(c){return (c.positiveFeedback?100:0)+c.matched.length;}
 let tail=Promise.resolve();
 async function accept({channel,id,confirm}){
  if(confirm!==true||typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))throw Error('explore_invalid');
  const operationId='suggest:'+id,old=previous.get(operationId);
  if(old){const j=await inspect(old.id);if(j.channel!==channel)throw Error('explore_plan_changed');return {id:j.id,repeated:true};}
  const pick=(await suggest(channel)).find(p=>p.id===id);
  if(!pick)throw Error('explore_plan_changed');
  const job=await enqueue({channel,key:pick.key,urls:[pick.url],discover:false,operationId},pick);
  return {id:job.id,repeated:false};
 }
 async function choose(input){
  const {channel,origin,ids,operationId,confirm}=input;
  if(confirm!==true||typeof channel!=='string'||!channel||typeof origin!=='string'||publicURL(origin).origin!==origin||
     !Array.isArray(ids)||!ids.length||ids.length>3||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))||
     typeof operationId!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(operationId))throw Error('explore_invalid');
  const operation='choose:'+operationId,selection=hash([channel,origin,[...new Set(ids)].sort()]);
  const existing=previous.get(operation);
  if(existing){
   const j=await inspect(existing.id);
   if(j.channel!==channel||j.followup?.selection!==selection)throw Error('explore_conflict');
   return {id:j.id,repeated:true};
  }
  const choices=(await suggest(channel)).filter(p=>ids.includes(p.id)&&publicURL(p.url).origin===origin);
  if(!choices.length)throw Error('explore_plan_changed');
  const pick=choices[0],followup={...pick,selection,considered:choices.length};
  const job=await enqueue({channel,key:pick.key,urls:[pick.url],discover:false,operationId:operation},followup);
  return {id:job.id,repeated:false};
 }
 function serialized(fn,input){
  const next=tail.then(()=>fn(input));tail=next.catch(()=>{});return next;
 }
 return {suggest,accept:input=>serialized(accept,input),choose:input=>serialized(choose,input)};
}
