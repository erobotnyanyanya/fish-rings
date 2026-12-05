import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {importedSummaryScope,makeTopicSummaries,SUMMARY_SCOPES} from './topic-summary-plan.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const folderName=/^FishRings-Memory-Drafts-\d{8}-\d{6}$/u;
const hexadecimal=/^[a-f0-9]{64}$/u;
const documentPath=/^草稿\/(?:主人私聊|群聊导出|归属待核实)\/[\p{L}\p{M}\p{N}][^\\/\u0000-\u001f]{0,95}\.md$/u;
const sourceIndex='出处索引.jsonl';
const maxDraft=180000;
const fail=(message='topic_documents_invalid')=>{throw Error(message);};

export function createTopicDocuments(tree,db,topicSummaries,dataHome){
 db.exec(`CREATE TABLE IF NOT EXISTS topic_document_bundle(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS topic_documents(id TEXT PRIMARY KEY,data TEXT NOT NULL)`);
 const root=join(dataHome,'pending-topic-drafts');
 const bundle=()=>JSON.parse(db.prepare('SELECT data FROM topic_document_bundle WHERE slot=1').get()?.data??'null');
 const document=id=>JSON.parse(db.prepare('SELECT data FROM topic_documents WHERE id=?').get(id)?.data??'null');
 let attaching=false;

 async function active(){
  const b=bundle();if(!b)return null;
  const current=await topicSummaries.documentBase();
  return current?.previewHash===b.previewHash&&current.snapshotId===b.snapshotId?b:null;
 }

 async function status(){
  const b=await active();
  if(!b)return {status:bundle()?'stale':'empty'};
  return {status:'preview',id:b.id,originals:b.originals,counts:b.counts,documents:b.documents,zipSha256:b.zipSha256};
 }

 async function originalCatalog(){
  const b=await active();
  if(!b)return null;
  return {id:b.id,snapshotId:b.snapshotId,controlHead:b.controlHead,originals:b.originals,documents:b.documents,
   items:b.documents.flatMap(card=>{
    const file=document(card.id);
    return file.sources.map(source=>({...source,documentId:card.id,scope:card.scope,speaker:card.scope==='qq'?card.label:null}));
   })};
 }

 async function attach({id,previewHash,zipSha256}){
  if(attaching||!folderName.test(id??'')||!hexadecimal.test(zipSha256??''))fail();
  attaching=true;
  try{
   const base=await topicSummaries.documentBase();
   if(!base||base.previewHash!==previewHash)fail('request_stale');
   const previous=await active();
   if(previous?.id===id&&previous.zipSha256===zipSha256)return status();
   const folder=join(root,id);
   const sums=new Map();
   for(const line of (await readFile(join(folder,'SHA256SUMS.txt'),'utf8')).trimEnd().split(/\r?\n/u)){
    const matched=/^([a-f0-9]{64})  (.+)$/u.exec(line);
    if(!matched||sums.has(matched[2]))fail();
    sums.set(matched[2],matched[1]);
   }
   const read=async path=>{
    const bytes=await readFile(join(folder,...path.split('/')));
    if(digest(bytes)!==sums.get(path))fail();
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
   };
   const index=(await read(sourceIndex)).trimEnd().split(/\r?\n/u).map(line=>JSON.parse(line));
   const {view,entries}=await tree.openEntries(base.snapshotId);
   if(view.status!=='ready')fail('request_stale');
   const groups=new Map(),covered=new Set();
   try{
    const byPath=new Map(entries.filter(entry=>importedSummaryScope(entry)).map(entry=>[entry.path,entry]));
    if(index.length!==byPath.size)fail();
    const decisions=new Map((base.decisions??[]).map(row=>[row.path,row]));
    for(const row of index){
     const entry=byPath.get(row.memoryPath),scope=entry&&importedSummaryScope(entry);
     if(!entry||entry.status!=='ready'||covered.has(row.memoryPath)||row.scope!==SUMMARY_SCOPES[scope]||
      !documentPath.test(row.draftPath??'')||!row.draftPath.startsWith('草稿/'+row.scope+'/')||
      !Array.isArray(row.originals)||row.originals.length!==entry.originals.length)fail();
     const [card]=makeTopicSummaries([entry],decisions).cards;
     if(!card||row.topic!==card.topic||row.speaker!==card.speaker)fail();
     covered.add(row.memoryPath);
     const groupLabel=scope==='owner'?card.topic:scope==='qq'?card.speaker??'署名待核实':'归属待核实';
     const group=groups.get(row.draftPath)??{scope,label:groupLabel,sources:[]};
     if(group.scope!==scope||group.label!==groupLabel)fail();
     const match=new Map(entry.originals.map(o=>[o.eventId,o]));
     const unique=new Set();
     for(const original of row.originals){
      const item=match.get(original.id);
      if(!item||unique.has(original.id)||original.path!=='原文/'+row.scope+'/'+original.id+'.txt'||
       !hexadecimal.test(original.sha256)||digest(item.text)!==original.sha256||sums.get(original.path)!==original.sha256)fail();
      unique.add(original.id);
      group.sources.push({path:entry.path,title:entry.title,topic:card.topic,sourceId:original.id,offlinePath:original.path});
     }
     groups.set(row.draftPath,group);
    }
   }finally{await tree.release(view.viewId);}
   if([...sums.keys()].filter(path=>documentPath.test(path)).length!==groups.size)fail();
   const counts={owner:0,qq:0,emotion:0},prepared=[];
   const groupIds=new Set();
   for(const [path,g] of groups){
    const groupId=JSON.stringify([g.scope,g.label]);
    if(groupIds.has(groupId))fail();groupIds.add(groupId);
    const text=await read(path);
    if(!text.trim()||text.length>maxDraft)fail();
    // The bundle’s offline links are checked again against the verified source list.
    const listed=new Set([...text.matchAll(/\]\((\.\.\/\.\.\/[^()\s]+\.txt)\)/gu)].map(m=>decodeURIComponent(m[1].slice(6))));
    if(g.sources.some(s=>!listed.has(s.offlinePath)))fail();
    const card={id:digest(path).slice(0,24),path,scope:g.scope,label:g.label,count:new Set(g.sources.map(s=>s.path)).size};
    counts[g.scope]+=card.count;
    prepared.push({card,text,sources:g.sources,revision:1,sha256:digest(text)});
   }
   prepared.sort((a,b)=>Object.keys(counts).indexOf(a.card.scope)-Object.keys(counts).indexOf(b.card.scope)||a.card.path.localeCompare(b.card.path,'zh-CN',{numeric:true}));
   if((await topicSummaries.documentBase())?.previewHash!==previewHash)fail('request_stale');
   const next={id,previewHash,zipSha256,snapshotId:base.snapshotId,controlHead:base.controlHead,counts,originals:covered.size,
    documents:prepared.map(doc=>doc.card)};
   db.transaction(()=>{
    db.prepare('DELETE FROM topic_documents').run();
    const save=db.prepare('INSERT INTO topic_documents VALUES(?,?)');
    for(const item of prepared)save.run(item.card.id,JSON.stringify(item));
    db.prepare('INSERT OR REPLACE INTO topic_document_bundle VALUES(1,?)').run(JSON.stringify(next));
   })();
   return status();
  }finally{attaching=false;}
 }

 async function selected({bundleId,id}){
  const b=await active();
  const d=b?.id===bundleId&&document(id);
  if(!d)fail('request_stale');
  return {b,d};
 }
 async function read({bundleId,id}){
  const {d}=await selected({bundleId,id});return d;
 }
 return {attach,read,active,originalCatalog};
}
