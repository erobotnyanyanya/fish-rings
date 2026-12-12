import {createHash,randomUUID} from 'node:crypto';
import {indexChatSuggestions,suggestionExcerpt} from './chat-suggestions.mjs';
import {evaluationRequest,parseEvaluation,localEvaluator,rehearsalModes} from './post-turn-model.mjs';

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const str=(x,n)=>{if(typeof x!=='string'||!x.trim()||x.length>n)throw Error('post_turn_invalid');return x;};
import {copyChoices,currentChoices} from '../../../dist/plugin/claude-code/product/companion-state/topic-feedback.js';
export function createPostTurn({db,sources,agency,scheduler,evaluate=localEvaluator,ownerEvaluator,clock=()=>Date.now(),timeoutMs=10000}){
 if(!Number.isInteger(timeoutMs)||timeoutMs<10||timeoutMs>60000)throw Error('post_turn_invalid');
 db.exec('CREATE TABLE IF NOT EXISTS erased_turn_jobs(id TEXT PRIMARY KEY)');
 db.exec(`CREATE TABLE IF NOT EXISTS companion_evaluations(id TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS companion_evaluation_attempts(id TEXT PRIMARY KEY,job_id TEXT NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS companion_evaluation_channel ON companion_evaluations(json_extract(data,'$.channel'));
 CREATE INDEX IF NOT EXISTS companion_evaluation_source ON companion_evaluations(json_extract(data,'$.sourceId'));
 CREATE INDEX IF NOT EXISTS companion_evaluation_job ON companion_evaluation_attempts(job_id);`);
 indexChatSuggestions(db);
 const get=id=>{const r=db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(id);if(!r)throw Error('evaluation_missing');return JSON.parse(r.data);};
 const save=j=>db.prepare('INSERT INTO companion_evaluations VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(j.id,JSON.stringify(j));
 const put=a=>db.prepare('INSERT INTO companion_evaluation_attempts VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(a.id,a.jobId,JSON.stringify(a));
 const attempts=id=>db.prepare('SELECT data FROM companion_evaluation_attempts WHERE job_id=? ORDER BY rowid').all(id).map(r=>JSON.parse(r.data));
 let tail=Promise.resolve(),closed=false;const running=new Map();
 db.exec("UPDATE companion_evaluation_attempts SET data=json_set(data,'$.status','interrupted') WHERE json_extract(data,'$.status')='evaluating'; UPDATE companion_evaluations SET data=json_set(data,'$.status','interrupted') WHERE json_extract(data,'$.status') IN ('queued','evaluating','received','applying');");
 async function guardSource(j,diary=false){if((await agency.binding(j.channel)).hash!==j.bindingHash)throw Error('continuity_stale');if(j.sourceId){const o=await sources.original(j.sourceId);if(o.corrected)throw Error('source_unavailable');}if(j.previous){const previous=diary&&j.diaryRecheckedHead?{...j.previous,controlHead:j.diaryRecheckedHead}:j.previous;await agency.validate(previous,{current:false,diary});}}
 // Offer at most the immediately preceding private judgment. Never let the
 // evaluator name a database id or carry a correction across conversations.
 async function previousJudgment(j){
  if(j.input.assistantKind!=='model_reply'||j.input.rehearsal!=='none'||j.previous?.paused||
    (await agency.binding(j.channel)).audience?.kind!=='private')return null;
  const row=db.prepare("SELECT data FROM companion_evaluations WHERE rowid<(SELECT rowid FROM companion_evaluations WHERE id=?) AND json_extract(data,'$.channel')=? ORDER BY rowid DESC LIMIT 1").get(j.id,j.channel);
  if(!row)return null;
  const prior=JSON.parse(row.data);
  if(prior.status!=='completed'||prior.bindingHash!==j.bindingHash||prior.mode!==j.mode||prior.epoch!==j.epoch||
    prior.input.participant!==j.input.participant||prior.input.assistantKind!=='model_reply'||prior.createdAt>j.createdAt||
    !prior.sourceId||!prior.effects?.eventId||!prior.result?.appraisal||prior.result.appraisal.confidence==='low')return null;
  const event=db.prepare("SELECT data FROM agency_events WHERE id=?").get(prior.effects.eventId);
  if(!event)return null;
  const e=JSON.parse(event.data);
  if(e.supersededBy||e.originChannel!==j.channel||!e.sourceIds?.includes(prior.sourceId))return null;
  try{if((await sources.original(prior.sourceId)).corrected)return null;}catch{return null;}
  const quote=prior.input.dialogue.filter(line=>line.role==='user').at(-1)?.text;
  if(!quote||quote.length>400)return null;
  return {id:e.id,sourceId:prior.sourceId,context:{quote,judgment:e.note}};
 }
 async function repairFor(channel,id=null,withSteps=false){
  const bound=await agency.binding(channel);if(bound.audience?.kind!=='private')return null;
  const row=id?db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(id):
   db.prepare("SELECT data FROM companion_evaluations WHERE json_extract(data,'$.channel')=? AND json_extract(data,'$.bindingHash')=? AND json_extract(data,'$.result.repair') IS NOT NULL ORDER BY json_extract(data,'$.createdAt') DESC,rowid DESC LIMIT 1").get(channel,bound.hash);
  if(!row)return null;
  const latest=JSON.parse(row.data),steps=[],seen=new Set();let job=latest;
  while(job){
   const repair=job.result?.repair;
   if(job.channel!==channel||job.bindingHash!==bound.hash||job.status!=='completed'||!repair||!job.sourceId||seen.has(job.id))return null;
   try{await guardSource(job,true);}catch{return null;}
   seen.add(job.id);steps.push({id:job.id,at:job.createdAt,step:repair.step,quote:repair.quote});
   if(repair.step==='open')break;
   if(!job.repairBaseId)return null;
   const prev=db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(job.repairBaseId);if(!prev)return null;
   job=JSON.parse(prev.data);
  }
  const root=steps.at(-1);if(root.step!=='open')return null;
  return {id:latest.id,phase:latest.result.repair.step,at:latest.createdAt,
   ...(latest.result.repair.step==='pause'||latest.result.repair.step==='close'?{}:{topic:root.quote}),
   ...(withSteps?{steps:steps.reverse()}: {})};
 }
 async function repairHistory(channel,before){
  const bound=await agency.binding(channel);
  if(bound.audience?.kind!=='private')return {items:[],next:null};
  const end=before?db.prepare("SELECT rowid AS seq FROM companion_evaluations WHERE id=? AND json_extract(data,'$.channel')=? AND json_extract(data,'$.bindingHash')=? AND json_extract(data,'$.result.repair.step')='close'").get(before,channel,bound.hash)?.seq:Number.MAX_SAFE_INTEGER;
  if(!end)return {items:[],next:null};
  const sql="SELECT rowid AS seq,id FROM companion_evaluations WHERE rowid<? AND json_extract(data,'$.channel')=? AND json_extract(data,'$.bindingHash')=? AND json_extract(data,'$.result.repair.step')='close' ORDER BY rowid DESC LIMIT 24";
  const items=[];let cursor=end;
  while(items.length<6){
   const rows=db.prepare(sql).all(cursor,channel,bound.hash);
   for(const row of rows){
    const chain=await repairFor(channel,row.id,true);
    if(chain)items.push(chain);
    if(items.length===6)break;
   }
   if(rows.length<24)break;
   cursor=rows.at(-1).seq;
  }
  return {items:items.slice(0,5),next:items.length>5?items[4].id:null};
 }
 async function guard(j,diary=false){
  await guardSource(j,diary);
  if(j.repairBaseId&&!await repairFor(j.channel,j.repairBaseId))throw Error('source_unavailable');
 }
 async function call(args,signal){let timer,abort;const stop=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('evaluation_timeout')),timeoutMs);abort=()=>reject(Error('evaluation_cancelled'));signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();});try{return await Promise.race([Promise.resolve().then(()=>evaluate(args,signal)),stop]);}finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}}
 async function archiveDialogue(j){
  const text=JSON.stringify({format:'dsh-observed-turn-v1',channel:j.channel,turnKey:j.turnKey,dialogue:j.input.dialogue,...(j.input.participant?{participant:j.input.participant}:{}),assistantKind:j.input.assistantKind,synthetic:j.input.synthetic,capturedAt:j.createdAt});
  const {eventId}=await sources.appendOriginal(text,'post-turn-'+j.id,true);
  // The evaluator and the transcript reader may reach the same idempotent append.
  // Update just the reference so a later evaluation or cancellation keeps its state.
  db.prepare("UPDATE companion_evaluations SET data=json_set(data,'$.sourceId',?) WHERE id=?").run(eventId,j.id);
  return eventId;
 }
 async function ordinarySource(id,{fromChat=false}={}){
  const j=get(id);
  if(j.mode==='qq-owner-model'||j.input.synthetic||j.input.rehearsal!=='none')return null;
  if(fromChat){
   await guardSource(j);
   if(j.sourceId)return j.sourceId;
   const source=await archiveDialogue(j);
   await guardSource(get(id));
   return source;
  }
  if(j.input.participant)return null;
  if(j.sourceId)return j.sourceId;
  if(j.status!=='queued'||(await agency.binding(j.channel)).hash!==j.bindingHash)return null;
  return archiveDialogue(j);
 }
 async function execute(id,controller){let j=get(id),ticket;const signal=controller.signal;
  try{
   const live=j.mode==='qq-owner-model';
   const consent=async()=>{if(live&&(!ownerEvaluator||!await ownerEvaluator.allowed(j.channel,j.epoch)))throw Error('qq_evaluation_disabled');};
   signal.throwIfAborted();await guard(j);await consent();
   if(!j.sourceId)j.sourceId=await archiveDialogue(j);
   await guard(j);signal.throwIfAborted();
   if(j.assessmentSkipped||['tool','schedule'].includes(j.input.causedBy)){
    j.status='no_change';j.finishedAt=clock();
    if(['tool','schedule'].includes(j.input.causedBy))j.result={summary:'这一轮由工具或定时任务引起，不写入心情。',uncertainties:[],appraisal:null,initiative:null,interestUpdates:[]};
    save(j);return;
   }
   let a=attempts(id).findLast(a=>['received','validated'].includes(a.status));
   if(!a){
    if(attempts(id).length>=3)throw Error('evaluation_retry_limit');
    ticket=scheduler?.begin('evaluation',[j.turnKey.split(':').at(-1)]);
    if(scheduler&&!ticket){j.status='budget_wait';save(j);return;}
    j.previous=await agency.context(j.channel);j.status='evaluating';save(j);
    const bound=await agency.binding(j.channel);
    const repairEnabled=bound.audience?.kind==='private'&&!j.previous.paused&&j.input.assistantKind!=='recorder_ack';
    const active=repairEnabled?await repairFor(j.channel,null,true):null;
    const prior=active?.phase==='close'?null:active;
    j.repairBaseId=prior?.id??null;j.repairPhase=prior?.phase??null;j.repairEnabled=repairEnabled;save(j);
    const target=repairEnabled?await previousJudgment(j):null;
    j.revisionTarget=target?.id??null;save(j);
    const input={...j.input,...(target?{priorJudgment:target.context}:{}),repairEnabled,repairPhase:j.repairPhase,repairContext:prior?{phase:prior.phase,topic:prior.steps[0].quote}:null};
    const request=evaluationRequest({...input,topicChoices:currentChoices(j.input.topicChoices,j.previous.goals)},j.previous);
    if(live)request.mode=j.mode;
    a={id:randomUUID(),jobId:id,status:'evaluating',createdAt:clock(),request,inputSha256:hash(request),mode:j.mode,usage:null};put(a);
    await consent();
    const answer=live?await ownerEvaluator.call({request,id:a.id,channel:j.channel,epoch:j.epoch},signal):await call({input,request},signal);
    if(live?answer?.dispatched!==true||answer?.simulated!==false:answer?.simulated!==true||answer?.dispatched!==false)throw Error(live?'evaluation_transport':'offline_only');
    a.raw=answer.text;a.route=answer.route;a.usage=answer.usage??null;a.simulated=!live;a.status='received';a.finishedAt=clock();put(a);j.status='received';save(j);
   }
   signal.throwIfAborted();await guard(j);await consent();let parsed;
   try{parsed=parseEvaluation(a.raw,{...j.input,repairEnabled:j.repairEnabled,repairPhase:j.repairPhase,topicChoices:currentChoices(j.input.topicChoices,j.previous?.goals)});}catch(e){a.status='invalid';a.error=e.message;put(a);throw e;}
   if(j.revisionTarget&&parsed.appraisal?.reconsider){
    const target=await previousJudgment(j);
    if(target?.id===j.revisionTarget)parsed.appraisal.revises=target.id;
   }
   if(parsed.repair){
    const latest=await repairFor(j.channel);
    const laterAtSameTime=latest?.at===j.createdAt&&db.prepare('SELECT 1 FROM companion_evaluations a,companion_evaluations b WHERE a.id=? AND b.id=? AND a.rowid>b.rowid').get(latest.id,j.id);
    if(laterAtSameTime||(latest&&latest.at>j.createdAt)||((latest?.phase==='close'?null:latest?.id??null)!==(j.repairBaseId??null)))throw Error('continuity_stale');
   }
   a.status='validated';put(a);j.status='applying';
   if(parsed.diary?.interestKey)j.pendingDiaryInterest=parsed.diary.interestKey;
   save(j);signal.throwIfAborted();await consent();
   j.effects=await agency.acceptModel({channel:j.channel,operationId:'post-turn:'+j.id,expectedBinding:j.bindingHash,observedAt:j.createdAt,sourceIds:[j.sourceId],appraisal:parsed.appraisal,initiative:parsed.initiative,interestUpdates:parsed.interestUpdates,...(parsed.topicResponse?{topicResponse:parsed.topicResponse}:{}),simulated:!live},{signal,deferActivities:!!parsed.diary?.interestKey});
   j.result=parsed;delete j.pendingDiaryInterest;j.status=parsed.appraisal||parsed.initiative||parsed.interestUpdates.length||parsed.diary||parsed.support||parsed.repair||j.effects.topicChanged?'completed':'no_change';j.finishedAt=clock();j.error=null;save(j);
   // The durable interest observation and diary must both exist before deriving a plan.
   // A restart between these steps is repaired by the existing activity sweep.
   if(parsed.diary?.interestKey){
    try{await agency.reconcileActivities(j.channel,parsed.diary.interestKey);}catch(e){j.activityReconciliationError=e.message;save(j);}
   }
  }catch(e){for(const a of attempts(id))if(a.status==='evaluating'){a.status=signal.aborted?'cancelled':'failed';a.error=e.message;a.finishedAt=clock();put(a);}j=get(id);j.status=signal.aborted?'cancelled':'failed';j.error=e.message;save(j);}finally{ticket?.(['completed','no_change'].includes(j.status));}
 }
 async function tick(){
  if(closed||running.size||scheduler&&!scheduler.hasAllowance('evaluation'))return;
  const row=db.prepare("SELECT data FROM companion_evaluations WHERE json_extract(data,'$.status')='budget_wait' ORDER BY rowid LIMIT 1").get();
  if(row){const job=JSON.parse(row.data);launch(job);await running.get(job.id)?.promise;}
 }
 function launch(j){if(closed)throw Error('evaluation_closed');if(running.has(j.id))return;const controller=new AbortController();const promise=tail.then(()=>execute(j.id,controller)).finally(()=>running.delete(j.id));tail=promise.catch(()=>{});running.set(j.id,{controller,promise});}
 function normalize(b){
  const input=b.input;if(!input||!['recorder_ack','synthetic_reply','model_reply'].includes(input.assistantKind)||input.assistantKind==='model_reply'&&input.rehearsal!=='none'||!rehearsalModes.includes(input.rehearsal??'none')||!Array.isArray(input.dialogue)||input.dialogue.length<2||input.dialogue.length>12)throw Error('post_turn_invalid');
  let users=0,assistants=0;const dialogue=input.dialogue.map(m=>{if(!['user','assistant'].includes(m.role))throw Error('post_turn_invalid');return {ref:(m.role==='user'?'U'+users++:'A'+assistants++),role:m.role,text:str(m.text,8000)};});
  if(!users||!assistants||JSON.stringify(dialogue).length>28000)throw Error('post_turn_invalid');
  if(input.participant!==undefined&&(typeof input.participant!=='string'||!/^qq:[1-9][0-9]{0,15}:(group|private):[1-9][0-9]{0,15}:user:[1-9][0-9]{0,15}$/.test(input.participant)))throw Error('post_turn_invalid');
  if(input.causedBy!==undefined&&!['user','companion','tool','schedule'].includes(input.causedBy))throw Error('post_turn_invalid');
  if(b.observedAt!==undefined&&(!Number.isSafeInteger(b.observedAt)||b.observedAt<0||b.observedAt>clock()))throw Error('post_turn_invalid');
  return {channel:str(b.channel,200),turnKey:str(b.turnKey,240),...(b.activityParentHash===undefined?{}:{activityParentHash:str(b.activityParentHash,64)}),...(b.previousPrivateTurnKey===undefined?{}:{previousPrivateTurnKey:str(b.previousPrivateTurnKey,240)}),bindingHash:str(b.bindingHash,64),...(b.observedAt===undefined?{}:{observedAt:b.observedAt}),input:{dialogue,...(input.participant?{participant:input.participant}:{}),...(input.causedBy?{causedBy:input.causedBy}:{}),...(input.topicChoices===undefined?{}:{topicChoices:copyChoices(input.topicChoices)}),identity:typeof input.identity==='string'?input.identity.slice(0,12000):'',identityTruncated:(input.identity?.length??0)>12000,assistantKind:input.assistantKind,rehearsal:input.rehearsal??'none',synthetic:input.assistantKind==='synthetic_reply'}};
 }
 async function submit(b,epoch,{skipAssessment=false}={}){if(closed)throw Error('evaluation_closed');const normalized=normalize(b),id=hash({channel:normalized.channel,turnKey:normalized.turnKey}),signature=hash(normalized),row=db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(id);
  if(db.prepare('SELECT 1 FROM erased_turn_jobs WHERE id=?').get(id))throw Error('source_erased');
  if(row){const old=JSON.parse(row.data);if(old.signature!==signature)throw Error('evaluation_conflict');return {id,status:old.status,repeated:true};}
  const {activityParentHash,...turn}=normalized;
  const j={...turn,id,signature,...(skipAssessment?{assessmentSkipped:true}:{}),createdAt:normalized.observedAt??clock(),submittedAt:clock(),status:'queued',sourceId:null,...(epoch?{mode:'qq-owner-model',epoch}:{mode:'offline'})};
  if(activityParentHash){
   const row=db.prepare("SELECT data FROM companion_evaluations WHERE json_extract(data,'$.channel')=? ORDER BY rowid DESC LIMIT 1").get(j.channel);
   const previous=row&&JSON.parse(row.data);
   if(previous?.bindingHash===j.bindingHash&&previous.input.participant===j.input.participant&&previous.input.assistantKind==='model_reply'&&
      hash(previous.input.dialogue.map(m=>m.text))===activityParentHash)j.activityParentId=previous.id;
  }
  const suggestion=suggestionExcerpt(j.input);if(suggestion)j.chatSuggestion=suggestion;
  save(j);launch(j);return {id,status:'queued'};
 }
 async function inspect(id){const j=get(id),ledger=attempts(id);try{await guard(j);}catch{return {id,channel:j.channel,status:j.status,error:j.error,contentUnavailable:true,attempts:ledger.map(a=>({id:a.id,status:a.status,inputSha256:a.inputSha256})),notice:'绑定或依据已变化，旧内容不展示；原始证据保留。'};}return {...j,attempts:ledger,automaticPublish:false,automaticSend:false};}
 function list(channel){return db.prepare("SELECT data FROM companion_evaluations WHERE json_extract(data,'$.channel')=? ORDER BY rowid DESC LIMIT 30").all(channel).map(r=>{const j=JSON.parse(r.data);return {id:j.id,status:j.status,createdAt:j.createdAt,error:j.error??null,mode:j.mode};});}
 function privateQuoteCandidates(channel,query,before){
  const end=before?db.prepare("SELECT rowid AS seq FROM companion_evaluations WHERE id=? AND json_extract(data,'$.channel')=?").get(before,channel)?.seq:Number.MAX_SAFE_INTEGER;
  if(!end)return {ids:[],next:null};
  const rows=db.prepare(`SELECT id FROM companion_evaluations
    WHERE json_extract(data,'$.channel')=? AND rowid<? AND json_extract(data,'$.mode')='qq-owner-model'
    AND json_extract(data,'$.status') IN ('completed','no_change')
    AND EXISTS(SELECT 1 FROM json_each(data,'$.input.dialogue') line
      WHERE instr(lower(json_extract(line.value,'$.text')),lower(?))>0)
    ORDER BY rowid DESC LIMIT 9`).all(channel,end,query);
  return {ids:rows.slice(0,8).map(row=>row.id),next:rows.length>8?rows[7].id:null};
 }
 async function retry(id){const j=get(id);if(!['failed','interrupted'].includes(j.status))throw Error('evaluation_retry_invalid');await guard(j);j.status='queued';save(j);launch(j);return {id,status:j.status};}
 function cancel(id){const j=get(id);if(['completed','no_change','cancelled'].includes(j.status))return {id,status:j.status};running.get(id)?.controller.abort();j.status='cancelled';save(j);return {id,status:j.status};}
 async function supportFor(channel,id){
  const row=id?db.prepare("SELECT data FROM companion_evaluations WHERE id=? AND json_extract(data,'$.channel')=?").get(id,channel)
   :db.prepare("SELECT data FROM companion_evaluations WHERE json_extract(data,'$.channel')=? ORDER BY rowid DESC LIMIT 1").get(channel);
  if(!row)return null;
  const job=JSON.parse(row.data),s=job.result?.support;
  if(!s||job.status!=='completed'||!job.sourceId||(!id&&(job.createdAt>clock()||clock()-job.createdAt>=86400000)))return null;
  try{await guard(job);}catch{return null;}
  return {kind:s.kind,id:job.id,sourceId:job.sourceId};
 }
 async function diaryTurn(id){const j=get(id);try{await guard(j,true);}catch{return {contentUnavailable:true};}return {channel:j.channel,sourceId:j.sourceId,status:j.status,input:j.input,result:j.result,effects:j.effects};}
 async function captureSource(id){
  const j=get(id);
  // Redelivery acknowledges the existing receipt; its old evaluation context
  // can legitimately change after the conversation has already been archived.
  if(j.sourceId)return;
  await guardSource(j);
  if(j.mode==='qq-owner-model'&&!await ownerEvaluator?.allowed(j.channel,j.epoch))throw Error('qq_evaluation_disabled');
  await archiveDialogue(j);
 }
 return {captureSource,submit,tick,inspect,ordinarySource,diaryTurn,supportFor,repairFor,repairHistory,list,privateQuoteCandidates,retry,cancel,async wait(id){await running.get(id)?.promise;return inspect(id);},async close(){closed=true;for(const r of running.values())r.controller.abort();await tail;}};
}
