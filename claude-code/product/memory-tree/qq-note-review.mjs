import {createHash} from 'node:crypto';

const pageSize=5;
const pathFor=id=>'companion-notes/'+createHash('sha256').update(id).digest('hex')+'.md';

export function createQqNoteReview(tree,db,scope){
 const page=db.prepare('SELECT rowid AS seq,source_id AS id,recorded_at AS at FROM qq_note_sources WHERE owner_scope=? AND rowid<? ORDER BY rowid DESC LIMIT 24');
 const owned=db.prepare('SELECT 1 FROM qq_note_sources WHERE source_id=? AND owner_scope=?');

 // Include exact copies previously saved via the ordinary editor.
 function publishedNotes(publication){
  const paths=new Map(),copies=new Map();
  const nodes=publication?tree.manifest(publication,{allFiles:false}).nodes:[];
  for(const n of nodes){
   paths.set(n.path,n.sourceIds);
   if(n.sourceIds.length!==1)continue;
   const [id]=n.sourceIds;
   if(!copies.has(id))copies.set(id,new Set());
   copies.get(id).add(n.text);
  }
  return {paths,copies};
 }
 function joined(index,id,body){
  return index.paths.get(pathFor(id))?.includes(id)||index.copies.get(id)?.has(body)||false;
 }

 async function list(before=Number.MAX_SAFE_INTEGER){
  if(!Number.isSafeInteger(before)||before<1)throw Error('invalid_input');
  if(!scope)return {items:[],next:null};
  return tree.run(async()=>{
   const current=tree.latest(),published=publishedNotes(current);
   const head=await tree.head(),{readHandle}=await tree.pin(),items=[];
   let cursor=before,more=false;
   while(!more){
    const rows=page.all(scope,cursor);
    for(const row of rows){
     cursor=row.seq;
     let original;
     try{[original]=await tree.sources([row.id],readHandle);}
     catch(e){if(e.message==='source_unavailable')continue;throw e;}
     if(original.effective?.corrected||original.speaker!=='qq-companion')continue;
     if(items.length===pageSize){more=true;break;}
     const text=Buffer.from(original.payload.bytesBase64,'base64').toString('utf8');
     items.push({...row,text,joined:joined(published,row.id,text)});
    }
    if(rows.length<24)break;
   }
   if(await tree.head()!==head)throw Error('request_stale');
   return {items,next:more?items.at(-1).seq:null};
  });
 }

 async function accept({sourceId,confirm}){
  if(confirm!==true)throw Error('maintenance_confirmation');
  if(typeof sourceId!=='string'||!scope||!owned.get(sourceId,scope))throw Error('source_unavailable');
  const source=await tree.original(sourceId);
  if(source.corrected)throw Error('source_corrected_needs_revision');
  const base=await tree.run(()=>{
   const current=tree.latest(),published=publishedNotes(current);
   const already=joined(published,sourceId,source.text);
   if(!already&&published.paths.has(pathFor(sourceId)))throw Error('publication_conflict');
   return {snapshotId:current?.snapshot_id??null,generation:current?.generation??0,joined:already};
  });
  if(base.joined)return {joined:true,repeated:true};
  const title=Array.from(source.text.split(/\r?\n/u)[0]).slice(0,42).join('');
  const node={path:pathFor(sourceId),title,text:source.text,sourceIds:[sourceId],topic:'伙伴随手记',
   provenance:{kind:'companion_note',name:'小鲸鱼的随手记',speaker:'qq-companion',scope:'owner',audience:'owner-private',transformation:'主人选入记忆树，保留小鲸鱼写下的原文'}};
  const draft=await tree.draftEntry(node,base.snapshotId);
  const review=await tree.review(draft.candidateId);
  await tree.publish(review.reviewId,base.generation,{action:'entry',taskId:node.path});
  return {joined:true,repeated:false};
 }
 return {list,accept,joined,publication:()=>tree.run(()=>publishedNotes(tree.latest()))};
}
