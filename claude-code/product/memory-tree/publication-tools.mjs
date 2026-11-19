import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {factWindow} from './fact-window.mjs';
import {interpretation} from '../../../dist/plugin/claude-code/product/memory-tree/recall-reading.js';
import {normalizeTopic} from './retrieval.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sizeLimit=900000;
const invalid=()=>{throw Error('exchange_invalid');};
const leaf=path=>typeof path==='string'&&/^[a-z0-9-]+\/[a-z0-9-]+\.md$/.test(path)&&!path.startsWith('identity/');
function bounded(value,limit){if(typeof value!=='string'||!value.trim()||value.length>limit)invalid();return value;}
function sourceTime(t){if(t==null)return null;if(typeof t!=='string'&&typeof t!=='number')invalid();if(typeof t==='string'&&t.length>200)invalid();return t;}
function unpack(file){
 if(!file||file.format!=='fish-rings-text'||file.version!==1||Buffer.byteLength(JSON.stringify(file))>sizeLimit)invalid();
 const {checksum,...content}=file;if(checksum!==digest(content)||!Array.isArray(file.entries)||!file.entries.length||file.entries.length>100||!Array.isArray(file.sources)||file.sources.length>500)invalid();
 bounded(file.library,100);bounded(file.snapshotId,100);
 const sources=new Map(),paths=new Set(),used=new Set();
 for(const s of file.sources){bounded(s.id,160);bounded(s.text,262144);if(sources.has(s.id)||s.sha256!==createHash('sha256').update(s.text).digest('hex'))invalid();sources.set(s.id,s);}
 for(const n of file.entries){
  if(!leaf(n.path)||paths.has(n.path)||!Array.isArray(n.sourceIds)||!n.sourceIds.length||new Set(n.sourceIds).size!==n.sourceIds.length)invalid();
  if(n.reading!==undefined&&n.reading!=='guess')invalid();
  paths.add(n.path);bounded(n.title,150);bounded(n.text,65536);normalizeTopic(n.topic);factWindow(n.validity);sourceTime(n.originalTimestamp);
  for(const id of n.sourceIds){if(!sources.has(id))invalid();used.add(id);}
 }
 if(used.size!==sources.size)invalid();
 return file;
}

export function createPublicationTools(tree,db,dataHome){
 db.exec('CREATE TABLE IF NOT EXISTS exchange_identity(slot INTEGER PRIMARY KEY,id TEXT NOT NULL)');
 db.prepare('INSERT OR IGNORE INTO exchange_identity VALUES(1,?)').run(randomUUID());
 const library=db.prepare('SELECT id FROM exchange_identity WHERE slot=1').get().id;
 // A card can outlive its current path. Do not export identity material through a second leaf.
 function protectedIds(){
  const ids=new Set();
  for(const row of tree.db.prepare("SELECT DISTINCT json_extract(manifest_json,'$.profile.sourceEventId') AS id FROM publications").iterate())if(row.id)ids.add(row.id);
  for(const row of tree.db.prepare("SELECT DISTINCT s.value AS id FROM publications p,json_each(p.manifest_json,'$.nodes') n,json_each(n.value,'$.sourceIds') s WHERE json_extract(n.value,'$.provenance.kind')='role_card'").iterate())ids.add(row.id);
  return ids;
 }
 function ordinary(n,blocked){return leaf(n.path)&&!n.identityProfile&&n.provenance?.kind!=='role_card'&&n.originals.every(o=>!blocked.has(o.eventId));}

 async function exportFile({paths}){
  if(!Array.isArray(paths)||!paths.length||paths.length>100||new Set(paths).size!==paths.length)invalid();
  const head=await tree.head(),{view,entries}=await tree.openEntries();
  try{
   const blocked=protectedIds(),sources=new Map(),notes=[];
   for(const path of paths){
    const n=entries.find(n=>n.path===path);if(n?.status!=='ready'||!ordinary(n,blocked))throw Error('source_unavailable');
    for(const o of n.originals)sources.set(o.eventId,{id:o.eventId,text:o.text,sha256:createHash('sha256').update(o.text).digest('hex')});
    notes.push({path,title:n.title,topic:n.topic,text:n.body,...(interpretation({text:n.body,origin:n.provenance})?{reading:'guess'}:{}),sourceIds:n.originals.map(o=>o.eventId),originalTimestamp:sourceTime(n.provenance?.originalTimestamp),validity:n.validity??null});
   }
   const file={format:'fish-rings-text',version:1,library,snapshotId:view.snapshotId,exportedAt:new Date().toISOString(),entries:notes,sources:[...sources.values()]};file.checksum=digest(file);unpack(file);
   await tree.validateRequest(view.snapshotId,head);
   const dir=join(dataHome,'local-exports');mkdirSync(dir,{recursive:true});
   const location=join(dir,'memories-'+randomUUID()+'.json');writeFileSync(location,JSON.stringify(file),{encoding:'utf8',flag:'wx'});
   return {location,count:notes.length,sources:sources.size};
  }finally{if(view.viewId)await tree.release(view.viewId);}
 }

 function imported(checksum){
  // The import receipt and the new tree are committed in the same transaction.
  return tree.db.prepare("SELECT generation FROM publications WHERE json_extract(publication_info,'$.action')='exchange' AND json_extract(publication_info,'$.taskId')=? ORDER BY generation LIMIT 1").get(checksum);
 }
 async function preview({file}){
  unpack(file);const head=await tree.head(),p=tree.latest(),current=p?tree.manifest(p,{allFiles:false}).nodes:[],paths=new Set(current.map(n=>n.path));
  if(file.library===library){const blocked=protectedIds();for(const src of file.sources){const o=await tree.original(src.id);if(blocked.has(src.id)||o.corrected||o.text!==src.text)throw Error('source_unavailable');}}
  const base=p?.snapshot_id??null,conflicts=file.entries.filter(n=>paths.has(n.path)).map(n=>n.path);
  return {previewHash:digest([file.checksum,base,head]),snapshotId:base,generation:p?.generation??0,controlHead:head,conflicts,alreadyImported:!!imported(file.checksum),count:file.entries.length,sources:file.sources.length};
 }
 async function apply({file,previewHash,confirm}){
  if(confirm!==true)throw Error('knowledge_confirmation');const p=await preview({file});
  if(p.alreadyImported)return {repeated:true,generation:imported(file.checksum).generation};
  if(p.previewHash!==previewHash)throw Error('knowledge_stale');if(p.conflicts.length)throw Error('exchange_conflict');
  const ids=new Map();
  for(const s of file.sources){
   const id=file.library===library?s.id:(await tree.appendOriginal(s.text,'exchange:'+digest([file.library,s.id]),true)).eventId;
   const o=await tree.original(id);if(o.corrected||o.text!==s.text)throw Error('source_unavailable');ids.set(s.id,id);
  }
  const previous=tree.latest(),nodes=previous?tree.manifest(previous).nodes.map(({sha256,...n})=>n):[];
  const additions=file.entries.map(n=>({path:n.path,title:n.title,text:n.text,topic:normalizeTopic(n.topic),sourceIds:n.sourceIds.map(id=>ids.get(id)),validity:factWindow(n.validity),provenance:{kind:'portable_import',...(n.reading==='guess'?{classification:'interpretation'}:{}),originalChat:false,originalTimestamp:n.originalTimestamp??null,exchangeChecksum:file.checksum,exportLibrary:file.library,exportSnapshot:file.snapshotId,sourceKeys:n.sourceIds}}));
  if(await tree.head()!==p.controlHead)throw Error('knowledge_stale');
  const d=await tree.draft([...nodes,...additions],p.snapshotId);
  const r=await tree.review(d.candidateId);return tree.publish(r.reviewId,p.generation,{action:'exchange',taskId:file.checksum});
 }
 async function history({at,generation}){
  if((at!=null)===(generation!=null))throw Error('invalid_input');
  if(at!=null&&(typeof at!=='string'||!Number.isFinite(Date.parse(at))||!/(Z|[+-]\d\d:\d\d)$/.test(at)))throw Error('invalid_input');
  if(generation!=null&&(!Number.isSafeInteger(generation)||generation<1))throw Error('invalid_input');
  return tree.run(async()=>{
   const p=generation!=null?tree.db.prepare('SELECT * FROM publications WHERE generation=?').get(generation):tree.db.prepare("SELECT * FROM publications WHERE json_extract(publication_info,'$.at')<=? ORDER BY generation DESC LIMIT 1").get(new Date(at).toISOString());
   if(!p){const legacy=tree.db.prepare('SELECT 1 FROM publications WHERE publication_info IS NULL LIMIT 1').get();return {status:at!=null&&legacy?'unknown_time':'empty',entries:[]};}
   const head=await tree.head(),manifest=tree.manifest(p),id=randomUUID();
   tree.views.set(id,{p,manifest,handle:(await tree.pin()).readHandle});
   try{const entries=(await tree.collectEntries(id,manifest.verifiedFiles)).filter(n=>n.status==='ready').map(n=>({path:n.path,title:n.title,topic:n.topic,text:n.body,validity:n.validity??null}));
    if(await tree.head()!==head)throw Error('request_stale');
    return {status:'ready',generation:p.generation,snapshotId:p.snapshot_id,receipt:p.publication_info?JSON.parse(p.publication_info):null,entries};
   }finally{tree.views.delete(id);}
  });
 }
 async function validity({path,validity,expectedSnapshot,confirm}){
  if(confirm!==true||!leaf(path))throw Error('knowledge_confirmation');
  if(validity===undefined)throw Error('invalid_fact_window');
  const window=factWindow(validity),p=tree.latest();if(!p||p.snapshot_id!==expectedSnapshot)throw Error('knowledge_stale');
  const nodes=tree.manifest(p).nodes.map(({sha256,...n})=>n),n=nodes.find(n=>n.path===path);if(!n||n.provenance?.kind==='role_card')throw Error('source_unavailable');
  n.validity=window;const d=await tree.draft(nodes,expectedSnapshot),r=await tree.review(d.candidateId);return tree.publish(r.reviewId,p.generation,{action:'validity',taskId:d.candidateId});
 }
 // A restoration publishes a new leaf from an explicitly selected version; the
 // old Git commit and every unrelated leaf remain available.
 function previewLeaf({action,path,fromSnapshot,title,topic,expectedSnapshot}){
  return tree.run(async()=>{
   if(!leaf(path)||!['restore','move'].includes(action))throw Error('invalid_input');
   const current=tree.latest();if(!current||current.snapshot_id!==expectedSnapshot)throw Error('knowledge_stale');
   const now=tree.manifest(current,{allFiles:false}),live=now.nodes.find(n=>n.path===path);
   const from=action==='move'?current:tree.db.prepare('SELECT * FROM publications WHERE snapshot_id=?').get(fromSnapshot);
   if(!from)throw Error('source_unavailable');
   const old=tree.manifest(from,{allFiles:false}).nodes.find(n=>n.path===path);
   const protectedSources=protectedIds(),head=await tree.head(),handle=(await tree.pin()).readHandle;
   if(!old)throw Error('source_unavailable');
   for(const [row,n] of [[from,old],[current,live]]){
    if(!n)continue;
    if(n.provenance?.kind==='role_card'||n.sourceIds.some(id=>protectedSources.has(id)))throw Error('source_unavailable');
    if((await tree.sources(n.sourceIds,handle)).some(s=>s.effective?.corrected))throw Error('source_unavailable');
    tree.verifiedFiles(row,[n]);
   }
   const {sha256,...changed}=old;
   if(action==='move'){
    changed.title=bounded(title,120).trim();changed.topic=normalizeTopic(bounded(topic,160));
   }else if(live?.validity && JSON.stringify(live.validity)!==JSON.stringify(old.validity)){
    // A historical replacement never silently widens the live time window.
    changed.validity={state:'needs_check'};
   }
   if(action==='restore'&&live&&live.provenance?.readingRoot!==old.provenance?.readingRoot)throw Error('leaf_identity');
   if(live&&digest(changed)===digest(Object.fromEntries(Object.entries(live).filter(([key])=>key!=='sha256'))))throw Error('leaf_unchanged');
   if(head!==await tree.head())throw Error('knowledge_stale');
   const meta={action,path,from:from.snapshot_id,head};
   const nodes=now.nodes.filter(n=>n.path!==path).map(({sha256,...n})=>n);
   const draft=tree.saveDraft([...nodes,changed],expectedSnapshot,{leafRevision:meta,editedPaths:[path]});
   const show=n=>n?{title:n.title,text:n.text,topic:n.topic,validity:n.validity??null}:null;
   return {...draft,before:show(live),after:show(changed),action};
  });
 }
 async function confirmLeaf({candidateId,confirm}){
  if(confirm!==true||typeof candidateId!=='string'||!/^[a-f0-9]{64}$/.test(candidateId))throw Error('knowledge_confirmation');
  const receipt=()=>tree.run(()=>{
   const row=tree.db.prepare("SELECT * FROM publications WHERE json_extract(publication_info,'$.taskId')=? AND json_extract(publication_info,'$.action')='entry'").get(candidateId);
   if(!row)return null;
   const m=tree.manifest(row,{allFiles:false});
   if(!m.leafRevision||m.candidateId!==candidateId)throw Error('knowledge_stale');
   return {generation:row.generation,snapshotId:row.snapshot_id};
  });
  const already=await receipt();if(already)return already;
  try{
   const c=tree.candidate(candidateId),current=await tree.current();
   if(!c.leafRevision||c.baseSnapshotId!==current?.snapshotId||await tree.head()!==c.leafRevision.head)throw Error('knowledge_stale');
   const reviewed=await tree.review(candidateId);
   if(await tree.head()!==c.leafRevision.head)throw Error('knowledge_stale');
   const p=await tree.publish(reviewed.reviewId,current.generation,{action:'entry',taskId:candidateId});
   return {generation:p.generation,snapshotId:p.snapshotId};
  }catch(error){const also=await receipt();if(also)return also;throw error;}
 }
 return {exportFile,preview,apply,history,validity,previewLeaf,confirmLeaf};
}
