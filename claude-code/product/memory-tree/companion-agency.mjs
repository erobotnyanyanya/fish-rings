import {createHash,randomUUID} from 'node:crypto';

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const fail=code=>{throw Error(code);};
const text=(x,n)=>{if(typeof x!=='string'||!x.trim()||x.length>n)fail('agency_invalid');return x.trim();};
const channel=x=>text(x??'local',200);
const kinds=['joy','concern','friction','curiosity','settled','mixed'];
const labels={joy:'轻快',concern:'挂念',friction:'有些不快',curiosity:'好奇',settled:'平静',mixed:'说不清，几种感觉并存'};
const deltas={joy:[.5,.3,0],concern:[-.1,.1,.4],friction:[-.4,.2,.6],curiosity:[.2,.5,0],settled:[0,-.1,-.4],mixed:[0,0,.1]};
const intentKinds=['promise','followup','interest','explore','repair'];
const defaults={revision:0,style:'lively',paused:false,quietStart:23,quietEnd:8,utcOffsetMinutes:480,dailyLimit:5,cooldownMinutes:30};

// An inspectable product state, not a claim of subjective experience. Each
// conversation has its own state; user silence is never a negative event.
// The module has no model transport or outbound delivery capability.
export function createAgency(tree,db,{clock=()=>Date.now()}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS agency_settings(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS agency_channels(id TEXT PRIMARY KEY,revision INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS agency_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,channel TEXT NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS agency_events_channel ON agency_events(channel,seq);
 CREATE TABLE IF NOT EXISTS agency_intents(id TEXT PRIMARY KEY,channel TEXT NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS agency_intents_channel ON agency_intents(channel);
 CREATE TABLE IF NOT EXISTS agency_preparations(id TEXT PRIMARY KEY,intent_id TEXT NOT NULL,channel TEXT NOT NULL,at INTEGER NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS agency_preparations_time ON agency_preparations(at);
 CREATE TABLE IF NOT EXISTS agency_operations(id TEXT PRIMARY KEY,signature TEXT NOT NULL,result TEXT NOT NULL);`);
 if(!db.prepare('PRAGMA table_info(agency_channels)').all().some(x=>x.name==='revision'))db.exec('ALTER TABLE agency_channels ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');
 let tail=Promise.resolve(),closed=false;
 const serial=fn=>(...args)=>{if(closed)fail('agency_closed');const p=tail.then(()=>fn(...args));tail=p.catch(()=>{});return p;};
 const settings=()=>{const r=db.prepare('SELECT data FROM agency_settings WHERE slot=1').get();return r?JSON.parse(r.data):{...defaults};};
 const revision=c=>db.prepare('SELECT revision FROM agency_channels WHERE id=?').get(c)?.revision??0;
 const bump=c=>db.prepare('INSERT INTO agency_channels(id,revision) VALUES(?,1) ON CONFLICT(id) DO UPDATE SET revision=revision+1').run(c);
 const intents=c=>db.prepare('SELECT data FROM agency_intents WHERE channel=? ORDER BY rowid DESC LIMIT 100').all(c).map(r=>JSON.parse(r.data));
 const put=j=>db.prepare('INSERT INTO agency_intents VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(j.id,j.channel,JSON.stringify(j));
 const day=t=>Math.floor((t+settings().utcOffsetMinutes*60000)/86400000);
 const policy=p=>hash(p);
 function operation(b){const id=text(b.operationId,160),signature=hash(b),old=db.prepare('SELECT * FROM agency_operations WHERE id=?').get(id);if(old&&old.signature!==signature)fail('agency_conflict');return {id,signature,result:old?JSON.parse(old.result):null};}
 const remember=(op,result)=>db.prepare('INSERT INTO agency_operations VALUES(?,?,?)').run(op.id,op.signature,JSON.stringify(result));
 function refs(ids){if(!Array.isArray(ids)||ids.length>8||new Set(ids).size!==ids.length)fail('agency_invalid');return ids.map(x=>text(x,200));}
 async function originals(ids){const out=[];for(const id of ids){const o=await tree.original(id);if(o.corrected)fail('agency_stale');out.push(o);}return out;}
 async function verifiedSources(ids){const head=await tree.head(),out=await originals(ids);if(head!==await tree.head())fail('agency_stale');return out;}
 async function usable(j){try{await originals(j.sourceIds);return true;}catch{return false;}}
 function configure(b){
  const old=settings();if(b.expectedRevision!==old.revision)fail('agency_stale');
  if(!['quiet','natural','lively'].includes(b.style)||typeof b.paused!=='boolean'||![b.quietStart,b.quietEnd].every(x=>Number.isInteger(x)&&x>=0&&x<=23)||!Number.isInteger(b.utcOffsetMinutes)||b.utcOffsetMinutes< -720||b.utcOffsetMinutes>840||!Number.isInteger(b.dailyLimit)||b.dailyLimit<1||b.dailyLimit>10||!Number.isInteger(b.cooldownMinutes)||b.cooldownMinutes<15||b.cooldownMinutes>1440)fail('agency_invalid');
  const next={revision:old.revision+1,style:b.style,paused:b.paused,quietStart:b.quietStart,quietEnd:b.quietEnd,utcOffsetMinutes:b.utcOffsetMinutes,dailyLimit:b.dailyLimit,cooldownMinutes:b.cooldownMinutes};
  db.prepare('INSERT INTO agency_settings VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET data=excluded.data').run(JSON.stringify(next));return next;
 }
 function eventInput(b,origin){
  if(!kinds.includes(b.kind)||!['low','medium','high'].includes(b.confidence??'low'))fail('agency_invalid');
  const ids=refs(b.sourceIds??[]);if(origin==='model'&&!ids.length)fail('agency_invalid');
  return {id:randomUUID(),channel:channel(b.channel),kind:b.kind,note:text(b.note,400),sourceIds:ids,confidence:b.confidence??'low',origin,createdAt:clock(),causedBy:text(b.causedBy??b.operationId,160),subjectiveFeeling:false};
 }
 function intentInput(b,origin){
  if(!intentKinds.includes(b.kind))fail('agency_invalid');
  const dueAt=b.dueAt??clock(),expiresAt=b.expiresAt??dueAt+7*86400000;
  if(!Number.isSafeInteger(dueAt)||!Number.isSafeInteger(expiresAt)||dueAt<0||dueAt>clock()+366*86400000||expiresAt<=dueAt||expiresAt>dueAt+366*86400000)fail('agency_invalid');
  const sourceIds=refs(b.sourceIds??[]);if(origin==='model'&&!sourceIds.length)fail('agency_invalid');
  return {id:randomUUID(),channel:channel(b.channel),kind:b.kind,title:text(b.title,100),note:text(b.note,400),sourceIds,origin,confirmed:origin==='owner'||b.kind!=='promise',status:'waiting',dueAt,expiresAt,createdAt:clock(),preparedAt:null,draft:null,sent:false};
 }
 async function record(b){const op=operation(b);if(op.result)return op.result;const e=eventInput(b,'owner');await verifiedSources(e.sourceIds);db.transaction(()=>{db.prepare('INSERT INTO agency_events(id,channel,data) VALUES(?,?,?)').run(e.id,e.channel,JSON.stringify(e));bump(e.channel);remember(op,{id:e.id});})();return {id:e.id};}
 async function offer(b){const op=operation(b);if(op.result)return op.result;const j=intentInput(b,'owner');await verifiedSources(j.sourceIds);db.transaction(()=>{put(j);bump(j.channel);remember(op,{id:j.id});})();return {id:j.id};}
 // Called only with validated cognition output. One transaction commits both
 // state and proposal, so replaying a received model result cannot grow it twice.
 async function acceptModel(b,{signal}={}){
  const op=operation(b);if(op.result)return op.result;
  const e=b.appraisal?eventInput({...b.appraisal,channel:b.channel,operationId:b.operationId,sourceIds:b.sourceIds,causedBy:b.operationId},b.simulated?'rehearsal':'model'):null;
  if(b.initiative&&(!Number.isInteger(b.initiative.delayMinutes)||b.initiative.delayMinutes<0||b.initiative.delayMinutes>10080))fail('agency_invalid');
  const j=b.initiative?intentInput({...b.initiative,channel:b.channel,sourceIds:b.sourceIds,dueAt:clock()+b.initiative.delayMinutes*60000},b.simulated?'rehearsal':'model'):null;
  if(!b.sourceIds?.length)fail('agency_invalid');await verifiedSources(refs(b.sourceIds));
  signal?.throwIfAborted();const result={eventId:e?.id??null,intentId:j?.id??null};
  db.transaction(()=>{if(e)db.prepare('INSERT INTO agency_events(id,channel,data) VALUES(?,?,?)').run(e.id,e.channel,JSON.stringify(e));if(j)put(j);if(e||j)bump(channel(b.channel));remember(op,result);})();return result;
 }
 function quiet(p){const h=Math.floor(((clock()+p.utcOffsetMinutes*60000)%86400000+86400000)%86400000/3600000);return p.quietStart!==p.quietEnd&&(p.quietStart<p.quietEnd?h>=p.quietStart&&h<p.quietEnd:h>=p.quietStart||h<p.quietEnd);}
 function gate(j,p){
  if(p.paused)return 'paused';if(j.status!=='waiting')return j.status;
  if(clock()>=j.expiresAt)return 'expired';if(j.dueAt>clock())return 'not_due';
  if(j.confirmed===false)return 'needs_confirmation';
  if(p.style==='quiet'&&j.kind!=='promise')return 'quiet_style';if(quiet(p))return 'quiet_hours';
  const start=day(clock())*86400000-p.utcOffsetMinutes*60000;
  if(db.prepare('SELECT COUNT(*) AS n FROM agency_preparations WHERE at>=? AND at<?').get(start,start+86400000).n>=p.dailyLimit)return 'daily_limit';
  if(db.prepare('SELECT 1 FROM agency_preparations WHERE channel=? AND at>? LIMIT 1').get(j.channel,clock()-p.cooldownMinutes*60000))return 'cooldown';
  return 'eligible';
 }
 async function context(c='local'){
  c=channel(c);db.prepare('INSERT OR IGNORE INTO agency_channels(id) VALUES(?)').run(c);const p=settings(),actionRevision=revision(c),events=[],sourceIds=new Set();
  for(const row of db.prepare("SELECT data FROM agency_events WHERE channel=? AND json_extract(data,'$.kind') IN ('joy','concern','friction','curiosity','settled','mixed') ORDER BY seq DESC LIMIT 32").all(c)){
   const e=JSON.parse(row.data);if(!kinds.includes(e.kind)||clock()-e.createdAt>48*3600000||!await usable(e))continue;
   const weight=2**(-Math.max(0,clock()-e.createdAt)/(4*3600000));if(weight<.04)continue;
   events.push({...e,weight});for(const id of e.sourceIds)sourceIds.add(id);
  }
  const axes=[0,0,0];for(const e of events)for(let i=0;i<3;i++)axes[i]+=deltas[e.kind][i]*e.weight;
  const mood=events.length?(Math.max(...events.map(e=>e.weight))<.25?'逐渐平静':labels[events[0].kind]):'平静';
  const goals=[];for(const j of intents(c)){if(j.confirmed===false||['dismissed','completed','cancelled'].includes(j.status)||clock()>=j.expiresAt||!await usable(j))continue;for(const id of j.sourceIds)sourceIds.add(id);goals.push({id:j.id,kind:j.kind,title:j.title,note:j.note,dueAt:j.dueAt,expiresAt:j.expiresAt,status:j.status,origin:j.origin});if(goals.length===5)break;}
  const body={channel:c,actionRevision,mood,axes:axes.map(v=>Math.round(Math.max(-1,Math.min(1,v))*100)/100),basis:events.slice(0,5).map(({id,kind,note,origin,confidence,createdAt})=>({id,kind,note,origin,confidence,createdAt})),goals:p.paused?[]:goals,style:p.style,paused:p.paused,subjectiveFeeling:false,sendPermission:false,sourceIds:[...sourceIds],policyRevision:policy(p),controlHead:await tree.head()};
  return {...body,stateRevision:hash(body)};
 }
 async function validate(view,{current=true}={}){if(view.policyRevision!==policy(settings())||view.controlHead!==await tree.head()||(current&&(view.actionRevision!==revision(view.channel)||view.goals.some(j=>clock()>=j.expiresAt))))fail('agency_stale');await verifiedSources(view.sourceIds);}
 async function inspect(b){const table=b.type==='event'?'agency_events':b.type==='intent'?'agency_intents':fail('agency_invalid'),row=db.prepare('SELECT data FROM '+table+' WHERE id=? AND channel=?').get(text(b.id,100),channel(b.channel));if(!row)fail('agency_missing');const item=JSON.parse(row.data);if(!await usable(item))return {id:item.id,contentUnavailable:true};return {item,sources:await originals(item.sourceIds)};}
 async function prepare(id,c){
  const row=db.prepare('SELECT data FROM agency_intents WHERE id=?').get(text(id,100));if(!row)fail('agency_missing');const j=JSON.parse(row.data);
  if(c!==undefined&&j.channel!==channel(c))fail('agency_missing');
  if(!await usable(j)){j.status='source_unavailable';db.transaction(()=>{put(j);bump(j.channel);})();return {id:j.id,reason:'source_unavailable'};}
  const p=settings(),reason=gate(j,p);if(reason!=='eligible')return {id:j.id,reason};
  // Local preparation is synchronous after the last source/control check.
  // An offline draft is never an outbound message, a promise fulfilled, or a
  // new experience. Quiet hours postpone it; they do not erase its intent.
  const source=await verifiedSources(j.sourceIds);if(policy(p)!==policy(settings()))fail('agency_stale');
  const intro={promise:'之前记下的约定',followup:'想接着关心的事',interest:'想和你分享的话题',explore:'想进一步了解的方向',repair:'想重新说明的一件事'}[j.kind];
  j.draft=intro+'：'+j.title+'。'+j.note+(source.length?'\n依据原话：「'+source[0].text.slice(0,220)+'」':'');
  j.status='ready';j.preparedAt=clock();j.modelUsed=false;
  db.transaction(()=>{put(j);bump(j.channel);db.prepare('INSERT INTO agency_preparations VALUES(?,?,?,?,?)').run(randomUUID(),j.id,j.channel,j.preparedAt,JSON.stringify(j));})();return {id:j.id,reason:'ready'};
 }
 function change(b){const row=db.prepare('SELECT data FROM agency_intents WHERE id=? AND channel=?').get(text(b.id,100),channel(b.channel));if(!row)fail('agency_missing');const j=JSON.parse(row.data);
  if(!['dismiss','complete','cancel','snooze','confirm'].includes(b.action))fail('agency_invalid');
  if(['completed','cancelled','dismissed'].includes(j.status))return {id:j.id,status:j.status};
  if(b.action==='confirm'){if(j.kind!=='promise')fail('agency_invalid');j.confirmed=true;}
  else if(b.action==='snooze'){if(![30,120,480,1440].includes(b.minutes))fail('agency_invalid');j.status='waiting';j.dueAt=clock()+b.minutes*60000;j.expiresAt=Math.max(j.expiresAt,j.dueAt+86400000);j.draft=null;}
  else j.status={dismiss:'dismissed',complete:'completed',cancel:'cancelled'}[b.action];
  db.transaction(()=>{db.prepare('INSERT INTO agency_events(id,channel,data) VALUES(?,?,?)').run(randomUUID(),j.channel,JSON.stringify({kind:'intent_action',intentId:j.id,action:b.action,createdAt:clock(),sourceIds:[],channel:j.channel}));put(j);bump(j.channel);})();return {id:j.id,status:j.status};
 }
 async function state(c='local'){
  c=channel(c);const p=settings(),view=await context(c),history=[];
  for(const row of db.prepare('SELECT data FROM agency_events WHERE channel=? ORDER BY seq DESC LIMIT 30').all(c)){const e=JSON.parse(row.data);history.push(await usable(e)?{...e,label:labels[e.kind]??'安排变更'}:{id:e.id,contentUnavailable:true});}
  const queue=[];for(const j of intents(c))queue.push(await usable(j)?{...j,reason:gate(j,p)}:{id:j.id,channel:c,status:j.status,contentUnavailable:true});
  const channels=db.prepare('SELECT id AS channel FROM agency_channels UNION SELECT channel FROM agency_events UNION SELECT channel FROM agency_intents').all().map(x=>x.channel);
  return {settings:p,view,history,intents:queue,channels:[...new Set(['local',c,...channels])],automaticSend:false,modelCalls:0};
 }
 async function tick(){
  const p=settings();if(p.paused||quiet(p))return;
  const rows=db.prepare("SELECT data FROM agency_intents AS i WHERE json_extract(data,'$.status')='waiting' AND json_extract(data,'$.dueAt')<=? AND json_extract(data,'$.expiresAt')>? AND json_extract(data,'$.confirmed') IS NOT 0 AND (?!='quiet' OR json_extract(data,'$.kind')='promise') AND NOT EXISTS(SELECT 1 FROM agency_preparations AS q WHERE q.channel=i.channel AND q.at>?) ORDER BY json_extract(data,'$.dueAt') LIMIT 100").all(clock(),clock(),p.style,clock()-p.cooldownMinutes*60000);
  for(const row of rows){const j=JSON.parse(row.data);if(gate(j,p)==='eligible'&&(await prepare(j.id)).reason==='ready')break;}
 }
 return {context:serial(context),validate:serial(validate),applied:op=>!!db.prepare('SELECT 1 FROM agency_operations WHERE id=?').get(op),inspect:serial(inspect),configure:serial(configure),record:serial(record),offer:serial(offer),acceptModel:serial(acceptModel),prepare:serial(prepare),change:serial(change),state:serial(state),tick:serial(tick),async close(){closed=true;await tail;}};
}
