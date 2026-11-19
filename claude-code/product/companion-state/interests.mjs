import {randomUUID} from 'node:crypto';

const signals=['spark','continue','progress','frustration','cooling','pause','resume'];
const str=(x,n)=>{if(typeof x!=='string'||!x.trim()||x.length>n)throw Error('interest_invalid');return x.trim();};
export function interestUpdates(input=[]){
 if(!Array.isArray(input)||input.length>3)throw Error('interest_invalid');const seen=new Set();
 return input.map(x=>{if(!x||!signals.includes(x.signal)||!['low','medium','high'].includes(x.confidence)||!/^[a-z0-9][a-z0-9-]{0,59}$/.test(x.key)||seen.has(x.key))throw Error('interest_invalid');seen.add(x.key);
  return {key:x.key,title:str(x.title,100),signal:x.signal,note:str(x.note,400),confidence:x.confidence,subject:'companion',progressIsReported:x.signal==='progress'};});
}
export function createInterests(db,{usable,clock}){
 db.exec(`CREATE TABLE IF NOT EXISTS companion_interest_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,channel TEXT NOT NULL,topic TEXT NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS companion_interest_channel ON companion_interest_events(channel,topic,seq);
 CREATE INDEX IF NOT EXISTS companion_interest_observation ON companion_interest_events(channel,topic,json_extract(data,'$.createdAt'),seq);
 CREATE TABLE IF NOT EXISTS companion_interest_choices(channel TEXT NOT NULL,topic TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(channel,topic));
 CREATE TABLE IF NOT EXISTS companion_interest_choices_log(seq INTEGER PRIMARY KEY AUTOINCREMENT,data TEXT NOT NULL);`);
 function append({channel,sourceIds,operationId,updates,origin,observedAt}){return updates.map(update=>{const e={...update,id:randomUUID(),channel,sourceIds,operationId,origin,createdAt:observedAt??clock()};db.prepare('INSERT INTO companion_interest_events(id,channel,topic,data) VALUES(?,?,?,?)').run(e.id,channel,e.key,JSON.stringify(e));return e.id;});}
 const choice=(c,key)=>{const r=db.prepare('SELECT data FROM companion_interest_choices WHERE channel=? AND topic=?').get(c,key);if(!r)return {status:'candidate',revision:0};const {status,revision}=JSON.parse(r.data);return {status,revision};};
 async function list(c,{before=null,limit=20}={},onlyKey){
  if((before!==null&&(typeof before!=='string'||before.length>60))||!Number.isInteger(limit)||limit<1||limit>100)throw Error('interest_invalid');
  const topics=onlyKey!==undefined?db.prepare('SELECT DISTINCT topic FROM companion_interest_events WHERE channel=? AND topic=?').all(c,onlyKey):db.prepare('SELECT DISTINCT topic FROM companion_interest_events WHERE channel=? AND (? IS NULL OR topic>?) ORDER BY topic LIMIT ?').all(c,before,before,limit+1),items=[];
  for(const {topic}of topics.slice(0,limit)){
   const events=[];let seq=Number.MAX_SAFE_INTEGER,at=Number.MAX_SAFE_INTEGER,usableCount=0,lowCount=0;
   while(usableCount<64){const rows=db.prepare("SELECT seq,data FROM companion_interest_events WHERE channel=? AND topic=? AND (json_extract(data,'$.createdAt')<? OR (json_extract(data,'$.createdAt')=? AND seq<?)) ORDER BY json_extract(data,'$.createdAt') DESC,seq DESC LIMIT 32").all(c,topic,at,at,seq);if(!rows.length)break;
    for(const row of rows){seq=row.seq;const e=JSON.parse(row.data);at=e.createdAt;if(await usable(e)){if(e.confidence!=='low'){events.push(e);usableCount++;}else if(lowCount<12){events.push(e);lowCount++;}}if(usableCount===64)break;}if(rows.length<32)break;}
   const useful=events.filter(e=>e.confidence!=='low'),last=useful[0],decision=choice(c,topic);
   if(!events.length){items.push({key:topic,contentUnavailable:true,choice:decision});continue;}
   const turns=new Set(useful.map(e=>e.operationId)),days=new Set(useful.map(e=>Math.floor((e.createdAt+8*3600000)/86400000)));
   const stage=!last?'uncertain':['pause','cooling'].includes(last.signal)?'resting':turns.size>=3&&days.size>=2?'sustained':turns.size>=2?'exploring':'seed';
   items.push({key:topic,title:(last??events[0]).title,stage,choice:decision,affectsResponse:decision.status==='adopted'&&!!last&&!['resting'].includes(stage),observedTurns:turns.size,observedDays:days.size,evidenceWindow:64,note:last?.note??'把握不足，先留作观察。',lastSignal:last?.signal??null,sourceIds:[...new Set(useful.flatMap(e=>e.sourceIds))],history:events.slice(0,12),moreEvidence:events.length>12,progressIsReported:true});
  }
  return {items,next:topics.length>limit?topics[limit-1].topic:null};
 }
 async function active(c){const items=[];let before=null;do{const page=await list(c,{before,limit:20});for(const x of page.items)if(x.affectsResponse){items.push({key:x.key,title:x.title,stage:x.stage,note:x.note,observedTurns:x.observedTurns,observedDays:x.observedDays,sourceIds:x.sourceIds,progressIsReported:true});if(items.length===5)return items;}before=page.next;}while(before);return items;}
 async function find(c,key){return (await list(c,{limit:1},key)).items[0]??null;}
 async function change({channel,key,action,expectedRevision,originChannel}){
  if(!/^[a-z0-9][a-z0-9-]{0,59}$/.test(key??'')||!['adopt','pause','dismiss'].includes(action))throw Error('interest_invalid');
  if(!db.prepare('SELECT 1 FROM companion_interest_events WHERE channel=? AND topic=?').get(channel,key))throw Error('interest_missing');
  const old=choice(channel,key);if(old.revision!==expectedRevision)throw Error('interest_stale');
  if(action==='adopt'){const found=await find(channel,key);if(!found||found.contentUnavailable||!found.sourceIds.length)throw Error('source_unavailable');}
  const result={status:{adopt:'adopted',pause:'paused',dismiss:'dismissed'}[action],revision:old.revision+1};
  db.transaction(()=>{db.prepare('INSERT INTO companion_interest_choices VALUES(?,?,?) ON CONFLICT(channel,topic) DO UPDATE SET data=excluded.data').run(channel,key,JSON.stringify({...result,originChannel}));db.prepare('INSERT INTO companion_interest_choices_log(data) VALUES(?)').run(JSON.stringify({channel,key,...result,at:clock()}));})();return result;
 }
 return {append,list,find,active,change};
}
