import {createHash} from 'node:crypto';
import {existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {remapReferences} from '../../../dist/plugin/claude-code/product/memory-tree/erasure-rows.js';
const hash=data=>createHash('sha256').update(data).digest('hex');

// Rebuild only from verified historical publications. Importing the old .git
// directory would keep unreachable blobs (including reviewed but unpublished drafts).
export async function rebuildHistory(old,fresh,evidence){
 const refs=new Map(),affectedCandidates=new Set(),publishedReviews=new Set();
 const drafts=join(old.root,'candidates'),reviews=join(old.root,'reviews');
 const remember=(dir,id,data)=>writeFileSync(join(fresh.root,dir,id+'.json'),JSON.stringify(data));
 const deleted=new Set(evidence.ids);
 const depends=node=>node.sourceIds.some(id=>deleted.has(id));
 const paths=new Set();
 for(const row of old.db.prepare('SELECT manifest_json FROM publications').iterate())
  for(const n of JSON.parse(row.manifest_json).nodes)if(depends(n))paths.add(n.path);
 function filterChange(record,nodes){
  const step=record.experienceChange;
  if(!step)return;
  const kept=new Set(nodes.map(n=>n.path));
  const outputs=step.outputs.filter(o=>kept.has(o.path)&&!deleted.has(o.sourceId));
  if(!outputs.length){delete record.experienceChange;return;}
  record.experienceChange={...step,outputs,inputs:step.inputs.filter(path=>!paths.has(path)||kept.has(path))};
  if(record.experienceChange.heardOrigin&&deleted.has(record.experienceChange.heardOrigin.sourceId))delete record.experienceChange.heardOrigin;
 }
 function editsErasedSource(c){
  const removed=c.nodes.filter(depends);
  if(!removed.length)return false;
  if(!c.baseSnapshotId)return true;
  const row=old.db.prepare('SELECT * FROM publications WHERE snapshot_id=?').get(c.baseSnapshotId);
  if(!row)throw Error('published_manifest_corrupt');
  const prior=new Map(old.manifest(row,{allFiles:false}).nodes.map(({sha256,...n})=>[n.path,JSON.stringify(n)]));
  return removed.some(n=>c.editedPaths?.includes(n.path)||prior.get(n.path)!==JSON.stringify(n));
 }
 function candidate(id){
  if(refs.has(id))return refs.get(id);
  const c=old.candidate(id),nodes=c.nodes.filter(n=>!depends(n));
  if(editsErasedSource(c))affectedCandidates.add(id);
  const next={...c,nodes};
  if(next.editedPaths)next.editedPaths=next.editedPaths.filter(x=>!paths.has(x));
  filterChange(next,nodes);
  if(next.leafRevision&&!nodes.some(n=>n.path===next.leafRevision.path))delete next.leafRevision;
  const rebuilt=remapReferences(next,refs),key=hash(JSON.stringify(rebuilt));
  refs.set(id,key);remember('candidates',key,rebuilt);return key;
 }
 let previous=null;
 for(const row of old.db.prepare('SELECT * FROM publications ORDER BY generation').iterate()){
  const m=old.manifest(row),nodes=m.nodes.filter(n=>!depends(n)),info=JSON.parse(row.publication_info??'null');
  const next={...m,nodes,candidateId:candidate(m.candidateId)};
  delete next.recallDelta; // The new index will use the verified files of the new history.
  filterChange(next,nodes);
  if(next.leafRevision&&!nodes.some(n=>n.path===next.leafRevision.path))delete next.leafRevision;
  if(next.profile&&deleted.has(next.profile.sourceEventId))throw Error('removal_identity');
  const clean=remapReferences(next,refs);
  const text=JSON.stringify(clean),digest=hash(text),files=nodes.map(n=>['MEMORY/'+n.path,m.verifiedFiles.get(n.path)]);
  const tree=fresh.treeObject([...files,['manifest.json',text]]);
  const commit=fresh.git(['commit-tree',tree,...(previous?['-p',previous.commit]:[]),'-m','Reviewed publication '+row.generation]);
  const id=hash(JSON.stringify(['owner-test',commit,'memory-tree-v0',digest]));
  fresh.git(['update-ref','refs/memfs/published/'+id,commit]);
  if(info?.reviewId&&existsSync(join(reviews,info.reviewId+'.json'))){
   const original=JSON.parse(readFileSync(join(reviews,info.reviewId+'.json'),'utf8'));
   remember('reviews',info.reviewId,{...original,candidateId:clean.candidateId,commit,manifestText:text,manifestSha:digest,baseSnapshotId:previous?.id??null});
   publishedReviews.add(info.reviewId);
  }
  fresh.db.prepare('INSERT INTO publications(generation,snapshot_id,commit_sha,manifest_json,manifest_sha,publication_info) VALUES(?,?,?,?,?,?)')
   .run(row.generation,id,commit,text,digest,info&&JSON.stringify({...info,previous:previous?.id??null}));
  refs.set(row.snapshot_id,id);refs.set(row.commit_sha,commit);previous={id,commit};
 }
 for(const f of readdirSync(drafts)){
  if(!/^[a-f0-9]{64}\.json$/.test(f))throw Error('erasure_schema');
  const id=f.slice(0,-5);
  if(refs.has(id))continue;
  if(editsErasedSource(old.candidate(id))){affectedCandidates.add(id);continue;}
  candidate(id);
 }
 // Published candidates have replacements; an old proposal must never be
 // allowed to publish a filtered candidate silently without a new preview.
 for(const id of affectedCandidates)evidence.mark(id);
 for(const f of readdirSync(reviews)){
  const id=f.slice(0,-5);if(publishedReviews.has(id))continue;
  const review=JSON.parse(readFileSync(join(reviews,f),'utf8'));
  const updated=refs.get(review.candidateId),base=refs.get(review.baseSnapshotId)??review.baseSnapshotId;
  if(updated&&!affectedCandidates.has(review.candidateId)&&base===(fresh.latest()?.snapshot_id??null)){
   // Validate the draft against surviving originals and current restrictions.
   // Only a fresh positive review can be used, even when the edited leaf survived.
   try{const receipt=await fresh.review(updated);refs.set(id,receipt.reviewId);continue;}
   catch(error){if(!['source_unavailable','source_corrected_needs_revision','base_changed'].includes(error.message))throw error;}
  }
  evidence.mark(id);
 }
 for(const path of paths)evidence.paths.add(path);
 return refs;
}