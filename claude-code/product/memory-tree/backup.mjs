import {mkdirSync,readdirSync,lstatSync,readFileSync,copyFileSync,writeFileSync,existsSync,renameSync,mkdtempSync,rmSync,chmodSync,openSync,readSync,closeSync,unlinkSync,constants} from 'node:fs';
import {join,resolve,relative,dirname,isAbsolute,posix,win32} from 'node:path';
import {verifyArchivedMedia} from '../../../dist/plugin/claude-code/product/memory-tree/source-media.js';
import {portableBackup} from './portable-backup.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import Database from 'better-sqlite3';
import {MemoryTree} from './index.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const safe=(root,p)=>{const r=relative(root,p);if(isAbsolute(r)||r==='..'||r.startsWith('..\\')||r.startsWith('../'))throw Error('backup_path');return p;};
function files(root,base=root){let out=[];for(const e of readdirSync(base,{withFileTypes:true})){const p=safe(root,join(base,e.name));if(lstatSync(p).isSymbolicLink())throw Error('backup_link');if(e.isDirectory())out.push(...files(root,p));else if(e.isFile())out.push(relative(root,p).replaceAll('\\','/'));}return out;}
function fileHash(path,size){
 if(size<=1024*1024)return hash(readFileSync(path));
 const fd=openSync(path,'r'),buffer=Buffer.allocUnsafe(1024*1024),digest=createHash('sha256');
 try{
  let count;
  while((count=readSync(fd,buffer,0,buffer.length,null))>0)digest.update(buffer.subarray(0,count));
  return digest.digest('hex');
 }finally{closeSync(fd);}
}
function directories(){
 const created=new Set();
 return file=>{const base=dirname(file);if(!created.has(base)){mkdirSync(base,{recursive:true});created.add(base);}};
}
function checkDatabase(path){const d=new Database(path,{readonly:true,fileMustExist:true});try{if(d.pragma('integrity_check',{simple:true})!=='ok')throw Error('backup_database');verifyArchivedMedia(d);}finally{d.close();}}
function snapshotDatabase(source,destination,libraryParent){
 // SQLite's Windows VFS also needs room for the rollback journal. Keep SQL
 // writes out of the deep backup tree; move only a closed, verified snapshot.
 const scratch=process.platform==='win32'?mkdtempSync(join(libraryParent,'.frb-')):null;
 const snapshot=scratch?join(scratch,'db'):destination;
 try{
  const db=new Database(source,{readonly:true,fileMustExist:true});
  try{db.prepare('VACUUM INTO ?').run(snapshot);}finally{db.close();}
  checkDatabase(snapshot);
  if(scratch){
   try{renameSync(snapshot,destination);}catch(error){
    if(error.code!=='EXDEV')throw error;
    copyFileSync(snapshot,destination,constants.COPYFILE_EXCL);
   }
  }
 }finally{if(scratch)rmSync(scratch,{recursive:true,force:true,maxRetries:3});}
}
export function createBackup(tree,db,{dataHome,idle=()=>true,transfer}={}){
 dataHome=resolve(dataHome);const home=join(dirname(dataHome),'.fish-rings-backups-'+hash(dataHome).slice(0,12));mkdirSync(home,{recursive:true});
 db.exec('CREATE TABLE IF NOT EXISTS full_backups(id TEXT PRIMARY KEY,data TEXT NOT NULL)');
 db.exec('CREATE TABLE IF NOT EXISTS backup_retention(backup_id TEXT PRIMARY KEY,manifest_hash TEXT NOT NULL,readable INTEGER NOT NULL,restricted INTEGER NOT NULL,total INTEGER NOT NULL,checked_at TEXT NOT NULL)');
 const retained=db.prepare('SELECT * FROM backup_retention WHERE backup_id=?');
 const get=id=>{if(!/^[a-f0-9-]{36}$/.test(id??''))throw Error('backup_missing');const r=db.prepare('SELECT data FROM full_backups WHERE id=?').get(id);if(!r)throw Error('backup_missing');return JSON.parse(r.data);};
 function readManifest(id){
  const b=get(id),root=join(home,id);
  if(b.externalOnly||!existsSync(join(root,'MANIFEST.json')))throw Error('backup_unavailable');
  const raw=readFileSync(join(root,'MANIFEST.json'));if(hash(raw)!==b.manifestSha256)throw Error('backup_manifest');
  return {...b,manifest:JSON.parse(raw),root};
 }
 function fullBase(id,expectedHash){
  const base=readManifest(id);
  if(base.manifestSha256!==expectedHash||base.manifest.format!=='fish-rings-full-backup-v1')throw Error('backup_base');
  return base;
 }
 function readBackup(id){
  const backup=readManifest(id);
  if(backup.manifest.format==='fish-rings-full-backup-v1')return backup;
  if(backup.manifest.format!=='fish-rings-differential-backup-v1')throw Error('backup_manifest');
  const ref=backup.manifest.base;
  if(!ref||ref.id!==backup.baseId||ref.manifestSha256!==backup.baseManifestSha256)throw Error('backup_manifest');
  const base=fullBase(ref.id,ref.manifestSha256);
  return {...backup,base,baseFiles:new Map(base.manifest.files.map(f=>[f.path,f]))};
 }
 function sourceFile(backup,f){
  let root=backup.root;
  if(f.fromBase){
   const original=backup.baseFiles?.get(f.path);
   if(!original||original.bytes!==f.bytes||original.sha256!==f.sha256)throw Error('backup_corrupt');
   root=backup.base.root;
  }
  const p=safe(join(root,'data'),resolve(root,'data',f.path)),stat=lstatSync(p);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==f.bytes)throw Error('backup_corrupt');return p;
 }
 function history(before=null){
  if(before!==null&&(!Number.isSafeInteger(before)||before<1))throw Error('backup_page');
  const rows=db.prepare('SELECT rowid,data FROM full_backups WHERE rowid<? ORDER BY rowid DESC LIMIT 31').all(before??Number.MAX_SAFE_INTEGER);
  const backups=rows.slice(0,30).map(row=>{
   const b=JSON.parse(row.data);
   const baseAvailable=!b.baseId||existsSync(join(home,b.baseId,'MANIFEST.json'));
   const check=retained.get(b.id);
   const lastCheck=check&&check.manifest_hash===b.manifestSha256?{readable:check.readable,restricted:check.restricted,total:check.total,at:check.checked_at}:null;
   return {...b,lastCheck,available:!b.externalOnly&&baseAvailable&&existsSync(join(home,b.id,'MANIFEST.json')),
    ...(!baseAvailable?{availabilityNote:'恢复需要这份差量备份及其完整底本，当前缺少底本。'}:{})};
  });
  return {backups,nextBefore:rows.length>30?rows[29].rowid:null};
 }
 function capture(target,base,{temporary=false}={}){
  const baseFiles=new Map(base?.manifest.files.map(f=>[f.path,f]));
  const skipped=[],records=[],ensureDirectory=directories();
  // Synchronous snapshot while the product coordinator is held: no JS writer
  // can interleave. SQLite copies are logical snapshots, never raw WAL copies.
  for(const file of files(dataHome)){
   if(/(?:\.lock|\.tmp|-wal|-shm|-journal)$/.test(file)||/WORKBENCH-SESSION\.json$/.test(file)){skipped.push(file);continue;}
   const source=join(dataHome,file),to=join(target,file),previous=baseFiles.get(file);
   const sqlite=file.endsWith('.sqlite');
   if(sqlite){
    ensureDirectory(to);
    snapshotDatabase(source,to,dirname(dataHome));
   }
   const snapshot=sqlite?to:source,bytes=lstatSync(snapshot).size;
   if(previous&&previous.bytes===bytes&&fileHash(snapshot,bytes)===previous.sha256){
    if(fileHash(sourceFile(base,previous),bytes)!==previous.sha256)throw Error('backup_corrupt');
    records.push({path:file,bytes,sha256:previous.sha256,fromBase:true});
    if(sqlite)unlinkSync(to);
   }else{
    if(!sqlite){
      ensureDirectory(to);copyFileSync(source,to,constants.COPYFILE_EXCL);
      // Windows also copies Git's read-only attribute. Electron must be able
      // to remove our private scratch files after the dated copy is published.
      if(temporary&&process.platform==='win32')chmodSync(to,0o600);
     }
    const stored=lstatSync(to).size;
    records.push({path:file,bytes:stored,sha256:fileHash(to,stored)});
   }
  }
  const manifest={format:base?'fish-rings-differential-backup-v1':'fish-rings-full-backup-v1',
   ...(base?{base:{id:base.id,manifestSha256:base.manifestSha256}}:{}),createdAt:new Date().toISOString(),sourceRoot:dataHome,owner:relative(dataHome,tree.root).replaceAll('\\','/'),files:records,skipped,externalDshSessions:false};
  return manifest;
 }
 async function dailySnapshot(consume,canStart){
  const scratch=mkdtempSync(join(home,'.daily-'));
  try{
   const target=join(scratch,'data');mkdirSync(target);
   const snapshot=await tree.run(()=>{
    if(!canStart())throw Error('backup_busy');
    const manifest=capture(target,null,{temporary:true});
    return {manifest,stops:transfer.collect(),reminders:transfer.reminders?.()??[],asOf:new Date().toISOString()};
   });
   return await consume(target,snapshot);
  }finally{if(dirname(scratch)===home)rmSync(scratch,{recursive:true,force:true,maxRetries:3});}
 }
 async function withArchiveReader(b,inspect){
   // Opening a tree writes a trace. Open a disposable copy of just the
   // archival reader's inputs, never the backup and never a registered library.
   const tempRoot=resolve(tmpdir()),scratch=mkdtempSync(join(tempRoot,'fish-rings-archive-'));
   const owner=join(scratch,'owner'),prefix=b.manifest.owner+'/';let reader;
   try{
    const ensure=directories();
    for(const f of b.manifest.files){
     if(!f.path.startsWith(prefix))continue;
     const name=f.path.slice(prefix.length);
     if(!['prototype.json','archive.sqlite','publication.sqlite'].includes(name)&&!name.startsWith('memory.git/'))continue;
     const dest=safe(owner,resolve(owner,name));ensure(dest);copyFileSync(sourceFile(b,f),dest,constants.COPYFILE_EXCL);
     // Windows copies Git's read-only file attribute as well as its bytes.
     // The desktop runtime must be able to delete its own temporary copy.
     if(process.platform==='win32')chmodSync(dest,0o600);
     if(fileHash(dest,f.bytes)!==f.sha256)throw Error('backup_corrupt');
    }
    for(const dir of ['objects','refs/heads','refs/tags'])mkdirSync(join(owner,'memory.git',dir),{recursive:true});
    reader=await MemoryTree.open(owner,{dataHome:scratch});return await inspect(reader);
   }finally{
    try{await reader?.close();}finally{if(dirname(scratch)===tempRoot)rmSync(scratch,{recursive:true,force:true,maxRetries:3});}
   }
 }
 const portable=portableBackup({transfer,archiveHome:home,readBackup,sourceFile,hashFile:fileHash,db});
 return {
  history,portable,dailySnapshot,
  state(){return {location:home,scope:'鱼的年轮插件全部数据；不含 DSH 宿主会话、模型配置或外部 Bot 原文件',...history(),...(transfer?{transfer:portable.locations()}:{})};},
  async create({baseId,baseManifestSha256}={}){if(!idle())throw Error('backup_busy');return tree.run(()=>{
   if(!idle())throw Error('backup_busy');
   if((baseId===undefined)!==(baseManifestSha256===undefined))throw Error('backup_base');
   const base=baseId===undefined?null:fullBase(baseId,baseManifestSha256);
   const id=randomUUID(),temp=join(home,id+'.incomplete'),target=join(temp,'data');mkdirSync(target,{recursive:true});
   try{
   const manifest=capture(target,base),records=manifest.files;
   const raw=JSON.stringify(manifest,null,2);writeFileSync(join(temp,'MANIFEST.json'),raw,{flag:'wx'});renameSync(temp,join(home,id));
   const b={id,createdAt:manifest.createdAt,files:records.length,bytes:records.reduce((n,f)=>n+f.bytes,0),manifestSha256:hash(raw)};
   if(base)Object.assign(b,{baseId:base.id,baseManifestSha256:base.manifestSha256,baseCreatedAt:base.createdAt,
    storedBytes:records.reduce((n,f)=>n+(f.fromBase?0:f.bytes),0),reusedFiles:records.filter(f=>f.fromBase).length});
   db.prepare('INSERT INTO full_backups VALUES(?,?)').run(id,JSON.stringify(b));return b;
   }catch(error){
    if(dirname(temp)===home&&existsSync(temp))rmSync(temp,{recursive:true,force:true,maxRetries:3});
    throw error;
   }
  });},
  preview(id){const b=readBackup(id);for(const f of b.manifest.files){if(fileHash(sourceFile(b,f),f.bytes)!==f.sha256)throw Error('backup_corrupt');}return {id,manifestSha256:b.manifestSha256,files:b.files,bytes:b.bytes,...(b.base?{baseId:b.base.id,baseCreatedAt:b.base.createdAt,storedBytes:b.storedBytes,reusedFiles:b.reusedFiles}:{}),destination:'新的隔离副本；当前库不覆盖',scope:this.state().scope};},
  async inspectArchive({id,manifestSha256,query,offset=0,confirm}){
   if(confirm!==true||typeof query!=='string'||!query.trim()||query.length>120||!Number.isSafeInteger(offset)||offset<0)throw Error('backup_inspect_query');
   const b=readBackup(id);if(b.manifestSha256!==manifestSha256)throw Error('backup_manifest');
   return withArchiveReader(b,async reader=>{
    const view=await reader.beginView();
    if(view.status==='empty')return {items:[],nextOffset:null};
    const page=await reader.browse(view.viewId,{query:query.trim(),includeOriginals:true,limit:5,offset});
    const items=[];
    for(const n of page.items){
     const entry=await reader.read(view.viewId,n.path);
     if(entry.status==='ready')items.push({title:entry.title,body:entry.body,originals:entry.originals.map(o=>o.text)});
    }
    return {items,nextOffset:page.nextOffset};
   });
  },
  async retainedOriginals({id,manifestSha256},sourceIds){
   const b=readBackup(id);
   if(b.manifestSha256!==manifestSha256)throw Error('backup_manifest');
   return withArchiveReader(b,async reader=>{
    const counts=await reader.archiveAvailability(sourceIds);
    return {id,createdAt:b.createdAt,selected:sourceIds.length,...counts};
   });
  },
  async checkStopped(input,collect){
   const selection=()=>[...new Set([...collect(),...(transfer?.collect()??[]).map(s=>s.source)])].sort();
   const sources=selection(),signature=hash(JSON.stringify(sources));
   if(!sources.length){readBackup(input.id);return {selected:0,readable:0,restricted:0};}
   const result=await this.retainedOriginals(input,sources);
   if(hash(JSON.stringify(selection()))!==signature)throw Error('knowledge_stale');
   db.prepare('INSERT OR REPLACE INTO backup_retention VALUES(?,?,?,?,?,?)').run(input.id,input.manifestSha256,result.readable,result.restricted,result.selected,new Date().toISOString());
   return result;
  },
  async restore({id,manifestSha256,confirm}){
   if(confirm!==true)throw Error('backup_confirmation');const b=readBackup(id);if(b.manifestSha256!==manifestSha256)throw Error('backup_manifest');
   const destination=join(dirname(dataHome),'fish-rings-restored-'+randomUUID()),target=destination+'.incomplete';
   mkdirSync(target);const ensureDirectory=directories();
   for(const f of b.manifest.files){
    const to=safe(target,resolve(target,f.path));ensureDirectory(to);
    copyFileSync(sourceFile(b,f),to,constants.COPYFILE_EXCL);
    if(fileHash(to,f.bytes)!==f.sha256)throw Error('backup_corrupt');
    if(f.path.endsWith('.sqlite'))checkDatabase(to);
   }
   // Only the explicit example-root pointer is relocated; receipts and evidence
   // keep their historical bytes. Never execute restored hooks or credentials.
   for(const f of b.manifest.files.filter(f=>f.path.endsWith('/offline-example-pointer.json'))){const p=join(target,f.path),v=JSON.parse(readFileSync(p));if(typeof v.root==='string'){const pathStyle=/^[a-z]:[\\/]|^\\\\/i.test(b.manifest.sourceRoot)?win32:posix;
    const sub=pathStyle.relative(b.manifest.sourceRoot,v.root);
    if(!pathStyle.isAbsolute(v.root)||pathStyle.isAbsolute(sub)||sub.split(pathStyle.sep).some(part=>part==='..')||sub.split(pathStyle.sep).some(part=>part.includes(':')))throw Error('backup_path');
    v.root=safe(destination,resolve(destination,...sub.split(pathStyle.sep)));writeFileSync(p,JSON.stringify(v));}}
   // A new bare repository may have no objects or refs yet. The manifest
   // stores files, so recreate Git's required empty directories before fsck.
   for(const f of b.manifest.files.filter(f=>f.path.endsWith('/memory.git/HEAD'))){
    const gitRoot=dirname(safe(target,resolve(target,f.path)));
    for(const dir of ['objects','refs/heads','refs/tags'])mkdirSync(join(gitRoot,dir),{recursive:true});
   }
   const owner=safe(target,resolve(target,b.manifest.owner));
   const git=spawnSync('git',['-c','core.longpaths=true','-c','core.hooksPath='+join(owner,'empty-hooks'),'--git-dir=memory.git','fsck','--full','--no-reflogs'],{cwd:owner,encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024});if(git.error||git.status!==0)throw Error('backup_git');
   const restored=await MemoryTree.open(owner,{dataHome:target});let publication;try{
    if(b.manifest.handoff){
     const stops=b.manifest.handoff.stops;
     await restored.inheritStops(stops);
     const local=new Database(join(owner,'workbench.sqlite'),{fileMustExist:true});
     try{
      local.exec('CREATE TABLE IF NOT EXISTS carried_stops(source_id TEXT PRIMARY KEY,operation_id TEXT NOT NULL)');
      if(b.manifest.handoff.reminders?.length&&local.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='agency_intents'").get()){
       local.exec('CREATE TABLE IF NOT EXISTS carried_reminders(intent TEXT PRIMARY KEY,data TEXT NOT NULL)');
       const insert=local.prepare('INSERT OR REPLACE INTO carried_reminders SELECT id,? FROM agency_intents WHERE id=?');
       local.transaction(()=>{for(const r of b.manifest.handoff.reminders)insert.run(JSON.stringify(r),r.intent);})();
      }
      const add=local.prepare('INSERT OR IGNORE INTO carried_stops VALUES(?,?)');
      local.transaction(()=>{for(const {source,operation} of stops)add.run(source,operation);})();
     }finally{local.close();}
    }
    publication=await restored.current();
   }finally{await restored.close();}
   // A restored copy does not inherit permission to dispatch queued network
   // work. Preserve the original backup and record this activation safeguard.
   const paused=[];for(const f of b.manifest.files.filter(f=>f.path.endsWith('.sqlite'))){const d=new Database(join(target,f.path));try{const has=t=>!!d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);if(has('learning_settings')){d.exec("UPDATE learning_settings SET data=json_set(data,'$.enabled',json('false'))");paused.push('model schedule');}if(has('learning_watches')){d.exec("DELETE FROM learning_watches; UPDATE learning_jobs SET data=json_set(data,'$.status','cancelled') WHERE json_extract(data,'$.intake.kind')='future' AND json_extract(data,'$.status') IN ('queued','running') AND json_extract(data,'$.callId') IS NULL");paused.push('automatic learning intake');}if(has('language_watches')){d.exec('DELETE FROM language_watches');paused.push('local word discovery');}if(has('exploration_jobs')){d.exec("UPDATE exploration_jobs SET data=json_set(data,'$.status','interrupted') WHERE json_extract(data,'$.status') IN ('queued','running')");paused.push('web jobs');}if(has('bindings')){d.exec('CREATE TABLE IF NOT EXISTS archived_bindings(id TEXT PRIMARY KEY); INSERT OR IGNORE INTO archived_bindings SELECT id FROM bindings; UPDATE bindings SET enabled=0');paused.push('ordinary chat binding');}if(has('full_backups')){d.exec("UPDATE full_backups SET data=json_set(data,'$.externalOnly',json('true'),'$.availabilityNote','旧备份文件不在恢复副本中；仅保留原目录记录。')");paused.push('external backup catalog');}}finally{d.close();}}
   const currentReceipt=join(target,'RESTORE-RECEIPT.json');
   if(existsSync(currentReceipt)){
    const history=join(target,'restore-history'),old=readFileSync(currentReceipt);
    const stored=join(history,hash(old)+'.json');mkdirSync(history,{recursive:true});
    if(!existsSync(stored))copyFileSync(currentReceipt,stored,constants.COPYFILE_EXCL);
    if(!old.equals(readFileSync(stored)))throw Error('backup_corrupt');
   }
   const receipt={id,restoredAt:new Date().toISOString(),destination,publication,verified:true,activated:false,paused,note:'完整插件副本已验证。自动任务与聊天绑定暂停；在「备份与移除」中可确认切换。DSH 宿主会话不在此备份内。'};writeFileSync(currentReceipt,JSON.stringify(receipt,null,2));renameSync(target,destination);return receipt;
  }
 };
}
