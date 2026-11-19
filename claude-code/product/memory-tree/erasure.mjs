import Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {basename,dirname,join,resolve,relative,isAbsolute,sep} from 'node:path';
import {existsSync,chmodSync,lstatSync,mkdirSync,readdirSync,renameSync,unlinkSync,rmdirSync,openSync,readSync,fsyncSync,closeSync,realpathSync} from 'node:fs';
import {MemoryTree} from './index.mjs';
import {rebuildHistory} from './erasure-history.mjs';
import {ErasureEvidence,scrubReceipts,remapStoredReferences,tableExists,erasedOperationHash} from '../../../dist/plugin/claude-code/product/memory-tree/erasure-rows.js';
const hash=value=>createHash('sha256').update(value).digest('hex');
const components=['owner/archive.sqlite','owner/publication.sqlite','owner/workbench.sqlite','ordinary-conversation.sqlite','onebot-ledger.sqlite','owner/memory.git','owner/candidates','owner/reviews','owner/archive-trace.jsonl','owner/archive-stderr.log','owner/workbench-errors.log'];
const journalFile=home=>join(dirname(home),'.fish-rings-erasure-'+hash(resolve(home)).slice(0,24)+'.sqlite');
const openDb=path=>new Database(path,{fileMustExist:true});
function journal(home){
 const db=new Database(journalFile(home));db.pragma('journal_mode=DELETE');db.pragma('synchronous=EXTRA');
 db.exec('CREATE TABLE IF NOT EXISTS operation(slot INTEGER PRIMARY KEY CHECK(slot=1),id TEXT NOT NULL,sources TEXT NOT NULL,phase TEXT NOT NULL,components TEXT,installed_hashes TEXT,preview_hash TEXT)');
 return db;
}
// Held through the entire close / offline rebuild / reopen sequence. SQLite
// releases the operating-system lock even if the owning process is killed.
export function libraryLease(home){
 mkdirSync(dirname(home),{recursive:true});
 const db=new Database(journalFile(home)+'.lock.sqlite',{timeout:0});
 try{db.exec('BEGIN IMMEDIATE');}catch{db.close();throw Error('library_busy');}
 return {home:resolve(home),close:()=>{if(db.open)db.close();}};
}
export function erasurePending(home){
 if(!existsSync(journalFile(home)))return false;
 const db=journal(home);try{return !!db.prepare("SELECT 1 FROM operation WHERE phase<>'done'").get();}finally{db.close();}
}
export function completedErasure(home,id,previewHash){
 if(!existsSync(journalFile(home))||typeof previewHash!=='string')return null;
 const db=journal(home);
 try{
  const record=db.prepare("SELECT json_array_length(sources) AS originals FROM operation WHERE phase='done' AND id=? AND preview_hash=?").get(id,previewHash);
  return record?{id,scope:'current',status:'done',originals:record.originals,oldBackups:'recoverable'}:null;
 }finally{db.close();}
}
export function beginErasure(home,id,sources,previewHash){
 if(!/^[a-f0-9-]{36}$/.test(id)||!Array.isArray(sources)||!sources.length||sources.some(s=>typeof s!=='string'||!s))throw Error('erasure_request');
 const db=journal(home);
 try{db.transaction(()=>{
  const old=db.prepare('SELECT * FROM operation').get();
  if(old?.id===id){if(old.sources!==JSON.stringify(sources))throw Error('erasure_request');return;}
  if(old&&old.phase!=='done')throw Error('erasure_pending');
  db.prepare("INSERT OR REPLACE INTO operation(slot,id,sources,phase) VALUES(1,?,?,'prepared')").run(id,JSON.stringify(sources));
  db.prepare('UPDATE operation SET preview_hash=? WHERE slot=1').run(previewHash??null);
 })();}finally{db.close();}
}
function checkPath(root,path){
 root=resolve(root);path=resolve(path);const sub=relative(root,path);
 if(!sub||isAbsolute(sub)||sub==='..'||sub.startsWith('..\\')||sub.startsWith('../')||realpathSync.native(root).toLowerCase()!==root.toLowerCase())throw Error('erasure_path');
 let item=root;for(const name of sub.split(/[\\/]/)){item=join(item,name);if(existsSync(item)&&lstatSync(item).isSymbolicLink())throw Error('erasure_path');}
 return path;
}
function walk(root,path,visit){
 checkPath(root,path);const stat=lstatSync(path);
 if(stat.isDirectory()){for(const name of readdirSync(path))walk(root,join(path,name),visit);}else if(!stat.isFile())throw Error('erasure_path');
 visit(path,stat);
}
function discard(home,work){
 if(!existsSync(work))return;
 if(dirname(work)!==home||!/^\.fish-rings-erasing-[a-f0-9-]{36}$/.test(basename(work)))throw Error('erasure_path');
 // Electron on Windows cannot recursively remove Git's read-only loose
 // objects. Verify the whole quarantine before removing its first entry.
 walk(home,work,()=>{});
 walk(home,work,(path,stat)=>{
  if(stat.isDirectory()){rmdirSync(path);return;}
  try{unlinkSync(path);}catch(error){
   if(process.platform!=='win32'||error.code!=='EPERM'||stat.nlink!==1)throw error;
   chmodSync(path,0o600);unlinkSync(path);
  }
 });
}
function componentHash(root,path){
 if(!existsSync(path))return null;
 const digest=createHash('sha256'),buffer=Buffer.allocUnsafe(65536);
 function item(file){
  checkPath(root,file);
  const stat=lstatSync(file);
  digest.update(JSON.stringify([relative(path,file).split(sep).join('/'),stat.isDirectory()?'d':'f',stat.isDirectory()?0:stat.size])+'\n');
  if(stat.isDirectory()){for(const name of readdirSync(file).sort())item(join(file,name));return;}
  if(!stat.isFile())throw Error('erasure_path');
  const fd=openSync(file,'r');try{let n;while((n=readSync(fd,buffer,0,buffer.length,null))>0)digest.update(buffer.subarray(0,n));}finally{closeSync(fd);}
 }
 item(path);return digest.digest('hex');
}
function syncDir(dir){
 try{const fd=openSync(dir,'r');try{fsyncSync(fd);}finally{closeSync(fd);}}catch(e){if(process.platform!=='win32'||!['EPERM','EISDIR','EINVAL','EACCES','EBADF'].includes(e.code))throw e;}
}
function checkedDb(path){
 const db=openDb(path);
 if(db.pragma('integrity_check',{simple:true})==='ok')return db;
 db.close();throw Error('erasure_database');
}
function projectArchive(source,dest,pub,oldPub,sources,evidence){
 pub.exec('CREATE TABLE IF NOT EXISTS erased_operations(source TEXT PRIMARY KEY,operation_hash TEXT NOT NULL UNIQUE)');
 const keepOp=pub.prepare('INSERT OR IGNORE INTO erased_operations VALUES(?,?)');
 if(tableExists(oldPub,'erased_operations'))for(const r of oldPub.prepare('SELECT * FROM erased_operations').iterate())keepOp.run(r.source,r.operation_hash);
 for(const id of sources){
  const row=source.prepare("SELECT payload_bytes,identity_key FROM archive_log WHERE event_id=? AND kind='original'").get(id);
  if(!row||!row.identity_key.startsWith('lo:'))throw Error('erasure_source');
  const operation=JSON.parse(row.identity_key.slice(3)).localOperationId;
  keepOp.run(id,erasedOperationHash(operation));
  const text=row.payload_bytes.toString('utf8');evidence.phrases.add(text);evidence.phrases.add(row.payload_bytes.toString('base64'));
  let value;try{value=JSON.parse(text);}catch{}
  if(value?.format==='dsh-observed-turn-v1'){
   for(const line of value.dialogue??[])if(line.role==='user'&&typeof line.text==='string')evidence.phrases.add(line.text);
   const job=hash(JSON.stringify({channel:value.channel,turnKey:value.turnKey}));
   if(operation==='post-turn-'+job){
    evidence.mark(job);evidence.jobs.add(job);evidence.mark(value.turnKey);
    if(value.turnKey.startsWith(value.channel+':')){evidence.sessions.add(value.channel);evidence.mark(value.turnKey.split(':').at(-1));}
   }
  }
 }
 const fields=source.pragma('table_info(archive_log)').map(f=>f.name);
 if(fields.join()!==dest.pragma('table_info(archive_log)').map(f=>f.name).join())throw Error('erasure_schema');
 const selected=new Set(sources),insert=dest.prepare('INSERT INTO archive_log VALUES('+fields.map(()=>'?').join(',')+')');
 dest.transaction(()=>{
  for(const row of source.prepare('SELECT * FROM archive_log ORDER BY log_seq').iterate()){
   if(selected.has(row.event_id))continue;
   if(!['original','control'].includes(row.kind))throw Error('erasure_schema');
   insert.run(...fields.map(k=>row[k]));
  }
  const meta=dest.prepare('INSERT OR REPLACE INTO store_meta VALUES(?,?)');
  for(const {key,value} of source.prepare('SELECT * FROM store_meta').iterate())meta.run(key,value);
 })();
}
async function build(home,stage,sources,id,checkpoint){
 const owner=join(home,'owner'),freshRoot=join(stage,'owner');
 const old=await MemoryTree.open(owner,{dataHome:home,waitForPreviousWriter:true});
 try{
  // A final committed control anchors the original log high-water even if the
  // erased source was the most recent event. Reuse the same key after a crash.
  for(const [i,source] of sources.entries())await old.restrict(source,id+'-'+i);
  const empty=await MemoryTree.create(freshRoot,{dataHome:stage});await empty.close();
  const evidence=new ErasureEvidence(sources);
  const handles=[];let beforeHead;
  try{
   const checked=path=>{const db=checkedDb(path);handles.push(db);return db;};
   const src=checked(join(owner,'archive.sqlite')),dst=checked(join(freshRoot,'archive.sqlite')),pub=checked(join(freshRoot,'publication.sqlite'));
   const first=src.prepare("SELECT control_position FROM archive_log WHERE kind='control' AND json_extract(substr(identity_key,4),'$.operationId')=?").get(id+'-0');
   if(!first)throw Error('erasure_verify');beforeHead=String(first.control_position-1);
   projectArchive(src,dst,pub,old.db,sources,evidence);
  }finally{for(const db of handles.reverse())db.close();}
  checkpoint('archive-copied');
  const fresh=await MemoryTree.open(freshRoot,{dataHome:stage});
  try{
   const refs=await rebuildHistory(old,fresh,evidence),receipts=[];
   try{
    for(const name of ['owner/workbench.sqlite','ordinary-conversation.sqlite','onebot-ledger.sqlite']){
     const path=join(home,name);
     if(!existsSync(path))continue;
     const src=checkedDb(path);
     try{src.prepare('VACUUM INTO ?').run(join(stage,name));}finally{src.close();}
     const db=checkedDb(join(stage,name));db.pragma('secure_delete=ON');receipts.push(db);
    }
    scrubReceipts(receipts,evidence);
    const work=receipts[0],afterHead=await fresh.head();
    // Only this contiguous sequence of deletion controls is being carried over.
    // Preserve the original evaluation input and the head it actually observed.
    if(BigInt(afterHead)-BigInt(beforeHead)!==BigInt(sources.length))throw Error('erasure_control_changed');
    if(tableExists(work,'companion_evaluations'))work.prepare("UPDATE companion_evaluations SET data=json_set(data,'$.diaryRecheckedHead',?) WHERE COALESCE(json_extract(data,'$.diaryRecheckedHead'),json_extract(data,'$.previous.controlHead'))=?").run(afterHead,beforeHead);
    if(tableExists(work,'maintenance_jobs'))work.prepare("UPDATE maintenance_jobs SET data=json_set(data,'$.controlHead',?) WHERE json_extract(data,'$.controlHead')=? AND json_extract(data,'$.status')='prepared' AND json_extract(data,'$.previewHash') IS NULL").run(afterHead,beforeHead);
    work.exec('CREATE TABLE IF NOT EXISTS carried_stops(source_id TEXT PRIMARY KEY,operation_id TEXT NOT NULL)');
    for(const [i,source] of sources.entries())work.prepare('INSERT OR IGNORE INTO carried_stops VALUES(?,?)').run(source,id+'-'+i);
    if(tableExists(work,'full_backups')){
     work.prepare("UPDATE full_backups SET data=json_set(data,'$.beforePermanentDeletion',json('true'))").run();
     work.exec('DELETE FROM backup_retention');
    }
    for(const db of receipts){
     remapStoredReferences(db,refs);db.exec('VACUUM');
     if(db.pragma('integrity_check',{simple:true})!=='ok')throw Error('erasure_database');
    }
   }finally{for(const db of receipts.reverse())db.close();}
   for(const row of fresh.db.prepare('SELECT * FROM publications ORDER BY generation').iterate())fresh.manifest(row);
   // Check existing unrelated stops too. Preserve them through repeated erasures.
   if(tableExists(old.db,'recall_stopped')){
    fresh.db.exec('CREATE TABLE IF NOT EXISTS recall_stopped(source TEXT PRIMARY KEY)');
    for(const r of old.db.prepare('SELECT source FROM recall_stopped').iterate())fresh.db.prepare('INSERT OR IGNORE INTO recall_stopped VALUES(?)').run(r.source);
   }
   for(const source of sources){
    const result=await fresh.archiveAvailability([source]);
    if(result.readable||result.restricted)throw Error('erasure_verify');
   }
  }finally{await fresh.close();}
 }finally{await old.close();}
}
export async function resumeErasure(home,checkpoint=()=>{}){
 home=resolve(home);if(!existsSync(journalFile(home)))return null;
 const db=journal(home);
 try{
  const row=db.prepare('SELECT * FROM operation').get();if(!row)return null;
  const {id}=row,sources=JSON.parse(row.sources);
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error('erasure_request');
  const work=checkPath(home,join(home,'.fish-rings-erasing-'+id)),stage=join(work,'next'),previous=join(work,'previous');
  const phase=name=>{db.prepare('UPDATE operation SET phase=? WHERE slot=1').run(name);row.phase=name;checkpoint(name);};
  if(row.phase==='prepared'){
   for(const name of components){
    const path=checkPath(home,join(home,name));if(existsSync(path))walk(home,path,()=>{});
   }
   discard(home,work);mkdirSync(stage,{recursive:true});
   await build(home,stage,sources,id,checkpoint);
   for(const name of components.filter(n=>n.endsWith('.sqlite')))for(const suffix of ['-wal','-shm','-journal']){
    if(existsSync(join(home,name)+suffix)||existsSync(join(stage,name)+suffix))throw Error('erasure_database_busy');
   }
   mkdirSync(join(previous,'owner'),{recursive:true});
   walk(home,work,(p,s)=>{if(s.isDirectory())syncDir(p);else{chmodSync(p,0o600);const fd=openSync(p,'r+');try{fsyncSync(fd);}finally{closeSync(fd);}}});
   row.components=JSON.stringify(components.filter(name=>existsSync(join(home,name))));row.installed_hashes=JSON.stringify(components.map(name=>componentHash(home,join(stage,name))));
   db.prepare('UPDATE operation SET components=?,installed_hashes=? WHERE slot=1').run(row.components,row.installed_hashes);
   phase('installing');
  }
  if(row.phase==='installing'){
   for(const name of components){
    const path=checkPath(home,join(home,name)),before=checkPath(home,join(previous,name)),after=checkPath(home,join(stage,name));
    if(JSON.parse(row.components).includes(name)&&!existsSync(before)&&existsSync(path)){renameSync(path,before);syncDir(dirname(before));syncDir(dirname(path));checkpoint('detached:'+name);}
    if(existsSync(after)){if(existsSync(path))throw Error('erasure_conflict');renameSync(after,path);syncDir(dirname(path));syncDir(dirname(after));checkpoint('installed:'+name);}
   }
   phase('cleaning');
  }
  if(row.phase==='cleaning'){
   const expected=JSON.parse(row.installed_hashes);
   if(!Array.isArray(expected)||expected.length!==components.length||components.some((name,i)=>componentHash(home,join(home,name))!==expected[i]))throw Error('erasure_verify');
   discard(home,work);syncDir(home);phase('done');
  }
  if(row.phase!=='done')throw Error('erasure_request');
  return {status:'done',scope:'current',id,originals:sources.length,oldBackups:'recoverable'};
 }finally{db.close();}
}