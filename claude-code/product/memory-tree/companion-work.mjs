import {randomUUID,createHash} from 'node:crypto';

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const fail=x=>{throw Error(x);};
const clean=(x,n)=>{if(typeof x!=='string'||x.length>n)fail('work_invalid');return x.trim();};
const tones=['自然','安静倾听','轻松活泼','认真讨论'];
// Product state only. No permanent emotions inferred from chat, no external
// delivery, no model spending, no automatic publication.
export function createCompanionWork(tree,db,maintenance,{clock=()=>Date.now(),fault=()=>{},scheduler}={}){
 db.exec('CREATE TABLE IF NOT EXISTS companion_preferences(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS companion_tasks(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE UNIQUE INDEX IF NOT EXISTS companion_operation ON companion_tasks(json_extract(data,\'$.operationId\'));');
 db.exec("UPDATE companion_tasks SET data=json_set(data,'$.status','interrupted','$.error','process_interrupted') WHERE json_extract(data,'$.status')='running'");
 db.exec('CREATE TABLE IF NOT EXISTS companion_queue(slot INTEGER PRIMARY KEY CHECK(slot=1),paused INTEGER NOT NULL); INSERT OR IGNORE INTO companion_queue VALUES(1,0)');
 const paused=()=>!!db.prepare('SELECT paused FROM companion_queue WHERE slot=1').get().paused;
 let running=null,closing=false,tail=Promise.resolve();
 const serial=fn=>(...args)=>{const p=tail.then(()=>fn(...args));tail=p.catch(()=>{});return p;};
 const read=()=>{const r=db.prepare('SELECT data FROM companion_preferences WHERE slot=1').get();return r?JSON.parse(r.data):{revision:0,tone:'自然',interests:[],note:'',until:null,allowDraftFollowup:false};};
 const save=j=>db.prepare('INSERT INTO companion_tasks VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(j.id,JSON.stringify(j));
 const get=id=>{const r=db.prepare('SELECT data FROM companion_tasks WHERE id=?').get(clean(id,80));if(!r)fail('work_missing');return JSON.parse(r.data);};
 const meta=j=>({id:j.id,kind:j.kind,status:j.status,createdAt:j.createdAt,dueAt:j.dueAt,attempts:j.attempts,error:j.error??null,maintenanceId:j.maintenanceId??null,sourceCount:j.sourceIds.length});
 function effective(p){
  const expired=p.until!==null&&clock()>=p.until;
  return {...p,...(expired?{tone:'自然',note:'',until:null}:{}),expired,revision:String(p.revision)+(expired?':expired':''),origin:'owner-selected-expression-preference',subjectiveFeeling:false,sendPermission:false};
 }
 async function context(){return effective(read());}
 function configure(b){
  if(!tones.includes(b.tone)||!Array.isArray(b.interests)||b.interests.length>8||typeof b.allowDraftFollowup!=='boolean'||![0,1,4,12,24].includes(b.hours))fail('work_invalid');
  const old=read();if(b.expectedRevision!==old.revision)fail('work_stale');
  const p={revision:old.revision+1,tone:b.tone,interests:[...new Set(b.interests.map(x=>clean(x,40)).filter(Boolean))],note:clean(b.note,300),until:b.hours?clock()+b.hours*3600000:null,allowDraftFollowup:b.allowDraftFollowup};
  db.prepare('INSERT INTO companion_preferences VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET data=excluded.data').run(JSON.stringify(p));return p;
 }
 async function sources(j){
  const current=await tree.current();if((current?.snapshotId??null)!==j.snapshotId||await tree.head()!==j.controlHead)fail('work_stale');
  const result=[];for(const id of j.sourceIds){const o=await tree.original(id);if(o.corrected)fail('work_stale');result.push(o);}
  return result;
 }
 async function enqueue(b){
  if(!['organize','reflect','followup'].includes(b.kind)||!Array.isArray(b.sourceIds)||b.sourceIds.length<1||b.sourceIds.length>20||new Set(b.sourceIds).size!==b.sourceIds.length||b.sourceIds.some(id=>typeof id!=='string'||id.length>200)||!Number.isInteger(b.delayMinutes)||b.delayMinutes<0||b.delayMinutes>10080||!/^[a-f0-9-]{36}$/.test(b.operationId??''))fail('work_invalid');
  if(b.kind==='followup'&&!read().allowDraftFollowup)fail('work_followup_disabled');
  const signature=hash({kind:b.kind,sourceIds:b.sourceIds,delayMinutes:b.delayMinutes});
  const old=db.prepare("SELECT data FROM companion_tasks WHERE json_extract(data,'$.operationId')=?").get(b.operationId);
  if(old){const j=JSON.parse(old.data);if(j.signature!==signature)fail('work_conflict');return meta(j);}
  const current=await tree.current(),j={id:randomUUID(),operationId:b.operationId,signature,kind:b.kind,sourceIds:b.sourceIds,status:'queued',createdAt:new Date(clock()).toISOString(),dueAt:clock()+b.delayMinutes*60000,attempts:0,snapshotId:current?.snapshotId??null,controlHead:await tree.head()};
  await sources(j);save(j);return meta(j);
 }
 async function run(j){
  j.status='running';j.attempts++;save(j);
  try{
   const originals=await sources(j);
   if(j.kind==='followup'){
    if(!read().allowDraftFollowup)fail('work_followup_disabled');
    j.result={draft:'上次你提到「'+originals[0].text.slice(0,100)+'」。现在还想聊这件事吗？',sent:false,requiresReview:true};
   }else{
    // Preparation is recoverable and never publishes. Old interrupted drafts
    // remain evidence if a crash happened between these two durable writes.
    if(!j.maintenanceId){const m=await maintenance.prepare({sourceIds:j.sourceIds,mode:j.kind==='reflect'?'interpretation':'excerpt',operationId:'work:'+j.id});fault('after-preparation');j.maintenanceId=m.id;save(j);}
    await maintenance.inspect(j.maintenanceId);
    j.result={maintenanceId:j.maintenanceId,modelUsed:false,questions:j.kind==='reflect'?[
     '这些原话在说同一件事，还是不同时间、不同人的经历？','哪些是原话，哪些是我的理解？','新说法是否更正了旧记忆？没有明确依据时先保留两种可能。'
    ]:[],note:j.kind==='reflect'?'已备好依据与反思问题，等待你或后续模型核对；未自动得出结论。':'已将指定原话准备为整理候选，等待核对和发布。'};
   }
   await sources(j);j.status='ready';j.error=null;j.finishedAt=new Date(clock()).toISOString();save(j);
  }catch(e){j.status='failed';j.error=['work_stale','source_unavailable','maintenance_stale','maintenance_identity_source','work_followup_disabled'].includes(e.message)?e.message:'preparation_failed';save(j);}
 }
 async function tick(){
  if(closing||running||paused())return;
  const row=db.prepare("SELECT data FROM companion_tasks WHERE json_extract(data,'$.status')='queued' AND json_extract(data,'$.dueAt')<=? ORDER BY json_extract(data,'$.dueAt'),rowid LIMIT 1").get(clock());
  if(!row)return;
  const job=JSON.parse(row.data),ticket=scheduler?.begin('maintenance');
  if(scheduler&&!ticket)return;
  running=run(job);try{await running;}finally{ticket?.(job.status==='ready');running=null;}
 }
 async function reconcile(j){
  if(j.maintenanceId&&j.status==='ready')try{const m=await maintenance.inspect(j.maintenanceId);if(m.status==='published'){j.status='published';j.publication=m.publication;save(j);}}catch{/* Preserve evidence when the base or sources changed. */}
  return j;
 }
 async function inspect(id){const j=await reconcile(get(id));if(j.status==='published')return {...meta(j),publication:j.publication,result:{note:'这次整理已经发布，旧原话和旧版本保留。'}};try{await sources(j);}catch{return {...meta(j),contentUnavailable:true};}return {...meta(j),result:j.result??null,sources:await sources(j)};}
 async function retry(id){const j=get(id);if(!['failed','interrupted'].includes(j.status)||j.attempts>=3)fail('work_retry_invalid');await sources(j);j.status='queued';j.dueAt=clock();j.error=null;save(j);return meta(j);}
 function cancel(id){const j=get(id);if(j.status==='running')fail('work_running');if(['queued','failed','interrupted'].includes(j.status)){j.status='cancelled';save(j);}return meta(j);}
 return {context,configure:serial(configure),enqueue:serial(enqueue),tick:serial(tick),inspect:serial(inspect),retry:serial(retry),cancel:serial(cancel),
  pause(value){if(typeof value!=='boolean')fail('work_invalid');db.prepare('UPDATE companion_queue SET paused=? WHERE slot=1').run(value?1:0);return {paused:value};},
  async state(){const preferences=read(),tasks=[];for(const r of db.prepare('SELECT data FROM companion_tasks ORDER BY rowid DESC LIMIT 50').all())tasks.push(meta(await reconcile(JSON.parse(r.data))));return {preferences,effectivePreferences:effective(preferences),tasks,paused:paused(),modelCalls:0,automaticPublish:false,automaticSend:false};},
  async close(){closing=true;await tail;await running;}
 };
}
