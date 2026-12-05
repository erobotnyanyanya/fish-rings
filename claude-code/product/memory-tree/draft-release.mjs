import {createHash} from 'node:crypto';

const releasePrefix='draft-events/';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const plain=v=>String(v).replace(/[\r\n]+/gu,' ').replace(/[\\[\]<>*_]/gu,'\\$&');
const unavailable=()=>{throw Error('draft_release_unavailable');};

// A release of selected excerpts preserves the evidence and the draft library.
// Admit that one publication transition when reading previews pinned to its predecessor.
export async function validateDraftSnapshot(tree,snapshotId,controlHead){
 const current=await tree.current();
 if(!current)throw Error('request_stale');
 if(current.snapshotId!==snapshotId){
  const released=await tree.run(()=>tree.db.prepare('SELECT publication_info FROM publications WHERE snapshot_id=?').get(current.snapshotId));
  const change=JSON.parse(released?.publication_info??'null');
  if(change?.previous!==snapshotId||change.action!=='knowledge'||change.taskId!==releasePrefix+snapshotId)throw Error('request_stale');
 }
 return tree.validateRequest(current.snapshotId,controlHead);
}

export function createDraftRelease(tree,{workspace,refinement}){
 let busy=false;
 async function inspect(){
  const catalog=await workspace.catalog(),current=await tree.current();
  if(!catalog||!current)unavailable();
  const control=await tree.head(),revision=await workspace.revision();
  const events=(await refinement.reviewedEvents(catalog.id)).filter(e=>/^[a-z0-9-]+$/u.test(e.id));
  const files=new Map(),nodes=[];
  for(const e of events){
   const card=catalog.documents.find(d=>d.id===e.documentId&&d.scope===e.scope);
   if(!card||!['owner','qq'].includes(e.scope))unavailable();
   const ref={bundleId:catalog.id,id:card.id};
   if(!files.has(card.id))files.set(card.id,await workspace.read(ref));
   const file=files.get(card.id);
   const marker='<!-- fish-rings-event:'+e.id+' -->';
   const section=file.text.split(/(?=^#{1,3} )/mu).find(s=>s.split(/\r?\n/u).includes(marker));
   if(!section?.startsWith('### '+plain(e.title)+'\n')||!section.includes('\n'+plain(e.summary)+'\n'))continue;
   const rows=e.sources.map(s=>({citation:s,row:file.sources.find(r=>r.sourceId===s.sourceId)}));
   if(rows.length<2||new Set(rows.map(r=>r.citation.sourceId)).size!==rows.length)unavailable();
   const witnesses=[];
   for(const {citation,row} of rows){
    const link=row&&'../../'+row.offlinePath.split('/').map(encodeURIComponent).join('/');
    if(!row||!section.includes('\n> '+plain(citation.quote)+'\n')||!section.includes('\n- [原话]('+link+')'))unavailable();
    const original=await workspace.original({...ref,path:row.path,sourceId:row.sourceId});
    if(!original.text.includes(citation.quote))unavailable();
    witnesses.push({sourceId:row.sourceId,path:row.path,quote:citation.quote});
   }
   nodes.push({path:'confirmed/'+e.id+'.md',title:e.title,text:e.summary,topic:card.label,
    sourceIds:witnesses.map(s=>s.sourceId),
    provenance:{kind:'confirmed_draft_event',scope:e.scope,audience:e.scope==='owner'?'owner-private':'owner-review',
     originalChat:false,draftRevision:file.revision,witnesses}});
  }
  if(!nodes.length)return {status:'empty',generation:current.generation,items:[]};
  const saved=await tree.run(()=>tree.manifest(tree.latest(),{allFiles:false}).nodes);
  const same=(a,b)=>a&&a.provenance?.kind==='confirmed_draft_event'&&digest({title:a.title,text:a.text,sourceIds:a.sourceIds,provenance:a.provenance})===
   digest({title:b.title,text:b.text,sourceIds:b.sourceIds,provenance:b.provenance});
  for(const n of nodes){
   const old=saved.find(s=>s.path===n.path);
   if(old&&old.provenance?.kind!=='confirmed_draft_event')unavailable();
  }
  await tree.validateRequest(current.snapshotId,control);
  if(await workspace.revision()!==revision)throw Error('request_stale');
  const items=nodes.map(n=>({path:n.path,title:n.title,scope:n.provenance.scope,originals:n.sourceIds.length}));
  if(nodes.every(n=>same(saved.find(s=>s.path===n.path),n)))return {status:'published',generation:current.generation,snapshotId:current.snapshotId,items};
  return {status:'preview',generation:current.generation,snapshotId:current.snapshotId,revision,items,previewHash:digest([current,control,revision,nodes]),nodes,control,saved};
 }
 async function status(){
  const {nodes,control,saved,...r}=await inspect();return r;
 }
 async function publish({previewHash,generation,confirmed}={}){
  if(confirmed!==true||typeof previewHash!=='string'||!Number.isSafeInteger(generation))throw Error('knowledge_confirmation');
  if(busy)throw Error('topic_summary_busy');
  busy=true;
  try{
   const plan=await inspect();
   if(plan.status!=='preview'||plan.previewHash!==previewHash||plan.generation!==generation)throw Error('request_stale');
   const included=new Set(plan.nodes.map(n=>n.path));
   const {candidateId}=await tree.draft([...plan.saved.filter(n=>!included.has(n.path)).map(({sha256,...n})=>n),...plan.nodes],plan.snapshotId);
   const {reviewId}=await tree.review(candidateId);
   await tree.validateRequest(plan.snapshotId,plan.control);
   if(await workspace.revision()!==plan.revision)throw Error('request_stale');
   const receipt=await tree.publish(reviewId,generation,{action:'knowledge',taskId:releasePrefix+plan.snapshotId});
   return {status:'published',...receipt,items:plan.items};
  }finally{busy=false;}
 }
 return {status,publish};
}

