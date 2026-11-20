import {createHash,randomUUID} from 'node:crypto';
import {constants,copyFileSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';

const digest=data=>createHash('sha256').update(data).digest('hex');
const isDigest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const invalid=()=>{throw Error('transfer_invalid');};

function directory(path){
 const stat=lstatSync(path);
 if(!stat.isDirectory()||stat.isSymbolicLink())invalid();
 return path;
}
function segments(path){
 if(typeof path!=='string')invalid();
 const parts=path.split('/');
 if(parts.some(s=>!s||s==='.'||s==='..'||/[\\:<>"|?*\x00-\x1f]/.test(s)||/[. ]$/.test(s)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)))invalid();
 return parts;
}
export function checkedFile(root,file){
 const parts=segments(file.path);
 let parent=root;
 for(const part of parts.slice(0,-1))parent=directory(join(parent,part));
 const path=join(parent,parts.at(-1)),stat=lstatSync(path);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==file.bytes)invalid();
 return path;
}
function validateStops(stops){
 if(!Array.isArray(stops))invalid();
 for(const row of stops){
  if(typeof row?.source!=='string'||!row.source||row.source.length>256||typeof row.operation!=='string'||!row.operation||row.operation.length>256)invalid();
 }
}
function manifestDetails(m){
 const h=m.handoff;
 if(m.format!=='fish-rings-full-backup-v1'||h?.version!==1||!uuid.test(h.id)||!isDigest(h.archiveHash)||m.owner!=='owner'||typeof m.sourceRoot!=='string'||!m.sourceRoot||!Number.isFinite(Date.parse(m.createdAt))||!Number.isFinite(Date.parse(h.asOf))||!Array.isArray(m.files))invalid();
 validateStops(h.stops);
 if(h.reminders!==undefined){
  if(!Array.isArray(h.reminders))invalid();
  const ids=new Set();
  for(const r of h.reminders){
   if(!r||typeof r.intent!=='string'||!uuid.test(r.intent)||ids.has(r.intent)||!Number.isSafeInteger(r.seq)||r.seq<1||
      typeof r.profile!=='string'||!/^[a-f0-9]{16}$/.test(r.profile)||!['hold','resume','dismiss','cancel','complete'].includes(r.action))invalid();
   ids.add(r.intent);
  }
 }
 const paths=new Set();let bytes=0;
 for(const f of m.files){
  segments(f.path);
  if(!Number.isSafeInteger(f.bytes)||f.bytes<0||!isDigest(f.sha256)||f.fromBase!==undefined)invalid();
  const key=f.path.toLowerCase();
  if(paths.has(key))invalid();
  paths.add(key);bytes+=f.bytes;
 }
 if(!Number.isSafeInteger(bytes)||!paths.has('owner/prototype.json')||!paths.has('owner/workbench.sqlite')||!paths.has('owner/archive.sqlite')||!paths.has('owner/memory.git/head'))invalid();
 return {id:h.id,createdAt:m.createdAt,asOf:h.asOf,stopped:h.stops.length,files:m.files.length,bytes};
}
function copyChecked(from,to,f,hashFile){
 mkdirSync(dirname(to),{recursive:true});
 copyFileSync(from,to,constants.COPYFILE_EXCL);
 if(lstatSync(to).size!==f.bytes||hashFile(to,f.bytes)!==f.sha256)throw Error('backup_corrupt');
}

export function openTransfer(folder,code){
  directory(folder);
  const file=join(folder,'MANIFEST.json'),stat=lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>128*1024*1024)invalid();
  const raw=readFileSync(file);
  if(digest(raw)!==code)throw Error('transfer_code');
  const manifest=JSON.parse(raw);
  return {manifest,raw,brief:manifestDetails(manifest),data:directory(join(folder,'data'))};
 }

export function transferManifest(archive,archiveHash,stops,asOf,dailyFields={}){
 const handoff={version:1,id:randomUUID(),archiveHash,asOf,stops,...dailyFields};
 const manifest={format:'fish-rings-full-backup-v1',createdAt:archive.createdAt,sourceRoot:archive.sourceRoot,
  owner:archive.owner,externalDshSessions:false,files:archive.files.map(({path,bytes,sha256})=>({path,bytes,sha256})),handoff};
 const brief=manifestDetails(manifest),raw=JSON.stringify(manifest,null,2);
 return {brief,raw,code:digest(raw)};
}

export function portableBackup({transfer,archiveHome,readBackup,sourceFile,hashFile,db}){
 function locations(){
  if(!transfer)throw Error('transfer_profile');
  const root=transfer.root;
  mkdirSync(root,{recursive:true});directory(root);
  const inbox=join(root,'inbox'),outbox=join(root,'outbox');
  for(const path of [inbox,outbox]){mkdirSync(path,{recursive:true});directory(path);}
  return {inbox,outbox};
 }
 function prepare({id,manifestSha256,confirm}){
  if(confirm!==true)throw Error('backup_confirmation');
  const {outbox}=locations(),backup=readBackup(id);
  if(backup.manifestSha256!==manifestSha256)throw Error('backup_manifest');
  const stops=new Map();
  for(const row of [...backup.manifest.handoff?.stops??[],...transfer.collect()])stops.set(row.source,row);
  const reminders=new Map((backup.manifest.handoff?.reminders??[]).map(r=>[r.intent,r]));
  for(const decision of transfer.reminders?.()??[])reminders.set(decision.intent,decision);
  const {brief,raw,code}=transferManifest(backup.manifest,manifestSha256,[...stops.values()],new Date().toISOString(),{reminders:[...reminders.values()]});
  const staging=mkdtempSync(join(outbox,'.preparing-'));
  try{
   for(const f of backup.manifest.files)copyChecked(sourceFile(backup,f),join(staging,'data',f.path),f,hashFile);
   writeFileSync(join(staging,'MANIFEST.json'),raw,{flag:'wx'});
   const folder=join(outbox,code);renameSync(staging,folder);
   return {...brief,code,folder};
  }finally{if(existsSync(staging))rmSync(staging,{recursive:true,force:true,maxRetries:3});}
 }
 function checkPayload(packageData){
  for(const f of packageData.manifest.files){
   if(hashFile(checkedFile(packageData.data,f),f.bytes)!==f.sha256)throw Error('backup_corrupt');
  }
 }
 function receive({code,confirm},importing){
  if(importing&&confirm!==true)throw Error('backup_confirmation');
  if(!isDigest(code))throw Error('transfer_code');
  const folder=join(locations().inbox,code);
  if(!existsSync(folder))throw Error('transfer_missing');
  const pack=openTransfer(folder,code);
  if(!importing){checkPayload(pack);return {...pack.brief,code};}
  const {asOf,stopped,...details}=pack.brief;
  const row={...details,manifestSha256:code,handoffAsOf:asOf,stopped};
  const dest=join(archiveHome,row.id);
  if(existsSync(dest)){
   checkPayload(openTransfer(dest,code));
  }else{
   const staging=mkdtempSync(join(archiveHome,'.receiving-'));
   try{
    for(const f of pack.manifest.files)copyChecked(checkedFile(pack.data,f),join(staging,'data',f.path),f,hashFile);
    writeFileSync(join(staging,'MANIFEST.json'),pack.raw,{flag:'wx'});
    renameSync(staging,dest);
   }finally{if(existsSync(staging))rmSync(staging,{recursive:true,force:true,maxRetries:3});}
  }
  const old=db.prepare('SELECT data FROM full_backups WHERE id=?').get(row.id);
  if(old&&JSON.parse(old.data).manifestSha256!==code)throw Error('transfer_code');
  db.prepare('INSERT INTO full_backups(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(row.id,JSON.stringify(row));
  return row;
 }
 return {locations,prepare,preview:b=>receive(b,false),accept:b=>receive(b,true)};
}
