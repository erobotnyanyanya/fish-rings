import {createHash,randomUUID} from 'node:crypto';
import {makeTopicSummaries,SUMMARY_SCOPES,topicSummaryLinks} from './topic-summary-plan.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=code=>{throw Error(code);};
const pageSize=12;

function summaryNode(run,card){
 const citations=card.evidence.map(({path,sourceId,quote})=>({path,sourceId,quote}));
 const scope=SUMMARY_SCOPES[card.scope];
 const title=card.title.slice(0,120);
 const caveat=card.scope==='qq'?'群号和 QQ 账号未核实。署名只用来浏览旧导出。':'';
 return {
  path:'summaries/'+card.id+'.md',title,
  topic:'主题摘要/'+scope+'/'+card.topic.split('/').slice(0,2).join('/'),
  text:[card.report,'这组包含 '+card.count+' 条原记忆。',caveat,
   ...citations.map(({quote,path},i)=>'〔'+(i+1)+'〕'+quote+'\n出处 '+path)].filter(Boolean).join('\n\n'),
  sourceIds:[...new Set(citations.map(c=>c.sourceId))],
  provenance:{kind:'topic_summary',reviewId:run.id,scope:card.scope,audience:'owner-review',originalChat:false,
   authorLabel:card.speaker??null,verifiedChatIdentity:false,memberCount:card.count,citations}
 };
}

export function createTopicSummaries(tree,db,{learning,link}={}){
 db.exec('CREATE TABLE IF NOT EXISTS topic_summary_run(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL)');
 const load=()=>JSON.parse(db.prepare('SELECT data FROM topic_summary_run WHERE slot=1').get()?.data??'null');
 const save=run=>db.prepare('INSERT OR REPLACE INTO topic_summary_run VALUES(1,?)').run(JSON.stringify(run));
 let busy=false;
 const models=async()=>({routes:await link?.reviewModels?.()??[]});

 function receipt(run){
  return tree.run(()=>tree.db.prepare(`SELECT snapshot_id AS snapshotId,generation,commit_sha AS "commit"
   FROM publications WHERE json_extract(publication_info,'$.action')='knowledge'
   AND json_extract(publication_info,'$.taskId')=?`).get(run.id));
 }

 async function valid(run,snapshotId=run.snapshotId){
  try{await tree.validateRequest(snapshotId,run.controlHead);return true;}
  catch(e){if(e.message!=='request_stale')throw e;return false;}
 }

 async function documentBase(){
  const run=load();
  if(!run||run.refinement||run.applying||run.publication||!await valid(run))return null;
  return {previewHash:run.previewHash,snapshotId:run.snapshotId,controlHead:run.controlHead,decisions:run.decisions};
 }

 async function graphPreview(snapshotId,entries,enabled){
  const run=load();
  if(!run||run.snapshotId!==snapshotId||run.refinement||run.applying||run.publication||!await valid(run))return null;
  return {hash:run.previewHash,links:enabled?topicSummaryLinks(entries,new Map((run.decisions??[])
   .map(decision=>[decision.path,decision]))):[]};
 }

 async function checkGraphPreview(snapshotId,previewHash){
  const run=load();
  if(!run||run.previewHash!==previewHash||run.snapshotId!==snapshotId||run.refinement||
   run.applying||run.publication||!await valid(run))fail('source_unavailable');
 }

 async function start(){
  if(busy)fail('topic_summary_busy');busy=true;
  try{
   const existing=load();
   if(existing?.refinement){
    if(await valid(existing))fail('topic_summary_busy');
    stopRefinement(existing);
   }
   const head=await tree.head(),{view,entries}=await tree.openEntries();
   if(view.status!=='ready')fail('topic_summary_empty');
   let plan;
   try{plan=makeTopicSummaries(entries);}
   finally{await tree.release(view.viewId);}
   if(!plan.cards.length)fail('topic_summary_empty');
   const run={id:randomUUID(),generation:view.generation,snapshotId:view.snapshotId,controlHead:head,...plan};
   run.previewHash=hash(run);
   if(!await valid(run))fail('request_stale');
   save(run);
   return status();
  }finally{busy=false;}
 }

 function stopRefinement(run){
  for(const j of learning.wholeProgress(run.refinement.jobs)){
   if(!['queued','running'].includes(j.status))continue;
   try{learning.cancel(j.id);}
   catch(e){if(e.message!=='learning_applying')throw e;}
  }
 }

 async function cancelRefinement(){
  if(busy)fail('topic_summary_busy');busy=true;
  try{
   const run=load();
   if(!run?.refinement)fail('topic_summary_invalid');
   stopRefinement(run);
   delete run.refinement;save(run);
   return status();
  }finally{busy=false;}
 }

 async function currentEntries(run){
  if(!await valid(run))fail('request_stale');
  const {view,entries}=await tree.openEntries(run.snapshotId);
  if(view.status!=='ready')fail('request_stale');
  try{return entries;}finally{await tree.release(view.viewId);}
 }

 async function refine({provider,model}){
  if(busy)fail('topic_summary_busy');busy=true;
  try{
   const run=load();
   if(!run||run.publication||run.applying||!await valid(run))fail('topic_summary_invalid');
   if(run.refinement){
    const jobs=learning.wholeProgress(run.refinement.jobs);
    if(jobs.some(j=>['queued','running'].includes(j.status)))fail('topic_summary_busy');
    for(const job of jobs.filter(j=>['failed','interrupted'].includes(j.status))){
     try{
      if(job.error==='learning_delivery_unknown'||job.status==='interrupted')await learning.recoverReceipt(job.id);
      if(learning.wholeProgress([job.id])[0].status!=='queued')await learning.retry(job.id);
     }catch(e){if(!['learning_retry','learning_delivery_unknown','link_unavailable'].includes(e.message))throw e;}
    }
    return status();
   }
   const chosen=(await models()).routes.find(r=>r.provider===provider&&r.model===model);
   if(!chosen||!learning)fail('link_route_missing');
   const entries=await currentEntries(run);
   const before=makeTopicSummaries(entries,new Map((run.decisions??[]).map(row=>[row.path,row])));
   const batches=[];
   for(const [scope,paths] of Object.entries(before.pending)){
    for(let offset=0;offset<paths.length;offset+=20)batches.push({scope,paths:paths.slice(offset,offset+20)});
   }
   if(!batches.length)fail('topic_summary_empty');
   const id=randomUUID(),route={provider:chosen.provider,model:chosen.model,label:chosen.label??chosen.model};
   if(chosen.provider==='deepseek-official')route.reasoningEffort='off';
   if(!await valid(run))fail('request_stale');
   db.transaction(()=>{
    const jobs=learning.enqueueWhole({id,route,effort:'high',snapshotId:run.snapshotId,controlHead:run.controlHead},batches);
    run.refinement={id,route,jobs,total:batches.reduce((n,b)=>n+b.paths.length,0)};
    save(run);
   })();
   return status();
  }finally{busy=false;}
 }

 async function finishRefinement(run,jobs){
  busy=true;
  try{
   const entries=await currentEntries(run);
   const current=load();
   if(current?.refinement?.id!==run.refinement.id)fail('request_stale');
   const decisions=new Map((run.decisions??[]).map(row=>[row.path,row]));
   for(const job of jobs)for(const item of job.result.topics)decisions.set(item.path,item);
   const derived=makeTopicSummaries(entries,decisions);
   if(!await valid(run))fail('request_stale');
   Object.assign(run,derived);
   run.decisions=[...decisions.values()];
   const remaining=Object.values(derived.pending).reduce((n,paths)=>n+paths.length,0);
   run.modelReview={model:run.refinement.route.label,total:run.refinement.total,
    added:run.refinement.total-remaining,remaining};
   delete run.refinement;
   delete run.previewHash;
   run.previewHash=hash(run);save(run);
  }finally{busy=false;}
 }

 async function status({scope='',speaker='',offset=0}={}){
  if((scope&&!Object.hasOwn(SUMMARY_SCOPES,scope))||typeof speaker!=='string'||speaker.length>32||
   !Number.isSafeInteger(offset)||offset<0)fail('topic_summary_invalid');
  const plan=load();if(!plan)return {status:'empty'};
  const {id,generation,totals,covered,speakerLabels,namedRecords,cards}=plan;
  const pendingTopics=cards.filter(c=>c.topic==='待细分').reduce((n,c)=>n+c.count,0);
  const meta={id,generation,totals,covered,speakerLabels,namedRecords,pendingTopics,totalCards:cards.length,modelReview:plan.modelReview??null};
  const published=plan.publication??(plan.applying?await receipt(plan):null);
  if(!await valid(plan,published?.snapshotId??plan.snapshotId))return {...meta,status:'stale',publication:published};
  if(plan.refinement){
   const jobs=learning.wholeProgress(plan.refinement.jobs),finished=jobs.filter(j=>j.status==='ready');
   const failed=jobs.filter(j=>['failed','interrupted','cancelled'].includes(j.status));
   if(finished.length===jobs.length&&!busy){
    await finishRefinement(plan,jobs);
    return status({scope,speaker,offset});
   }
   const progress={model:plan.refinement.route.label,total:plan.refinement.total,
    reviewed:finished.reduce((n,j)=>n+j.count,0),batches:jobs.length,finished:finished.length,failed:failed.length,
    reasons:[...new Set(failed.map(j=>j.error??j.status))],waiting:jobs.some(j=>j.status==='running')?null:learning.wholeWaiting()};
   return {...meta,status:failed.length&&finished.length+failed.length===jobs.length?'incomplete':'working',progress};
  }
  const candidates=cards.filter(c=>(!scope||c.scope===scope)&&(!speaker||c.speaker===speaker));
  const items=candidates.slice(offset,offset+pageSize);
  const speakers=scope==='qq'?[...new Set(cards.filter(c=>c.scope==='qq').map(c=>c.speaker).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN')):[];
  return {...meta,status:published?'published':'preview',publication:published??null,previewHash:published?null:plan.previewHash,
   items,speakers,scope,speaker,offset,next:offset+items.length<candidates.length?offset+items.length:null,previous:offset>0?Math.max(0,offset-pageSize):null};
 }

 async function source({id,cardId,path}){
  const run=load();
  const citation=run?.cards.find(c=>c.id===cardId)?.evidence.find(e=>e.path===path);
  if(!run||run.id!==id||!citation)fail('topic_summary_invalid');
  const published=run.publication??(run.applying?await receipt(run):null),snapshotId=published?.snapshotId??run.snapshotId;
  if(!await valid(run,snapshotId))fail('request_stale');
  const view=await tree.beginView();
  if(view.status!=='ready')fail('request_stale');
  try{
   if(view.snapshotId!==snapshotId)fail('request_stale');
   const original=await tree.read(view.viewId,path);
   const evidence=original.status==='ready'&&original.originals.find(x=>x.eventId===citation.sourceId&&x.text.includes(citation.quote));
   if(!evidence)fail('source_unavailable');
   if(!await valid(run,snapshotId))fail('request_stale');
   return {title:original.title,path,quote:citation.quote,original:evidence.text.slice(0,4000)};
  }finally{await tree.release(view.viewId);}
 }

 async function digest({id,scope,speaker=''}){
  const run=load();
  if(!run||run.id!==id||!Object.hasOwn(SUMMARY_SCOPES,scope)||typeof speaker!=='string'||speaker.length>32||
   run.refinement||run.applying||run.publication||!await valid(run))fail('topic_summary_invalid');
  const cards=run.cards.filter(card=>card.scope===scope&&(!speaker||card.speaker===speaker));
  const title=scope==='qq'&&speaker?'群聊导出 · '+speaker:SUMMARY_SCOPES[scope];
  return {title,cards,count:cards.reduce((total,card)=>total+card.count,0)};
 }

 async function apply({id,previewHash,confirm}){
  if(confirm!==true)fail('knowledge_confirmation');
  if(busy)fail('topic_summary_busy');busy=true;
  try{
   const run=load();
   if(!run||run.refinement||run.id!==id||run.previewHash!==previewHash)fail('knowledge_confirmation');
   const published=run.publication??(run.applying?await receipt(run):null);
   if(published)return {status:'published',publication:published};
   if(!await valid(run))fail('request_stale');
   const originals=await tree.run(()=>tree.manifest(tree.latest()).nodes.filter(n=>n.provenance?.kind!=='topic_summary')
    .map(({sha256,...node})=>node));
   const draft=await tree.draft([...originals,...run.cards.map(card=>summaryNode(run,card))],run.snapshotId);
   run.applying=true;save(run);
   const checked=await tree.review(draft.candidateId);
   if(!await valid(run))fail('request_stale');
   const publication=await tree.publish(checked.reviewId,run.generation,{action:'knowledge',taskId:run.id});
   run.publication=publication;save(run);
   return {status:'published',publication};
  }finally{busy=false;}
 }
 return {start,status,source,digest,apply,refine,models,cancelRefinement,graphPreview,checkGraphPreview,documentBase,busy:()=>busy};
}
