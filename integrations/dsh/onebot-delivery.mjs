import {createRequire} from 'node:module';
import {dirname,join,relative,isAbsolute,resolve} from 'node:path';
import {realpath,open} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {onebotIdentity} from '../../dist/plugin/integrations/dsh/onebot-identity.js';
import {setTimeout as wait} from 'node:timers/promises';
import {groupPlanRecorder,possiblePlanAnswer,answersPlanQuestion,groupDraftMessages,originalGroupTime,currentGroupTurn} from '../../dist/plugin/integrations/dsh/group-plan-recorder.js';
import {speechPreview} from '../../claude-code/product/memory-tree/offline-speech.mjs';
const supported=s=>s?.type==='text'?typeof s.data?.text==='string':s?.type==='record'&&typeof s.data?.file==='string';
function permittedSegments(event,bot){
 return Array.isArray(event.message)&&event.message.every(s=>supported(s)||
  (s?.type==='at'&&event.message_type==='group'&&String(s.data?.qq)===String(bot)));
}
const segments=message=>message.map(s=>[s.type,s.type==='text'?s.data.text:s.type==='at'?String(s.data.qq):s.data.file]);
function answerParts(message){
 if(!Array.isArray(message))return null;
 let replyTo=null,mention=null,text='';
 for(const s of message){
  if(s.type==='text'&&typeof s.data?.text==='string')text+=s.data.text;
  else if(s.type==='reply'&&replyTo===null&&/^-?\d+$/.test(String(s.data?.id))&&Number.isSafeInteger(Number(s.data.id)))replyTo=Number(s.data.id);
  else if(s.type==='at'&&mention===null&&/^\d+$/.test(String(s.data?.qq))&&Number.isSafeInteger(Number(s.data.qq)))mention=Number(s.data.qq);
  else return null;
 }
 if(!possiblePlanAnswer(text))return null;
 return {text,replyTo,mention,signature:hash([text,replyTo,mention])};
}
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const numeric=x=>Number.isSafeInteger(x)&&x>0;
async function vendor(options,watchDiaryRecalls){
 const root=dirname(createRequire(import.meta.url).resolve('dsh-onebot-qq/package.json'));
 const {OneBotConnection}=await import(pathToFileURL(join(root,'lib/connection.js')).href);
 const version=createRequire(import.meta.url)('dsh-onebot-qq/package.json').version;
 if(!watchDiaryRecalls||version!=='0.10.0'||typeof OneBotConnection.prototype.onFrame!=='function')return new OneBotConnection(options);
 // 0.10.0 exposes only poke via onNotice. Observe private recalls on this one verified transport.
 class DiaryConnection extends OneBotConnection{
  diaryRecallSupported=true;
  onFrame(data){
   super.onFrame(data);
   let frame;
   try{frame=JSON.parse(data.toString());}catch{return;}
   if(frame?.post_type==='notice'&&frame.notice_type==='friend_recall'&&frame.echo==null)this.onNotice(frame);
  }
 }
 return new DiaryConnection(options);
}
async function audioFile(file,root){
 if(!root||!file||!isAbsolute(file))throw Error('qq_voice_unavailable');
 const real=await realpath(file),prefix=relative(await realpath(root),real);
 if(!prefix||isAbsolute(prefix)||prefix.startsWith('..'))throw Error('qq_voice_unavailable');
 const handle=await open(real,'r');
 try{const st=await handle.stat();if(!st.isFile()||st.size>690000)throw Error('speech_format');
 const bytes=Buffer.alloc(st.size);const {bytesRead}=await handle.read(bytes);if(bytesRead!==bytes.length)throw Error('speech_format');return bytes.toString('base64');}finally{await handle.close();}
}
export function qqDelivery(db,{connect=vendor,transcribe=speechPreview,outbox=db,simulation,diaryChoices}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS qq_received(id TEXT PRIMARY KEY,bot INTEGER,room TEXT,speaker INTEGER,mid INTEGER,signature TEXT)`);
 outbox.exec(`CREATE TABLE IF NOT EXISTS qq_sent(id TEXT PRIMARY KEY,status TEXT,mid INTEGER)`);
 let connection,config,epoch=0,ready=false,error=null,connecting=false,closing=false;
 const recorder=groupPlanRecorder(db);
 let worker=null,wakeRequested=false,retained=null;
 // One live draft can span a transport reconnect. New admissions still verify the source and references.
 async function draftText(scope,turn,decision,material){
  if(!simulation)return decision.text;
  const signature=hash([turn.id,decision.reason,decision.refs,material]);
  if(retained?.scope!==scope||retained.signature!==signature){
   const messages=groupDraftMessages(decision.reason,material.question,material.originals);
   retained={scope,signature,result:simulation.write(turn.id,messages,scope.controller.signal)};
  }
  return retained.result;
 }
 const state=()=>({connected:ready,error,bot:config?.bot??null,autoGroup:config?.autoGroup===true});
 function wake(){
  if(!ready||!config?.autoGroup||closing)return;
  if(worker){wakeRequested=true;return;}
  wakeRequested=false;
  const stamp=epoch,scope=config;
  worker=(async()=>{
   while(ready&&epoch===stamp){
    const turn=recorder.pending(scope);if(!turn)break;
    try{
     if(!currentGroupTurn(turn.created)){recorder.finish(turn.id,'silent');continue;}
     const started=performance.now(),quotes=new Map();
     const source=await inspect(turn.id);verify(stamp);
     const decision=await recorder.reply(turn,source.text,scope,async id=>{
      const ref=await inspect(id);verify(stamp);
      if(ref.r.room!==turn.room||ref.r.bot!==turn.bot)throw Error('qq_scope');
      quotes.set(id,ref.text);return ref.text;
     }).catch(()=>{
      verify(stamp);
      return {reason:'clarify',refs:[],text:'我没核到群里的原话。你指的是哪次安排？'};
     });
     verify(stamp);
     if(!decision){recorder.finish(turn.id,'silent');continue;}
     // Give overlapping speech a brief turn even when the local writer is faster than a person.
     if(turn.kind==='question')await wait(Math.max(0,400-(performance.now()-started)));
     if(!currentGroupTurn(turn.created)){recorder.finish(turn.id,'silent');continue;}
     const draft={created:turn.created,question:source.text,originals:decision.refs.map(id=>quotes.get(id)).filter(Boolean)};
     const text=await draftText(scope,turn,decision,draft);
     verify(stamp);
     if(simulation){
      // A source can be edited while the provider is streaming.
      await inspect(turn.id);
      for(const id of decision.refs)await inspect(id);
     }
     const receipt=await send(source,text,false,stamp,draft);
     if(receipt.status==='yielded'||receipt.status==='silent'){recorder.finish(turn.id,receipt.status);continue;}
     recorder.finish(turn.id,receipt.status==='acknowledged'?(receipt.reused?'already_handled':decision.reason):'unknown',receipt.reused?[]:decision.refs);
    }catch(e){
     if(epoch!==stamp||!ready)break;
     recorder.finish(turn.id,'unavailable');
    }finally{if(epoch===stamp)retained=null;}
   }
  })().catch(()=>{error='qq_recorder_failed';}).finally(()=>{
   worker=null;
   if(wakeRequested||epoch!==stamp)wake();
  });
 }
 function verify(stamp){if(!ready||stamp!==epoch)throw Error('qq_disconnected');}
 function speaker(event){const who=onebotIdentity(event,config.bot,new Set([config.owner]));
  return who&&config.rooms.includes(who.room)&&config.members.includes(event.user_id)?who:null;}
 function capture(event){
  if(!ready||!Array.isArray(event.message)||!Number.isSafeInteger(event.message_id))return;
  const who=speaker(event);if(!who||!event.message.length||event.message.length>32)return;
  if(diaryChoices&&(connect!==vendor||connection.diaryRecallSupported)){
   const stamp=epoch,link=connection;
   diaryChoices.capture(event,who,{verify:()=>verify(stamp),call:(op,args)=>{verify(stamp);return link.call(op,args);}});
  }
  const id=hash([config.bot,who.room,event.message_id]);
  const fresh=db.transaction(()=>{
   const group=who.relation==='group-member',enabled=config.autoGroup&&group;
   const parts=enabled?answerParts(event.message):null;
   const offer=()=>recorder.offerAnswer(config.bot,who.room,event.user_id,event.message_id,id,parts.signature,parts.replyTo,parts.mention,config.members,event.time);
   // A quoted reply may suppress its own question. It is never admitted as a manual read or a new question.
   if(!permittedSegments(event,config.bot)){
    if(parts?.replyTo!=null)offer();
    else if(parts?.mention!=null && config.members.includes(parts.mention)){
     // Only the deduplication key survives, even when no question was open on first receipt.
     const seen=db.prepare('INSERT OR IGNORE INTO qq_group_addressed_seen VALUES(?)').run(id);
     if(seen.changes)offer();
    }
    return 0;
   }
   const result=db.prepare('INSERT OR IGNORE INTO qq_received VALUES(?,?,?,?,?,?)').run(id,config.bot,who.room,event.user_id,event.message_id,hash(segments(event.message)));
   if(result.changes&&who.relation==='group-member'&&event.message.every(s=>s.type==='text'||s.type==='at')){
    const text=event.message.filter(s=>s.type==='text').map(s=>s.data.text).join('');
    if(parts)offer();
    recorder.record(Number(result.lastInsertRowid),id,config.bot,who.room,event.user_id,text,config.autoGroup,event.time);
    if(enabled&&currentGroupTurn(originalGroupTime(event.time))&&/[？?]|[吗么呢][。！!\s]*$|去不去/u.test(text))recorder.noteFloor(config.bot,who.room,event.message_id);
   }
   return result.changes;
  })();
  if(fresh)wake();
 }
 async function stop(){epoch++;diaryChoices?.reset();config?.controller.abort();retained=null;ready=false;const old=connection;connection=null;config=null;await old?.stop();await diaryChoices?.drain();return state();}
 async function start(b){
  if(connecting||connection||closing||b.confirm!==true||!numeric(b.bot)||!numeric(b.owner)||!Array.isArray(b.rooms)||!Array.isArray(b.members)||!b.rooms.length||b.rooms.length>128||!b.rooms.every(x=>/^(group|private):[1-9]\d{0,15}$/.test(x))||!b.members.length||!b.members.every(numeric))throw Error('qq_configuration');
  const port=Number(b.port),token=process.env.FISH_RINGS_ONEBOT_TOKEN;
  if(!Number.isInteger(port)||port<1||port>65535||!token)throw Error('qq_configuration');
  if(simulation&&(port!==simulation.port||b.bot!==simulation.bot||b.rooms.some(room=>!simulation.rooms.includes(room))||
     b.members.some(member=>!simulation.members.includes(member))))throw Error('qq_simulation_scope');
  connecting=true;const opening=++epoch;
  try{
   const c=await connect({mode:'forward',host:'127.0.0.1',port,url:'ws://127.0.0.1:'+port,accessToken:token,callTimeoutMs:8000,reconnectMaxAttempts:3,log:()=>{}},!!diaryChoices);
   if(opening!==epoch){await c.stop();throw Error('qq_disconnected');}
   config={controller:new AbortController(),bot:b.bot,owner:b.owner,rooms:[...b.rooms],members:[...b.members],autoGroup:b.autoGroup===true};connection=c;
   c.onStatus=online=>{if(c!==connection)return;const stamp=++epoch;ready=false;error=null;diaryChoices?.reset();
    if(online)void c.call('get_login_info',{}).then(x=>{if(c===connection&&stamp===epoch){ready=x.user_id===b.bot;error=ready?null:'qq_account_mismatch';if(ready)wake();}}).catch(()=>{if(stamp===epoch)error='qq_identity_unverified';});};
   c.onMessage=event=>{if(connection===c)capture(event);};
   if(diaryChoices)c.onNotice=event=>{if(ready&&connection===c)diaryChoices.recall(event,config);};
   await c.start();return state();
  }catch(e){await stop();throw e;}finally{connecting=false;}
 }
 const row=id=>db.prepare('SELECT * FROM qq_received WHERE id=?').get(id);
 async function inspect(id){
  const stamp=epoch;verify(stamp);const r=row(id);
  if(!r||r.bot!==config.bot||!config.rooms.includes(r.room)||!config.members.includes(r.speaker))throw Error('qq_scope');
  const x=await connection.call('get_msg',{message_id:r.mid});verify(stamp);
  if(!x||x.message_id!==r.mid||(x.self_id!=null&&x.self_id!==config.bot))throw Error('qq_source_changed');
  const who=speaker({...x,user_id:x.sender?.user_id??x.user_id,post_type:'message',self_id:config.bot});
  if(!who||who.room!==r.room||(x.sender?.user_id??x.user_id)!==r.speaker||(x.sender?.user_id!=null&&x.user_id!=null&&x.sender.user_id!==x.user_id)||!permittedSegments(x,config.bot)||hash(segments(x.message))!==r.signature)throw Error('qq_source_changed');
  const text=x.message.filter(s=>s.type==='text').map(s=>s.data.text).join('').slice(0,8000);
  return {r,who,text,voice:x.message.find(s=>s.type==='record')?.data?.file};
 }
 async function action(b){
  if(b.op==='start')return start(b);if(b.op==='stop')return stop();
  if(b.op==='state')return {...state(),items:!ready?[]:db.prepare('SELECT id,room,speaker,mid,(SELECT status FROM qq_group_turn g WHERE g.id=qq_received.id) AS autoStatus FROM qq_received WHERE bot=? AND room IN (SELECT value FROM json_each(?)) AND speaker IN (SELECT value FROM json_each(?)) ORDER BY rowid DESC LIMIT 40').all(config.bot,JSON.stringify(config.rooms),JSON.stringify(config.members))};
  const stamp=epoch,source=await inspect(b.id);verify(stamp);
  if(b.op==='inspect')return {room:source.r.room,participant:source.who.participantId,text:source.text,hasVoice:!!source.voice};
  if(b.op==='voice'){
   if(!source.voice)throw Error('qq_voice_unavailable');const record=await connection.call('get_record',{file:source.voice,out_format:'wav'});verify(stamp);
   const result=await transcribe(await audioFile(record.file,process.env.FISH_RINGS_ONEBOT_VOICE_DIR));verify(stamp);return result;
  }
  const forward=b.op==='share-owner';
  if((!forward&&b.op!=='reply')||b.confirm!==true)throw Error('qq_confirmation');
  if(forward&&(source.who.relation!=='group-member'||!config.rooms.includes('private:'+config.owner)||!config.members.includes(config.owner)))throw Error('qq_scope');
  return send(source,forward?source.text:b.text,forward,stamp);
 }
 async function send(source,text,forward,stamp,draft=null){
  verify(stamp);
  if(typeof text!=='string'||!text.trim()||text.length>4000)throw Error('qq_empty');
  const [kind,number]=(forward?'private:'+config.owner:source.r.room).split(':');
  const out=hash([source.r.id,kind,number,forward?'forward':'reply']);
  const old=outbox.prepare('SELECT status,mid FROM qq_sent WHERE id=?').get(out);if(old)return draft?{...old,reused:true}:old;
  if(kind==='group'){const member=await connection.call('get_group_member_info',{group_id:Number(number),user_id:source.r.speaker,no_cache:true});verify(stamp);if(member.user_id!==source.r.speaker)throw Error('qq_scope');}
  verify(stamp);
  if(draft){
   let cursor=0,hint;
   while((hint=recorder.nextAnswer(source.r.id,cursor,config.members))){
    cursor=hint.seq;
    const x=await connection.call('get_msg',{message_id:hint.mid}).catch(()=>null);verify(stamp);
    if(!x||x.message_id!==hint.mid||x.group_id!==Number(number)||x.message_type!=='group'||
       (x.self_id!=null&&x.self_id!==source.r.bot)||(x.sender?.user_id??x.user_id)!==hint.speaker||
       (x.user_id!=null&&x.user_id!==hint.speaker))continue;
    const a=answerParts(x.message);
    if(a?.signature===hint.signature&&answersPlanQuestion(draft.question,draft.originals,a.text,!!hint.linked))return {status:'yielded'};
   }
  }
  if(draft&&!currentGroupTurn(draft.created))return {status:'silent'};
  // No await between the last check, reserving the receipt and calling the bridge.
  const claimed=outbox.prepare("INSERT OR IGNORE INTO qq_sent VALUES(?,'unknown',NULL)").run(out);
  if(!claimed.changes){const prior=outbox.prepare('SELECT status,mid FROM qq_sent WHERE id=?').get(out);return draft?{...prior,reused:true}:prior;}
  try{const response=await connection.call(kind==='group'?'send_group_msg':'send_private_msg',{[kind==='group'?'group_id':'user_id']:Number(number),message:[{type:'text',data:{text}}]});
   if(Number.isSafeInteger(response.message_id)){outbox.prepare("UPDATE qq_sent SET status='acknowledged',mid=? WHERE id=?").run(response.message_id,out);return {status:'acknowledged',mid:response.message_id};}
  }catch{}return {status:'unknown',mid:null};
 }
 return {action,async close(){closing=true;await stop();await worker;}};
}
