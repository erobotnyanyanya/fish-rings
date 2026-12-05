import {randomUUID,createHash} from 'node:crypto';
import {receiveDsh} from '../../../integrations/dsh/client.mjs';
import {demoModel,parseModel,modelParts,recallQueries} from './cognition-model.mjs';
import {normalizeTopic} from './retrieval.mjs';

const json=JSON.stringify,hash=x=>createHash('sha256').update(json(x)).digest('hex');
const now=()=>new Date().toISOString();
const fail=x=>{throw Error(x);};
const text=(x,n)=>{if(typeof x!=='string'||!x.trim()||x.length>n)fail('cognition_invalid');return x;};
const activeStates=['queued','understand','retrieve','respond'];
const meta=j=>({id:j.id,sessionId:j.sessionId,status:j.status,createdAt:j.createdAt,mode:j.mode,stage:j.stage,error:j.error??null,revision:j.revision??0});

export function createCognition(tree,db,{link,assemble=receiveDsh,model=demoModel,companion,agency}={}){
 db.exec('CREATE TABLE IF NOT EXISTS cognition_sessions(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS cognition_jobs(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS cognition_attempts(id TEXT PRIMARY KEY,data TEXT NOT NULL)');
 db.exec("CREATE INDEX IF NOT EXISTS cognition_operation ON cognition_jobs(json_extract(data,'$.operationId')); CREATE INDEX IF NOT EXISTS cognition_session ON cognition_jobs(json_extract(data,'$.sessionId')); CREATE INDEX IF NOT EXISTS cognition_attempt_job ON cognition_attempts(json_extract(data,'$.jobId'));");
 const read=(table,id)=>{const row=db.prepare('SELECT data FROM '+table+' WHERE id=?').get(id);if(!row)fail('cognition_missing');return JSON.parse(row.data);};
 const put=(table,x)=>db.prepare('INSERT INTO '+table+' VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(x.id,json(x));
 const rows=(table,where='',params=[],limit=50)=>db.prepare('SELECT data FROM '+table+(where?' WHERE '+where:'')+' ORDER BY rowid DESC LIMIT ?').all(...params,limit).map(r=>JSON.parse(r.data));
 const job=id=>read('cognition_jobs',id),save=j=>put('cognition_jobs',j);
 const attempts=id=>db.prepare("SELECT data FROM cognition_attempts WHERE json_extract(data,'$.jobId')=? ORDER BY rowid").all(id).map(r=>JSON.parse(r.data));
 const running=new Map();let closing=false;
 // A process crash is not proof that the provider did not charge. Do not retry
 // dispatched calls on startup. Received output is separately durable.
 db.prepare("UPDATE cognition_attempts SET data=json_set(data,'$.status','unknown','$.recoveredAt',?) WHERE json_extract(data,'$.status')='dispatched'").run(now());
 db.exec("UPDATE cognition_jobs SET data=json_set(data,'$.status','interrupted','$.error','process_interrupted') WHERE json_extract(data,'$.status') IN ('queued','understand','retrieve','respond')");
 async function guard(j,{historical=false}={}){await tree.validateRequest(j.snapshotId,j.controlHead,j.validUntil);const o=await tree.original(j.sourceId);if(o.corrected)fail('request_stale');if(companion&&j.material.companionState?.revision!==(await companion(j.sessionId)).revision)fail('request_stale');if(agency&&j.material.companionState?.agency)await agency.validate(j.material.companionState.agency,{current:!historical&&!agency.applied('cognition:'+j.id)});}
 async function publication(j){if(!j.preview)return null;return tree.run(()=>{const p=tree.db.prepare("SELECT snapshot_id,generation,commit_sha FROM publications WHERE json_extract(manifest_json,'$.candidateId')=?").get(j.preview.candidateId);return p?{snapshotId:p.snapshot_id,generation:p.generation,commit:p.commit_sha}:null;});}
 function receipt(j){return { ...meta(j),attempts:attempts(j.id).map(a=>({id:a.id,stage:a.stage,status:a.status,createdAt:a.createdAt,finishedAt:a.finishedAt,route:a.route,usage:a.usage??null,simulated:a.simulated??false,resolvedRoute:a.resolvedRoute??null,error:a.error??null,inputSha256:a.inputSha256,requestSha256:a.requestSha256})),cost:'费用未换算；未返回用量时显示未知，不按零计。'};}
 async function inspect(id){const j=job(id),r=receipt(j),p=await publication(j);try{await guard(j,{historical:true});}catch{return {...r,contentUnavailable:true,publication:p,notice:'记忆或来源已变化，旧回答与输入不再显示；调用回执和原始证据仍保留。'};}
  return {...j,...r,publication:p,inputs:attempts(id).map(a=>({id:a.id,stage:a.stage,messages:a.messages??[],wire:a.wire,checks:a.checks,parts:a.parts}))};
 }
 async function stageCall(j,stage,signal){
  await guard(j);signal.throwIfAborted();
  // A received result may be processed after restart without a second charge.
  let a=attempts(j.id).findLast(a=>a.stage===stage&&['received','validated'].includes(a.status));
  if(!a){
   if(attempts(j.id).filter(a=>a.stage===stage).length>=3)fail('cognition_retry_limit');
   const parts=modelParts(j.material,stage,j.memories??[],j.understanding);
   const conversation=[...j.history,{role:'user',content:j.input}];
   if(json({parts,conversation}).length>40000)fail('cognition_budget');
   const assembled=await assemble(null,{parts,conversation});signal.throwIfAborted();await guard(j);
   if(!assembled.checks?.toolsEmpty||!assembled.checks?.systemMatches||!assembled.checks?.memoryMatches||!assembled.checks?.conversationMatches||!assembled.checks?.freshHostSession)fail('cognition_assembly');
   if(json(assembled.wire.messages).length>70000)fail('cognition_budget');
   a={id:randomUUID(),jobId:j.id,stage,status:'dispatched',createdAt:now(),route:j.route,parts,wire:assembled.wire,messages:assembled.messages,checks:assembled.checks,inputSha256:hash(assembled.wire.messages),usage:null};
   put('cognition_attempts',a);
   try{
    const r=j.mode==='demo'?await model({stage,input:j.input,memories:j.memories??[],attempt:a},signal):await link.call(a,signal);
    a.usage=r.usage??null;a.simulated=r.simulated===true;a.finishedAt=now();a.requestSha256=r.requestSha256??null;a.resolvedRoute=r.route??null;
    if(!r.ok){a.status=r.dispatched?'unknown':'failed';a.error=r.code??'model_failed';put('cognition_attempts',a);fail(a.error);}
    a.raw=r.text;a.status='received';put('cognition_attempts',a);
   }catch(e){if(a.status==='dispatched'){a.status='unknown';a.error=signal.aborted?'call_cancelled':'call_unknown';a.finishedAt=now();put('cognition_attempts',a);}throw e;}
  }
  signal.throwIfAborted();await guard(j);
  let parsed;try{parsed=parseModel(a.raw,stage,['U0',...(j.memories??[]).map(m=>m.ref)]);}catch(e){a.status='invalid';a.error=e.message;put('cognition_attempts',a);throw e;}
  a.status='validated';put('cognition_attempts',a);return parsed;
 }
 async function execute(id,controller){let j=job(id);const signal=controller.signal;
  try{
   await guard(j);signal.throwIfAborted();
   if(!j.understanding){j.status='understand';j.stage='understand';save(j);j.understanding=await stageCall(j,'understand',signal);save(j);}
   j.status='retrieve';j.stage='retrieve';save(j);
   const memories=[],retrieval=[];let used=0;
   for(const query of recallQueries(j.understanding.queries,j.input)){
    signal.throwIfAborted();const found=await tree.requestMaterial(query,{related:true});if(found.status!=='ready'||found.snapshotId!==j.snapshotId||found.controlHead!==j.controlHead)fail('request_stale');if(found.validUntil!=null)j.validUntil=Math.min(j.validUntil??Infinity,found.validUntil);retrieval.push(found.retrieval);
    for(const m of found.memories){if(memories.some(x=>x.path===m.path)||memories.length>=4)continue;
     const originals=[];for(const id of m.sourceIds){const o=await tree.original(id);if(o.corrected)fail('request_stale');originals.push({eventId:id,text:o.text.slice(0,2000),truncated:o.text.length>2000});}
     const n={...m,ref:'M'+(memories.length+1),originals};if(used+json(n).length>12000)continue;used+=json(n).length;memories.push(n);
    }
   }
   await guard(j);j.memories=memories;j.retrieval={queries:retrieval,method:'model keywords + related-lexical-v2; max 4 separate memories / 12000 characters',notFoundIsNotAbsent:true};save(j);
   j.status='respond';j.stage='respond';save(j);j.result=await stageCall(j,'respond',signal);await guard(j);signal.throwIfAborted();
   if(agency&&(j.result.appraisal||j.result.initiative)){
    const refs=[...new Set([...(j.result.appraisal?.sourceRefs??[]),...(j.result.initiative?.sourceRefs??[])])];
    const sourceIds=[...new Set(refs.flatMap(ref=>ref==='U0'?[j.sourceId]:j.memories.find(m=>m.ref===ref).sourceIds))];
    j.agencyEffects=await agency.acceptModel({channel:j.sessionId,operationId:'cognition:'+j.id,sourceIds,appraisal:j.result.appraisal,initiative:j.result.initiative,simulated:j.mode==='demo'},{signal});
   }
   j.status='completed';j.stage='done';j.finishedAt=now();j.error=null;save(j);
  }catch(e){j=job(id);j.status=signal.aborted?'cancelled':'failed';j.error=['request_stale','model_output_invalid','model_unknown_source','cognition_budget','cognition_retry_limit','link_route_changed','link_route_missing','link_unavailable','model_timeout','model_failed','incomplete_output','cognition_assembly'].includes(e.message)?e.message:signal.aborted?'call_cancelled':'call_failed';save(j);}
 }
 function launch(j){if(closing)fail('cognition_closing');const controller=new AbortController();const promise=Promise.resolve().then(()=>execute(j.id,controller)).finally(()=>running.delete(j.id));running.set(j.id,{controller,promise});}
 async function start(b){
  if(closing)fail('cognition_closing');const session=read('cognition_sessions',b.sessionId),input=text(b.input,4000);if(!/^[a-f0-9-]{36}$/.test(b.operationId??'')||!['demo','dsh'].includes(b.mode))fail('cognition_invalid');
  const sig=hash({sessionId:b.sessionId,input,mode:b.mode}),old=rows('cognition_jobs',"json_extract(data,'$.operationId')=?",[b.operationId],1)[0];if(old){if(old.signature!==sig)fail('cognition_operation_conflict');return meta(old);}
  if(running.size)fail('cognition_busy');
  if(session.seq!==b.expectedSeq)fail('cognition_session_stale');
  const material=await tree.requestMaterial('');if(material.status!=='ready')fail('cognition_identity_required');
  if(companion)material.companionState=await companion(session.id);
  const route=b.mode==='demo'?{provider:'local-rehearsal',model:'deterministic-fixture'}:link?.state().route;if(!route)fail('link_route_missing');
  const history=[];
  for(const prev of rows('cognition_jobs',"json_extract(data,'$.sessionId')=?",[session.id],5).reverse()){if(prev.status!=='completed')continue;try{await guard(prev,{historical:true});history.push({role:'user',content:prev.input},{role:'assistant',content:prev.result.reply,modelSource:prev.route});}catch{/* Never replay a stale assistant answer as evidence. */}}
  const source=await tree.appendOriginal(input,'cognition-'+b.operationId);
  const j={id:randomUUID(),operationId:b.operationId,signature:sig,sessionId:session.id,input,mode:b.mode,route,sourceId:source.eventId,createdAt:now(),status:'queued',stage:'understand',snapshotId:material.snapshotId,controlHead:material.controlHead,validUntil:material.validUntil,material,history,historyWindow:{retainedTurns:history.length/2,omittedTurns:session.seq-history.length/2}};
  db.transaction(()=>{save(j);session.seq++;put('cognition_sessions',session);})();launch(j);return meta(j);
 }
 async function preview(b){
  const j=job(b.id);if(j.status!=='completed'||!j.result?.candidate)fail('cognition_no_candidate');if(await publication(j))fail('cognition_published');await guard(j,{historical:true});
  const c=j.result.candidate,sourceIds=[...new Set(c.sourceRefs.flatMap(ref=>ref==='U0'?[j.sourceId]:j.memories.find(m=>m.ref===ref).sourceIds))];
  const node={path:'conversations/'+j.id+'.md',title:text(b.title??c.title,100),topic:normalizeTopic(b.topic??c.topic),text:(c.kind==='inference'?'待核对的理解：\n':'用户本轮表达（经人工核对）：\n')+text(b.text??c.text,1500),sourceIds,provenance:{kind:'model_candidate',transformation:c.kind,model:j.route,jobId:j.id,simulated:j.mode==='demo'}};
  const draft=await tree.draftEntry(node,j.snapshotId),review=await tree.review(draft.candidateId);await guard(j,{historical:true});
  const p={candidateId:draft.candidateId,reviewId:review.reviewId,expectedGeneration:j.material.generation,node};p.hash=hash(p);j.preview=p;save(j);return {...p,sources:await Promise.all(sourceIds.map(id=>tree.original(id)))};
 }
 async function publish(b){
  const j=job(b.id);if(b.confirm!==true||!j.preview||b.previewHash!==j.preview.hash)fail('cognition_confirmation');
  const existing=await publication(j);if(existing)return {publication:existing,repeated:true};await guard(j,{historical:true});
  const p=await tree.publish(j.preview.reviewId,j.preview.expectedGeneration,{action:'dialogue',taskId:j.id});j.published=p;save(j);return {publication:p,repeated:false};
 }
 return {start,inspect,preview,publish,
  create(label='一段新对话'){const s={id:randomUUID(),label:text(label,80),seq:0,jobs:[]};put('cognition_sessions',s);return s;},
  state(){const sessions=db.prepare("SELECT json_object('id',id,'label',json_extract(data,'$.label'),'seq',json_extract(data,'$.seq')) AS data FROM cognition_sessions ORDER BY rowid DESC LIMIT 100").all().map(r=>JSON.parse(r.data));const jobs=db.prepare("SELECT json_object('id',id,'sessionId',json_extract(data,'$.sessionId'),'status',json_extract(data,'$.status'),'createdAt',json_extract(data,'$.createdAt'),'mode',json_extract(data,'$.mode'),'stage',json_extract(data,'$.stage'),'error',json_extract(data,'$.error')) AS data FROM cognition_jobs ORDER BY rowid DESC LIMIT 50").all().map(r=>JSON.parse(r.data));return {sessions,jobs,link:link?.state()??{prepared:false},limits:{callsPerTurn:2,maxOutputTokensPerCall:1024,maxAttemptsPerStage:3},automaticPublish:false};},
  async retry(id){const j=job(id);if(running.size)fail('cognition_busy');if(!['failed','cancelled','interrupted'].includes(j.status))fail('cognition_retry_invalid');await guard(j);j.status='queued';j.error=null;j.revision=(j.revision??0)+1;save(j);launch(j);return meta(j);},
  cancel(id){const j=job(id);running.get(j.id)?.controller.abort();return meta(j);},
  async wait(id){await running.get(id)?.promise;return inspect(id);},
  async close(){closing=true;for(const r of running.values())r.controller.abort();await Promise.all([...running.values()].map(r=>r.promise));}
 };
}
