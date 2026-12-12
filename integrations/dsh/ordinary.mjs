import {calendarDay} from '../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';
import {quoteInstruction} from '../../claude-code/product/memory-tree/quote-memory.mjs';
import {selectionCorrection,selectionResult} from '../../claude-code/product/companion-state/chat-suggestions.mjs';
import {hasPersonalObservation} from '../../claude-code/product/companion-state/relationship-cases.mjs';
import {datedRequest} from '../../claude-code/product/memory-tree/dated-recall.mjs';
import {asksWhichTradition,clarifyTraditionLookback,matchesTraditionLookback,traditionLookback,traditionQuoteQuestion,traditionRecountPhrase,traditionTopic} from '../../claude-code/product/memory-tree/shared-moments.mjs';
import {randomUUID,createHash} from 'node:crypto';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {z} from 'zod';
import {LlmAdapter,createUserMessage} from '@deepseek-ai/dsh-llm';
import {installModelSelection} from '@deepseek-ai/dsh-agent';
import {choiceClarification} from './choice-clarification.mjs';
import {ownerPlanHistory} from '../../dist/plugin/integrations/dsh/owner-plan-history.js';
import {planIntent,freshPlan,ownerPlanLine,recallGapText} from '../../dist/plugin/claude-code/product/memory-tree/plan-language.js';
import {keepNamedPlan,weekdayFollowup} from '../../claude-code/product/memory-tree/schedule-recall.mjs';
import {readingRequest,historySubject} from '../../dist/plugin/claude-code/product/memory-tree/recall-reading.js';
import {storyReply} from '../../dist/plugin/claude-code/product/memory-tree/exploration-share.js';
import {conversationTiming,namedTopicInstruction,lastReminderInstruction} from '../../dist/plugin/claude-code/product/companion-state/conversation-timing.js';
import {chooseMeaning,meaningQuestion} from '../../dist/plugin/claude-code/product/memory-tree/word-choice.js';
import {registerOrdinaryNotes} from './note-map-tool.mjs';
import {prepareReplyContext,registerMemoryTools} from './ordinary-memory.mjs';
import {groupOutingReport,privateOutingContext} from './outing-witnesses.mjs';
import {rehearsalModes,rehearsalReply,turnCause} from '../../claude-code/product/companion-state/post-turn-model.mjs';

import {visibleReflectionDialogue} from '../../claude-code/product/companion-state/self-reflection.mjs';
import {asksDecision,earlierChoiceTiming,tasteContext} from '../../claude-code/product/companion-state/decision-sources.mjs';
import {asksTasteBasis,updatesTaste} from './taste-claims.mjs';
import {asksSensation} from './sensory-witnesses.mjs';
export const RECORDER='fish-rings-local-recorder',MODEL='inspect-only';
export const MEMORY_SOURCE='fish-rings-memory';
const RETIRED_SOURCE='fish-rings-memory-retired';
const ACK='本地记录器已收到这一轮输入。没有调用真实模型，也没有发送到 QQ。请回到“鱼的年轮 → 普通对话接入”核对人设、记忆和对话。';
const copy=x=>JSON.parse(JSON.stringify(x)),sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const text=m=>(m.content??[]).filter(b=>b.type==='text').map(b=>b.text).join('\n');

// Observe the actual adapter input. Structural checks are deliberately distinct
// from a human's semantic review; arbitrary prose conflicts cannot be proved away.
// An explicit present-tense question about this frame. A quotation, denial,
// hypothetical or a different topic cannot silently attach old pixels.
export function asksToSharePhoto(words){
 return /想问|能不能|可不可以|吗|么|[?？]/u.test(words)&&/^(?:(?:嗯|对|是的|没错)[，,。！! ]*)?(?:(?:我)?(?:就是|是)?想问(?:一下|问)?[，,：: ]*)?(?:刚才(?:那|这)张|这张)(?:照片|合照|图)?(?:能不能|可不可以|可以|能)(?:公开(?:发(?:出去)?)?|发到公开相册)(?:吗|么|呢)?[。？?！! ]*$/u.test(words.trim());
}
export function inspectInput(messages,frame){
 const ids=messages.map(m=>m.id),own=messages.filter(m=>m.source?.kind===MEMORY_SOURCE);
 const diagnostics=[];
 if(new Set(ids).size!==ids.length)diagnostics.push({code:'duplicate_message',blocking:true,message:'同一条对话被重复装入。'});
 if(own.length!==(frame.enabled?1:0)||own.some(m=>m.source.receiptId!==frame.id))diagnostics.push({code:'stale_memory',blocking:true,message:'发现重复或上一轮残留的记忆。'});
 for(const id of frame.userIds)if(messages.filter(m=>m.id===id).length!==1)diagnostics.push({code:'conversation_mismatch',blocking:true,message:'本轮对话缺失或重复。'});
 const runtime=messages.filter(m=>m.source?.kind==='runtime-context'),sections=runtime.at(-1)?.source.sections??[],seen=new Map();
 if(runtime.length>1)diagnostics.push({code:'runtime_history_retained',blocking:false,message:'DSH 保留了之前的运行时提示。它们不是鱼的年轮新增的记忆；请核对是否包含过时内容。'});
 for(const s of sections){if(seen.has(s.name))diagnostics.push({code:seen.get(s.name)===s.text?'duplicate_context':'context_conflict',blocking:true,message:'其他上下文存在重复名称或相互冲突的版本：'+s.name});seen.set(s.name,s.text);}
 // Identical memory bodies in another producer's text are a visible duplication.
 for(const memory of frame.memories){if(memory.text.length>=12&&messages.some(m=>m.source?.kind!==MEMORY_SOURCE&&m.role!=='assistant'&&m.source?.kind!=='user'&&text(m).includes(memory.text)))diagnostics.push({code:'duplicate_memory',blocking:true,message:'同一记忆还出现在另一份注入内容中。'});}
 const system=messages.filter(m=>m.role==='system').map(text),systemSeen=new Set();
 for(const s of system){if(s&&systemSeen.has(s))diagnostics.push({code:'duplicate_persona',blocking:true,message:'发现完全相同的系统人设重复。'});systemSeen.add(s);}
 return {diagnostics,checks:{messageIdsUnique:new Set(ids).size===ids.length,currentDialogueOnce:frame.userIds.every(id=>ids.filter(x=>x===id).length===1),memoryBlocks:own.length,pluginPersonaBlocks:0,personaAuthority:'DSH',semanticConflictReview:'manual_required'},parts:messages.map((m,index)=>({index,role:m.role,source:m.source?.kind,category:m.role==='system'?'identity':m.source?.kind===MEMORY_SOURCE?'memory':['runtime-context',RETIRED_SOURCE].includes(m.source?.kind)?'other-context':'conversation',text:text(m)}))};
}

export async function attachOrdinary(ctx,app,{dataHome,channelBinding,stoppedSources=[]}={}){
 const db=new Database(join(dataHome,'ordinary-conversation.sqlite'));db.pragma('journal_mode=DELETE');db.pragma('synchronous=EXTRA');
 db.exec('CREATE TABLE IF NOT EXISTS bindings(id TEXT PRIMARY KEY,workspace TEXT NOT NULL,enabled INTEGER NOT NULL,created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS receipts(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL,session_id TEXT NOT NULL,status TEXT NOT NULL,data TEXT NOT NULL);');
 db.exec('CREATE TABLE IF NOT EXISTS ordinary_options(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS ordinary_completed_turns(id TEXT PRIMARY KEY,session_id TEXT NOT NULL,data TEXT NOT NULL);');
 db.exec('CREATE TABLE IF NOT EXISTS archived_bindings(id TEXT PRIMARY KEY)');
 db.exec('CREATE TABLE IF NOT EXISTS stopped_chat_sessions(id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS cleaned_chat_diaries(id TEXT PRIMARY KEY)');
 db.exec("CREATE INDEX IF NOT EXISTS ordinary_floor_by_chat ON receipts(session_id,json_extract(data,'$.timing.binding'),seq DESC) WHERE status='recorded' AND json_extract(data,'$.timing.fresh')=1");
 const lastFloor=db.prepare("SELECT json_extract(data,'$.timing.floor') AS floor FROM receipts WHERE session_id=? AND json_extract(data,'$.timing.binding')=? AND status='recorded' AND json_extract(data,'$.timing.fresh')=1 ORDER BY seq DESC LIMIT 1");
 const ownerPlans=ownerPlanHistory(db,ownerPlanLine);
 ownerPlans.settle=async(channel,key,{originalOnly=false}={})=>{
  await deliveries.get(key);
  const row=db.prepare('SELECT data FROM ordinary_completed_turns WHERE id=? AND session_id=?').get(key,channel);
  const t=row&&JSON.parse(row.data);
  if(t?.workspace==='own'&&t.jobId&&ownerPlans.active(channel)){
   if(!originalOnly)await app.waitOrdinaryEvaluation('own',t.jobId);
   else if(ownerPlans.attests(channel,key,t.jobId,true))await app.ordinarySource(t.jobId);
  }
 };
 function stopUsingSources(ids){
  if(!ids.length)return;
  // Keep the host transcript intact. A thread that already received this
  // material must not re-send an old tool result as conversation history.
  const affected=`SELECT DISTINCT r.session_id FROM receipts r JOIN bindings b ON b.id=r.session_id,
    json_each(r.data,'$.memories') m, json_each(m.value,'$.sourceIds') s
   WHERE b.workspace='own' AND s.value IN (SELECT value FROM json_each(?))
   UNION SELECT DISTINCT r.session_id FROM receipts r JOIN bindings b ON b.id=r.session_id,
    json_each(r.data,'$.trail') hop, json_each(hop.value,'$.sourceIds') s
   WHERE b.workspace='own' AND s.value IN (SELECT value FROM json_each(?))
   UNION SELECT DISTINCT r.session_id FROM receipts r JOIN bindings b ON b.id=r.session_id,json_each(r.data,'$.changeSources') s
   WHERE b.workspace='own' AND s.value IN (SELECT value FROM json_each(?))
   UNION SELECT DISTINCT r.session_id FROM receipts r JOIN bindings b ON b.id=r.session_id,json_each(r.data,'$.ownerTimeline.items') h
   WHERE b.workspace='own' AND json_extract(h.value,'$.sourceId') IN (SELECT value FROM json_each(?))
   UNION SELECT DISTINCT r.session_id FROM receipts r JOIN bindings b ON b.id=r.session_id
   WHERE b.workspace='own' AND json_extract(r.data,'$.traditionCue.sourceId') IN (SELECT value FROM json_each(?))
   UNION SELECT DISTINCT r.session_id FROM receipts r JOIN bindings b ON b.id=r.session_id,json_each(r.data,'$.timing.offer.sourceIds') s
   WHERE b.workspace='own' AND s.value IN (SELECT value FROM json_each(?))`;
  db.transaction(()=>{const list=JSON.stringify(ids);db.prepare('INSERT OR IGNORE INTO stopped_chat_sessions '+affected).run(list,list,list,list,list,list);db.prepare('DELETE FROM cleaned_chat_diaries WHERE id IN ('+affected+')').run(list,list,list,list,list,list);})();
 }
 stopUsingSources(stoppedSources.map(r=>r.source));
 const checkSession=id=>{if(db.prepare('SELECT 1 FROM stopped_chat_sessions WHERE id=?').get(id))throw Error('ordinary_stopped_history');};
 const localBindings='SELECT * FROM bindings WHERE id NOT IN (SELECT id FROM archived_bindings)';
 const get=id=>db.prepare(localBindings+' AND id=?').get(id);
 const isHuman=m=>m.source?.kind==='user'||(!!channelBinding&&m.source?.kind==='plugin:dsh-onebot');
 const sessionOptions=id=>{const r=db.prepare('SELECT data FROM ordinary_options WHERE id=?').get(id);return r?JSON.parse(r.data):{rehearsal:'none'};};
 const deliveries=new Map(),quoteWrites=new Map(),observationWrites=new Map();
 const saveTurn=t=>db.prepare('INSERT INTO ordinary_completed_turns VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(t.id,t.sessionId,JSON.stringify(t));
 async function awaitCapture(row,{originalOnly=false,forQuote=false}={}){
  if(!row)return null;
  let turn=JSON.parse(row.data);
  if(turn.status==='pending'){await deliver(turn);turn=JSON.parse(db.prepare('SELECT data FROM ordinary_completed_turns WHERE id=?').get(turn.id).data);}
  if(turn.jobId){
   if(forQuote&&app.quoteSource)turn.sourceId=await app.quoteSource(turn.workspace,turn.jobId);
   else if(!originalOnly)turn.sourceId=(await app.waitOrdinaryEvaluation(turn.workspace,turn.jobId))?.sourceId;
   else if(ownerPlans.attests(turn.sessionId,turn.id,turn.jobId,true))turn.sourceId=await app.ordinarySource(turn.jobId);
  }
  return turn;
 }
 function deliver(t){
  if(deliveries.has(t.id))return deliveries.get(t.id);
  const delivery=(async()=>{
   try{
    if(!get(t.sessionId)?.enabled||db.prepare('SELECT 1 FROM stopped_chat_sessions WHERE id=?').get(t.sessionId)){
     t.status='skipped';t.error='memory_paused';
    }else{
     const result=await app.recordOrdinaryTurn(t.workspace,t.request);t.jobId=result.id;
     if(t.quoteOwner&&app.rememberQuote){
      const source=app.quoteSource?await app.quoteSource(t.workspace,result.id):(await app.waitOrdinaryEvaluation(t.workspace,result.id))?.sourceId;
      if(!source)throw Error('quote_source_pending');
      await app.rememberQuote(t.workspace,t.quoteOwner,source,t.quoteParent);
     }
     t.status='accepted';t.error=null;
    }
   }catch(e){
    t.status=['post_turn_invalid','evaluation_conflict','continuity_stale','source_erased'].includes(e.message)?'failed':'pending';
    t.error=e.message;
   }
   saveTurn(t);
  })().finally(()=>{deliveries.delete(t.id);quoteWrites.delete(t.id);observationWrites.delete(t.id);});
  if(hasPersonalObservation(t.request?.input))observationWrites.set(t.id,{workspace:t.workspace,delivery});
  if(t.quoteOwner?.audienceId)quoteWrites.set(t.id,{account:t.quoteOwner.audienceId.split(':private:')[0],delivery});
  deliveries.set(t.id,delivery);return delivery;
 }
 async function recheckQuote(frame){
  if(frame.quoteAdvice){
   const live=await app.quoteAdvice(frame.workspace,frame.speaker??'local-owner',frame.sessionId,frame.quoteQuery,frame.quoteParent);
   if(JSON.stringify(live)!==JSON.stringify(frame.quoteAdvice))throw Error('source_unavailable');
  }
  if(!frame.permittedQuote)return;
  const live=await app.permittedQuote(frame.workspace,frame.speaker,frame.quoteQuery);
  if(live?.id!==frame.permittedQuote.id||live.quote!==frame.permittedQuote.quote)throw Error('source_unavailable');
 }
 const frames=new Map(),queries=new Map(),handles=new Map(),turnInputs=new Map();let closed=false;
 // Trials require an explicit in-process request. Reopening a transcript or
 // changing a recorder's selected model cannot arm a provider call.
 const modelTrials=new Map();
 function routeAllowed(id,selection){
  const trial=modelTrials.get(id);
  return trial ? selection.provider===trial.provider&&selection.model===trial.model&&!trial.used
   : selection.provider===RECORDER&&selection.model===MODEL;
 }
 function save(frame,status,extra={}){const record={...frame,...extra,status,recordedAt:new Date().toISOString()};db.prepare('INSERT INTO receipts(id,session_id,status,data) VALUES(?,?,?,?)').run(frame.id,frame.sessionId,status,JSON.stringify(record));return record;}
 // A process restart never retries or sends a stored prompt. Preserve interrupted
 // preparations as evidence and let the user send a new ordinary message.
 for(const row of db.prepare('SELECT data,status FROM receipts WHERE seq IN (SELECT MAX(seq) FROM receipts GROUP BY id)').all())if(['prepared','dispatching'].includes(row.status))save(JSON.parse(row.data),'interrupted');
 const projection=await ctx.sessionProjections.register({key:'fishRingsMemoryNodes',stateVersion:3,stateSchema:z.array(z.number().int().nonnegative()),init:()=>[],apply(state,event){
  // Track only this plugin's context, never scan user conversations for memory.
  const next=event.surfaceOp?.op==='replace'&&event.sourceEventSeqs?.length?state.filter(seq=>!event.sourceEventSeqs.includes(seq)):state;
  if(event.type==='user/message'&&[MEMORY_SOURCE,RETIRED_SOURCE].includes(event.data.source?.kind))return [...next,event.seq];
  return next;
 }});
 function ownedNodes(agent){const live=new Set(agent.session.surface.nodes);return projection.stateOf(agent.session).filter(seq=>live.has(seq));}
 function replace(agent,seq,message){agent.session.append('user/message',message,{surfaceOp:{op:'replace',startSeq:seq,endSeq:seq},sourceEventSeqs:[seq]});}
 function retire(agent){
  const nodes=ownedNodes(agent);
  for(const seq of nodes)replace(agent,seq,createUserMessage({source:{kind:RETIRED_SOURCE,form:'notice',summary:'本轮没有提供记忆正文'},content:[{type:'text',text:'鱼的年轮：当前未提供记忆正文。'}]}));
  return nodes.length;
 }
 // A live session object distinguishes reopened histories and forks even if numbering repeats.
 const priorQuoteTurn=new WeakMap(),activityReports=new WeakSet();
 const previousPrivateTurn=new WeakMap(),precedingHuman=new WeakMap();
 const orgEvents=new Map();
 function scheduleOrganization(channel,event,after){
  if(!app.organizationEvent)return;
  const guard=async()=>{if(!privateNotesAllowed(channel))throw Error('ordinary_missing');};
  const pending=(orgEvents.get(channel)??Promise.resolve()).then(async()=>{
   await after;await app.organizationEvent(channel,event,guard);
  }).catch(e=>{if(!closed&&e.message!=='ordinary_missing')console.warn('普通会话整理未完成',e.message);});
  orgEvents.set(channel,pending);
  void pending.finally(()=>{if(orgEvents.get(channel)===pending)orgEvents.delete(channel);});
 }
 function privateNotesAllowed(id){
  const b=id&&get(id);
  return !!b?.enabled&&b.workspace==='own'&&!closed&&!channelBinding&&!modelTrials.has(id)
   &&!db.prepare('SELECT 1 FROM stopped_chat_sessions WHERE id=?').get(id);
 }
 const disposers=[];
 try{
  if(ctx.tools&&app.ordinaryNotes)disposers.push(registerOrdinaryNotes(ctx,app,privateNotesAllowed));
  if(ctx.tools&&app.readMemory)disposers.push(registerMemoryTools(ctx,{getBinding:id=>modelTrials.has(id)?undefined:get(id),frames,app,save,isClosed:()=>closed}));
  disposers.push(ctx.on('session/event',(session,event)=>{
   if(closed||!app.recordOrdinaryTurn||!get(session.id))return;
   const organizingEvent=['step/end','compaction/end','turn/end'].includes(event.type)&&privateNotesAllowed(session.id);
   if(organizingEvent&&event.type!=='turn/end')scheduleOrganization(session.id,event);
   if(event.type==='turn/start'){app.chatActivity?.(session.id,true);turnInputs.set(session.id,{turn:event.data.turn,dialogue:[],size:0,overflow:false,toolBeforeHuman:false});return;}
   const captured=turnInputs.get(session.id);if(!captured)return;
   if(event.type==='tool/result'){if(!captured.dialogue.some(m=>m.role==='user'))captured.toolBeforeHuman=true;return;}
   if((event.type==='user/message'&&isHuman(event.data))||(event.type==='assistant/message'&&!event.data.interrupted)){
    const body=text(event.type==='user/message'?event.data:event.data.message);if(!body.trim())return;captured.size+=body.length;
    if(body.length>8000||captured.size>28000||captured.dialogue.length>=12){captured.overflow=true;return;}
    if(event.type==='user/message')captured.userMessageId=event.data.id;
    captured.dialogue.push({role:event.type==='user/message'?'user':'assistant',text:body});return;
   }
   if(event.type!=='turn/end')return;app.chatActivity?.(session.id,false);turnInputs.delete(session.id);
   const frame=frames.get(session.id);if(event.data.reason?.kind!=='completed'||!frame?.recorded||frame.turn!==event.data.turn||captured.turn!==frame.turn||!frame.enabled||!frame.companionState?.agency.bindingRevision)return;
   // Include the durable recorder receipt: a DSH log lost before flush may
   // reuse event sequence numbers, but it cannot reuse this captured request.
   const id=session.id+':'+event.seq+':'+frame.id;if(db.prepare('SELECT 1 FROM ordinary_completed_turns WHERE id=?').get(id))return;
   if(captured.overflow){saveTurn({id,sessionId:session.id,workspace:frame.workspace,status:'failed',error:'post_turn_invalid'});return;}
   const dialogue=captured.dialogue;
   if(!dialogue.some(m=>m.role==='user')||!dialogue.some(m=>m.role==='assistant'))return;
   const bindingHash=frame.companionState.agency.bindingRevision,previous=previousPrivateTurn.get(session);
   const privateTurn=!channelBinding&&['own','example'].includes(frame.workspace)&&frame.rehearsal==='none'&&
    dialogue.length===2&&dialogue[0].role==='user'&&dialogue[1].role==='assistant'&&
    typeof captured.userMessageId==='string'&&frame.userIds.at(-1)===captured.userMessageId&&Number.isSafeInteger(frame.turn);
   const continues=privateTurn&&previous&&previous.turn+1===frame.turn&&previous.bindingHash===bindingHash&&
    previous.workspace===frame.workspace&&precedingHuman.get(frame)?.id===previous.messageId&&precedingHuman.get(frame)?.textHash===previous.textHash;
   const question=privateTurn&&frame.traditionNeedsClarification&&asksWhichTradition(dialogue[1].text)
    ?traditionLookback(dialogue[0].text,frame.observedAt):null;
   if(privateTurn)previousPrivateTurn.set(session,{question,turn:frame.turn,messageId:captured.userMessageId,textHash:sha(dialogue[0].text),key:id,bindingHash,workspace:frame.workspace});
   else previousPrivateTurn.delete(session);
   const trial=modelTrials.get(session.id);
   if(question&&frame.generated&&trial?.tradition?.clarificationLine&&!trial.followUp&&trial.used&&dialogue[0].text===trial.tradition.line){
    trial.followUp={turn:frame.turn+1,firstId:captured.userMessageId,reply:dialogue[1].text,receipt:frame.id};
    trial.used=false;
   }
   let activityParentHash;
   if(activityReports.has(frame)&&dialogue.length===2&&frame.rehearsal==='none'&&captured.userMessageId===frame.userIds.at(-1)){
    const history=session.deriveMessages(),index=history.findLastIndex(m=>m.id===captured.userMessageId);
    const pair=index>0?history.slice(0,index).filter(m=>isHuman(m)||m.role==='assistant').slice(-2):[];
    if(pair.length===2&&isHuman(pair[0])&&pair[1].role==='assistant')activityParentHash=sha(pair.map(text));
   }
   const assistantKind=frame.generated?'model_reply':frame.rehearsal==='none'?'recorder_ack':'synthetic_reply';
   if(frame.rehearsal==='none'&&dialogue.filter(m=>m.role==='user').length===1&&captured.userMessageId===frame.userIds.at(-1)&&
      (frame.speaker?.relation==='owner-private'||frame.workspace==='own'&&!channelBinding)){
    priorQuoteTurn.set(session,{id,turn:frame.turn,message:captured.userMessageId,hash:sha(dialogue.find(m=>m.role==='user').text),replyHash:sha(dialogue.findLast(m=>m.role==='assistant').text),binding:bindingHash,owner:frame.speaker?.participantId??'local-owner'});
   }
   const causedBy=turnCause({dialogue,toolBeforeHuman:captured.toolBeforeHuman});
   const t={id,sessionId:session.id,workspace:frame.workspace,status:'pending',...(frame.quoteInstruction?{quoteOwner:frame.speaker??'local-owner',quoteParent:frame.quoteParent}:{}),request:{channel:session.id,turnKey:id,...(activityParentHash?{activityParentHash}:{}),...(continues?{previousPrivateTurnKey:previous.key}:{}),observedAt:frame.observedAt,bindingHash:frame.companionState.agency.bindingRevision,input:{dialogue,...(frame.speaker?{participant:frame.speaker.participantId}:{}),causedBy,...(frame.topicChoices?.length?{topicChoices:frame.topicChoices}:{}),identity:frame.identity??'',assistantKind,rehearsal:frame.rehearsal}},createdAt:new Date().toISOString()};saveTurn(t);const delivered=deliver(t);if(organizingEvent)scheduleOrganization(session.id,event,delivered);
  }));
  disposers.push(ctx.on('agent/pre-step',async(payload,next)=>{
   const {agent,turn,step,signal,modelSelection}=payload;
   checkSession(agent.id);
   // An explicitly installed channel adapter supplies the audience, never the
   // message text or a model-selected workspace. Existing local sessions keep
   // their original binding path. A session cannot be rebound to another room.
   let channel;
   if(channelBinding){
    channel=await channelBinding(agent.id);const previous=get(agent.id);
    if(channel){
     if(!/^onebot:(private|group):[0-9]+$/.test(channel.workspace))throw Error('ordinary_channel_invalid');
     if(previous&&previous.workspace!==channel.workspace)throw Error('ordinary_channel_changed');
     if(!previous){await app.registerOrdinary?.(channel.workspace,{channel:agent.id,audience:channel.audience,identityKey:'dsh-onebot-recorder'});db.prepare('INSERT INTO bindings VALUES(?,?,1,?)').run(agent.id,channel.workspace,new Date().toISOString());}
     // The first message creates the binding after turn/start. Capture it by
     // the same rules as later turns, once the transport has supplied a room.
     if(!previous&&!turnInputs.has(agent.id))turnInputs.set(agent.id,{turn,dialogue:[],size:0,overflow:false});
    }else if(previous?.workspace.startsWith('onebot:'))throw Error('ordinary_channel_missing');
   }
   const binding=get(agent.id);if(!binding)return next();
   const previous=frames.get(agent.id),continuing=previous?.turn===turn;
   const frame={id:randomUUID(),sessionId:agent.id,workspace:binding.workspace,...(channel?.speaker?{speaker:channel.speaker}:{}),enabled:!!binding.enabled,turn,step,userIds:[],observedAt:continuing?previous.observedAt:Date.now(),memories:[],expansions:continuing?previous.expansions??[]:[],memoryCalls:continuing?previous.memoryCalls??0:0,readCharacters:continuing?previous.readCharacters??0:0,searchQuery:continuing?previous.searchQuery:undefined,personaAuthority:'DSH',networkUsed:false,rehearsal:sessionOptions(agent.id).rehearsal};
   try{
    if(closed)throw Error('ordinary_closed');
    // Do not silently turn a recorder session into a paid provider call.
    if(!routeAllowed(agent.id,modelSelection))throw Error('ordinary_recorder_only');
    const decision=await next();if(decision.kind!=='enter')return decision;
    const human=decision.messages.filter(isHuman);frame.userIds=human.map(m=>m.id);
    if(human.some(m=>m.content.some(b=>b.type!=='text')))throw Error('ordinary_text_only');
    let incoming=decision.messages;
    if(channel?.image){
     const photo=channel.image,current=human.at(-1);
     const header=current&&text(current).split('\n',1)[0];
     if(human.length!==1||current.source?.kind!=='plugin:dsh-onebot'||!header.includes('<user_message qq="'+photo.user+'"')||
        !header.endsWith(' mid="'+photo.mid+'">'))throw Error('ordinary_image_turn_mismatch');
     frame.incomingPhoto={...photo,receivedAt:Date.now()};
     incoming=incoming.map(m=>m===current?{...m,content:[...m.content,{type:'image',attachment:photo.attachment}]}:m);
    }
    const localReading=!channelBinding&&['own','example'].includes(binding.workspace);
    const input=human.length?(channel?.query??text(human.at(-1))):'';
    if((frame.speaker?.relation==='owner-private'||localReading&&binding.workspace==='own')&&(selectionResult(input)||selectionCorrection(input)))activityReports.add(frame);
    if(human.length===1&&!channel?.image&&groupOutingReport(frame,input))frame.groupOutingReport=input;
    // An uncaptioned image can answer the immediately preceding photo question
    // in this room. Keep the user's message empty; reuse the query only for recall.
    if(frame.incomingPhoto?.imageOnly&&previous?.recorded&&previous.turn+1===turn&&
       previous.workspace===frame.workspace&&previous.incomingPhoto?.user===frame.incomingPhoto.user&&previous.photoQuestion){
     frame.previousPhotoQuestion={receiptId:previous.id,question:previous.photoQuestion};
    }
    if(frame.incomingPhoto&&input&&/(?:公开|能.{0,5}发|可以.{0,5}发)/u.test(input))frame.photoQuestion=input;
    // A sender can name the purpose of their own immediately preceding image.
    // Keep the new receipt text-only. The image still belongs to its own turn.
    if(!channel?.image&&frame.workspace.startsWith('onebot:group:')&&human.length===1&&
       previous?.recorded&&previous.turn+1===turn&&previous.workspace===frame.workspace&&
       previous.incomingPhoto?.imageOnly&&frame.speaker?.participantId===previous.speaker?.participantId&&
       frame.speaker?.participantId&&human[0].source?.kind==='plugin:dsh-onebot'&&asksToSharePhoto(input)){
     frame.referredPhoto={receiptId:previous.id,image:previous.incomingPhoto,question:input};
    }
    if(localReading&&human.length)frame.currentDialogue=human.map(m=>({role:'user',text:text(m)}));
    const owner=localReading&&binding.workspace==='own'?'local-owner':
     frame.speaker?.relation==='owner-private'&&human[0]?.source?.kind==='plugin:dsh-onebot'?frame.speaker:null;
    const instruction=owner&&binding.enabled&&frame.rehearsal==='none'&&!channel?.image&&human.length===1?quoteInstruction(input):null;
    if(instruction)frame.quoteInstruction=true;
    if(binding.enabled&&frame.rehearsal==='none'&&!channel?.image&&human.length===1&&human[0].source?.kind==='plugin:dsh-onebot'){
     if(frame.speaker?.relation==='private-contact'&&app.permittedQuote){
      const account=frame.speaker.audienceId.split(':private:')[0];
      await Promise.all([...quoteWrites.values()].filter(write=>write.account===account).map(write=>write.delivery));
      const item=await app.permittedQuote(binding.workspace,frame.speaker,input);
      if(item){frame.permittedQuote=item;frame.quoteQuery=input;}
     }
    }
    const recallQuery=frame.previousPhotoQuestion?.question??input;
    const reading=readingRequest(input);
    const clarified=localReading&&binding.enabled&&binding.workspace==='own'&&human.length===1&&reading.mode==='everyday'
     ?choiceClarification(()=>agent.session.deriveMessages(),input):null;
    if(localReading){
     frame.reading=continuing?previous.reading:reading.mode;
     if(frame.reading==='verify')frame.readingRequestedBy=continuing?previous.readingRequestedBy:'user';
    }
    if(localReading&&binding.workspace==='own'&&binding.enabled&&previous?.enabled&&previous.recorded&&previous.workspace===binding.workspace){
     if(continuing)frame.wordChoice=previous.wordChoice;
     else if(previous.turn+1===turn&&previous.languageRevision&&previousPrivateTurn.get(agent.session)?.messageId===previous.userIds.at(-1)&&previous.userIds.length)
      frame.wordChoice=chooseMeaning(input,previous.language??[],previous.languageRevision,previous.askedWord);
    }
    if(human.length){
     const followUp=localReading&&reading.mode==='verify'&&!reading.query;
     if(!followUp){
      const query=localReading?(clarified?.question??reading.query.replace(/^沿出处查[：:]\s*/u,'')):recallQuery;
      queries.set(agent.id,query.slice(0,200));
      if(!continuing)frame.searchQuery=query.slice(0,200);
     }
     const follow=weekdayFollowup(previous,input);
     if(follow&&previous.turn+1===turn){
      queries.set(agent.id,follow.query);
      frame.searchQuery=follow.query;
      frame.planPick=follow.name;
     }
    }
    if(decision.messages.some(m=>m.source?.kind===MEMORY_SOURCE))throw Error('ordinary_duplicate_hook');
    frame.retired=retire(agent,turn,step);
    if(binding.enabled){
     const allowFollowUp=!!owner&&frame.rehearsal==='none'&&human.length===1&&!channel?.image;
     const material=await app.memoryMaterial(binding.workspace,frame.searchQuery??queries.get(agent.id)??'',agent.id,frame.reading,frame.wordChoice,localReading&&!channelBinding,allowFollowUp);signal.throwIfAborted();
     const hint=material.planFollowUp;
     if(hint&&allowFollowUp){
      const previousWords=agent.session.deriveMessages().filter(m=>isHuman(m)&&!frame.userIds.includes(m.id)).slice(-2).map(m=>text(m));
      if(previousWords.length===2&&previousWords.every((word,i)=>word===hint.words[i])){
       frame.planFollowUp={sourceIds:hint.sourceIds,day:hint.day};
      }
     }
     if(continuing&&previous.snapshotId){await app.validateMemory(binding.workspace,previous.snapshotId,previous.controlHead,agent.id,previous.languageRevision,previous.window);if(material.snapshotId!==previous.snapshotId||material.controlHead!==previous.controlHead||material.languageRevision!==previous.languageRevision)throw Error('request_stale');}
     frame.window=material.window;
     if(material.reflection)frame.reflection=material.reflection;
     if(continuing&&previous.trailLookups?.length){
      frame.trail=previous.trail;frame.trailLookups=previous.trailLookups;
      const deadlines=[frame.window?.validUntil,previous.window?.validUntil].filter(n=>n!=null);
      frame.window={...frame.window,validUntil:deadlines.length?Math.min(...deadlines):null};
     }
     frame.language=material.language??[];if(frame.wordChoice&&!frame.language.some(w=>w.selectedForTurn))delete frame.wordChoice;frame.languageRevision=material.languageRevision;frame.materialStatus=material.status;frame.memories=material.status==='ready'?material.memories:[];
     if(frame.planPick&&material.retrieval?.planCheck==='clarify'){
      const kept=keepNamedPlan(frame.memories,frame.planPick);
      if(kept){frame.memories=[kept];material.retrieval={...material.retrieval,planCheck:'found',namedPlan:frame.planPick};}
     }
     if(material.status==='ready'){frame.snapshotId=material.snapshotId;frame.controlHead=material.controlHead;frame.retrieval=material.retrieval;await app.validateMemory(binding.workspace,frame.snapshotId,frame.controlHead,agent.id,frame.languageRevision,frame.window);}
     if(app.companionContext){
      await Promise.all([...observationWrites.values()].filter(w=>w.workspace===binding.workspace).map(w=>w.delivery));
      frame.companionState=await app.companionContext(binding.workspace,agent.id,recallQuery,frame.speaker?.participantId,frame.referredPhoto?.receiptId,frame.speaker);
     }
     if(app.quoteAdvice&&['reference','choose'].includes(instruction?.kind)){
      const prior=priorQuoteTurn.get(agent.session),history=agent.session.deriveMessages();
      const last=history.filter(m=>isHuman(m)&&!frame.userIds.includes(m.id)).at(-1),reply=history.findLast(m=>m.role==='assistant');
      if(prior&&prior.turn+1===turn&&prior.owner===(frame.speaker?.participantId??'local-owner')&&prior.binding===frame.companionState?.agency.bindingRevision&&
         last?.id===prior.message&&sha(text(last))===prior.hash&&
         (instruction.kind==='choose'||reply&&prior.replyHash===sha(text(reply)))){
       const t=await awaitCapture(db.prepare('SELECT data FROM ordinary_completed_turns WHERE id=? AND session_id=?').get(prior.id,agent.id),{forQuote:true});
       if(t?.sourceId&&t.status==='accepted')frame.quoteParent=t.sourceId;
      }
      frame.quoteAdvice=await app.quoteAdvice(frame.workspace,owner,agent.id,input,frame.quoteParent);
      if(frame.quoteAdvice)frame.quoteQuery=input;
     }
     if(localReading&&frame.rehearsal==='none'&&app.chatShare&&frame.companionState?.agency.bindingRevision){
      const view=frame.companionState.agency,bound=view.bindingRevision;
      // DSH claims inbox messages before pre-step and emits user/message afterwards.
      // Only accept user's original text that also survived the pre-step chain.
      const inbox=payload.messages.filter(isHuman);
      const fresh=inbox.length>0&&inbox.length===human.length&&inbox.every((m,i)=>m.id===human[i].id&&text(m)===text(human[i]));
      if(binding.workspace==='own'&&app.conversationChange){
       if(fresh&&inbox.length===1&&datedRequest(text(inbox[0]),frame.observedAt)){
        const dated=await app.conversationChange('own','datedRecall',{channel:agent.id,line:text(inbox[0]),at:frame.observedAt});
        if(dated){
         frame.datedReply=dated.reply;frame.ownerTimeline={items:dated.items,dated:true,kind:dated.kind,...(dated.family==='event'?{family:'event',dates:dated.dates,missing:dated.missing,unavailableDates:dated.unavailableDates}:{})};
         if(dated.kind==='correction'&&dated.items.length>=2)frame.datedCorrection=true;
        }
       }
       const subject=fresh&&inbox.length===1&&historySubject(text(inbox[0]));
       if(subject&&!frame.datedReply)frame.ownerTimeline=await app.conversationChange('own','ownerTimeline',{channel:agent.id,query:subject});
       else if(continuing&&!inbox.length)frame.ownerTimeline=previous.ownerTimeline;
      }
      if(!fresh&&!inbox.length&&continuing&&previous.timing?.binding===bound){frame.timing=previous.timing;frame.addressedGoals=previous.addressedGoals;frame.reminderReply=previous.reminderReply;}
      else{
       const utterance=fresh?inbox.map(text).join('\n'):undefined;
       frame.addressedGoals=fresh?(view.goals??[]).filter(g=>g.title&&utterance.includes(g.title)).map(g=>g.id):[];
       const prior=lastFloor.get(agent.id,bound)?.floor??'neutral';
       frame.timing={...conversationTiming(utterance,prior),binding:bound,fresh};
       const direct=fresh&&inbox.length===1&&app.directReminder;
       const command=direct&&namedTopicInstruction(utterance),relative=direct&&lastReminderInstruction(utterance);
       if(command||relative){
        const offered=previous?.timing?.offer;
        const adjacent=relative&&previous?.turn+1===turn&&previous.recorded&&previous.timing?.binding===bound&&
         previousPrivateTurn.get(agent.session)?.messageId===previous.userIds.at(-1)&&!previous.timing?.withheld&&offered&&!offered.story;
        const request=command||(adjacent?{title:offered.title,action:relative,target:{id:offered.id,revision:offered.revision}}:null);
        const result=request?await app.directReminder(binding.workspace,{...request,channel:agent.id,messageId:inbox[0].id}):{status:'unclear'};
        frame.reminderReply={cancelled:'这项提醒已经取消。',unclear:'你指的是哪项提醒？告诉我它的名称就可以。',held:'这件事先放着。你可以点名说“恢复提醒”再提起。',resumed:'这件事可以重新安排提醒了。',missing:'这段聊天里没有找到这个名称的待办。请核对事项的完整名称。',ambiguous:'这段聊天里有同名事项。请到“心情与主动安排”核对后选择。'}[result.status];
        frame.companionState=await app.companionContext(binding.workspace,agent.id,input,frame.speaker?.participantId,frame.referredPhoto?.receiptId,frame.speaker);
        frame.addressedGoals=[];
        frame.timing={floor:prior,action:'respond',reason:frame.reminderReply,binding:bound,fresh};
       }else if(frame.timing.action==='consider'){
        const selected=await app.chatShare(binding.workspace,view);
        frame.timing.choiceReason=selected.reason;
        if(selected.offer)frame.timing.offer=selected.offer;
       }
      }
      if(binding.workspace==='own'&&app.conversationChange&&fresh&&inbox.length===1&&!frame.datedReply){
       const line=text(inbox[0]),canRecall=!frame.reminderReply&&!frame.timing?.offer&&['respond','consider'].includes(frame.timing?.action);
       const witness=previousPrivateTurn.get(agent.session);
       const clarificationOf=previous?.recorded&&previous.enabled&&witness?.turn+1===turn&&witness.bindingHash===bound&&
        witness.workspace===binding.workspace&&witness.messageId===previous.userIds.at(-1)?witness.question:null;
       const narrowed=clarifyTraditionLookback(clarificationOf,line);
       const phrase=traditionQuoteQuestion(line),recount=traditionRecountPhrase(line);
       if(phrase||recount){
        const prior=canRecall&&lastRecollection(agent.id);
        const lastReply=agent.session.deriveMessages().findLast(m=>m.role==='assistant');
        if(prior?.turn+1===turn&&(!recount||recount===prior.traditionQuoteCheck?.phrase)&&prior.companionState?.agency.bindingRevision===bound&&prior.modelReply===text(lastReply??{})&&
           calendarDay(prior.observedAt)===calendarDay(frame.observedAt)&&calendarDay(prior.traditionCue.at)+1===calendarDay(frame.observedAt)){
         try{
          await app.validateReadings({workspace:'own',sessionId:agent.id,traditionCue:prior.traditionCue});
          frame.traditionCue=prior.traditionCue;
          if(recount)frame.traditionRecountFrom=prior.id;
          else frame.traditionQuoteCheck={phrase,receipt:prior.id,inOriginal:prior.traditionCue.choice?.includes(phrase)??null,inLastReply:prior.modelReply.includes(phrase)};
         }catch(e){if(e.message!=='source_unavailable')throw e;}
        }
        if(phrase&&!frame.traditionQuoteCheck)frame.traditionQuoteUnavailable=true;
       }else frame.traditionCue=canRecall?await app.conversationChange('own','traditionCue',{channel:agent.id,line,at:frame.observedAt,clarificationOf}):null;
       if(narrowed&&frame.traditionCue?.kind==='recollection')frame.traditionClarifiedFrom=previous.id;
       if(canRecall&&!frame.traditionCue&&(narrowed||traditionLookback(line,frame.observedAt)))frame.traditionNeedsClarification=true;
      }
     }
    }
    if(closed||get(agent.id)?.enabled!==binding.enabled)throw Error('ordinary_binding_changed');
    if(binding.enabled&&!frame.speaker&&frame.rehearsal==='none'&&frame.companionState?.agency&&!frame.companionState.agency.paused&&frame.companionState.agency.moodMode!=='off'&&app.journalExpression){
     const opportunity=frame.timing?.fresh&&['respond','consider'].includes(frame.timing.action)&&!frame.timing.offer&&!frame.reminderReply?frame.userIds.at(-1):undefined;
     frame.journalExpression=await app.journalExpression(binding.workspace,agent.id,opportunity,true,input);
     if(frame.journalExpression&&app.journalPublicDialogue){
      frame.currentDialogue=human.map(m=>({role:'user',text:text(m)}));
      frame.publicDialogue=await app.journalPublicDialogue(binding.workspace,agent.id,frame.journalExpression,frame.currentDialogue.at(-1)?.text);
     }
    }
    if(localReading&&frame.workspace==='own'&&frame.currentDialogue?.length===1){
     const accounts=privateOutingContext(frame,()=>[...agent.session.deriveMessages(),...human]);if(accounts)frame.outingAccounts=accounts;
    }
    const taste=human.length===1&&tasteContext(frame,input);
    if(taste)frame.tasteContext=taste;
    if(localReading&&frame.enabled&&frame.workspace==='own'&&human.length===1&&asksDecision(input)&&
       /自己|个人|按你/u.test(input)&&!frame.journalExpression&&!frame.incomingPhoto){
     const visible=visibleReflectionDialogue(agent.session.deriveMessages()).filter(m=>!frame.userIds.includes(m.sourceId));
     const last=visible.at(-2);
     if(last?.role==='user'&&visible.at(-1)?.role==='assistant'){
      const timing=earlierChoiceTiming(last,()=>agent.session.snapshotEvents(),frame.observedAt,calendarDay);
      if(timing)frame.choiceTiming=timing;
     }
    }
    const contextText=await prepareReplyContext(frame);
    signal.throwIfAborted();frames.set(agent.id,frame);save(frame,'prepared');
    const context=createUserMessage({source:{kind:MEMORY_SOURCE,form:'recall',sessionId:agent.id,receiptId:frame.id},content:[{type:'text',text:contextText}]});
    const nodes=ownedNodes(agent);if(nodes.length>1)throw Error('ordinary_duplicate_hook');
    if(binding.enabled&&nodes.length)replace(agent,nodes[0],context);
    return {...decision,messages:binding.enabled&&!nodes.length?[...incoming,context]:incoming,...(frame.retired?{startsRequestSeries:true}:{})};
   }catch(e){retire(agent,turn,step);save(frame,'blocked',{error:e.message});throw e;}
  }));
  // Auxiliary calls made on behalf of our test sessions (titles, summaries,
  // retries) must not fall through to a real provider either.
  disposers.push(ctx.on('llm/stream',async function*(options,next){
   const agent=ctx.agents.currentInitiator();
   if(agent)checkSession(agent.id);
   if(!agent||!get(agent.id)){yield* next();return;}
   if(!routeAllowed(agent.id,options))throw Error('ordinary_recorder_only');
   const trial=modelTrials.get(agent.id);
   if(!trial){yield* next();return;}
   const frame=frames.get(agent.id),human=options.messages.filter(isHuman);
   if(options.purpose||options.sessionId!==agent.id||!frame)throw Error('ordinary_session_required');
   const follow=trial.followUp,last=human.at(-1);
   const history=options.messages.filter(m=>isHuman(m)||m.role==='assistant');
   const quote=trial.quote;
   const validDialogue=quote
    ?frame.turn===quote.turn&&(frame.traditionQuoteCheck?.receipt??frame.traditionRecountFrom)===quote.receipt&&history.length===quote.history.length+1&&
     history.at(-1)===last&&text(last)===quote.line&&quote.history.every((m,i)=>m.role===history[i].role&&m.text===text(history[i]))
    :follow
    ?history.length===3&&human.length===2&&frame.turn===follow.turn&&human[0].id===follow.firstId&&
     history[0]===human[0]&&text(human[0])===trial.tradition.line&&history[1].role==='assistant'&&
     text(history[1])===follow.reply&&history[2]===last&&text(last)===trial.tradition.clarificationLine&&frame.traditionClarifiedFrom===follow.receipt
    :human.length===1&&(trial.tradition?text(last)===trial.tradition.line:frame.ownerTimeline?.dated&&datedRequest(text(last),frame.observedAt));
   if(options.tools?.length||!frame.enabled||
      frame.rehearsal!=='none'||frame.workspace!=='own'||!validDialogue||frame.userIds.length!==1||last?.id!==frame.userIds[0]){
    save(frame,'blocked',{error:'ordinary_session_required'});
    throw Error('ordinary_session_required');
   }
   trial.used=true;
   if(follow)precedingHuman.set(frame,{id:human[0].id,textHash:sha(text(human[0]))});
   let complete,ok=false;
   const wire=copy({provider:options.provider,model:options.model,messages:options.messages,tools:[]});
   const inspection=inspectInput(wire.messages,frame);
   const evidence={...inspection,wire,wireSha256:sha(wire),scope:'Ordinary DSH model adapter input'};
   async function verify(){
    options.signal?.throwIfAborted();checkSession(agent.id);
    if(closed||!get(agent.id)?.enabled||frames.get(agent.id)!==frame)throw Error('ordinary_binding_changed');
    await recheckQuote(frame);
    if(trial.tradition){
     const [entry]=(await momentList({sessionId:agent.id,id:trial.tradition.id})).items;
     if(entry?.tradition?.state!==trial.tradition.state||frame.traditionCue&&frame.traditionCue.momentId!==entry.id)throw Error('source_unavailable');
    }
    if(frame.snapshotId)await app.validateMemory(frame.workspace,frame.snapshotId,frame.controlHead,frame.sessionId,frame.languageRevision,frame.window);
    if(frame.companionState)await app.validateCompanion(frame.workspace,frame.companionState);
    if(frame.journalExpression)await app.validateJournal?.(frame);
    await app.validateReadings?.(frame);
   }
   try{
    if(inspection.diagnostics.some(d=>d.blocking))throw Error('ordinary_input_conflict');
    complete=await app.admitChat?.(options.signal,[frame.id]);
    await verify();
    save(frame,'dispatching',evidence);
    let reply='',finish;
    for await(const chunk of next()){
     if(chunk.type==='text-delta')reply+=chunk.text;
     if(chunk.type==='tool-call-delta'||chunk.blockType==='tool-call'||reply.length>8000)throw Error('ordinary_text_only');
     if(chunk.type==='finish')finish=chunk.reason;
    }
    if(!reply.trim()||!['completed','stop'].includes(finish?.kind??finish))throw Error('ordinary_model_incomplete');
    await verify();
    // DSH attests the provider selection. Transport is known to the adapter.
    frame.recorded=true;frame.generated=true;frame.networkUsed=null;
    frame.identity=wire.messages.filter(m=>m.role==='system').map(text).join('\n');
    save(frame,'recorded',{...evidence,modelReply:reply});
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'text-delta',index:0,text:reply};
    yield {type:'block-end',index:0,block:{type:'text',text:reply}};
    ok=true;yield {type:'finish',reason:'stop'};
   }catch(e){save(frame,'blocked',{error:e.message});throw e;}finally{complete?.(ok);}
  }));
  class Recorder extends LlmAdapter{
   providerInfo(){return {id:RECORDER,name:'鱼的年轮 · 本地记录器'};}
   async listModels(){return [{provider:RECORDER,id:MODEL,name:'只记录输入 · 不调用模型',inputModalities:channelBinding?['text','image']:['text']}];}
   async resolveModel(provider,id){return {provider,id,name:id,inputModalities:channelBinding?['text','image']:['text']};}
   async *stream(options){
    options.signal?.throwIfAborted();
    const agent=ctx.agents.currentInitiator(),frame=agent&&frames.get(agent.id);
    if(!frame||!get(agent.id)||options.purpose||options.model!==MODEL)throw Error('ordinary_session_required');
    let complete,ok=false;
    try{
     complete=await app.admitChat?.(options.signal,[frame.id]);
     if(closed||!!get(agent.id).enabled!==frame.enabled)throw Error('ordinary_binding_changed');
     await recheckQuote(frame);
     if(frame.snapshotId)await app.validateMemory(frame.workspace,frame.snapshotId,frame.controlHead,frame.sessionId,frame.languageRevision,frame.window);
     if(frame.companionState)await app.validateCompanion(frame.workspace,frame.companionState);
     if(frame.journalExpression)await app.validateJournal?.(frame);
     await app.validateReadings?.(frame);
     options.signal?.throwIfAborted();
     const wire=copy({provider:options.provider,model:options.model,messages:options.messages,tools:options.tools??[]});
     if(JSON.stringify(wire).length>2000000)throw Error('ordinary_input_limit');
     if(frame.reflection)frame.reflectionDialogue=visibleReflectionDialogue(wire.messages);
     if(frame.enabled&&frame.rehearsal==='none'&&frame.workspace==='own'&&!frame.speaker&&!frame.journalExpression&&
        !frame.companionState?.relationsView?.evidence?.length&&frame.currentDialogue?.length===1&&
        (asksDecision(frame.currentDialogue[0].text)||asksTasteBasis(frame.currentDialogue[0].text)||updatesTaste(frame.currentDialogue[0].text)||asksSensation(frame.currentDialogue[0].text))){
      const dialogue=visibleReflectionDialogue(wire.messages);
      if(dialogue.at(-1)?.sourceId===frame.userIds.at(-1))frame.choiceDialogue=dialogue.map(({role,text,sourceId})=>({role,text,sourceId}));
     }
     const inspection=inspectInput(wire.messages,frame),blocked=inspection.diagnostics.some(d=>d.blocking);
     const receipt=save(frame,blocked?'blocked':'recorded',{...inspection,wire,wireSha256:sha(wire),generated:false,scope:'Actual ordinary DSH agent-loop adapter input; no provider HTTP serialization'});
     if(blocked)throw Error('ordinary_input_conflict');
     const humans=wire.messages.filter(isHuman),previous=humans.at(-2);
     if(!channelBinding&&previous&&humans.at(-1).id===frame.userIds.at(-1))precedingHuman.set(frame,{id:previous.id,textHash:sha(text(previous))});
     else precedingHuman.delete(frame);
     frame.recorded=true;frame.identity=wire.messages.filter(m=>m.role==='system').map(text).join('\n');
     const probe=sessionOptions(agent.id);
     const followRequest=frame.reading&&/^沿出处查[：:]\s*\S/u.test(text(humans.at(-1)??{}));
     const followRef=followRequest&&frame.enabled&&app.followMemory&&frame.memories.length
      ?(!frame.memoryCalls?(frame.memories[0].ref??'M1'):frame.memoryCalls===1?frame.trail?.[0]?.ref:null):null;
     if(followRef||probe.memoryProbe&&frame.enabled&&!frame.memoryCalls&&(frame.memories.length||probe.verifyTopic)){
      const name=followRef?'fish_memory_follow':probe.verifyTopic?'fish_memory_search':'fish_memory_read';
      const id='read-'+randomUUID(),args=JSON.stringify(followRef?{ref:followRef}:probe.verifyTopic?{query:probe.verifyTopic,originalsOnly:true}:{ref:frame.memories[0].ref??'M1',source:0,offset:0});
      yield {type:'block-start',index:0,blockType:'tool-call'};
      yield {type:'tool-call-delta',index:0,id,name,argumentsDelta:args};
      yield {type:'block-end',index:0,block:{type:'tool-call',id,name,arguments:args}};
      ok=true;yield {type:'finish',reason:{kind:'tool-calls'}};return;
     }
     let question=frame.reminderReply?'\n'+frame.reminderReply:'';
     const current=humans.at(-1),line=current&&text(current);
     const personal=frame.enabled&&['own','example'].includes(frame.workspace)&&frame.rehearsal==='none'&&current?.source?.kind==='user'&&current.id===frame.userIds.at(-1)&&app.conversationChange;
     if(personal&&!frame.reminderReply&&planIntent(line)){
      const last=db.prepare('SELECT data FROM ordinary_completed_turns WHERE session_id=? ORDER BY rowid DESC LIMIT 1').get(agent.id);
      await awaitCapture(last);
      const proposal=await app.conversationChange(frame.workspace,'propose',{channel:agent.id,line});
      if(proposal){
       const {hint,labels,cited}=proposal;
       const count=hint.options.length,kind=hint.kind==='reschedule'?'改期':'纠正';
       const ask=!count?'你指的是哪个计划？请补一句原来的安排。':count===1&&!hint.overflow?(hint.options[0]?.origin?'找到了你在另一段聊天里提过的计划，要把这次':'找到了一个可能的原计划，要把这次')+kind+'记在它下面吗？':'你指的是哪个计划？请选原话相符的那一项，也可以都不选。';
       question='\n'+ask+(count?' 在「鱼的年轮 → 普通对话接入」点这轮的「核对计划变化」，可以对照两次原话，再决定是否保存。':'');
       if(hint.kind==='recall')question=count?'\n你指的是哪个计划？这些是我找到的当时原话，可以选择或补充线索。':'\n还没有找到能核对的原计划。'+recallGapText(hint.gap)+'你还记得地点或当时发生了什么吗？';
       if(count>1||count&&hint.kind==='recall')question+='\n'+labels.map((label,i)=>(i+1)+'、'+label.slice(0,80)).join('\n')+(count===1?'\n也可以直接回复“第一个”。':'\n也可以直接回复选项编号。');
       save(frame,'recorded',{...receipt,changeHint:hint,changeSources:count>1||hint.kind==='recall'?cited:[]});
      }
     }else if(personal&&!frame.reminderReply&&freshPlan(line)){
      question='\n这句是在另起一件，不会改原来的安排。若要改上次那件，请说明还是那件事，并说改到什么时候。';
     }else if(personal&&!frame.reminderReply){
      const overlap=await app.conversationChange(frame.workspace,'overlap',{channel:agent.id,line});
      if(overlap?.说明)question='\n'+overlap.说明;
     }
     if(personal&&/^(?:选)?第?([一二三四五六七八九十]|1[012]|[1-9])(?:个|项|条)?[。！!]?$/u.test(line.trim())){
      const last=db.prepare('SELECT data FROM ordinary_completed_turns WHERE session_id=? ORDER BY rowid DESC LIMIT 1').get(agent.id);
      const turn=await awaitCapture(last),id=turn?.id.split(':').at(-1),prior=id&&inspect({id});
      if(prior?.changeHint&&(prior.changeHint.options.length>1||prior.changeHint.kind==='recall')){
       const word=line.trim().match(/[一二三四五六七八九十]|\d+/u)?.[0];
       const index=/^\d/.test(word)?Number(word)-1:'一二三四五六七八九十'.indexOf(word);
       try{
        if(index<0||index>=prior.changeHint.options.length)question='\n没有这个选项。可以打开上一轮的「核对计划变化」重新选择。';
        else{const draft=await planChange({id,choice:index});question='\n已选第 '+(index+1)+' 项。请到「普通对话接入」打开本轮的「核对计划变化」，核对两段原话后再保存。';
         if(draft.kind==='recall')question='\n你选中的原话是：“'+draft.before.quote+'”。';
         save(frame,'recorded',{...receipt,changeSources:prior.changeSources,changeSelection:{id,choice:index,candidateId:draft.candidateId}});
        }
       }catch(e){if(!['ordinary_change_stale','base_changed','source_unavailable'].includes(e.message))throw e;question='\n原来的候选已经变化，请重新说明你要调整的计划。';}
      }
     }
     if(frame.datedReply)question+='\n'+frame.datedReply;
    if(frame.traditionNeedsClarification)question+='\n你指的是哪一项？能告诉我它叫什么吗？';
    else if(frame.traditionCue?.kind==='recollection')question+='\n'+(frame.traditionCue.choice?'我当时说：“'+frame.traditionCue.choice+'”':'当时我没有留下说明。');
    else if(frame.traditionCue)question+='\n我们说好有兴致时可以一起'+frame.traditionCue.activity+'。今天想做就做，也可以跳过。';
     if(frame.ownerTimeline?.items.length)question+='\n本轮找到 '+frame.ownerTimeline.items.length+' 段当时的原话，可以打开回执按时间核对。'+(frame.ownerTimeline.more?'较早的记录还可以继续查找。':'');
     if(followRequest)question+='\n'+(frame.trail?.length?'已沿出处找到 '+frame.trail.length+' 处相邻依据。打开本轮输入即可核对两边的文字。':'当前能核对的资料里没有找到下一步。');
     if(!question&&frame.reading&&frame.rehearsal==='none'&&current?.source?.kind==='user'&&current.id===frame.userIds.at(-1)&&!['defer','listen'].includes(frame.timing?.action)){
      const ask=meaningQuestion(frame.language??[]);
      if(ask && !frame.timing?.offer){
       frame.askedWord=ask;
       const literal=value=>value.replace(/[\\\x60*_[\]<>|~]/gu, character=>'\\'+character).replace(/[\r\n]+/gu,' ');
       question+='\n你说的「'+literal(ask.term)+'」是哪种意思？'+ask.meanings.map((m,i)=>(i+1)+'、'+literal(m)).join('；')+'。也可以都不选。';
       save(frame,'recorded',{...receipt,askedWord:ask});
      }
     }
     if(frame.timing?.offer){
      const offer=frame.timing.offer;
      const result=await app.chatShare(frame.workspace,frame.companionState.agency,{id:offer.id,revision:offer.revision,receipt:frame.id});
      if(result.offer)question+='\n'+(offer.story?storyReply(offer.story):'我想跟你分享一件事：'+offer.title+'。'+offer.note);
      else{
       // Keep the wire receipt accurate: this offer was in the input but was not spoken.
       frame.timing={...frame.timing,withheld:result.reason};
       frame.topicChoices=frame.topicChoices.filter(g=>g.id!==offer.id);
       save(frame,'recorded',{...receipt,timing:frame.timing,topicChoices:frame.topicChoices});
      }
     }
     if(!question&&frame.journalExpression?.words&&frame.timing?.fresh&&!frame.timing.offer){
      const words=await app.takeJournalWords?.(frame,frame.userIds.at(-1));
      if(words)question+='\n小鲸鱼想说：'+words.replace(/[\\\x60*_\[\]<>|~]/gu,char=>'\\'+char);
     }
     const reply=rehearsalReply(frame.rehearsal)??(ACK+'\n本轮找回 '+frame.memories.length+' 条记忆；核对编号 '+receipt.id.slice(0,8)+'。'+question);
     yield {type:'block-start',index:0,blockType:'text'};
     yield {type:'text-delta',index:0,text:reply};
     yield {type:'block-end',index:0,block:{type:'text',text:reply}};
     ok=true;yield {type:'finish',reason:'stop'};
    }catch(e){if(e.message!=='ordinary_input_conflict')save(frame,'blocked',{error:e.message});throw e;}finally{complete?.(ok);}
   }
  }
  disposers.push(ctx.llm.registerAdapter([RECORDER],new Recorder()));
  function setMemoryProbe({sessionId,enabled,verifyTopic}){if(typeof enabled!=='boolean'||!get(sessionId)||(verifyTopic!==undefined&&(typeof verifyTopic!=='string'||!verifyTopic.trim()||verifyTopic.length>200)))throw Error('ordinary_invalid');if(ctx.agents.get(sessionId)?.status==='running')throw Error('ordinary_busy');db.prepare('INSERT INTO ordinary_options VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(sessionId,JSON.stringify({...sessionOptions(sessionId),memoryProbe:enabled,verifyTopic:enabled?verifyTopic:undefined}));return state();}
  function state(){return {available:true,mode:'local-recorder-only',personaAuthority:'DSH',sessions:db.prepare(localBindings+' ORDER BY created_at DESC LIMIT 50').all().map(b=>({...b,enabled:!!b.enabled,live:!!ctx.agents.get(b.id),rehearsal:sessionOptions(b.id).rehearsal,memoryProbe:sessionOptions(b.id).memoryProbe===true})),captures:db.prepare('SELECT data FROM ordinary_completed_turns ORDER BY rowid DESC LIMIT 30').all().map(r=>{const t=JSON.parse(r.data);return {id:t.id,sessionId:t.sessionId,status:t.status,error:t.error??null};}),recent:db.prepare('SELECT id,session_id,status,data FROM receipts WHERE seq IN (SELECT MAX(seq) FROM receipts GROUP BY id) ORDER BY seq DESC LIMIT 30').all().map(({data,...r})=>{
   const frame=JSON.parse(data);
   return {...r,time:frame.recordedAt,planChange:!!(frame.changeHint||frame.changeSelection),sharedSource:r.status==='recorded'&&!!frame.timing?.offer?.story&&!frame.timing.withheld};
  }),limitations:['semantic_conflicts_require_review','text_only','no_qq','no_real_model']};}
  async function start({workspace='example'}={}){return startSession(workspace);}
  async function startDatedModelTrial({provider,model}){
   return startModelTrial(provider,model);
  }
  async function startTraditionModelTrial({provider,model,sessionId,id,line,clarificationLine}){
   if(channelBinding||typeof id!=='string'||!id)throw Error('ordinary_invalid');
   const [entry]=(await momentList({sessionId,id})).items;
   if(!['active','paused','declined'].includes(entry?.tradition?.state)||
      !(traditionTopic(entry.tradition.activity,line)||matchesTraditionLookback(entry,traditionLookback(line,Date.now()))))throw Error('ordinary_invalid');
   if(clarificationLine!==undefined&&!matchesTraditionLookback(entry,clarifyTraditionLookback(traditionLookback(line,Date.now()),clarificationLine)))throw Error('ordinary_invalid');
   return startModelTrial(provider,model,{id,line,clarificationLine,state:entry.tradition.state});
  }
  function lastRecollection(sessionId){
   const row=db.prepare('SELECT data FROM receipts WHERE session_id=? ORDER BY seq DESC LIMIT 1').get(sessionId);
   const r=row&&JSON.parse(row.data);
   return r?.status==='recorded'&&r.enabled&&r.workspace==='own'&&r.rehearsal==='none'&&r.generated&&
    r.traditionCue?.kind==='recollection'&&r.modelReply?r:null;
  }
  // In-process only. A resumed trial needs its recorded route, complete dialogue and a freshly submitted quote question.
  async function continueTraditionQuoteTrial({sessionId,receiptId,line}){
   checkSession(sessionId);
   const agent=ctx.agents.get(sessionId),prior=lastRecollection(sessionId);
   const recount=traditionRecountPhrase(line);
   if(channelBinding||!get(sessionId)?.enabled||!agent||agent.status==='running'||!prior||prior.id!==receiptId||
      !(traditionQuoteQuestion(line)||recount&&recount===prior.traditionQuoteCheck?.phrase)||
      calendarDay(prior.observedAt)!==calendarDay(Date.now())||calendarDay(prior.traditionCue.at)+1!==calendarDay(Date.now()))throw Error('ordinary_invalid');
   await app.validateReadings({workspace:'own',sessionId,traditionCue:prior.traditionCue});
   const history=prior.wire.messages.filter(m=>isHuman(m)||m.role==='assistant').map(m=>({role:m.role,text:text(m)}));
   history.push({role:'assistant',text:prior.modelReply});
   const visible=agent.session.deriveMessages().filter(m=>isHuman(m)||m.role==='assistant');
   if(visible.length!==history.length||visible.some((m,i)=>m.role!==history[i].role||text(m)!==history[i].text))throw Error('ordinary_invalid');
   const {provider,model}=prior.wire;
   if(provider===RECORDER||!provider||!model)throw Error('ordinary_invalid');
   modelTrials.set(sessionId,{provider,model,used:false,quote:{line,history,turn:prior.turn+1,receipt:prior.id}});
   agent.model.select({provider,model});
  }
  async function startModelTrial(provider,model,tradition){
   if(channelBinding||![provider,model].every(s=>typeof s==='string'&&s.trim()&&s.length<=200)||provider===RECORDER)throw Error('ordinary_invalid');
   return startSession('own',{provider,model,tradition});
  }
  async function startSession(workspace,trial){
   if(!['own','example'].includes(workspace)||closed)throw Error('ordinary_invalid');
   const id='fish-rings-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,6);
   db.prepare('INSERT INTO bindings VALUES(?,?,1,?)').run(id,workspace,new Date().toISOString());
   if(trial)modelTrials.set(id,{...trial,used:false});
   try{
    // DSH's blank Conversation needs workspace membership before the user can
    // send. Otherwise its workspace picker opens a different, unbound session.
    const dshWorkspace=await ctx.get('workspaceRegistry')?.create(dataHome,'鱼的年轮 · 记忆测试');
    const presets=ctx.get('agentPresets'),selected=presets?await presets.resolve():undefined;
    handles.set(id,await ctx.agents.create({sessionId:id,meta:{cwd:dataHome,...(selected?{agentPreset:selected.id}:{})},agentOptions:trial?{provider:trial.provider,model:trial.model,maxTokens:1024}:{provider:RECORDER,model:MODEL},setup:setupPersona}));
    await app.registerOrdinary?.(workspace,{channel:id,audience:{kind:'private',key:'local-owner'},identityKey:selected?.id??'default'});
    await dshWorkspace?.attachSession(id);
    return {sessionId:id,workspace,mode:trial?.tradition?'tradition-model-trial':trial?'dated-model-trial':'local-recorder-only'};
   }
   catch(e){modelTrials.delete(id);db.prepare('UPDATE bindings SET enabled=0 WHERE id=?').run(id);const handle=handles.get(id);handles.delete(id);await handle?.dispose();throw e;}
  }
  async function setupPersona(agentCtx,agent){
   installModelSelection(agentCtx);
   const presets=ctx.get('agentPresets');if(!presets)return;
   // Like native DSH sessions, retain the recorded preset on resume. Legacy
   // recorder sessions without one acquire the current default exactly once.
   const recorded=presets.presetForSession(agent.session);
   const selected=await presets.mount(agentCtx,recorded??undefined);
   if(!recorded)agent.session.append('agent-preset/selected',{agentPreset:selected.id});
  }
  async function setEnabled({sessionId,enabled}){
   if(typeof enabled!=='boolean'||!get(sessionId))throw Error('ordinary_missing');
   const agent=ctx.agents.get(sessionId);if(agent?.status==='running')throw Error('ordinary_busy');
   db.prepare('UPDATE bindings SET enabled=? WHERE id=?').run(enabled?1:0,sessionId);
   if(!enabled){frames.delete(sessionId);queries.delete(sessionId);}
   if(agent)retire(agent);return state();
  }
  async function open({sessionId}){
   checkSession(sessionId);
   if(closed||!get(sessionId))throw Error('ordinary_missing');
   let agent=ctx.agents.get(sessionId);
   if(!agent){const handle=await ctx.agents.resume({resumeSessionId:sessionId,agentOptions:{provider:RECORDER,model:MODEL},setup:setupPersona});handles.set(sessionId,handle);agent=handle.agent;}
   if(agent.status==='running')throw Error('ordinary_busy');
   // Also repair membership for this plugin's existing recorder sessions.
   // The binding check above prevents adopting arbitrary DSH conversations.
   const workspace=await ctx.get('workspaceRegistry')?.create(agent.session.header.cwd??dataHome,'鱼的年轮 · 记忆测试');
   await workspace?.attachSession(sessionId);
   await app.registerOrdinary?.(get(sessionId).workspace,{channel:sessionId,audience:{kind:'private',key:'local-owner'},identityKey:ctx.get('agentPresets')?.presetForSession(agent.session)??'default'});
   modelTrials.delete(sessionId);agent.model.select({provider:RECORDER,model:MODEL});return {sessionId};
  }
  function setRehearsal({sessionId,rehearsal}){if(!get(sessionId)||!rehearsalModes.includes(rehearsal))throw Error('ordinary_invalid');if(ctx.agents.get(sessionId)?.status==='running')throw Error('ordinary_busy');db.prepare('INSERT INTO ordinary_options VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(sessionId,JSON.stringify({...sessionOptions(sessionId),rehearsal}));return state();}
  async function waitEvaluations({sessionId}={}){await Promise.all([...deliveries.values()]);const rows=db.prepare('SELECT data FROM ordinary_completed_turns WHERE (? IS NULL OR session_id=?) ORDER BY rowid DESC LIMIT 50').all(sessionId??null,sessionId??null);const result=[];for(const row of rows){const t=JSON.parse(row.data);if(t.jobId)result.push(await app.waitOrdinaryEvaluation(t.workspace,t.jobId));}return result;}
  function inspect({id}){const row=db.prepare('SELECT data FROM receipts WHERE id=? ORDER BY seq DESC LIMIT 1').get(id);if(!row)throw Error('ordinary_missing');return JSON.parse(row.data);}
  async function momentSave({id,title,quote}){
   const receipt=inspect({id}),channel=receipt.sessionId;
   if(receipt.status!=='recorded'||!receipt.enabled||receipt.workspace!=='own'||receipt.rehearsal!=='none'||!ownerPlans.active(channel))throw Error('source_unavailable');
   const row=db.prepare("SELECT data FROM ordinary_completed_turns WHERE session_id=? AND substr(id,-length(?))=? LIMIT 1").get(channel,id,id);
   const turn=await awaitCapture(row,{originalOnly:true});
   if(!turn?.sourceId||!ownerPlans.attests(channel,turn.id,turn.jobId,true))throw Error('source_unavailable');
   return app.conversationChange('own','momentSave',{channel,job:turn.jobId,title,quote});
  }
  async function momentList({sessionId,id}){
   if(!ownerPlans.active(sessionId))return {items:[]};
   return app.conversationChange('own','momentList',{channel:sessionId,id});
  }
  async function momentInvite({sessionId,id}){
   if(!ownerPlans.active(sessionId))throw Error('source_unavailable');
   return app.conversationChange('own','momentInvite',{channel:sessionId,id});
  }
  async function momentSource({sessionId,id,speaker}){
   if(typeof id!=='string'||!id||!['owner','partner'].includes(speaker))throw Error('ordinary_moment_invalid');
   const {items:[item]}=await momentList({sessionId,id});
   if(!item)throw Error('source_unavailable');
   if(speaker==='partner'){
    if(!item.partner)throw Error('source_unavailable');
    return {speaker,...item.partner};
   }
   const {quote,channel,sourceId,ref,start,observedAt}=item.owner;
   return {speaker,quote,channel,sourceId,ref,start,observedAt};
  }
  async function momentQuestion({sessionId,id,action,prompt}){
   if(!ownerPlans.active(sessionId))throw Error('source_unavailable');
   return app.conversationChange('own','momentQuestion',{channel:sessionId,id,action,prompt});
  }
  async function traditionAction({sessionId,id,action,activity,note,operationId}){
   if(!ownerPlans.active(sessionId))throw Error('source_unavailable');
   return app.conversationChange('own','traditionAction',{channel:sessionId,id,action,activity,note,operationId});
  }
  async function datedChanges({id,journalSource}={}){
   const rows=db.prepare(`SELECT data FROM receipts WHERE status='recorded'
    AND (json_extract(data,'$.datedCorrection')=1 OR
     (json_extract(data,'$.ownerTimeline.kind') IS NULL AND json_extract(data,'$.ownerTimeline.dated')=1 AND json_array_length(data,'$.ownerTimeline.items')=2))
    AND (? IS NULL OR id=?)
    AND (? IS NULL OR json_extract(data,'$.ownerTimeline.items[1].sourceId')=?)
    AND seq=(SELECT max(current.seq) FROM receipts current WHERE current.id=receipts.id)
    ORDER BY seq DESC LIMIT 30`).all(id??null,id??null,journalSource??null,journalSource??null);
   const items=[];
   for(const row of rows){
    const receipt=JSON.parse(row.data),channel=receipt.sessionId;
    if(receipt.workspace!=='own'||!ownerPlans.active(channel))continue;
    const original=db.prepare("SELECT data FROM ordinary_completed_turns WHERE session_id=? AND substr(id,-length(?))=? LIMIT 1").get(channel,receipt.id,receipt.id);
    const turn=await awaitCapture(original,{originalOnly:true});
    if(!turn?.sourceId||!ownerPlans.attests(channel,turn.id,turn.jobId,true))continue;
    const event=receipt.ownerTimeline.family==='event';
    const line=turn.request.input.dialogue[0].text;
    const result=await app.conversationChange('own','datedRecall',{channel,line:event?line:'前天和昨天分别拍了什么？',at:receipt.observedAt+86400000,correctionSource:turn.sourceId,review:event});
    if(result?.items.length!==3||result.items.at(-1).quote!==turn.request.input.dialogue[0].text)continue;
    if(!result.items.every((item,i)=>i===2||item.sourceId===receipt.ownerTimeline.items[i].sourceId))continue;
    items.push({id:receipt.id,publishedAt:receipt.observedAt,title:event?'核对两天的先后顺序':'核对两天的拍照日期',reply:event?line:result.reply,...(id||journalSource?{sources:result.items}:{})});
   }
   return {items};
  }
  async function searchOwnerWords({sessionId,query,before}){
   if(get(sessionId)?.workspace!=='own'||!ownerPlans.active(sessionId))throw Error('source_unavailable');
   return app.conversationChange('own','searchOwnerWords',{channel:sessionId,query,before});
  }
  async function planChange({id,choice,candidateId,confirm}){
   let f=inspect({id}),selectedCandidate;checkSession(f.sessionId);
   if(f.changeSelection){const prior=inspect({id:f.changeSelection.id});if(!get(f.sessionId)?.enabled||f.sessionId!==prior.sessionId)throw Error('ordinary_change_stale');if(choice===undefined&&confirm!==true){choice=f.changeSelection.choice;selectedCandidate=f.changeSelection.candidateId;}id=prior.id;f=prior;}
   if(f.status!=='recorded'||!f.changeHint||!get(f.sessionId)?.enabled)throw Error('ordinary_change_stale');
   const row=db.prepare("SELECT data FROM ordinary_completed_turns WHERE session_id=? AND substr(id,-length(?))=? LIMIT 1").get(f.sessionId,id,id);
   const turn=await awaitCapture(row);
   if(!turn?.jobId)throw Error('ordinary_change_pending');
   return app.conversationChange(f.workspace,'review',{channel:f.sessionId,receipt:id,hint:f.changeHint,jobId:turn.jobId,choice,selectedCandidate,candidateId,confirm});
  }
  async function source({id,ref,source=0,offset=0}){const f=inspect({id}),m=f.memories.find((m,i)=>(m.ref??'M'+(i+1))===ref);if(!m||!f.snapshotId)throw Error('ordinary_missing');await app.validateReadings?.(f);await app.validateMemory(f.workspace,f.snapshotId,f.controlHead,f.sessionId,f.languageRevision,f.window);if(m.planQuotes&&source>=0){const page=await app.readPlanQuote(f.workspace,f.sessionId,m,source,offset);await app.validateMemory(f.workspace,f.snapshotId,f.controlHead,f.sessionId,f.languageRevision,f.window);return page;}return app.readMemory(f.workspace,{snapshotId:f.snapshotId,controlHead:f.controlHead,path:m.path,source,offset,reading:source>=0&&m.reading==='partner-guess'?'verify':f.reading,channel:f.sessionId,validUntil:f.window?.validUntil});}
  async function close(){if(closed)return;closed=true;for(const b of db.prepare(localBindings).all()){app.chatActivity?.(b.id,false);const agent=ctx.agents.get(b.id);if(!agent)continue;agent.cancel({kind:'disposed',reason:'鱼的年轮记录器正在关闭。'},{keepInbox:true});await agent.whenIdle();retire(agent);}await Promise.all([...deliveries.values(),...orgEvents.values()]);for(const handle of handles.values())await handle.dispose();handles.clear();for(const dispose of disposers.reverse())await dispose();await projection.dispose();db.close();}
  if(app.recordOrdinaryTurn)for(const row of db.prepare("SELECT data FROM ordinary_completed_turns WHERE json_extract(data,'$.status')='pending'").all())void deliver(JSON.parse(row.data));
  return {privateNotesAllowed,stopUsingSources,ownerPlans,searchOwnerWords,datedChanges,momentSave,momentList,momentSource,momentInvite,momentQuestion,traditionAction,diaryEnabled(id,workspace){const b=get(id);return !!b?.enabled&&b.workspace===workspace&&!db.prepare('SELECT 1 FROM stopped_chat_sessions WHERE id=? AND id NOT IN (SELECT id FROM cleaned_chat_diaries)').get(id);},busy:()=>!!deliveries.size||db.prepare(localBindings).all().some(b=>ctx.agents.get(b.id)?.status==='running'),state,start,startDatedModelTrial,startTraditionModelTrial,continueTraditionQuoteTrial,open,setEnabled,setRehearsal,setMemoryProbe,waitEvaluations,inspect,source,planChange,close};
 }catch(e){for(const dispose of disposers.reverse())await dispose();await projection.dispose();db.close();throw e;}
}
