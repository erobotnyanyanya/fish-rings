import {createHash} from 'node:crypto';
import {publicURL} from './public-reader.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const words=new Intl.Segmenter('zh-CN',{granularity:'word'});

export function createReadingPlanner(db,{inspect,enqueue,binding}){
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
    const site=publicURL(page.url).origin;
    if(!sites.has(site))continue;
    for(const link of page.links??[]){
     let target;
     try{target=publicURL(link.url);}catch{continue;}
     if(target.origin!==site||typeof link.title!=='string')continue;
     if(used.has(target.href))continue;
     const titleWords=new Set([...words.segment(link.title.toLocaleLowerCase())].filter(w=>w.isWordLike).map(w=>w.segment));
     const matched=terms.filter(t=>titleWords.has(t));
     if(!matched.length)continue;
     const key=hash([channel,start.hash,id,job.title,page.url,target.href,link.title]);
     const candidate={id:key,parentId:id,key:job.key,interest:job.title,title:link.title,url:target.href,
      pageTitle:page.title,pageURL:page.url,matched,positiveFeedback:job.feedback?.useful===true};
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
 return {suggest,accept(input){const next=tail.then(()=>accept(input));tail=next.catch(()=>{});return next;}};
}
