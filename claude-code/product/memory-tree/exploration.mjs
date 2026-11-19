import {randomUUID,createHash} from 'node:crypto';
import {videoCatalog} from '../../../dist/plugin/claude-code/product/memory-tree/video-catalog.js';
import {readingRelevant,webCitation} from '../../../dist/plugin/claude-code/product/memory-tree/web-observation.js';
import {createReadingPlanner} from './exploration-plan.mjs';
import {readPublicPage,publicURL} from './public-reader.mjs';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function createExploration(tree,db,{agency,reader=readPublicPage,idle=()=>true}={}){
 db.exec('CREATE TABLE IF NOT EXISTS exploration_jobs(id TEXT PRIMARY KEY,operation TEXT UNIQUE NOT NULL,data TEXT NOT NULL)');
 db.exec("UPDATE exploration_jobs SET data=json_set(data,'$.status','interrupted') WHERE json_extract(data,'$.status')='running'");
 const save=j=>db.prepare('INSERT INTO exploration_jobs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(j.id,j.operationId,JSON.stringify(j));
 const get=id=>{const r=db.prepare('SELECT data FROM exploration_jobs WHERE id=?').get(id);if(!r)throw Error('explore_missing');return JSON.parse(r.data);};
 let running=null,controller,closed=false;
 async function guard(j){
  if(j.followup){
   const parent=get(j.followup.parentId);
   if(parent.followup||parent.channel!==j.channel||parent.key!==j.key||parent.status!=='ready'||parent.feedback?.useful===false)throw Error('explore_plan_changed');
   await guard(parent);
  }
  const r=await agency.interestInspect({channel:j.channel,key:j.key}),binding=await agency.binding(j.channel);if(!r.item||r.item.contentUnavailable||r.item.choice.status!=='adopted'||hash(binding)!==j.binding)throw Error('explore_interest_changed');for(const id of j.sourceIds)if((await tree.original(id)).corrected)throw Error('source_unavailable');}
 async function enqueue({channel,key,urls,operationId,discover=false},followup,recording){
  if(!Array.isArray(urls)||urls.length<1||urls.length>5||typeof discover!=='boolean'||typeof operationId!=='string'||operationId.length>100)throw Error('explore_invalid');const checked=urls.map(u=>publicURL(u).href),signature=hash({channel,key,urls:checked,discover,followup:followup?.id,...(recording?{recording}:{})});
  if(operationId.startsWith('suggest:')&&!followup)throw Error('explore_invalid');
  const old=db.prepare('SELECT data FROM exploration_jobs WHERE operation=?').get(operationId);if(old){const j=JSON.parse(old.data);if(j.signature!==signature)throw Error('explore_conflict');return j;}
  const interest=await agency.interestInspect({channel,key});if(!interest.item||interest.item.choice.status!=='adopted'||interest.item.contentUnavailable)throw Error('explore_interest_changed');
  const j={id:randomUUID(),operationId,signature,channel,key,title:interest.item.title,sourceIds:interest.item.sourceIds,followup,...(recording?{recording}:{}),urls:checked,discover,binding:hash(await agency.binding(channel)),status:'queued',attempts:0,pages:[],createdAt:Date.now()};await guard(j);
  if(recording){j.status='ready';j.pages=[{...recordedPage(recording),requestedURL:checked[0]}];}
  save(j);return j;
 }
 async function catalog({channel,key,platform,response}){
  const interest=await agency.interestInspect({channel,key}),item=interest.item;
  if(!item||item.contentUnavailable||item.choice.status!=='adopted')throw Error('explore_interest_changed');
  for(const id of item.sourceIds)if((await tree.original(id)).corrected)throw Error('source_unavailable');
  return videoCatalog(platform,response,item.title);
 }
 async function selectVideo(request){
  const result=await catalog(request),entry=result.items.find(v=>v.id===request.videoId);
  if(!entry||request.confirm!==true)throw Error('catalog_invalid');
  return enqueue({channel:request.channel,key:request.key,operationId:request.operationId,urls:[entry.url]},undefined,{...entry,platform:result.platform,synthetic:result.synthetic});
 }
 function recordedPage(entry){
  const label=entry.synthetic?'合成演练目录':'导入的视频目录';
  return {url:entry.url,title:entry.title,text:label+' · '+entry.author+'\n'+entry.description,scope:'recorded-video-catalog',medium:'video-catalog',retrievedAt:new Date().toISOString(),truncated:false,matched:entry.matched,synthetic:entry.synthetic,links:[]};
 }
 async function execute(j){j.status='running';j.attempts++;save(j);controller=new AbortController();try{
  await guard(j);for(const url of j.urls){if(j.pages.some(p=>p.requestedURL===url))continue;const page=j.recording ? recordedPage(j.recording) : await reader(url,{signal:controller.signal,...(j.followup?{allowedOrigins:[publicURL(url).origin]}:{})});await guard(j);j.pages.push({...page,requestedURL:url});save(j);}
  if(j.discover){
   if(!j.discovered){const words=[...new Intl.Segmenter('zh-CN',{granularity:'word'}).segment(j.title)].filter(s=>s.isWordLike&&s.segment.length>1).map(s=>s.segment.toLowerCase()),links=j.pages.flatMap(p=>p.links??[]),ranked=links.map(l=>({...l,score:words.filter(w=>(l.title+' '+l.url).toLowerCase().includes(w)).length})).filter(l=>l.score>0&&!j.pages.some(p=>p.url===l.url)&&j.urls.some(u=>new URL(u).hostname===new URL(l.url).hostname)).sort((a,b)=>b.score-a.score||a.url.localeCompare(b.url));j.discovered=[...new Map(ranked.map(l=>[l.url,l])).values()].slice(0,2);save(j);}
   for(const link of j.discovered){if(j.pages.some(p=>p.requestedURL===link.url))continue;const page=await reader(link.url,{signal:controller.signal});await guard(j);j.pages.push({...page,requestedURL:link.url,discoveredBecause:link.title});save(j);}
  }
  j.status='ready';j.error=null;save(j);
 }catch(e){j.status='failed';j.error=e.message;save(j);}finally{controller=null;}}
 async function tick(){if(closed||running||!idle())return;const r=db.prepare("SELECT data FROM exploration_jobs WHERE json_extract(data,'$.status')='queued' ORDER BY rowid LIMIT 1").get();if(!r)return;running=execute(JSON.parse(r.data));try{await running;}finally{running=null;}}
 const planner=createReadingPlanner(db,{inspect:async id=>{const j=get(id);await guard(j);return j;},enqueue,binding:c=>agency.binding(c)});
 return {enqueue,catalog,selectVideo,tick,suggest:planner.suggest,acceptSuggestion:planner.accept,busy:()=>!!running,
  async context(channel,query=''){
   const items=[];
   const rows=db.prepare("SELECT data FROM exploration_jobs WHERE json_extract(data,'$.channel')=? AND json_extract(data,'$.status')='ready' ORDER BY rowid DESC LIMIT 8").all(channel);
   for(const row of rows){
    const j=JSON.parse(row.data);if(j.feedback?.useful===false)continue;
    try{await guard(j);}catch{continue;}
    const summary={interest:j.title,readPages:j.pages.length,status:'已阅读，内容尚未核实',feedback:j.feedback?.useful===true?'主人觉得有收获':'尚待反馈'};
    for(const p of j.pages){
     if(!p.sourceId||!readingRelevant(query,j.title,p.title??''))continue;
     try{
      const citation=webCitation(p.sourceId,await tree.original(p.sourceId),p.url);
      if(citation){items.push({...summary,jobId:j.id,citation});break;}
     }catch{continue;}
    }
    if(items.at(-1)?.jobId!==j.id)items.push(summary);
   }
   return items.sort((a,b)=>Number(!!b.citation)-Number(!!a.citation)).slice(0,2);
  },
  async validateContext(channel,items=[]){
   for(const item of items){
    if(!item.citation)continue;
    const j=get(item.jobId),p=j.pages.find(p=>p.sourceId===item.citation.sourceId);
    if(!p||j.channel!==channel||j.status!=='ready'||j.feedback?.useful===false)throw Error('source_unavailable');
    await guard(j);
    const visible=webCitation(p.sourceId,await tree.original(p.sourceId),p.url);
    if(!visible||hash(visible)!==hash(item.citation))throw Error('source_unavailable');
   }
  },
  state(){return {jobs:db.prepare('SELECT data FROM exploration_jobs ORDER BY rowid DESC LIMIT 50').all().map(r=>{const j=JSON.parse(r.data);return {id:j.id,title:j.title,status:j.status,attempts:j.attempts,error:j.error,pages:j.pages.length};}),scope:'公开网页文字和带时间的 WebVTT 字幕；可指定字幕链接'};},
  async inspect(id){const j=get(id);await guard(j);return j;},
  async retry(id){const j=get(id);if(!['failed','interrupted'].includes(j.status)||j.attempts>=3)throw Error('explore_retry');await guard(j);j.status='queued';save(j);return j;},
  async keep({id,index,confirm}){if(confirm!==true)throw Error('knowledge_confirmation');const j=get(id);await guard(j);if(j.status!=='ready'||!Number.isInteger(index)||!j.pages[index])throw Error('explore_invalid');const p=j.pages[index];if(p.synthetic)throw Error('catalog_synthetic');if(!p.sourceId){const o=await tree.appendOriginal(JSON.stringify({format:'public-web-observation-v1',url:p.url,title:p.title,text:p.text,truncated:p.truncated,retrievedAt:p.retrievedAt,...(p.scope==='public-timed-captions'?{medium:'captions'}:p.medium?{medium:p.medium}:{}),claim:p.medium==='video-catalog'?'导入目录的标题与简介；未访问视频或核实内容':'网页当时这样写；未证实内容真实'}),'explore:'+id+':'+index,true);p.sourceId=o.eventId;save(j);}return {sourceId:p.sourceId,published:false};},
  async feedback({id,useful,note=''}){const j=get(id);await guard(j);if(j.status!=='ready'||typeof useful!=='boolean'||typeof note!=='string'||note.length>500)throw Error('explore_invalid');j.feedback={useful,note,at:Date.now()};save(j);return j.feedback;},
  cancel(id){const j=get(id);if(j.status==='running')throw Error('learning_busy');j.status='cancelled';save(j);return {id,status:j.status};},
  async close(){closed=true;controller?.abort();await running;}
 };
}
