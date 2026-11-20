import {createHash,randomUUID} from 'node:crypto';
import {constants,createReadStream} from 'node:fs';
import {copyFile,lstat,mkdir,mkdtemp,readFile,realpath,rename,rm,writeFile} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {checkedFile,openTransfer,transferManifest} from './portable-backup.mjs';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const receiptName='核对码.txt';
const markerName='.fish-rings-destination';
const dayOf=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');

function within(root,path){
 const sub=relative(root,path);
 return sub===''||(!isAbsolute(sub)&&sub!=='..'&&!sub.startsWith('..'+sep));
}
async function directoryOnly(path){
 const stat=await lstat(path);
 if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('backup_destination');
}
async function destination(path,protectedFolders){
 if(typeof path!=='string'||!isAbsolute(path.trim())||path.includes('\0'))throw Error('backup_destination');
 const normalized=resolve(path.trim());
 await directoryOnly(normalized);
 const actual=await realpath(normalized);
 if(actual.split(sep).some(p=>/^(?:\.git$|\.fish-rings-(?:backups|transfer)-|鱼的年轮备份-)/i.test(p)))throw Error('backup_destination');
 for(const folder of protectedFolders){
  let real;
  try{real=await realpath(folder);}catch(e){if(e.code!=='ENOENT')throw e;}
  if(within(folder,normalized)||within(real??folder,actual))throw Error('backup_destination');
 }
 return actual;
}
async function verifyFile(path,expected){
 const stat=await lstat(path);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==expected.bytes)throw Error('backup_corrupt');
 const hash=createHash('sha256');
 for await(const chunk of createReadStream(path))hash.update(chunk);
 if(hash.digest('hex')!==expected.sha256)throw Error('backup_corrupt');
}
async function shelfFor(plan){
 const shelf=join(plan.folder,plan.shelf);
 await directoryOnly(plan.folder);await directoryOnly(shelf);
 if(await realpath(plan.folder)!==plan.folder||await readFile(join(shelf,markerName),'utf8')!==plan.identity)throw Error('backup_destination');
 return shelf;
}
// Create child directories one level at a time. If a removable disk disappears,
// a new mount must never have its missing staging root recreated implicitly.
async function copySnapshot(root,source,manifest){
 const dirs=new Set(['']);
 for(const f of manifest.files){
  const parts=f.path.split('/');let sub='';
  for(const part of parts.slice(0,-1)){
   sub=join(sub,part);if(dirs.has(sub))continue;
   await mkdir(join(root,sub));dirs.add(sub);
  }
  const out=join(root,...parts);
  await copyFile(join(source,...parts),out,constants.COPYFILE_EXCL);
  await verifyFile(out,f);
 }
}

export function createDailyBackup({store,backup,idle,clock=()=>new Date()}){
 let current=store.get(),active=null;
 function state(){return {enabled:!!current?.enabled,hour:current?.hour??3,folder:current?.folder??'',
  last:current?.last??null,issue:current?.issue??null,retryAt:current?.retryAt??null,busy:!!active};}
 function save(next){store.put(next);current=next;}
 function exclusive(fn){
  if(active)throw Error('backup_busy');
  active=Promise.resolve().then(fn).finally(()=>{active=null;});
  return active;
 }
 async function configure({enabled,folder,hour,confirm}){
  if(confirm!==true||typeof enabled!=='boolean')throw Error('backup_confirmation');
  return exclusive(async()=>{
   if(!enabled){if(current)save({...current,enabled:false,issue:null,retryAt:null});return;}
   if(!Number.isInteger(hour)||hour<0||hour>23)throw Error('backup_hour');
   let chosen;
   try{chosen=await destination(folder,store.protectedFolders());}catch{throw Error('backup_destination');}
   if(current?.folder===chosen){
    await shelfFor(current);save({...current,hour,enabled:true,issue:null,retryAt:null});return;
   }
   const identity=randomUUID(),shelf='鱼的年轮备份-'+identity;
   await mkdir(join(chosen,shelf));await writeFile(join(chosen,shelf,markerName),identity,{flag:'wx'});
   save({enabled:true,hour,folder:chosen,shelf,identity,last:null,retryAt:null,issue:null});
  }).then(state);
 }
 async function recover(dayPath,day){
  await directoryOnly(dayPath);
  const code=(await readFile(join(dayPath,receiptName),'utf8')).trim();
  if(!/^[a-f0-9]{64}$/.test(code))throw Error('backup_corrupt');
  const folder=join(dayPath,code);await directoryOnly(folder);
  const {manifest:m,data}=openTransfer(folder,code);
  if(m.handoff?.dailyDestination!==current.identity||m.handoff?.dailyDate!==day)throw Error('backup_corrupt');
  for(const f of m.files)await verifyFile(checkedFile(data,f),f);
  return {day,code,folder,asOf:m.handoff.asOf,files:m.files.length,stopped:m.handoff.stops.length};
 }
 async function publish(shelf,day){
  const dayPath=join(shelf,day);
  const existing=await lstat(dayPath).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
  if(!existing)return writeDay();
  try{return await recover(dayPath,day);}catch{throw Error('backup_corrupt');}
  async function writeDay(){
   return backup.dailySnapshot(async(source,{manifest,stops,reminders,asOf})=>{
    await shelfFor(current);
    const archiveHash=digest(JSON.stringify(manifest,null,2));
    const {raw,code}=transferManifest(manifest,archiveHash,stops,asOf,{dailyDate:day,dailyDestination:current.identity,reminders});
    const staging=await mkdtemp(join(shelf,'.incomplete-'));
    try{
     const pack=join(staging,code);await mkdir(pack);await mkdir(join(pack,'data'));
     await copySnapshot(join(pack,'data'),source,manifest);
     await writeFile(join(pack,'MANIFEST.json'),raw,{flag:'wx'});
     await writeFile(join(staging,receiptName),code+'\n',{flag:'wx'});
     await shelfFor(current);
     await rename(staging,dayPath);
     return {day,code,folder:join(dayPath,code),asOf,files:manifest.files.length,stopped:stops.length};
    }finally{
     if(dirname(staging)===shelf&&basename(staging).startsWith('.incomplete-'))await rm(staging,{recursive:true,force:true,maxRetries:2}).catch(()=>{});
    }
   },idle);
  }
 }
 async function run(manual=false){
  const now=clock(),day=dayOf(now);
  if(!current?.enabled){if(manual)throw Error('backup_plan_off');return;}
  if(active||!idle()){if(manual)throw Error('backup_busy');return;}
  if(current.last?.day===day||!manual&&(now.getHours()<current.hour||Date.parse(current.retryAt)>now.getTime()))return state();
  await exclusive(async()=>{
   try{
    const shelf=await shelfFor(current);
    const last=await publish(shelf,day);
    save({...current,last,issue:null,retryAt:null});
   }catch(e){
    if(e.message==='backup_busy'){if(manual)throw e;return;}
    const issue=e.message==='backup_corrupt'?'damaged':e.code==='ENOSPC'?'full':'unavailable';
    save({...current,issue,retryAt:new Date(clock().getTime()+10*60*1000).toISOString()});
    if(manual)throw Error('daily_'+issue);
   }
  });
  return state();
 }
 return {state,configure,run,busy:()=>!!active,drain:()=>active};
}
