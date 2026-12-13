import {createHash,randomUUID} from 'node:crypto';
import {hasLink,importScope,isImportedMemory,makeWholeReviewPlan,pairKey} from './whole-review-plan.mjs';
import {recallQueryTerms} from './recall.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=code=>{throw Error(code);};
const terminal=new Set(['ready','failed','interrupted','cancelled']);

function sharedSubject(basis,first,second){
 const terms=node=>new Set(basis.filter(q=>node.sourceIds.includes(q.sourceId)).flatMap(q=>[...recallQueryTerms(q.quote)]));
 const right=terms(second);
 const shared=[...terms(first)].filter(t=>!t.startsWith('@')&&!/^\d+$/u.test(t)&&right.has(t));
 return shared.length>=2&&shared.join('').length>=6;
}

export function createWholeReview(tree,db,{knowledge,learning,link}){
 db.exec('CREATE TABLE IF NOT EXISTS whole_memory_review(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL)');
 const load=()=>JSON.parse(db.prepare('SELECT data FROM whole_memory_review WHERE slot=1').get()?.data??'null');
 const save=run=>db.prepare('INSERT OR REPLACE INTO whole_memory_review VALUES(1,?)').run(JSON.stringify(run));
 let startPending=false,applying=false;
 const models=async()=>({routes:await link.reviewModels?.()??[]});

 async function valid(run){
  try{await tree.validateRequest(run.snapshotId,run.controlHead);return true;}
  catch(e){if(e.message==='request_stale')return false;throw e;}
 }

 function receipt(run){
  return tree.run(()=>tree.db.prepare(`SELECT snapshot_id AS snapshotId,generation,commit_sha AS "commit"
   FROM publications WHERE json_extract(publication_info,'$.action')='knowledge'
   AND json_extract(publication_info,'$.taskId')=?`).get(run.id));
 }

 function stop(run){
  for(const j of learning.wholeProgress(run.jobs)){
   if(terminal.has(j.status))continue;
   try{learning.cancel(j.id);}catch(e){if(e.message!=='learning_applying')throw e;}
  }
 }

 async function start({mode,provider,model,effort='high'}){
  if(startPending||applying)fail('whole_review_busy');
  if(!['local','model'].includes(mode)||!['high','max'].includes(effort))fail('whole_review_invalid');
  startPending=true;
  try{
   const previous=load();
   if(previous&&!previous.cancelled&&!previous.publication&&learning.wholeProgress(previous.jobs).some(j=>!terminal.has(j.status))){
    if(await valid(previous))fail('whole_review_busy');
    stop(previous);
   }
   let route=null;
   if(mode==='model'){
    const selected=(await models()).routes.find(r=>r.provider===provider&&r.model===model);
    if(!selected)fail('link_route_missing');
    route={provider:selected.provider,model:selected.model,label:selected.label??selected.model};
   }
   const controlHead=await tree.head(),{view,entries}=await tree.openEntries();
   if(view.status!=='ready')fail('whole_review_empty');
   let plan;
   try{plan=makeWholeReviewPlan(entries,{withBatches:mode==='model'});}
   finally{await tree.release(view.viewId);}
   if(!plan.eligible)fail('whole_review_empty');
   const run={id:randomUUID(),mode,route,effort,snapshotId:view.snapshotId,controlHead,generation:view.generation,
    total:plan.total,eligible:plan.eligible,local:{categories:plan.categories,relations:plan.relations},jobs:[],
    entries:entries.filter(n=>isImportedMemory(n)&&n.status==='ready').map(n=>({
     path:n.path,title:n.title,topic:n.topic,scope:importScope(n),sourceIds:n.originals.map(o=>o.eventId),
     provenance:{references:(n.provenance.references??[]).map(({kind,path})=>({kind,path}))}
    }))};
   if(!await valid(run))fail('knowledge_stale');
   db.transaction(()=>{if(route)run.jobs=learning.enqueueWhole(run,plan.batches);save(run);})();
   return status();
  }finally{startPending=false;}
 }

 function suggestions(run,jobs){
  const entries=new Map(run.entries.map(entry=>[entry.path,entry]));
  const categories=new Map(run.local.categories.map(c=>[c.path,c]));
  const relations=new Map(run.local.relations.map(r=>[pairKey(r.from,r.to),r]));
  for(const j of jobs){
   const p=knowledge.wholeProposal(j.result.proposalId,run.id);
   for(const c of p.categories){
    const entry=entries.get(c.path);
    if(!entry||c.topic===entry.topic||c.topic===JSON.parse(entry.scope)[1])continue;
    categories.set(c.path,c);
   }
   for(const r of p.relations){
    const first=entries.get(r.from),second=entries.get(r.to),key=pairKey(r.from,r.to);
    if(!first||!second||first.scope!==second.scope||hasLink(first,second)||relations.has(key))continue;
    if(r.kind!=='rescheduled'&&!sharedSubject(r.basis,first,second))continue;
    relations.set(key,r);
   }
  }
  return {categories:[...categories.values()],relations:[...relations.values()]};
 }

 function preview(run,proposals,questions,{section='categories',offset=0,topic=null}={}){
  if(!['categories','relations','questions'].includes(section)||!Number.isSafeInteger(offset)||offset<0||topic!==null&&typeof topic!=='string')fail('whole_review_invalid');
  const topics=new Map(),titles=new Map(run.entries.map(e=>[e.path,e.title]));
  for(const c of proposals.categories)topics.set(c.topic,(topics.get(c.topic)??0)+1);
  const scopeByPath=new Map(run.entries.map(e=>[e.path,JSON.parse(e.scope)[1]]));
  const selected=section==='questions'?questions:section==='categories'&&topic?proposals.categories.filter(c=>c.topic===topic):proposals[section];
  const items=selected.slice(offset,offset+30).map(r=>section==='questions'?r:section==='categories'?{
   scope:scopeByPath.get(r.path),path:r.path,basis:r.basis,topic:r.topic,title:titles.get(r.path),quotes:r.basis.map(b=>b.quote)
  }:{scope:scopeByPath.get(r.from),fromPath:r.from,toPath:r.to,basis:r.basis,from:titles.get(r.from),to:titles.get(r.to),kind:r.kind,reason:r.reason,quotes:r.basis.map(b=>b.quote)});
  return {questions:questions.length,categories:proposals.categories.length,relations:proposals.relations.length,
   topics:[...topics].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(([topic,count])=>({topic,count})),
   section,items,offset,next:offset+items.length<selected.length?offset+items.length:null};
 }

 async function status(page,summaryOnly=false){
  const run=load();if(!run)return {status:'empty'};
  const view={id:run.id,mode:run.mode,model:run.route?.label??null,generation:run.generation,total:run.total,eligible:run.eligible};
  const publication=run.publication??(run.applying?await receipt(run):null);
  if(publication)return {...view,status:'published',publication};
  if(run.cancelled)return {...view,status:'cancelled'};
  if(!await valid(run))return {...view,status:'stale',currentGeneration:(await tree.current())?.generation??null};
  const jobs=learning.wholeProgress(run.jobs),ready=jobs.filter(j=>j.status==='ready'),failed=jobs.filter(j=>terminal.has(j.status)&&j.status!=='ready');
  const progress={batches:jobs.length,ready:ready.length,failed:failed.length,running:jobs.some(j=>j.status==='running'),
   waiting:jobs.some(j=>j.status==='running')?null:learning.wholeWaiting(),errors:[...new Set(failed.map(j=>j.error??j.status))]};
  if(jobs.some(j=>!terminal.has(j.status)))return {...view,status:'working',progress};
  // A chat status check needs counts only, never all proposals and their quotes.
  if(summaryOnly)return {...view,status:failed.length?'incomplete':'preview',progress};
  const proposals=suggestions(run,ready);
  const scopes=new Map(run.entries.map(e=>[e.path,JSON.parse(e.scope)[1]]));
  const questions=ready.flatMap(j=>knowledge.wholeProposal(j.result.proposalId,run.id).questions.map(text=>({text,scope:scopes.get(j.firstPath)})));
  return {...view,status:failed.length?'incomplete':'preview',progress,
   ...(failed.length?{}:{previewHash:hash([run.id,run.snapshotId,run.controlHead,proposals])}),
   ...preview(run,proposals,questions,page)};
 }

 async function cancel({id}){
  const run=load();
  if(!run||run.id!==id||run.cancelled||run.publication||applying||startPending)fail('whole_review_invalid');
  if(run.applying&&await receipt(run))fail('whole_review_invalid');
  if(load()?.id!==id||applying||startPending)fail('whole_review_invalid');
  stop(run);run.cancelled=true;save(run);
  return status();
 }

 async function retry({id}){
  const run=load();
  if(!run||run.id!==id||run.cancelled||run.publication||applying||startPending)fail('whole_review_invalid');
  startPending=true;
  try{
   if(!await valid(run))fail('whole_review_invalid');
   for(const j of learning.wholeProgress(run.jobs)){
    if(!['failed','interrupted'].includes(j.status))continue;
    try{
     if(['learning_delivery_unknown','interrupted'].includes(j.error??j.status))await learning.recoverReceipt(j.id);
     if(learning.wholeProgress([j.id])[0].status!=='queued')await learning.retry(j.id);
    }catch(e){if(!['learning_retry','learning_delivery_unknown','link_unavailable'].includes(e.message))throw e;}
   }
   return status();
  }finally{startPending=false;}
 }

 async function apply({id,previewHash,confirm}){
  if(confirm!==true)fail('knowledge_confirmation');
  if(applying||startPending)fail('whole_review_busy');
  applying=true;
  try{
   const run=load();
   if(!run||run.id!==id||run.cancelled)fail('whole_review_invalid');
   if(run.applying){
    if(run.applying!==previewHash)fail('knowledge_confirmation');
    const published=await receipt(run);
    if(published)return {status:'published',publication:published};
   }
   const ready=learning.wholeProgress(run.jobs);
   if(!await valid(run)||ready.some(j=>j.status!=='ready'))fail('knowledge_stale');
   const proposals=suggestions(run,ready);
   if(previewHash!==hash([run.id,run.snapshotId,run.controlHead,proposals]))fail('knowledge_confirmation');
   if(!proposals.categories.length&&!proposals.relations.length)fail('whole_review_empty');
   run.applying=previewHash;save(run);
   run.publication=await knowledge.publishReview(run,proposals);
   save(run);
   return {status:'published',publication:run.publication};
  }finally{applying=false;}
 }
 return {start,status,summary:()=>status(undefined,true),models,cancel,retry,apply,busy:()=>startPending||applying};
}
