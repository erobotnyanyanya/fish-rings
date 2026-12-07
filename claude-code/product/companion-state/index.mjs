import {createHash,randomUUID} from 'node:crypto';
import {turnDiary} from '../../../dist/plugin/claude-code/product/companion-state/diary.js';
import {adjustTopic} from '../../../dist/plugin/claude-code/product/companion-state/topic-feedback.js';
import {assess} from './appraisal.mjs';
import {motives,selectIntent} from './motivation.mjs';
import {createContinuity} from './continuity.mjs';
import {createInterests,interestUpdates,interestInHerWords} from './interests.mjs';
import {calendarDay,dayLabel} from '../../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';
import {createActivities} from './activities.mjs';
import {publicURL} from '../memory-tree/public-reader.mjs';
import {moodKinds as kinds,moodLabels as labels,moodDefaults,moodPolicy,moodDetails,moodEligible,projectMood} from './affect.mjs';

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const fail=code=>{throw Error(code);};
const text=(x,n)=>{if(typeof x!=='string'||!x.trim()||x.length>n)fail('agency_invalid');return x.trim();};
const channel=x=>text(x??'local',200);
const intentKinds=['promise','followup','interest','explore','repair'];
const defaults={revision:0,style:'lively',paused:false,localActivities:false,quietStart:23,quietEnd:8,utcOffsetMinutes:480,dailyLimit:5,cooldownMinutes:30,...moodDefaults};

// An inspectable product state, not a claim of subjective experience. Each
// conversation has its own state; user silence is never a negative event.
// The module has no model transport or outbound delivery capability.
export function createCompanionState({sources:tree,db,clock=()=>Date.now(),activityExecutor,activityTimeoutMs,activityCheckpoint,reminderRegister,scheduler,journalCardBasis,diaryEnabled=()=>true}){
 db.exec(`CREATE TABLE IF NOT EXISTS agency_settings(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS agency_channels(id TEXT PRIMARY KEY,revision INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS agency_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,channel TEXT NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS agency_events_channel ON agency_events(channel,seq);
 CREATE TABLE IF NOT EXISTS agency_intents(id TEXT PRIMARY KEY,channel TEXT NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS agency_intents_channel ON agency_intents(channel);
 CREATE TABLE IF NOT EXISTS agency_preparations(id TEXT PRIMARY KEY,intent_id TEXT NOT NULL,channel TEXT NOT NULL,at INTEGER NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS agency_preparations_time ON agency_preparations(at);
 CREATE TABLE IF NOT EXISTS agency_chat_shares(intent_id TEXT PRIMARY KEY,channel TEXT NOT NULL,receipt TEXT UNIQUE NOT NULL,at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS agency_chat_shares_time ON agency_chat_shares(channel,at);
 CREATE TABLE IF NOT EXISTS agency_operations(id TEXT PRIMARY KEY,signature TEXT NOT NULL,result TEXT NOT NULL);`);
 if(!db.prepare('PRAGMA table_info(agency_channels)').all().some(x=>x.name==='revision'))db.exec('ALTER TABLE agency_channels ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');
 let tail=Promise.resolve(),closed=false,activityCursor=0,activitySweepAt=0;
 const serial=fn=>(...args)=>{if(closed)fail('agency_closed');const p=tail.then(()=>fn(...args));tail=p.catch(()=>{});return p;};
 const settings=()=>{const r=db.prepare('SELECT data FROM agency_settings WHERE slot=1').get();return {...defaults,...(r?JSON.parse(r.data):{})};};
 const revision=c=>db.prepare('SELECT revision FROM agency_channels WHERE id=?').get(c)?.revision??0;
 const bump=c=>db.prepare('INSERT INTO agency_channels(id,revision) VALUES(?,1) ON CONFLICT(id) DO UPDATE SET revision=revision+1').run(c);
 const put=j=>db.prepare('INSERT INTO agency_intents VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(j.id,j.channel,JSON.stringify(j));
 const day=t=>Math.floor((t+settings().utcOffsetMinutes*60000)/86400000);
 const policy=p=>hash(p);
 // A change in quiet hours or daily quota reschedules work; it does not change what the reader can see.
 const diaryPolicy=p=>hash([p.paused,p.style,p.moodMode,p.moodConfidence,p.moodHalfLifeHours]);
 function operation(b){const id=text(b.operationId,160),signature=hash(b),old=db.prepare('SELECT * FROM agency_operations WHERE id=?').get(id);if(old&&old.signature!==signature)fail('agency_conflict');return {id,signature,result:old?JSON.parse(old.result):null};}
 const remember=(op,result)=>db.prepare('INSERT INTO agency_operations VALUES(?,?,?)').run(op.id,op.signature,JSON.stringify(result));
 function refs(ids){if(!Array.isArray(ids)||ids.length>8||new Set(ids).size!==ids.length)fail('agency_invalid');return ids.map(x=>text(x,200));}
 async function originals(ids){const out=[];for(const id of ids){const o=await tree.original(id);if(o.corrected)fail('agency_stale');out.push(o);}return out;}
 async function verifiedSources(ids){const head=await tree.head(),out=await originals(ids);if(head!==await tree.head())fail('agency_stale');return out;}
 async function usable(j){try{await originals(j.sourceIds);return true;}catch{return false;}}
 // Apply later owner choices before a restored library can prepare a reminder.
 function applyReminderDecision(j,decision){
  if(j.reminderProfile===decision.profile&&(j.reminderDecisionSeq??0)>=decision.seq)return;
  if(['waiting','ready','on_hold'].includes(j.status)){
   if(decision.action==='hold'&&j.status!=='on_hold')adjustTopic(j,'change',clock());
   if(decision.action==='resume'&&(j.status==='on_hold'||j.topicHoldUntil>clock()))adjustTopic(j,'continue',clock());
   const terminal={cancel:'cancelled',complete:'completed',dismiss:'dismissed'}[decision.action];
   if(terminal){j.status=terminal;j.draft=null;j.preparedAt=null;j.topicRevision=(j.topicRevision??0)+1;}
  }
  j.reminderProfile=decision.profile;j.reminderDecisionSeq=decision.seq;put(j);bump(j.channel);
  db.prepare('INSERT INTO agency_events(id,channel,data) VALUES(?,?,?)').run(randomUUID(),j.channel,JSON.stringify({kind:'intent_action',intentId:j.id,action:decision.action,createdAt:clock(),sourceIds:j.sourceIds,channel:j.channel}));
 }
 if(reminderRegister)db.transaction(()=>{
  const lookup=db.prepare('SELECT data FROM agency_intents WHERE id=?');
  const replay=decision=>{const row=lookup.get(decision.intent);if(row)applyReminderDecision(JSON.parse(row.data),decision);};
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='carried_reminders'").get()){
   for(const row of db.prepare('SELECT data FROM carried_reminders').all())replay(JSON.parse(row.data));
   db.exec('DELETE FROM carried_reminders');
  }
  // Local owner choices are applied after the transferred copy.
  for(const decision of reminderRegister.all())replay(decision);
 })();
 const continuity=createContinuity(db),interests=createInterests(db,{usable,clock});
 const binding=c=>continuity.binding(channel(c)),resolve=c=>binding(c).stateChannel;
 function checkBinding(c,expected){if(expected!==undefined&&hash(binding(c))!==expected)fail('continuity_stale');}
 function activityGate(c,retry=false){const p=settings();if(retry)return p.paused?'paused':p.style==='quiet'?'quiet_style':quiet(p)?'quiet_hours':'eligible';return gate({channel:c,status:'waiting',dueAt:0,expiresAt:Number.MAX_SAFE_INTEGER,kind:'explore'},p);}
 async function diaryStep(turnId,origin,key){
  if(!diaryEnabled(origin))return null;
  const row=db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(turnId);
  if(!row)return null;
  const j=JSON.parse(row.data),entry=j.result?.diary;
  if(j.channel!==origin||!j.sourceId||hash(binding(origin))!==j.bindingHash)return null;
  if(j.pendingDiaryInterest===key&&['queued','evaluating','received','applying','interrupted'].includes(j.status))return {pending:true,sourceId:j.sourceId};
  if(j.status!=='completed'||!entry?.next||entry.interestKey!==key)return null;
  try{
   await verifiedSources([j.sourceId]);
   if(j.previous)await validate(j.previous,{current:false,diary:true});
  }catch{return null;}
  if(!diaryEnabled(origin))return null;
  return {question:entry.next,sourceId:j.sourceId,evidence:turnDiary(j).find(line=>line.section==='next')?.evidence??[]};
 }
 const activities=createActivities({db,scheduler,diaryStep,diaryEnabled,journalCardBasis,clock,sources:tree,binding,interest:interests.find,settings,gate:activityGate,bump,
  executor:activityExecutor,timeoutMs:activityTimeoutMs,checkpoint:activityCheckpoint,revision,
  reserve:j=>{if(j.attempts===1)db.prepare('INSERT INTO agency_preparations VALUES(?,?,?,?,?)').run(randomUUID(),j.id,j.channel,clock(),JSON.stringify({activityId:j.id,localOnly:true}));}});
 async function proposeActivities(c,key){await activities.propose(channel(c),key?[{key}]:await interests.active(resolve(c)));}
 function configure(b){
  const old=settings();if(b.expectedRevision!==old.revision)fail('agency_stale');
  if(!['quiet','natural','lively'].includes(b.style)||typeof b.paused!=='boolean'||![b.quietStart,b.quietEnd].every(x=>Number.isInteger(x)&&x>=0&&x<=23)||!Number.isInteger(b.utcOffsetMinutes)||b.utcOffsetMinutes< -720||b.utcOffsetMinutes>840||!Number.isInteger(b.dailyLimit)||b.dailyLimit<1||b.dailyLimit>10||!Number.isInteger(b.cooldownMinutes)||b.cooldownMinutes<15||b.cooldownMinutes>1440)fail('agency_invalid');
  if(b.localActivities!==undefined&&typeof b.localActivities!=='boolean')fail('agency_invalid');
  const next={revision:old.revision+1,style:b.style,paused:b.paused,localActivities:b.localActivities??old.localActivities,quietStart:b.quietStart,quietEnd:b.quietEnd,utcOffsetMinutes:b.utcOffsetMinutes,dailyLimit:b.dailyLimit,cooldownMinutes:b.cooldownMinutes,...moodPolicy(b,old)};
  db.prepare('INSERT INTO agency_settings VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET data=excluded.data').run(JSON.stringify(next));return next;
 }
 function eventInput(b,origin){
  if((!b.assessment&&!kinds.includes(b.kind))||!['low','medium','high'].includes(b.confidence??'low'))fail('agency_invalid');
  const ids=refs(b.sourceIds??[]);if(origin==='model'&&!ids.length)fail('agency_invalid');
  const appraisal=b.assessment?assess(b.assessment):null,effect=appraisal?(appraisal.effect??{kind:'appraisal_observation',components:[],strength:0}):{kind:b.kind,...moodDetails(b)};
  const judgment=b.judgment??null;if(judgment&&(!['none','clarify','work_on_it','make_space','savour','explore'].includes(judgment.coping)||judgment.method!=='post-turn-model-v1'))fail('agency_invalid');
  const observedAt=b.observedAt??clock();if(!Number.isSafeInteger(observedAt)||observedAt<0||observedAt>clock())fail('agency_invalid');
  const revises=b.revises??null;
  if(revises!==null&&(typeof revises!=='string'||!revises||revises.length>80))fail('agency_invalid');
  return {id:randomUUID(),channel:resolve(b.channel),originChannel:channel(b.channel),...effect,appraisal,judgment,note:text(b.note,400),sourceIds:ids,confidence:b.confidence??'low',origin,createdAt:observedAt,causedBy:text(b.causedBy??b.operationId,160),...(revises?{revises}:{}),subjectiveFeeling:false};
 }
 function supersede(e){
  if(!e.revises)return;
  const row=db.prepare('SELECT data FROM agency_events WHERE id=? AND channel=?').get(e.revises,e.channel);
  if(!row)fail('agency_invalid');
  const prior=JSON.parse(row.data);
  if(prior.supersededBy||prior.revises===e.id)fail('agency_invalid');
  prior.supersededBy=e.id;prior.supersededAt=e.createdAt;
  db.prepare('UPDATE agency_events SET data=? WHERE id=?').run(JSON.stringify(prior),prior.id);
 }
 function intentInput(b,origin){
  if(!intentKinds.includes(b.kind))fail('agency_invalid');
  const dueAt=b.dueAt??clock(),expiresAt=b.expiresAt??dueAt+7*86400000;
  if(!Number.isSafeInteger(dueAt)||!Number.isSafeInteger(expiresAt)||dueAt<0||dueAt>clock()+366*86400000||expiresAt<=dueAt||expiresAt>dueAt+366*86400000)fail('agency_invalid');
  const sourceIds=refs(b.sourceIds??[]);if(origin==='model'&&!sourceIds.length)fail('agency_invalid');
  return {id:randomUUID(),channel:resolve(b.channel),originChannel:channel(b.channel),kind:b.kind,title:text(b.title,100),note:text(b.note,400),motives:motives(b.motives),sourceIds,origin,confirmed:origin==='owner'||b.kind!=='promise',status:'waiting',dueAt,expiresAt,createdAt:clock(),preparedAt:null,draft:null,sent:false};
 }
 async function record(b){const op=operation(b);if(op.result)return op.result;const e=eventInput(b,'owner');await verifiedSources(e.sourceIds);db.transaction(()=>{supersede(e);db.prepare('INSERT INTO agency_events(id,channel,data) VALUES(?,?,?)').run(e.id,e.channel,JSON.stringify(e));bump(e.channel);remember(op,{id:e.id});})();return {id:e.id};}
 async function offer(b){const op=operation(b);if(op.result)return op.result;const j=intentInput(b,'owner');await verifiedSources(j.sourceIds);db.transaction(()=>{put(j);bump(j.channel);remember(op,{id:j.id});})();return {id:j.id};}
 // Called only with validated cognition output. One transaction commits both
 // state and proposal, so replaying a received model result cannot grow it twice.
 async function acceptModel(b,{signal,deferActivities=false,verifyPrivate}={}){
  const op=operation(b);if(op.result)return op.result;
  checkBinding(b.channel,b.expectedBinding);const updates=interestUpdates(b.interestUpdates),observedAt=b.observedAt??clock();if(!Number.isSafeInteger(observedAt)||observedAt<0||observedAt>clock())fail('agency_invalid');
  const e=b.appraisal?eventInput({...b.appraisal,channel:b.channel,operationId:b.operationId,sourceIds:b.sourceIds,causedBy:b.operationId,observedAt},b.simulated?'rehearsal':'model'):null;
  if(b.initiative&&(!Number.isInteger(b.initiative.delayMinutes)||b.initiative.delayMinutes<0||b.initiative.delayMinutes>10080))fail('agency_invalid');
  const j=b.initiative?intentInput({...b.initiative,channel:b.channel,sourceIds:b.sourceIds,dueAt:observedAt+b.initiative.delayMinutes*60000},b.simulated?'rehearsal':'model'):null;
  if(verifyPrivate&&j){j.confirmed=false;j.companionProposal=true;j.sourceQuote=b.quote;j.bindingHash=b.expectedBinding;}
  if(verifyPrivate&&j&&b.readingUrl)j.proposedUrl=publicURL(b.readingUrl).href;
  if(!b.sourceIds?.length)fail('agency_invalid');await verifiedSources(refs(b.sourceIds));
  signal?.throwIfAborted();checkBinding(b.channel,b.expectedBinding);const result={eventId:e?.id??null,intentId:j?.id??null};
  const feedback=b.topicResponse;
  let target=null;
  if(feedback){
   const row=db.prepare('SELECT data FROM agency_intents WHERE channel=? AND id=?').get(resolve(b.channel),feedback.target);
   if(row){
    const item=JSON.parse(row.data);
    if(!settings().paused&&item.confirmed!==false&&['waiting','ready'].includes(item.status)&&item.expiresAt>clock()&&(item.topicRevision??0)===feedback.revision&&await usable(item))target=item;
   }
   result.topicChanged=!!target;
  }
  if(verifyPrivate){
   if(settings().paused)fail('qq_companion_paused');
   for(const update of updates){
    const existing=await interests.find(resolve(b.channel),update.key);
    if(existing&&existing.choice.status!=='candidate')fail('interest_already_decided');
    update.sourceQuote=b.quote;
   }
   await verifyPrivate();
  }
  signal?.throwIfAborted();checkBinding(b.channel,b.expectedBinding);
  db.transaction(()=>{
   if(target){
    adjustTopic(target,feedback.action,observedAt,feedback.minutes);
    put(target);
    const record={kind:'intent_action',action:feedback.action,intentId:target.id,channel:target.channel,createdAt:observedAt,note:feedback.quote,sourceIds:[...new Set([...target.sourceIds,...b.sourceIds])]};
    db.prepare('INSERT INTO agency_events(id,channel,data) VALUES(?,?,?)').run(randomUUID(),target.channel,JSON.stringify(record));
   }
   if(e){supersede(e);db.prepare('INSERT INTO agency_events(id,channel,data) VALUES(?,?,?)').run(e.id,e.channel,JSON.stringify(e));}if(j)put(j);if(updates.length)result.interestIds=interests.append({channel:resolve(b.channel),sourceIds:b.sourceIds,operationId:b.operationId,updates,origin:b.simulated?'rehearsal':'model',observedAt});if(e||j||updates.length||target)bump(resolve(b.channel));remember(op,result);})();if(!deferActivities)await proposeActivities(b.channel);return result;
 }
 function quiet(p){const h=Math.floor(((clock()+p.utcOffsetMinutes*60000)%86400000+86400000)%86400000/3600000);return p.quietStart!==p.quietEnd&&(p.quietStart<p.quietEnd?h>=p.quietStart&&h<p.quietEnd:h>=p.quietStart||h<p.quietEnd);}
 function gate(j,p){
  if(p.paused)return 'paused';if(j.status!=='waiting')return j.status;
  if(clock()>=j.expiresAt)return 'expired';if(j.dueAt>clock())return 'not_due';
  if(j.confirmed===false)return 'needs_confirmation';
  if(j.companionProposal)return p.localActivities?'local_practice':'activities_disabled';
  if(p.style==='quiet'&&j.kind!=='promise')return 'quiet_style';if(quiet(p))return 'quiet_hours';
  const start=day(clock())*86400000-p.utcOffsetMinutes*60000;
  if(db.prepare('SELECT COUNT(*) AS n FROM agency_preparations WHERE at>=? AND at<?').get(start,start+86400000).n>=p.dailyLimit)return 'daily_limit';
  if(db.prepare('SELECT 1 FROM agency_preparations WHERE channel=? AND at>? LIMIT 1').get(j.channel,clock()-p.cooldownMinutes*60000))return 'cooldown';
  return 'eligible';
 }
 async function moodEvents(c,p,observed=false){
  const events=[];let before=Number.MAX_SAFE_INTEGER;
  // Page through stale/low-confidence records too: neither can evict a still
  // usable observation simply by filling the last 32 rows.
  while(true){const rows=db.prepare("SELECT seq,data FROM agency_events WHERE channel=? AND seq<? AND json_extract(data,'$.kind') IN ('joy','concern','friction','curiosity','settled','mixed') AND json_extract(data,'$.createdAt')>=? ORDER BY seq DESC LIMIT 32").all(c,before,clock()-p.moodHalfLifeHours*5*3600000);if(!rows.length)break;
   for(const row of rows){before=row.seq;const e=JSON.parse(row.data);if(e.supersededBy)continue;if((observed||moodEligible(e,p))&&await usable(e))events.push(e);if(events.length===32)break;}
   if(rows.length<32||events.length===32)break;
  }return events;
 }
 async function context(c='local'){
  const requested=channel(c),bound=binding(requested);c=bound.stateChannel;db.prepare('INSERT OR IGNORE INTO agency_channels(id) VALUES(?)').run(c);const p=settings(),actionRevision=revision(c),events=await moodEvents(c,p),mood=projectMood(events,p,clock()),sourceIds=new Set(mood.sourceIds);
  const goals=[];let before=Number.MAX_SAFE_INTEGER;
  while(!p.paused&&goals.length<5){const rows=db.prepare("SELECT rowid,data FROM agency_intents WHERE channel=? AND rowid<? AND json_extract(data,'$.confirmed') IS NOT 0 AND json_extract(data,'$.companionProposal') IS NOT 1 AND json_extract(data,'$.status') IN ('waiting','ready') AND json_extract(data,'$.expiresAt')>? AND COALESCE(json_extract(data,'$.topicHoldUntil'),0)<=? ORDER BY rowid DESC LIMIT 32").all(c,before,clock(),clock());if(!rows.length)break;
   for(const row of rows){before=row.rowid;const j=JSON.parse(row.data);if(!await usable(j))continue;for(const id of j.sourceIds)sourceIds.add(id);goals.push({id:j.id,kind:j.kind,title:j.title,note:j.note,dueAt:j.dueAt,expiresAt:j.expiresAt,status:j.status,origin:j.origin,topicRevision:j.topicRevision??0});if(goals.length===5)break;}if(rows.length<32)break;
  }
  const spoken=bound.audience?.kind==='private'&&!p.paused
   ?item=>interestInHerWords(db,tree,id=>({hash:hash(binding(id))}),requested,item):null;
  const grown=await interests.active(c,spoken);for(const i of grown)for(const id of i.sourceIds)sourceIds.add(id);
  const interestCandidates=p.paused?[]:await interests.growth(c);for(const i of interestCandidates)for(const id of i.sourceIds)sourceIds.add(id);
  const activityView=p.paused?[]:await activities.context(requested);for(const j of activityView)for(const id of j.sourceIds)sourceIds.add(id);
  const body={channel:requested,stateChannel:c,bindingRevision:hash(bound),partnerId:bound.partnerId,actionRevision,...mood,interests:grown,interestCandidates,activities:activityView,goals:p.paused?[]:goals,style:p.style,paused:p.paused,subjectiveFeeling:false,sendPermission:false,sourceIds:[...sourceIds],policyRevision:policy(p),diaryPolicyRevision:diaryPolicy(p),controlHead:await tree.head()};
  return {...body,stateRevision:hash(body)};
 }
 const alreadyShared=id=>!!db.prepare('SELECT 1 FROM agency_chat_shares WHERE intent_id=?').get(id);
 async function privatePractice(c,id,verifyPrivate){
  const stateChannel=resolve(c),r=db.prepare('SELECT data FROM agency_intents WHERE channel=? AND id=?').get(stateChannel,text(id,100));
  if(!r)fail('activity_missing');
  const j=JSON.parse(r.data);
  if(!j.companionProposal||j.originChannel!==c||!j.confirmed||j.bindingHash!==hash(binding(c))||
     !settings().localActivities||settings().paused||!await usable(j))fail('activity_unavailable');
  await verifyPrivate();
  return j;
 }
 function requireDuePractice(j){
  if(j.status!=='waiting'||j.dueAt>clock()||j.expiresAt<=clock()||j.topicHoldUntil>clock())fail('activity_unavailable');
 }
 const captureReading=serial(async(c,id,url,page,guard)=>{
  const j=await privatePractice(c,id,guard);
  requireDuePractice(j);
  if(j.readingUrl!==url)fail('activity_unavailable');
  if(!j.readingPage){j.readingPage=page;db.transaction(()=>{put(j);bump(j.channel);})();}
  return j.readingPage;
 });
 async function readPrivatePractice({channel:c,id,url},reader,guard,signal){
  const j=await privatePractice(c,id,guard);
  requireDuePractice(j);
  if(!j.readingUrl||url&&publicURL(url).href!==j.readingUrl)fail('activity_reading_scope');
  if(j.readingPage)return j.readingPage;
  const page=await reader(j.readingUrl,{signal,allowedOrigins:[new URL(j.readingUrl).origin]});
  signal.throwIfAborted();
  if(!page.text?.trim())fail('trial_empty');
  return captureReading(c,id,j.readingUrl,{url:page.url,title:page.title,text:page.text.slice(0,6000),retrievedAt:page.retrievedAt,scope:page.scope},guard);
 }
 async function finishPrivatePractice({channel:c,id,note,quote},verifyPrivate){
  const j=await privatePractice(c,id,verifyPrivate),answer=text(note,1200);
  if(j.worksheet&&j.status==='completed'){
   if(j.worksheet.note!==answer||j.readingUrl&&j.worksheet.reading?.quote!==quote)fail('activity_conflict');
   return j.worksheet;
  }
  requireDuePractice(j);
  if(j.readingUrl&&(!j.readingPage||typeof quote!=='string'||quote.trim().length<4||quote.length>360||!j.readingPage.text.includes(quote)))fail('activity_reading_evidence');
  j.worksheet={note:answer,quote:j.sourceQuote,at:clock()};j.status='completed';
  if(j.readingUrl)j.worksheet.reading={url:j.readingPage.url,title:j.readingPage.title,retrievedAt:j.readingPage.retrievedAt,quote};
  db.transaction(()=>{put(j);bump(j.channel);})();
  return j.worksheet;
 }
 async function chatShare(view,claim,readings=[],heldTopics=[]){
  const held=item=>heldTopics.some(topic=>typeof topic==='string'&&topic&&((item.title??'').includes(topic)||(item.note??'').includes(topic)));
  const c=view.channel,p=settings(),at=clock();
  const none=reason=>({reason,offer:null});
  if(binding(c).audience?.kind!=='private'||p.paused||p.style==='quiet'||quiet(p))return none('当前是暂停或安静时段。');
  await validate(view);
  const start=day(at)*86400000-p.utcOffsetMinutes*60000;
  const shown=db.prepare('SELECT MAX(at) AS last,COUNT(CASE WHEN at>=? THEN 1 END) AS today FROM agency_chat_shares WHERE channel=?').get(start,view.stateChannel);
  if(shown.today>=p.dailyLimit||shown.last!=null&&at-shown.last<p.cooldownMinutes*60000)return none('刚分享过或今天已达到上限。');
  const candidates=[];
  let after=0;
  while(candidates.length<32){
   const batch=db.prepare(`SELECT i.rowid,i.data FROM agency_intents i WHERE i.channel=? AND i.rowid>?
    AND json_extract(i.data,'$.originChannel')=? AND json_extract(i.data,'$.status') IN ('waiting','ready')
    AND json_extract(i.data,'$.dueAt')<=? AND json_extract(i.data,'$.expiresAt')>?
    AND NOT EXISTS (SELECT 1 FROM agency_chat_shares s WHERE s.intent_id=i.id)
    ORDER BY i.rowid LIMIT 32`).all(view.stateChannel,after,c,at,at);
   for(const row of batch){
    after=row.rowid;const item=JSON.parse(row.data);
    // Preparing a local draft does not mean somebody has already heard it.
    // The limit above counts conversational shares, independently of preparation.
    if(item.confirmed===false||item.topicHoldUntil>at||item.considerAfter>at)continue;
    if(await usable(item)&&!held(item))candidates.push(item);
    if(candidates.length===32)break;
   }
   if(batch.length<32)break;
  }
  for(const reading of readings)if(!alreadyShared(reading.id)&&!held(reading))candidates.push(reading);
  const choice=selectIntent(candidates,{at,affect:view,style:p.style}),item=candidates.find(j=>j.id===choice.selectedId);
  if(!item)return none('当前没有合适的待分享事项。');
  await verifiedSources(item.sourceIds);
  if(quiet(p)||(item.expiresAt!=null&&clock()>=item.expiresAt))return none('这件事当前不适合再提。');
  if(claim){
   if(claim.id!==item.id||claim.revision!==(item.topicRevision??0))return none('待分享事项已变化。');
   const saved=db.prepare('INSERT OR IGNORE INTO agency_chat_shares VALUES(?,?,?,?)').run(item.id,view.stateChannel,text(claim.receipt,160),clock());
   if(!saved.changes)return none('这件事已经提过。');
  }
  const reasons=[...choice.reasons];
  if(item.story)reasons.push(item.story.kind==='web'?'这次阅读和已采纳的兴趣有关，有原文可核对':'这次观影留下了和兴趣有关的采样片段，可以回看');
  if(candidates.some(j=>j.id!==item.id&&j.motives?.importance<item.motives?.importance))reasons.push('它在几件待分享的事中更重要');
  return {reason:reasons.join('。'),offer:{id:item.id,title:item.title,note:item.note,revision:item.topicRevision??0,sourceIds:item.sourceIds,...(item.story?{story:item.story,ref:item.ref}:{})}};
 }
 async function validate(view,{current=true,diary=false}={}){if(current && view.activities?.some(j=>j.scheduleAsOf && j.scheduleAsOf!==dayLabel(calendarDay(clock()))))fail('agency_stale');if(view.activities?.some(j=>j.diaryLinked||j.dailyDecision||j.scheduledDay)&&!diaryEnabled(view.channel))fail('agency_stale');if(view.bindingRevision&&view.bindingRevision!==hash(binding(view.channel)))fail('agency_stale');const policyChanged=diary&&!current&&view.diaryPolicyRevision?view.diaryPolicyRevision!==diaryPolicy(settings()):view.policyRevision!==policy(settings());if(policyChanged||view.controlHead!==await tree.head()||(current&&(view.actionRevision!==revision(resolve(view.channel))||view.goals.some(j=>clock()>=j.expiresAt))))fail('agency_stale');await verifiedSources(view.sourceIds);}
 async function inspect(b){const table=b.type==='event'?'agency_events':b.type==='intent'?'agency_intents':fail('agency_invalid'),row=db.prepare('SELECT data FROM '+table+' WHERE id=? AND channel=?').get(text(b.id,100),resolve(b.channel));if(!row)fail('agency_missing');const item=JSON.parse(row.data);if(!await usable(item))return {id:item.id,contentUnavailable:true};return {item,sources:await originals(item.sourceIds)};}
 async function prepare(id,c,selection){
  const row=db.prepare('SELECT data FROM agency_intents WHERE id=?').get(text(id,100));if(!row)fail('agency_missing');const j=JSON.parse(row.data);
  if(c!==undefined&&j.channel!==resolve(c))fail('agency_missing');
  if(!await usable(j)){j.status='source_unavailable';db.transaction(()=>{put(j);bump(j.channel);})();return {id:j.id,reason:'source_unavailable'};}
  const p=settings(),reason=gate(j,p);if(reason!=='eligible')return {id:j.id,reason};
  // Local preparation is synchronous after the last source/control check.
  // An offline draft is never an outbound message, a promise fulfilled, or a
  // new experience. Quiet hours postpone it; they do not erase its intent.
  const source=await verifiedSources(j.sourceIds);if(policy(p)!==policy(settings()))fail('agency_stale');
  const intro={promise:'之前记下的约定',followup:'想接着关心的事',interest:'想和你分享的话题',explore:'想进一步了解的方向',repair:'想重新说明的一件事'}[j.kind];
  j.draft=intro+'：'+j.title+'。'+j.note+(source.length?'\n依据原话：「'+source[0].text.slice(0,220)+'」':'');
  j.status='ready';j.preparedAt=clock();j.modelUsed=false;j.selection=selection?{version:selection.version,reasons:selection.reasons,decision:selection.decision}:{version:'owner-choice',reasons:['你选择现在准备这件事'],decision:'prepare'};
  db.transaction(()=>{put(j);bump(j.channel);db.prepare('INSERT INTO agency_preparations VALUES(?,?,?,?,?)').run(randomUUID(),j.id,j.channel,j.preparedAt,JSON.stringify(j));})();return {id:j.id,reason:'ready'};
 }
 function change(b){const row=db.prepare('SELECT data FROM agency_intents WHERE id=? AND channel=?').get(text(b.id,100),resolve(b.channel));if(!row)fail('agency_missing');const j=JSON.parse(row.data);
  if(!['dismiss','complete','cancel','snooze','confirm','hold','resume'].includes(b.action))fail('agency_invalid');
  if(['completed','cancelled','dismissed'].includes(j.status))return {id:j.id,status:j.status};
  if(reminderRegister&&['hold','resume','dismiss','complete','cancel'].includes(b.action)){
   if(b.action==='resume'&&j.status!=='on_hold'&&!(j.topicHoldUntil>clock()))fail('agency_invalid');
   // The register commits first. Opening the library replays it after an interruption.
   const decision=reminderRegister.set(j.id,b.action);
   db.transaction(()=>applyReminderDecision(j,decision))();
   return {id:j.id,status:j.status};
  }
  if(b.action==='confirm'){
   if(j.kind!=='promise'&&!j.companionProposal)fail('agency_invalid');
   if(b.readingUrl!==undefined){
    const url=publicURL(b.readingUrl).href;
    if(!j.companionProposal||j.originChannel!==b.channel||j.bindingHash!==hash(binding(b.channel))||j.confirmed&&url!==j.readingUrl)fail('activity_reading_scope');
    j.readingUrl=url;
   }
   j.confirmed=true;
  }
  else if(b.action==='snooze'){if(![30,120,480,1440].includes(b.minutes))fail('agency_invalid');adjustTopic(j,'later',clock(),b.minutes);}
  else if(b.action==='hold')adjustTopic(j,'change',clock());
  else if(b.action==='resume'){
   if(j.status!=='on_hold'&&!(j.topicHoldUntil>clock()))fail('agency_invalid');
   adjustTopic(j,'continue',clock());
  }
  else j.status={dismiss:'dismissed',complete:'completed',cancel:'cancelled'}[b.action];
  if(!['hold','resume','snooze'].includes(b.action))j.topicRevision=(j.topicRevision??0)+1;
  db.transaction(()=>{db.prepare('INSERT INTO agency_events(id,channel,data) VALUES(?,?,?)').run(randomUUID(),j.channel,JSON.stringify({kind:'intent_action',intentId:j.id,action:b.action,createdAt:clock(),sourceIds:[],channel:j.channel}));put(j);bump(j.channel);})();return {id:j.id,status:j.status};
 }
 async function directReminder({channel:c,title,action,messageId,target}){
  const bound=binding(c);
  if(bound.audience?.kind!=='private'||!['hold','resume','cancel'].includes(action))fail('agency_invalid');
  const op=operation({operationId:'direct:'+hash([c,text(messageId,200)]),title:text(title,100),action,target:target??null,binding:hash(bound)});
  if(op.result)return op.result;
  const rows=db.prepare(`SELECT data FROM agency_intents WHERE channel=? AND json_extract(data,'$.originChannel')=?
    AND json_extract(data,'$.title')=? AND json_extract(data,'$.status') IN ('waiting','ready','on_hold')
    AND json_extract(data,'$.expiresAt')>? AND json_extract(data,'$.confirmed') IS NOT 0`).iterate(bound.stateChannel,c,title,clock());
  const matches=[];
  for(const row of rows){const j=JSON.parse(row.data);if(target&&(target.id!==j.id||target.revision!==(j.topicRevision??0)))continue;if(await usable(j))matches.push(j);if(matches.length===2)break;}
  checkBinding(c,hash(bound));
  return db.transaction(()=>{
   let status;
   if(matches.length!==1)status=matches.length?'ambiguous':'missing';
   else{
    const j=matches[0];
    if(action==='cancel'||(action==='hold'&&j.status!=='on_hold')||(action==='resume'&&(j.status==='on_hold'||j.topicHoldUntil>clock())))change({id:j.id,channel:c,action});
    status={hold:'held',resume:'resumed',cancel:'cancelled'}[action];
   }
   const result={status};remember(op,result);return result;
  })();
 }
 async function page(b){
  const c=resolve(b.channel),type=b.type,before=b.before??Number.MAX_SAFE_INTEGER,limit=b.limit??30;
  if(!['event','intent'].includes(type)||!Number.isSafeInteger(before)||before<1||!Number.isInteger(limit)||limit<1||limit>100)fail('agency_invalid');
  const key=type==='event'?'seq':'rowid',table=type==='event'?'agency_events':'agency_intents',p=settings(),rows=db.prepare('SELECT '+key+' AS cursor,data FROM '+table+' WHERE channel=? AND '+key+'<? ORDER BY '+key+' DESC LIMIT ?').all(c,before,limit+1),items=[];
  for(const row of rows.slice(0,limit)){const item=JSON.parse(row.data);items.push(await usable(item)?{...item,...(type==='event'?{label:labels[item.kind]??(item.kind==='appraisal_observation'?'本次没有明确心情变化':'安排变更')}:{reason:gate(item,p)==='eligible'&&item.considerAfter>clock()?'motivation_deferred':gate(item,p)})}:{id:item.id,channel:c,status:item.status,contentUnavailable:true});}
  return {items,nextBefore:rows.length>limit?rows[limit-1].cursor:null};
 }
 async function state(c='local'){
  c=channel(c);const p=settings(),view=await context(c),history=await page({channel:c,type:'event'}),queue=await page({channel:c,type:'intent',limit:100});
  const channels=db.prepare('SELECT id AS channel FROM agency_channels UNION SELECT channel FROM agency_events UNION SELECT channel FROM agency_intents').all().map(x=>x.channel);
  return {settings:p,view,continuity:continuity.state(c),interests:await interests.list(resolve(c)),activities:await activities.list(c),observedMood:projectMood(await moodEvents(resolve(c),p,true),p,clock(),{observed:true}),history:history.items,intents:queue.items,historyNext:history.nextBefore,intentsNext:queue.nextBefore,channels:[...new Set(['local',c,...channels.filter(x=>!x.startsWith('partner:')),...db.prepare('SELECT id FROM companion_channels').all().map(x=>x.id)])],automaticSend:false,modelCalls:0};
 }
 async function inspectInterest(b){const c=resolve(b.channel);let before=null;do{const p=await interests.list(c,{before,limit:100}),item=p.items.find(x=>x.key===b.key);if(item){if(item.contentUnavailable)return item;const ids=[...new Set(item.history.flatMap(e=>e.sourceIds))];return {item,sources:await originals(ids)};}before=p.next;}while(before);fail('interest_missing');}
 async function tick(){
  // Reconstruct missing proposals from durable adopted interests after a crash.
  // No chat scan, evaluator call or send is involved; page across state owners.
  if(clock()>=activitySweepAt){
   const rows=db.prepare("SELECT rowid,channel,topic,json_extract(data,'$.originChannel') AS origin FROM companion_interest_choices WHERE rowid>? AND json_extract(data,'$.status')='adopted' ORDER BY rowid LIMIT 16").all(activityCursor);
   const origins=new Set();
   for(const row of rows){
    activityCursor=row.rowid;
    const origin=row.origin??(row.channel.startsWith('partner:')?db.prepare("SELECT id FROM companion_channels WHERE json_extract(data,'$.partnerId')=? ORDER BY id LIMIT 1").get(row.channel.slice(8))?.id:row.channel);
    if(origin&&resolve(origin)===row.channel){await proposeActivities(origin,row.topic);origins.add(origin);}
   }
   for(const origin of origins)await activities.maintainSchedule(origin);
   if(rows.length<16)activityCursor=0;activitySweepAt=clock()+30000;
  }
  const held=await activities.tick();
  const p=settings();if(p.paused||quiet(p))return;
  const rows=db.prepare("SELECT data FROM agency_intents AS i WHERE json_extract(data,'$.status')='waiting' AND json_extract(data,'$.dueAt')<=? AND json_extract(data,'$.expiresAt')>? AND COALESCE(json_extract(data,'$.considerAfter'),0)<=? AND json_extract(data,'$.confirmed') IS NOT 0 AND json_extract(data,'$.companionProposal') IS NOT 1 AND (?!='quiet' OR json_extract(data,'$.kind')='promise') AND NOT EXISTS(SELECT 1 FROM agency_preparations AS q WHERE q.channel=i.channel AND q.at>?) ORDER BY json_extract(data,'$.dueAt'),rowid LIMIT 100").all(clock(),clock(),clock(),p.style,clock()-p.cooldownMinutes*60000);
  const groups=new Map();
  for(const row of rows){const j=JSON.parse(row.data);if(gate(j,p)!=='eligible')continue;if(!await usable(j)){j.status='source_unavailable';db.transaction(()=>{put(j);bump(j.channel);})();continue;}if(!groups.has(j.channel))groups.set(j.channel,[]);groups.get(j.channel).push(j);}
  // Select within a conversation; do not let another channel's mood or private
  // evidence influence this conversation. Scheduling across channels is FIFO.
  for(const [c,candidates]of groups){if(held&&held.channel===c)continue;const affect=await context(c),recent=db.prepare('SELECT intent_id FROM agency_preparations WHERE channel=? AND at>? ORDER BY at DESC LIMIT 100').all(c,clock()-7*86400000);
   const jobs=db.prepare("SELECT data FROM companion_activities WHERE channel=? AND json_extract(data,'$.status')='completed' AND json_extract(data,'$.feedback.kind') IN ('helpful','not_useful','adjust') ORDER BY rowid DESC LIMIT 40").all(c).map(r=>JSON.parse(r.data));
   const outcomes=[];
   for(const j of candidates){const matched=jobs.filter(a=>Array.isArray(a.sourceIds)&&Array.isArray(j.sourceIds)&&a.sourceIds.some(id=>j.sourceIds.includes(id))).reverse();if(matched.length)outcomes.push({id:j.id,kinds:matched.map(a=>a.feedback.kind)});}
   const selection=selectIntent(candidates,{at:clock(),affect,style:p.style,recent,outcomes});
   if(selection.selectedId&&(await prepare(selection.selectedId,c,selection)).reason==='ready')break;
   if(!selection.selectedId)db.transaction(()=>{for(const j of candidates){j.considerAfter=clock()+5*60000;j.selection={version:selection.version,decision:'defer',reasons:[...(selection.reasons??[]),'五分钟后重新考虑；不会自动发送']};put(j);}bump(c);})();
  }
 }
 return {registerChannel:serial(b=>continuity.register(b)),binding:serial(c=>({...binding(c),hash:hash(binding(c))})),continuity:serial(c=>continuity.state(channel(c))),createPartner:serial(b=>continuity.create(b)),bindPartner:serial(b=>continuity.bind(b)),interestPage:serial(b=>interests.list(resolve(b.channel),b)),interestInspect:serial(inspectInterest),interestChoice:serial(async b=>{const c=resolve(b.channel),r=await interests.change({...b,channel:c,originChannel:channel(b.channel)});bump(c);await proposeActivities(b.channel,b.key);return r;}),
 journalCardReceipt:serial(b=>activities.journalCardReceipt(b)),adoptJournalPage:serial(b=>activities.adoptJournalPage(b)),
 researchDraft:serial(b=>activities.previewDraft(b.channel,b.key)),researchAccept:serial(b=>activities.acceptDraft(b)),
 readPrivatePractice,finishPrivatePractice:serial(finishPrivatePractice),activityBook:serial(b=>activities.book(b)),activitySchedule:serial(b=>activities.calendar(channel(b.channel))),activityScheduleHistory:serial(b=>activities.scheduleHistory(channel(b.channel),b.id)),activityChoose:serial(b=>activities.choose(channel(b.channel))),activityPage:serial(b=>activities.list(channel(b.channel),b)),activityInspect:serial(b=>activities.inspect(b)),activityStart:serial(b=>activities.start(b)),activityCancel:serial(b=>activities.cancel(b)),activityFeedback:serial(async b=>{const r=await activities.feedback(b);const item=await activities.inspect(b);if(item.job)await proposeActivities(b.channel,item.job.interestKey);return r;}),activityWait:id=>activities.wait(id),
 alreadyShared,directReminder:serial(directReminder),chatShare:serial(chatShare),reconcileActivities:serial(proposeActivities),context:serial(context),validate:serial(validate),applied:op=>!!db.prepare('SELECT 1 FROM agency_operations WHERE id=?').get(op),inspect:serial(inspect),configure:serial(configure),record:serial(record),offer:serial(offer),acceptModel:serial(acceptModel),prepare:serial(prepare),change:serial(change),state:serial(state),page:serial(page),tick:serial(tick),async close(){closed=true;await tail;await activities.close();}};
}
