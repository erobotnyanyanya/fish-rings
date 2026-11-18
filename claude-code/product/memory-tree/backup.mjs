import {mkdirSync,readdirSync,lstatSync,readFileSync,copyFileSync,writeFileSync,existsSync,renameSync,mkdtempSync,rmSync,chmodSync,openSync,readSync,closeSync,constants} from 'node:fs';
import {join,resolve,relative,dirname,isAbsolute} from 'node:path';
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
function checkDatabase(path){const d=new Database(path,{readonly:true,fileMustExist:true});try{if(d.pragma('integrity_check',{simple:true})!=='ok')throw Error('backup_database');}finally{d.close();}}
export function createBackup(tree,db,{dataHome,idle=()=>true}={}){
 dataHome=resolve(dataHome);const home=join(dirname(dataHome),'.fish-rings-backups-'+hash(dataHome).slice(0,12));mkdirSync(home,{recursive:true});
 db.exec('CREATE TABLE IF NOT EXISTS full_backups(id TEXT PRIMARY KEY,data TEXT NOT NULL)');
 const get=id=>{if(!/^[a-f0-9-]{36}$/.test(id??''))throw Error('backup_missing');const r=db.prepare('SELECT data FROM full_backups WHERE id=?').get(id);if(!r)throw Error('backup_missing');return JSON.parse(r.data);};
 function readBackup(id){
  const b=get(id),root=join(home,id);
  if(b.externalOnly||!existsSync(join(root,'MANIFEST.json')))throw Error('backup_unavailable');
  const raw=readFileSync(join(root,'MANIFEST.json'));if(hash(raw)!==b.manifestSha256)throw Error('backup_manifest');
  return {...b,manifest:JSON.parse(raw),root};
 }
 function sourceFile(root,f){
  const p=safe(join(root,'data'),resolve(root,'data',f.path)),stat=lstatSync(p);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==f.bytes)throw Error('backup_corrupt');return p;
 }
 function history(before=null){
  if(before!==null&&(!Number.isSafeInteger(before)||before<1))throw Error('backup_page');
  const rows=db.prepare('SELECT rowid,data FROM full_backups WHERE rowid<? ORDER BY rowid DESC LIMIT 31').all(before??Number.MAX_SAFE_INTEGER);
  const backups=rows.slice(0,30).map(row=>{
   const b=JSON.parse(row.data);
   return {...b,available:!b.externalOnly&&existsSync(join(home,b.id,'MANIFEST.json'))};
  });
  return {backups,nextBefore:rows.length>30?rows[29].rowid:null};
 }
 return {
  history,
  state(){return {location:home,scope:'鱼的年轮插件全部数据；不含 DSH 宿主会话、模型配置或外部 Bot 原文件',...history()};},
  async create(){if(!idle())throw Error('backup_busy');return tree.run(()=>{
   if(!idle())throw Error('backup_busy');const id=randomUUID(),temp=join(home,id+'.incomplete'),target=join(temp,'data');mkdirSync(target,{recursive:true});
   const skipped=[],records=[],ensureDirectory=directories();
   // Synchronous snapshot while the product coordinator is held: no JS writer
   // can interleave. SQLite copies are logical snapshots, never raw WAL copies.
   for(const file of files(dataHome)){
    if(/(?:\.lock|\.tmp|-wal|-shm|-journal)$/.test(file)||/WORKBENCH-SESSION\.json$/.test(file)){skipped.push(file);continue;}
    const source=join(dataHome,file),to=join(target,file);ensureDirectory(to);
    if(file.endsWith('.sqlite')){const d=new Database(source,{readonly:true,fileMustExist:true});try{d.prepare('VACUUM INTO ?').run(to);}finally{d.close();}checkDatabase(to);}else copyFileSync(source,to);
    const bytes=lstatSync(to).size;records.push({path:file,bytes,sha256:fileHash(to,bytes)});
   }
   const manifest={format:'fish-rings-full-backup-v1',createdAt:new Date().toISOString(),sourceRoot:dataHome,owner:relative(dataHome,tree.root).replaceAll('\\','/'),files:records,skipped,externalDshSessions:false};
   const raw=JSON.stringify(manifest,null,2);writeFileSync(join(temp,'MANIFEST.json'),raw,{flag:'wx'});renameSync(temp,join(home,id));
   const b={id,createdAt:manifest.createdAt,files:records.length,bytes:records.reduce((n,f)=>n+f.bytes,0),manifestSha256:hash(raw)};db.prepare('INSERT INTO full_backups VALUES(?,?)').run(id,JSON.stringify(b));return b;
  });},
  preview(id){const b=readBackup(id);for(const f of b.manifest.files){if(fileHash(sourceFile(b.root,f),f.bytes)!==f.sha256)throw Error('backup_corrupt');}return {id,manifestSha256:b.manifestSha256,files:b.files,bytes:b.bytes,destination:'新的隔离副本；当前库不覆盖',scope:this.state().scope};},
  async inspectArchive({id,manifestSha256,query,offset=0,confirm}){
   if(confirm!==true||typeof query!=='string'||!query.trim()||query.length>120||!Number.isSafeInteger(offset)||offset<0)throw Error('backup_inspect_query');
   const b=readBackup(id);if(b.manifestSha256!==manifestSha256)throw Error('backup_manifest');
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
     const dest=safe(owner,resolve(owner,name));ensure(dest);copyFileSync(sourceFile(b.root,f),dest,constants.COPYFILE_EXCL);
     // Windows copies Git's read-only file attribute as well as its bytes.
     // The desktop runtime must be able to delete its own temporary copy.
     if(process.platform==='win32')chmodSync(dest,0o600);
     if(fileHash(dest,f.bytes)!==f.sha256)throw Error('backup_corrupt');
    }
    for(const dir of ['objects','refs/heads','refs/tags'])mkdirSync(join(owner,'memory.git',dir),{recursive:true});
    reader=await MemoryTree.open(owner,{dataHome:scratch});const view=await reader.beginView();
    if(view.status==='empty')return {items:[],nextOffset:null};
    const page=await reader.browse(view.viewId,{query:query.trim(),includeOriginals:true,limit:5,offset});
    const items=[];
    for(const n of page.items){
     const entry=await reader.read(view.viewId,n.path);
     if(entry.status==='ready')items.push({title:entry.title,body:entry.body,originals:entry.originals.map(o=>o.text)});
    }
    return {items,nextOffset:page.nextOffset};
   }finally{
    try{await reader?.close();}finally{if(dirname(scratch)===tempRoot)rmSync(scratch,{recursive:true,force:true,maxRetries:3});}
   }
  },
  async restore({id,manifestSha256,confirm}){
   if(confirm!==true)throw Error('backup_confirmation');const b=readBackup(id);if(b.manifestSha256!==manifestSha256)throw Error('backup_manifest');
   const destination=join(dirname(dataHome),'fish-rings-restored-'+randomUUID()),target=destination+'.incomplete';
   mkdirSync(target);const ensureDirectory=directories();
   for(const f of b.manifest.files){
    const to=safe(target,resolve(target,f.path));ensureDirectory(to);
    copyFileSync(sourceFile(b.root,f),to,constants.COPYFILE_EXCL);
    if(fileHash(to,f.bytes)!==f.sha256)throw Error('backup_corrupt');
    if(f.path.endsWith('.sqlite'))checkDatabase(to);
   }
   // Only the explicit example-root pointer is relocated; receipts and evidence
   // keep their historical bytes. Never execute restored hooks or credentials.
   for(const f of b.manifest.files.filter(f=>f.path.endsWith('/offline-example-pointer.json'))){const p=join(target,f.path),v=JSON.parse(readFileSync(p));if(typeof v.root==='string'){safe(b.manifest.sourceRoot,resolve(v.root));v.root=join(destination,relative(b.manifest.sourceRoot,v.root));writeFileSync(p,JSON.stringify(v));}}
   // A new bare repository may have no objects or refs yet. The manifest
   // stores files, so recreate Git's required empty directories before fsck.
   for(const f of b.manifest.files.filter(f=>f.path.endsWith('/memory.git/HEAD'))){
    const gitRoot=dirname(safe(target,resolve(target,f.path)));
    for(const dir of ['objects','refs/heads','refs/tags'])mkdirSync(join(gitRoot,dir),{recursive:true});
   }
   const owner=safe(target,resolve(target,b.manifest.owner));
   const git=spawnSync('git',['-c','core.longpaths=true','-c','core.hooksPath='+join(owner,'empty-hooks'),'--git-dir=memory.git','fsck','--full','--no-reflogs'],{cwd:owner,encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024});if(git.error||git.status!==0)throw Error('backup_git');
   const restored=await MemoryTree.open(owner,{dataHome:target});let publication;try{publication=await restored.current();}finally{await restored.close();}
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
