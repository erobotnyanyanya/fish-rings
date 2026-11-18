import {createHash,randomUUID} from 'node:crypto';
import {observedOriginal} from './observed-original.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function createLearningIntake(tree,db,{binding,learning}){
 db.exec(`CREATE TABLE IF NOT EXISTS learning_watches(channel TEXT PRIMARY KEY,binding TEXT NOT NULL,epoch TEXT NOT NULL,after_row INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS learning_seen(channel TEXT NOT NULL,job TEXT NOT NULL,PRIMARY KEY(channel,job));`);
 const watch=channel=>db.prepare('SELECT * FROM learning_watches WHERE channel=?').get(channel);
 const seen=(channel,id)=>db.prepare('INSERT OR IGNORE INTO learning_seen VALUES(?,?)').run(channel,id);
 const assigned=db.prepare("SELECT 1 FROM learning_jobs j,json_each(j.data,'$.sourceIds') s WHERE json_extract(j.data,'$.kind')='organize' AND s.value=? LIMIT 1");
 let tail=Promise.resolve();
 const serial=fn=>(...args)=>{const p=tail.then(()=>fn(...args));tail=p.catch(()=>{});return p;};
 async function current(channel){
  const b=await binding(channel);
  if(!b.audience)throw Error('continuity_missing');
  return b.hash;
 }
 function coveredSet(){
  return tree.run(()=>{const v=tree.latest();return new Set(v?tree.manifest(v).nodes.flatMap(n=>n.sourceIds):[]);});
 }
 async function eligible(row,channel,covered){
  const job=JSON.parse(row.data);
  if(covered.has(job.sourceId)||assigned.get(job.sourceId))return null;
  const observed=await observedOriginal(tree,binding,channel,row.id,job);
  if(!observed)return null;
  const messages=observed.turn.dialogue.filter(m=>m.role==='user'&&m.text.trim());
  if(!messages.length)return null;
  return {id:row.id,sourceId:job.sourceId,snippet:messages[0].text.slice(0,160),at:job.createdAt};
 }
 async function configure({channel,enabled}){
  if(typeof enabled!=='boolean')throw Error('learning_invalid');
  const bound=await current(channel),old=watch(channel);
  if(!enabled){
   const cancelled=db.transaction(()=>{db.prepare('DELETE FROM learning_watches WHERE channel=?').run(channel);return learning.stopWatching(channel);})();
   return {enabled:false,cancelled};
  }
  if(old?.binding!==bound)db.transaction(()=>{
   if(old)learning.stopWatching(channel);
   db.prepare('INSERT OR REPLACE INTO learning_watches SELECT ?,?,?,coalesce(max(rowid),0) FROM companion_evaluations').run(channel,bound,randomUUID());
  })();
  return {enabled:true};
 }
 async function preview({channel,before=Number.MAX_SAFE_INTEGER}){
  if(!Number.isSafeInteger(before)||before<1)throw Error('learning_invalid');
  const bound=await current(channel),head=await tree.head(),covered=await coveredSet();
  const rows=db.prepare(`SELECT rowid,id,data FROM companion_evaluations e WHERE rowid<? AND json_extract(data,'$.channel')=?
   AND json_extract(data,'$.status') IN ('completed','no_change')
   AND NOT EXISTS (SELECT 1 FROM learning_seen WHERE channel=? AND job=e.id)
   ORDER BY rowid DESC LIMIT 21`).all(before,channel,channel);
  const items=[];
  for(const row of rows.slice(0,20)){const item=await eligible(row,channel,covered);if(item)items.push(item);}
  if(await tree.head()!==head||await current(channel)!==bound)throw Error('learning_stale');
  return {items,nextBefore:rows.length>20?rows[19].rowid:null,enabled:watch(channel)?.binding===bound};
 }
 async function submit({channel,ids,confirm}){
  if(confirm!==true||!Array.isArray(ids)||!ids.length||ids.length>20||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)))throw Error('learning_invalid');
  const bound=await current(channel),covered=await coveredSet(),items=[];
  const lookup=db.prepare("SELECT id,data FROM companion_evaluations WHERE id=? AND json_extract(data,'$.channel')=?");
  for(const id of ids){
   const row=lookup.get(id,channel);
   if(!row)throw Error('learning_stale');
   const item=await eligible(row,channel,covered);
   if(item)items.push(item);
  }
  if(await current(channel)!==bound)throw Error('learning_stale');
  if(!items.length)return {queued:0,tasks:0};
  const tasks=await queue(channel,bound,items,'selected');
  return {queued:items.length,tasks};
 }
 async function queue(channel,bound,items,kind){
  const token='intake:'+hash([kind,channel,items.map(i=>i.id)]);
  const r=await learning.batch({sourceIds:items.map(i=>i.sourceId),effort:learning.settings().effort,operationId:token},
   {channel,bindingHash:bound,kind});
  db.transaction(()=>{for(const i of items)seen(channel,i.id);})();
  return r.batches;
 }
 async function tick(){
  if(!db.prepare('SELECT 1 FROM learning_watches LIMIT 1').get())return;
  const rows=db.prepare(`SELECT e.rowid,e.id,e.data,w.channel,w.binding,w.epoch FROM learning_watches w JOIN companion_evaluations e
   ON json_extract(e.data,'$.channel')=w.channel AND e.rowid>w.after_row
   WHERE json_extract(e.data,'$.status') IN ('completed','no_change')
   AND NOT EXISTS(SELECT 1 FROM learning_seen s WHERE s.channel=w.channel AND s.job=e.id)
   ORDER BY e.rowid LIMIT 3`).all();
  if(!rows.length)return;
  const covered=await coveredSet(),groups=new Map();
  for(const row of rows){
   if((await binding(row.channel)).hash!==row.binding){
    db.transaction(()=>{db.prepare('DELETE FROM learning_watches WHERE channel=?').run(row.channel);learning.stopWatching(row.channel);})();
    continue;
   }
   const item=await eligible(row,row.channel,covered);
   if(!item){seen(row.channel,row.id);continue;}
   if(!groups.has(row.channel))groups.set(row.channel,{row,items:[]});
   groups.get(row.channel).items.push(item);
  }
  for(const {row,items} of groups.values()){
   if(watch(row.channel)?.epoch===row.epoch&&await current(row.channel)===row.binding)await queue(row.channel,row.binding,items,'future');
  }
 }
 return {configure:serial(configure),preview:serial(preview),submit:serial(submit),tick:serial(tick)};
}
