import {randomUUID,createHash} from 'node:crypto';
import {videoCatalog} from '../../../dist/plugin/claude-code/product/memory-tree/video-catalog.js';
import {youtubeLists,playlistId,orderVideos} from '../../../dist/plugin/claude-code/product/memory-tree/youtube-list.js';
import {focusFrame,pageStory,videoStory} from '../../../dist/plugin/claude-code/product/memory-tree/exploration-share.js';
import {readingRelevant,webCitation} from '../../../dist/plugin/claude-code/product/memory-tree/web-observation.js';
import {createReadingPlanner} from './exploration-plan.mjs';
import {recorderFilmId} from './recorder-film.mjs';
import {streetRecorderSearch,streetRecorderWatch,streetFilmId,searchPublicVideos,watchPublicVideo,recorderSearch,recorderWatch} from './video-visit.mjs';
import {readPublicPage,publicURL} from './public-reader.mjs';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function createExploration(tree,db,{agency,scheduler,reader=readPublicPage,videoSearch=searchPublicVideos,videoWatch=watchPublicVideo,lists=youtubeLists(),idle=()=>true}={}){
 db.exec('CREATE TABLE IF NOT EXISTS exploration_jobs(id TEXT PRIMARY KEY,operation TEXT UNIQUE NOT NULL,data TEXT NOT NULL)');
 db.exec("CREATE INDEX IF NOT EXISTS exploration_ready_channel ON exploration_jobs(json_extract(data,'$.channel')) WHERE json_extract(data,'$.status')='ready'");
 db.exec("UPDATE exploration_jobs SET data=json_set(data,'$.status','interrupted') WHERE json_extract(data,'$.status')='running'");
 const save=j=>db.prepare('INSERT INTO exploration_jobs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(j.id,j.operationId,JSON.stringify(j));
 const get=id=>{const r=db.prepare('SELECT data FROM exploration_jobs WHERE id=?').get(id);if(!r)throw Error('explore_missing');return JSON.parse(r.data);};
 let running=null,controller,closed=false;
 async function guard(j){
  if(j.followup){
   const parent=get(j.followup.parentId);
   if(parent.followup||parent.channel!==j.channel||parent.key!==j.key||parent.status!=='ready'||parent.feedback?.useful===false)throw Error('explore_plan_changed');
   await guard(parent);
   const page=parent.pages.find(p=>p.url===j.followup.pageURL);
   if(!page||(page.sourceId&&(await tree.original(page.sourceId)).corrected))throw Error('source_unavailable');
  }
  const r=await agency.interestInspect({channel:j.channel,key:j.key}),binding=await agency.binding(j.channel);if(!r.item||r.item.contentUnavailable||r.item.choice.status!=='adopted'||hash(binding)!==j.binding)throw Error('explore_interest_changed');for(const id of j.sourceIds)if((await tree.original(id)).corrected)throw Error('source_unavailable');}
 async function enqueue({channel,key,urls,operationId,discover=false},followup,recording){
  if(!Array.isArray(urls)||urls.length<1||urls.length>5||typeof discover!=='boolean'||typeof operationId!=='string'||operationId.length>100)throw Error('explore_invalid');const checked=urls.map(u=>publicURL(u).href),signature=hash({channel,key,urls:checked,discover,followup:followup?.id,...(recording?{recording}:{})});
  if((operationId.startsWith('suggest:')||operationId.startsWith('choose:'))&&!followup)throw Error('explore_invalid');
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
 async function playlistOwner(channel){
  const binding=await agency.binding(channel);
  if(binding?.audience?.kind!=='private'||!binding.identityKey)throw Error('playlist_private');
  return hash(binding);
 }
 async function playlistAccount({channel,action,list}){
  const owner=await playlistOwner(channel);
  if(action==='disconnect'){lists.disconnect(owner);return {connected:false};}
  const id=playlistId(list);
  if(action==='connect')return lists.connect(owner,id);
  if(action==='status')return lists.state(owner,id);
  throw Error('playlist_invalid');
 }
 const modes=['recorder','subjects','public','playlist','playlist-demo'],platforms=['bilibili','youtube','both'];
 async function queueVisit({channel,key,platform='both',mode='recorder',operationId,list}){
  if(!modes.includes(mode)||!platforms.includes(platform)||typeof channel!=='string'||!channel||typeof operationId!=='string'||!operationId||operationId.length>90)throw Error('catalog_invalid');
  if(mode==='playlist-demo')platform='youtube';
  if(mode==='playlist'){list=playlistId(list);platform='youtube';}
  const operation='visit:'+operationId,signature=hash({channel,key:key||null,platform,mode,...(mode==='playlist'?{list}:{})});
  const existing=db.prepare('SELECT data FROM exploration_jobs WHERE operation=?').get(operation);
  if(existing){const j=JSON.parse(existing.data);if(j.signature!==signature)throw Error('explore_conflict');await guard(j);return {id:j.id,status:j.status};}
  if(mode==='playlist'&&!lists.state(await playlistOwner(channel),list).connected)throw Error('playlist_auth');
  if(!key){
   let before=null,adopted=[];
   do{const page=await agency.interestPage({channel,before,limit:50});adopted.push(...page.items.filter(i=>!i.contentUnavailable&&i.choice.status==='adopted'&&i.stage!=='resting'));before=page.next;}while(before);
   const latest=db.prepare("SELECT json_extract(data,'$.key') AS k,MAX(rowid) AS seq FROM exploration_jobs WHERE json_extract(data,'$.channel')=? AND json_extract(data,'$.visit.mode')=? GROUP BY k").all(channel,mode);
   const recent=new Map(latest.map(r=>[r.k,r.seq]));adopted.sort((a,b)=>(recent.get(a.key)??0)-(recent.get(b.key)??0)||(b.observedDays??0)-(a.observedDays??0)||a.key.localeCompare(b.key));key=adopted[0]?.key;
  }
  if(!key)throw Error('explore_interest_changed');
  const {item}=await agency.interestInspect({channel,key});if(!item||item.contentUnavailable||item.choice.status!=='adopted')throw Error('explore_interest_changed');
  const j={id:randomUUID(),operationId:operation,signature,channel,key,title:item.title,sourceIds:item.sourceIds,binding:hash(await agency.binding(channel)),status:'queued',attempts:0,pages:[],urls:[],createdAt:Date.now(),visit:{mode,platform,...(mode==='playlist'?{list}:{})}};
  await guard(j);save(j);return {id:j.id,status:j.status};
 }
 async function runVisit(j,signal){
  const visit=j.visit,privateList=visit.mode==='playlist',offline=!privateList&&visit.mode!=='public';
  const search=visit.mode==='playlist-demo'?(_site,query)=>videoCatalog('youtube',{items:[
   {id:{videoId:'DemoPhoto01'},snippet:{title:'海边摄影入门：观察光线',channelTitle:'合成摄影室'}},
   {id:{videoId:'StreetRec01'},snippet:{title:'进阶摄影：街头的主体与动作',channelTitle:'合成街头片场'}}
  ]},query).items:visit.mode==='subjects'?streetRecorderSearch:offline?recorderSearch:videoSearch;
  const watch=visit.mode==='playlist-demo'?(item,abort,interest)=>item.id==='StreetRec01'?streetRecorderWatch(item,abort,interest):recorderWatch(item,abort,interest):visit.mode==='subjects'?streetRecorderWatch:offline?recorderWatch:videoWatch;
  const check=async()=>{signal.throwIfAborted();await guard(j);if((await agency.context?.(j.channel))?.paused)throw Error('explore_interest_changed');};
  await check();
  let listEntries;
  if(privateList){listEntries=await lists.search(await playlistOwner(j.channel),visit.list,j.title,signal);await check();
   if(visit.picked&&!listEntries.some(entry=>entry.id===visit.picked.id))throw Error('playlist_changed');}
  if(!visit.picked){
   const sites=visit.platform==='both'?['bilibili','youtube']:[visit.platform];
   const results=await Promise.allSettled(sites.map(site=>privateList?listEntries:search(site,j.title,signal)));
   await check();visit.unavailable=sites.filter((_,i)=>results[i].status==='rejected');
   const candidates=results.flatMap((r,i)=>r.status==='fulfilled'?r.value.map(e=>({...e,platform:sites[i]})):[]);
   const previous=db.prepare("SELECT json_extract(data,'$.visit.picked.url') AS url FROM exploration_jobs WHERE json_extract(data,'$.channel')=? AND json_extract(data,'$.visit.mode')=? AND json_extract(data,'$.binding')=? AND json_extract(data,'$.visit.list') IS ? AND json_extract(data,'$.status')='ready'").all(j.channel,visit.mode,j.binding,visit.list??null);
   const seen=new Set(previous.map(r=>r.url));
   let difficulty='any';
   const feedback=db.prepare("SELECT data FROM exploration_jobs WHERE json_extract(data,'$.channel')=? AND json_extract(data,'$.key')=? AND json_extract(data,'$.visit.mode')=? AND json_extract(data,'$.binding')=? AND json_extract(data,'$.status')='ready' AND json_extract(data,'$.feedback.difficulty') IS NOT NULL ORDER BY json_extract(data,'$.feedback.at') DESC,rowid DESC").all(j.channel,j.key,visit.mode,j.binding);
   for(const row of feedback){const parent=JSON.parse(row.data);if(privateList&&parent.visit.list!==visit.list)continue;
    try{await guard(parent);}catch{continue;}difficulty=parent.feedback.difficulty;break;}
   const ranked=orderVideos(candidates,seen,difficulty);
   if(!candidates.length){save(j);if(results.every(r=>r.status==='rejected'&&r.reason?.message==='visit_tools'))throw Error('visit_tools');throw Error(visit.unavailable.length===sites.length?'visit_search':'visit_no_match');}
   visit.picked=ranked.choices[0];visit.candidates=candidates.length;
   visit.reason='我的兴趣是“'+j.title+'”，这条的标题或简介提到了“'+visit.picked.matched.join('、')+'”。本次有 '+candidates.length+' 条相关结果'+(seen.has(visit.picked.url)?'，这是重看。':'，优先看还没记过的。')+ranked.reason;
   save(j);
  }
  const frames=await watch(visit.picked,signal,j.title);await check();
  if(privateList&&!lists.state(await playlistOwner(j.channel),visit.list).connected)throw Error('playlist_auth');
  if(!frames?.length)throw Error('visit_no_evidence');
  visit.frames=frames;visit.watchedAt=Date.now();
  visit.wholeTimeline=true;
  if(offline)visit.filmId=visit.mode==='subjects'||(visit.mode==='playlist-demo'&&visit.picked.id==='StreetRec01')?streetFilmId:recorderFilmId;
 }
 async function execute(j){j.status='running';j.attempts++;save(j);controller=new AbortController();try{
  if(j.followup?.selection&&(await agency.context?.(j.channel))?.paused)throw Error('explore_plan_changed');
  if(j.visit){await runVisit(j,controller.signal);j.status='ready';j.error=null;save(j);return;}
  await guard(j);for(const url of j.urls){if(j.pages.some(p=>p.requestedURL===url))continue;const page=j.recording ? recordedPage(j.recording) : await reader(url,{signal:controller.signal,...(j.followup?{allowedOrigins:[publicURL(url).origin]}:{})});await guard(j);j.pages.push({...page,requestedURL:url});save(j);}
  if(j.discover){
   if(!j.discovered){const words=[...new Intl.Segmenter('zh-CN',{granularity:'word'}).segment(j.title)].filter(s=>s.isWordLike&&s.segment.length>1).map(s=>s.segment.toLowerCase()),links=j.pages.flatMap(p=>p.links??[]),ranked=links.map(l=>({...l,score:words.filter(w=>(l.title+' '+l.url).toLowerCase().includes(w)).length})).filter(l=>l.score>0&&!j.pages.some(p=>p.url===l.url)&&j.urls.some(u=>new URL(u).hostname===new URL(l.url).hostname)).sort((a,b)=>b.score-a.score||a.url.localeCompare(b.url));j.discovered=[...new Map(ranked.map(l=>[l.url,l])).values()].slice(0,2);save(j);}
   for(const link of j.discovered){if(j.pages.some(p=>p.requestedURL===link.url))continue;const page=await reader(link.url,{signal:controller.signal,allowedOrigins:[publicURL(link.url).origin]});await guard(j);j.pages.push({...page,requestedURL:link.url,discoveredBecause:link.title});save(j);}
  }
  j.status='ready';j.error=null;save(j);
 }catch(e){j.status='failed';j.error=e.message;save(j);}finally{controller=null;}}
 async function tick(){if(closed||running||!idle())return;const r=db.prepare("SELECT data FROM exploration_jobs WHERE json_extract(data,'$.status')='queued' ORDER BY rowid LIMIT 1").get();if(!r)return;
  const job=JSON.parse(r.data),ticket=scheduler?.begin('exploration');if(scheduler&&!ticket)return;
  running=execute(job);try{await running;}finally{ticket?.(job.status==='ready');running=null;}}
 // Historical jobs use the same stored observations as new ones. Preparing a share
 // never fetches a URL, watches another video or publishes a memory.
 async function sourceMaterial(j,index){
  if(j.visit){
   const story=videoStory(j.visit);
   if(!story||index!==-1)return null;
   const v=j.visit,p=v.picked;
   return {story,key:p.url,evidence:{video:{platform:p.platform,id:p.id,synthetic:story.synthetic,filmId:v.filmId,frames:[focusFrame(v.frames)]}}};
  }
  const page=j.pages[index];
  if(!page?.sourceId||page.synthetic||page.medium==='video-catalog')return null;
  const original=await tree.original(page.sourceId);
  if(!webCitation(page.sourceId,original,page.url))return null;
  const p={...page,...JSON.parse(original.text)};
  publicURL(p.url);
  const story=pageStory(p,j.title);
  return story?{story,key:p.url,evidence:{web:{url:p.url,title:p.title,text:p.text,retrievedAt:p.retrievedAt,truncated:!!p.truncated}}}:null;
 }
 async function shareItem(j,index){
  const material=await sourceMaterial(j,index);
  if(!material)return null;
  const {story,key,evidence}=material;
  const ids=new Set(j.sourceIds);
  if(j.pages[index]?.sourceId)ids.add(j.pages[index].sourceId);
  if(j.followup){const parent=get(j.followup.parentId);for(const id of parent.sourceIds)ids.add(id);const original=parent.pages.find(p=>p.url===j.followup.pageURL)?.sourceId;if(original)ids.add(original);}
  // A reread of the same source within the same private binding is one share.
  const id='reading:'+hash([j.channel,j.binding,story.kind,!!story.synthetic,key]);
  const sourceIds=[...ids],ref={jobId:j.id,index};
  const revision=hash([story,ref,sourceIds,evidence]);
  const candidate={id,kind:'interest',title:story.title,note:story.thought,story,ref,topicRevision:revision,sourceIds,dueAt:j.createdAt,
   motives:{importance:j.feedback?.useful===true ? .7 : .5,interest:.8}};
  return {candidate,evidence};
 }
 async function shareCandidates(channel){
  const selected=[],seen=new Set();
  const next=db.prepare("SELECT rowid,data FROM exploration_jobs WHERE json_extract(data,'$.channel')=? AND json_extract(data,'$.status')='ready' AND rowid<? ORDER BY rowid DESC LIMIT 8");
  let cursor=Number.MAX_SAFE_INTEGER;
  while(selected.length<4){
   const batch=next.all(channel,cursor);
   for(const row of batch){
    cursor=row.rowid;const j=JSON.parse(row.data);
    if(j.feedback?.useful===false||j.recording)continue;
    try{await guard(j);}catch{continue;}
    const indices=j.visit?[-1]:j.pages.map((_,i)=>i);
    for(const index of indices){
     let item;try{item=await shareItem(j,index);}catch(err){if(err.message==='source_unavailable')continue;throw err;}
     if(!item||seen.has(item.candidate.id)||agency.alreadyShared(item.candidate.id))continue;
     seen.add(item.candidate.id);selected.push(item.candidate);
     if(selected.length===4)break;
    }
    if(selected.length===4)break;
   }
   if(batch.length<8)break;
  }
  return selected;
 }
 async function shareEvidence(channel,offer){
  const {jobId,index}=offer.ref,j=get(jobId);
  if(j.channel!==channel||j.status!=='ready'||j.feedback?.useful===false)throw Error('source_unavailable');
  await guard(j);
  const item=await shareItem(j,index);
  if(!item||item.candidate.id!==offer.id||item.candidate.topicRevision!==offer.revision)throw Error('source_unavailable');
  return item.evidence;
 }
 const planner=createReadingPlanner(db,{pageReadable:async p=>!p.sourceId||!(await tree.original(p.sourceId)).corrected,inspect:async id=>{const j=get(id);await guard(j);return j;},enqueue,binding:c=>agency.binding(c)});
 return {enqueue,catalog,selectVideo,queueVisit,playlistAccount,tick,shareCandidates,shareEvidence,suggest:planner.suggest,acceptSuggestion:planner.accept,chooseSuggestion:planner.choose,busy:()=>!!running,
  async diaryReading(channel,id,index){
   const job=get(id);
   if(job.channel!==channel||job.visit||job.status!=='ready')return [];
   try{await guard(job);}catch{return [];}
   const history=job.feedbackHistory??(job.feedback?[job.feedback]:[]);
   const feedback=index==='feedback'?job.feedback:
     /^feedback:\d+$/.test(index)?history[Number(index.slice(9))]:null;
   const pages=feedback?job.pages:[job.pages[Number(index)]];
   const visible=[];
   for(const p of pages){
    if(!p?.sourceId||p.synthetic||p.medium==='video-catalog')continue;
    try{
     const c=webCitation(p.sourceId,await tree.original(p.sourceId),p.url);
     if(c)visible.push(c);
    }catch(e){if(e.message!=='source_unavailable')throw e;}
   }
   if(!visible.length)return [];
   if(feedback){
    if(visible.length!==job.pages.length)return [];
    return [{section:'reflection',origin:'你的阅读反馈',text:feedback.note||(feedback.useful?'这次阅读有帮助。':'这次阅读没帮上忙。'),
      evidence:[{speaker:'对应的阅读',text:visible.map(c=>c.title).join('、')}],web:visible[0]}];
   }
   const c=visible[0];
   const kind=c.medium==='product-listing'?'商品页面':c.medium==='public-post'?'公开帖子':'网页';
   const choice=job.followup;
   return [{section:'happened',origin:'网页阅读',text:'围绕“'+job.title+'”读了'+kind+'《'+c.title+'》。',
     evidence:[...(choice?[{speaker:'为什么挑这篇',text:'在《'+choice.pageTitle+'》中看到“'+choice.title+'”，标题提到了“'+choice.matched.join('、')+'”。'+(choice.selection?'这次在所选站点的 '+choice.considered+' 条可用候选中优先挑了这一条。':'')}]:[]),{speaker:'当时的网页摘录',text:c.quote},{speaker:'取回时间',text:c.retrievedAt}],web:c}];
  },
  async diaryVisit(channel,id){
   const job=get(id),visit=job.visit;
   if(job.channel!==channel||job.status!=='ready'||!visit?.frames?.length)return [];
   try{await guard(job);}catch{return [];}
   const picked=visit.picked,synthetic=!['playlist','public'].includes(visit.mode),cue=visit.frames.find(f=>f.caption)?.caption;
   let text='看了《'+picked.title+'》的 '+visit.frames.length+' 个画面。'+visit.frames.at(-1).text+(cue?'。字幕中提到：“'+cue.text+'”':'');
   if(visit.wholeTimeline){
    const focus=focusFrame(visit.frames);
    text='从头到尾抽看了《'+picked.title+'》，留下 '+visit.frames.length+' 段。我想回看 '+focus.time+' 秒：'+(focus.subject?.status==='observed'?focus.subject.text:focus.text+'。')+(focus.caption?'当时的字幕是“'+focus.caption.text+'”。':'')+focus.interestNote;
   }
   return [{section:'happened',origin:synthetic?'合成观影演练':'公开视频采样',text,
    evidence:[{speaker:'为什么挑它',text:visit.reason},{speaker:'来源',text:(picked.platform==='youtube'?'YouTube':'B站')+' · '+picked.author}],
    video:{platform:picked.platform,id:picked.id,synthetic,filmId:visit.filmId,frames:visit.frames}}];
  },
  async context(channel,query=''){
   const items=[];
   const rows=db.prepare("SELECT data FROM exploration_jobs WHERE json_extract(data,'$.channel')=? AND json_extract(data,'$.status')='ready' ORDER BY rowid DESC LIMIT 8").all(channel);
   for(const row of rows){
    const j=JSON.parse(row.data);if(j.visit||j.feedback?.useful===false)continue;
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
  state(){return {jobs:db.prepare('SELECT data FROM exploration_jobs ORDER BY rowid DESC LIMIT 50').all().map(r=>{const j=JSON.parse(r.data);return {id:j.id,title:j.title,status:j.status,attempts:j.attempts,error:j.error,pages:j.pages.length,...(j.visit?{videoVisit:true}:{} )};}),scope:'公开网页文字和带时间的 WebVTT 字幕；可指定字幕链接'};},
  async inspect(id){const j=get(id);await guard(j);return j;},
  async retry(id){const j=get(id);if(!['failed','interrupted'].includes(j.status)||j.attempts>=3)throw Error('explore_retry');await guard(j);j.status='queued';save(j);return j;},
  async keep({id,index,confirm}){if(confirm!==true)throw Error('knowledge_confirmation');const j=get(id);await guard(j);if(j.status!=='ready'||!Number.isInteger(index)||!j.pages[index])throw Error('explore_invalid');const p=j.pages[index];if(p.synthetic)throw Error('catalog_synthetic');if(!p.sourceId){const o=await tree.appendOriginal(JSON.stringify({format:'public-web-observation-v1',url:p.url,title:p.title,text:p.text,truncated:p.truncated,retrievedAt:p.retrievedAt,...(p.scope==='public-timed-captions'?{medium:'captions'}:p.medium?{medium:p.medium}:{}),claim:p.medium==='video-catalog'?'导入目录的标题与简介；未访问视频或核实内容':'网页当时这样写；未证实内容真实'}),'explore:'+id+':'+index,true);p.sourceId=o.eventId;save(j);}return {sourceId:p.sourceId,published:false};},
  async feedback({id,useful,note='',operationId,difficulty}){
   if((typeof useful!=='boolean'&&!(useful===undefined&&difficulty!==undefined))||typeof note!=='string'||note.length>500||
     (operationId!==undefined&&(typeof operationId!=='string'||!operationId||operationId.length>100)))throw Error('explore_invalid');
   await guard(get(id));
   const j=get(id);
   if(j.status!=='ready'||(difficulty!==undefined&&(!j.visit||!['easier','deeper','any'].includes(difficulty))))throw Error('explore_invalid');
   const history=j.feedbackHistory??(j.feedback?[j.feedback]:[]);
   const repeated=operationId&&history.find(f=>f.operationId===operationId);
   if(repeated){
    if(repeated.useful!==useful||repeated.note!==note||repeated.difficulty!==difficulty)throw Error('explore_conflict');
    return repeated;
   }
   if(!operationId&&j.feedback?.useful===useful&&j.feedback.note===note&&j.feedback.difficulty===difficulty)return j.feedback;
   j.feedback={...(useful===undefined?{}:{useful}),note,...(difficulty?{difficulty}:{}),at:Date.now(),...(operationId?{operationId}:{})};
   j.feedbackHistory=[...history,j.feedback];save(j);return j.feedback;
  },
  cancel(id){const j=get(id);if(j.status==='running')throw Error('learning_busy');j.status='cancelled';save(j);return {id,status:j.status};},
  async close(){closed=true;controller?.abort();lists.close();await running;}
 };
}
