import {mkdirSync,readdirSync,lstatSync,readFileSync,copyFileSync,writeFileSync,existsSync,renameSync} from 'node:fs';
import {join,resolve,relative,dirname,isAbsolute} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import Database from 'better-sqlite3';
import {MemoryTree} from './index.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const safe=(root,p)=>{const r=relative(root,p);if(isAbsolute(r)||r==='..'||r.startsWith('..\\')||r.startsWith('../'))throw Error('backup_path');return p;};
function files(root,base=root){let out=[];for(const e of readdirSync(base,{withFileTypes:true})){const p=safe(root,join(base,e.name));if(lstatSync(p).isSymbolicLink())throw Error('backup_link');if(e.isDirectory())out.push(...files(root,p));else if(e.isFile())out.push(relative(root,p).replaceAll('\\','/'));}return out;}
function checkDatabase(path){const d=new Database(path,{readonly:true,fileMustExist:true});try{if(d.pragma('integrity_check',{simple:true})!=='ok')throw Error('backup_database');}finally{d.close();}}
export function createBackup(tree,db,{dataHome,idle=()=>true}={}){
 dataHome=resolve(dataHome);const home=join(dirname(dataHome),'.fish-rings-backups-'+hash(dataHome).slice(0,12));mkdirSync(home,{recursive:true});
 db.exec('CREATE TABLE IF NOT EXISTS full_backups(id TEXT PRIMARY KEY,data TEXT NOT NULL)');
 const get=id=>{if(!/^[a-f0-9-]{36}$/.test(id??''))throw Error('backup_missing');const r=db.prepare('SELECT data FROM full_backups WHERE id=?').get(id);if(!r)throw Error('backup_missing');return JSON.parse(r.data);};
 const inspect=id=>{const b=get(id),root=join(home,id);if(b.externalOnly||!existsSync(join(root,'MANIFEST.json')))throw Error('backup_unavailable');const raw=readFileSync(join(root,'MANIFEST.json'));if(hash(raw)!==b.manifestSha256)throw Error('backup_manifest');const manifest=JSON.parse(raw);for(const f of manifest.files){const p=safe(join(root,'data'),resolve(root,'data',f.path));if(lstatSync(p).isSymbolicLink()||hash(readFileSync(p))!==f.sha256)throw Error('backup_corrupt');}return {...b,manifest,root};};
 return {
  state(){return {location:home,scope:'鱼的年轮插件全部数据；不含 DSH 宿主会话、模型配置或外部 Bot 原文件',backups:db.prepare('SELECT data FROM full_backups ORDER BY rowid DESC LIMIT 30').all().map(r=>{const b=JSON.parse(r.data);return {...b,available:!b.externalOnly&&existsSync(join(home,b.id,'MANIFEST.json'))};})};},
  async create(){if(!idle())throw Error('backup_busy');return tree.run(()=>{
   if(!idle())throw Error('backup_busy');const id=randomUUID(),temp=join(home,id+'.incomplete'),target=join(temp,'data');mkdirSync(target,{recursive:true});
   const skipped=[],records=[];
   // Synchronous snapshot while the product coordinator is held: no JS writer
   // can interleave. SQLite copies are logical snapshots, never raw WAL copies.
   for(const file of files(dataHome)){
    if(/(?:\.lock|\.tmp|-wal|-shm|-journal)$/.test(file)||/WORKBENCH-SESSION\.json$/.test(file)){skipped.push(file);continue;}
    const source=join(dataHome,file),to=join(target,file);mkdirSync(dirname(to),{recursive:true});
    if(file.endsWith('.sqlite')){const d=new Database(source,{readonly:true,fileMustExist:true});try{d.prepare('VACUUM INTO ?').run(to);}finally{d.close();}checkDatabase(to);}else copyFileSync(source,to);
    records.push({path:file,bytes:lstatSync(to).size,sha256:hash(readFileSync(to))});
   }
   const manifest={format:'fish-rings-full-backup-v1',createdAt:new Date().toISOString(),sourceRoot:dataHome,owner:relative(dataHome,tree.root).replaceAll('\\','/'),files:records,skipped,externalDshSessions:false};
   const raw=JSON.stringify(manifest,null,2);writeFileSync(join(temp,'MANIFEST.json'),raw,{flag:'wx'});renameSync(temp,join(home,id));
   const b={id,createdAt:manifest.createdAt,files:records.length,bytes:records.reduce((n,f)=>n+f.bytes,0),manifestSha256:hash(raw)};db.prepare('INSERT INTO full_backups VALUES(?,?)').run(id,JSON.stringify(b));return b;
  });},
  preview(id){const b=inspect(id);return {id,manifestSha256:b.manifestSha256,files:b.files,bytes:b.bytes,destination:'新的隔离副本；当前库不覆盖',scope:this.state().scope};},
  async restore({id,manifestSha256,confirm}){
   if(confirm!==true)throw Error('backup_confirmation');const b=inspect(id);if(b.manifestSha256!==manifestSha256)throw Error('backup_manifest');
   const target=join(dirname(dataHome),'fish-rings-restored-'+randomUUID());mkdirSync(target,{recursive:true});
   for(const f of b.manifest.files){const to=safe(target,resolve(target,f.path));mkdirSync(dirname(to),{recursive:true});copyFileSync(join(b.root,'data',f.path),to);if(f.path.endsWith('.sqlite'))checkDatabase(to);}
   // Only the explicit example-root pointer is relocated; receipts and evidence
   // keep their historical bytes. Never execute restored hooks or credentials.
   for(const f of b.manifest.files.filter(f=>f.path.endsWith('/offline-example-pointer.json'))){const p=join(target,f.path),v=JSON.parse(readFileSync(p));if(typeof v.root==='string'){safe(b.manifest.sourceRoot,resolve(v.root));v.root=join(target,relative(b.manifest.sourceRoot,v.root));writeFileSync(p,JSON.stringify(v));}}
   // A new bare repository may have no objects or refs yet. The manifest
   // stores files, so recreate Git's required empty directories before fsck.
   for(const f of b.manifest.files.filter(f=>f.path.endsWith('/memory.git/HEAD'))){
    const gitRoot=dirname(safe(target,resolve(target,f.path)));
    for(const dir of ['objects','refs/heads','refs/tags'])mkdirSync(join(gitRoot,dir),{recursive:true});
   }
   const owner=safe(target,resolve(target,b.manifest.owner)),repo=join(owner,'memory.git');
   const git=spawnSync('git',['-c','core.longpaths=true','-c','core.hooksPath='+join(owner,'empty-hooks'),'--git-dir='+repo,'fsck','--full','--no-reflogs'],{encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024});if(git.error||git.status!==0)throw Error('backup_git');
   const restored=await MemoryTree.open(owner,{dataHome:target});let publication;try{publication=await restored.current();}finally{await restored.close();}
   // A restored copy does not inherit permission to dispatch queued network
   // work. Preserve the original backup and record this activation safeguard.
   const paused=[];for(const f of b.manifest.files.filter(f=>f.path.endsWith('.sqlite'))){const d=new Database(join(target,f.path));try{const has=t=>!!d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);if(has('learning_settings')){d.exec("UPDATE learning_settings SET data=json_set(data,'$.enabled',json('false'))");paused.push('model schedule');}if(has('exploration_jobs')){d.exec("UPDATE exploration_jobs SET data=json_set(data,'$.status','interrupted') WHERE json_extract(data,'$.status') IN ('queued','running')");paused.push('web jobs');}if(has('bindings')){d.exec('CREATE TABLE IF NOT EXISTS archived_bindings(id TEXT PRIMARY KEY); INSERT OR IGNORE INTO archived_bindings SELECT id FROM bindings; UPDATE bindings SET enabled=0');paused.push('ordinary chat binding');}if(has('full_backups')){d.exec("UPDATE full_backups SET data=json_set(data,'$.externalOnly',json('true'),'$.availabilityNote','旧备份文件不在恢复副本中；仅保留原目录记录。')");paused.push('external backup catalog');}}finally{d.close();}}
   const receipt={id,restoredAt:new Date().toISOString(),destination:target,publication,verified:true,activated:false,paused,note:'完整插件副本已验证。自动任务与聊天绑定暂停；在「备份与移除」中可确认切换。DSH 宿主会话不在此备份内。'};writeFileSync(join(target,'RESTORE-RECEIPT.json'),JSON.stringify(receipt,null,2),{flag:'wx'});return receipt;
  }
 };
}
