// Opt-in laboratory, never mounted by the normal plugin patch. Both ends of
// OneBot are owned loopback sockets; there is no configurable live QQ endpoint.
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {dirname,join} from 'node:path';
import {mkdirSync,readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import Database from 'better-sqlite3';
import {onebotIdentity} from '../../dist/plugin/integrations/dsh/onebot-identity.js';
import {attachOrdinary,RECORDER,MODEL} from './ordinary.mjs';
const req=createRequire(import.meta.url),vendor=dirname(req.resolve('dsh-onebot-qq/package.json'));
const load=file=>import(pathToFileURL(join(vendor,'lib',file+'.js')).href);
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=10000){const end=Date.now()+ms;while(Date.now()<end){if(fn())return;await pause(20);}throw Error('onebot_lab_timeout');}

export async function startOneBotLab(ctx,{dataHome,channels,ownerUserIds=[],admitImage,log=()=>{}}){
 if(JSON.parse(readFileSync(join(vendor,'package.json'))).version!=='0.10.0')throw Error('onebot_version_changed');
 if(!(channels instanceof Map)||!channels.size)throw Error('onebot_channels_required');
 for(const [key,app]of channels)if(!/^(private|group):[0-9]+$/.test(key)||!app.memoryMaterial||!app.validateMemory)throw Error('onebot_channel_invalid');
 mkdirSync(dataHome,{recursive:true});
 const [{ChatBridge},{OneBotConnection},{MediaStore},{Transcriber},ws]=await Promise.all([load('bridge'),load('connection'),load('media'),load('stt'),import(pathToFileURL(createRequire(join(vendor,'package.json')).resolve('ws')).href)]);
 const db=new Database(join(dataHome,'onebot-ledger.sqlite'));db.pragma('journal_mode=DELETE');db.pragma('synchronous=EXTRA');
 db.exec('CREATE TABLE IF NOT EXISTS inbox(id TEXT PRIMARY KEY,hash TEXT NOT NULL,status TEXT NOT NULL); CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY,status TEXT NOT NULL,data TEXT NOT NULL)');
 db.prepare("UPDATE inbox SET status='needs_review' WHERE status='processing'").run();
 db.prepare("UPDATE outbox SET status='unknown' WHERE status='sending'").run();
 const owners=new Set(ownerUserIds),speakers=new Map(),images=new Map();
 const token=randomBytes(24).toString('hex');
 const server=new ws.default.WebSocketServer({host:'127.0.0.1',port:0,verifyClient:info=>info.req.headers.authorization==='Bearer '+token});await new Promise((r,j)=>{server.once('listening',r);server.once('error',j);});
 let peer,closed=false,dropReceipt=false,bridge,ordinary,off,denyProvider,tail=Promise.resolve();const actions=[],decisions=[],turns=new Map(),queries=new Map(),failures=[];
 server.on('connection',s=>{peer=s;s.on('message',raw=>{const call=JSON.parse(raw.toString());actions.push(call);if(dropReceipt&&/^send_/.test(call.action)){dropReceipt=false;s.terminate();return;}
  const data=/^send_/.test(call.action)?{message_id:actions.length}:{status:'ok',online:true};s.send(JSON.stringify({status:'ok',retcode:0,data,echo:call.echo}));});});
 const connection=new OneBotConnection({mode:'forward',host:'127.0.0.1',port:0,url:'ws://127.0.0.1:'+server.address().port,accessToken:token,reconnectMaxAttempts:3,callTimeoutMs:1000,log});
 async function close(){if(closed)return;closed=true;await tail;await bridge?.stop();await ordinary?.close();off?.();denyProvider?.();await connection.stop();for(const s of server.clients)s.terminate();await new Promise(r=>server.close(r));db.close();}
 try{
 const nativeCall=connection.call.bind(connection);
 connection.call=async(action,params)=>{
  if(!['send_msg','send_private_msg','send_group_msg','set_input_status','get_status'].includes(action))throw Error('onebot_lab_action_denied');
  if(!/^send_/.test(action))return nativeCall(action,params);
  const chat=(params.group_id!==undefined?'group:':'private:')+String(params.group_id??params.user_id),turn=turns.get(chat);
  if(!turn)throw Error('onebot_lab_unowned_send');
  const id=turn+':'+hash({action,params}),old=db.prepare('SELECT status,data FROM outbox WHERE id=?').get(id);
  if(old){if(old.status==='sent')return JSON.parse(old.data).receipt;throw Error('onebot_delivery_unknown');}
  db.prepare('INSERT INTO outbox VALUES(?,?,?)').run(id,'sending',JSON.stringify({action,params}));
  try{const receipt=await nativeCall(action,params);db.prepare('UPDATE outbox SET status=?,data=? WHERE id=?').run('sent',JSON.stringify({action,params,receipt}),id);return receipt;}
  catch(e){db.prepare('UPDATE outbox SET status=? WHERE id=?').run('unknown',id);throw Error('onebot_delivery_unknown',{cause:e});}
 };
 const appFor=workspace=>{const app=channels.get(workspace.replace(/^onebot:/,''));if(!app)throw Error('onebot_audience_denied');return app;};
 const scoped={};for(const method of ['memoryMaterial','validateMemory','companionContext','validateCompanion','registerOrdinary','rememberQuote','quoteSource','quoteAdvice','recordOrdinaryTurn','waitOrdinaryEvaluation']){
  if([...channels.values()].every(app=>typeof app[method]==='function'))scoped[method]=(workspace,...args)=>appFor(workspace)[method]('own',...args);
 }
 scoped.permittedQuote=async(workspace,speaker,query)=>{
  if(speaker?.relation!=='private-contact'||workspace!=='onebot:'+speaker.room)return null;
  const matches=[];
  for(const uid of owners){
   const room='private:'+uid,owner=channels.get(room),account=speaker.speakerId.split(':user:')[0];
   const item=await owner?.permittedQuote?.('own',account+':'+room+':user:'+uid,speaker,query);
   if(item)matches.push(item);
  }
  return matches.length===1?matches[0]:null;
 };
 ordinary=await attachOrdinary(ctx,scoped,{dataHome,channelBinding:session=>{const chat=bridge?.chatForSession(session);if(!chat)return; if(!channels.has(chat))throw Error('onebot_audience_denied');const [kind,key]=chat.split(':');return {workspace:'onebot:'+chat,audience:{kind,key},image:images.get(chat),speaker:speakers.get(chat),query:queries.get(chat)??''};}});
 const groupIds=[...channels.keys()].filter(x=>x.startsWith('group:')).map(x=>x.split(':')[1]);
 const dmIds=[...channels.keys()].filter(x=>x.startsWith('private:')).map(x=>x.split(':')[1]);
 bridge=new ChatBridge({ctx,connection,media:new MediaStore(join(dataHome,'media'),6),transcriber:new Transcriber({enabled:false,engine:'auto',command:'',args:[],model:'small',timeoutMs:1000}),
  agents:ctx.agents,sessions:ctx.sessions,sessionPersistence:ctx.get('sessionPersistence'),workspaceRegistry:undefined,agentPresets:undefined,defaultModel:()=>({provider:RECORDER,model:MODEL}),dshHome:dataHome,
  config:{botQQ:'900000',ignoreSelf:true,requireMention:false,interimMessages:false,sendErrorNotice:false,restrictedMemberPrefix:false,sensitivePatterns:[],mediaDir:dataHome,maxImageBytes:0,maxVoiceBytes:0,maxFileBytes:0,textImageThreshold:0,cardFooter:'lab',fontFiles:[],fontFamilies:[],agentPreset:'standard',workspacePath:dataHome,maxInboundFileBytes:0,dedupWindowSeconds:300,permissions:{memberTools:'none'},memoryFilesEnabled:false,memoryFiles:[],dmPromptFile:'',groupPromptFile:'',sessionAutoRecover:false,chatTailsEnabled:false,inboxQueueEnabled:false,deferredTimeoutMs:0,rateLimitPerMinute:100,actionRatePerMinute:100,actionRatePerDay:1000},
  policy:{dmPolicy:'allowlist',groupPolicy:'allowlist',allowFrom:dmIds,groupAllowFrom:groupIds,adminUsers:[],allowAllUsers:false,requireMention:false},log});
 off=ctx.on('session/event',(s,e)=>{if(e.type==='turn/start'){const chat=bridge.chatForSession(s.id);if(chat)turns.set(chat,s.id+':'+e.seq);}});
 denyProvider=ctx.on('llm/stream',async function*(opts,next){if(opts.provider!==RECORDER||opts.model!==MODEL)throw Error('onebot_lab_recorder_only');yield* next();});
 connection.onMessage=event=>{tail=tail.then(async()=>{
  const speaker=onebotIdentity(event,900000,owners),chat=speaker?.room;
  const parts=Array.isArray(event.message)?event.message:[];
  const photo=parts.find(s=>s.type==='image');
  const words=parts.filter(s=>s.type==='text'&&typeof s.data?.text==='string');
  if(!speaker||!channels.has(chat)||!Number.isSafeInteger(event.message_id)||(!words.length&&!photo)||
   parts.length!==words.length+(photo?1:0)||photo&&(!admitImage||photo.data?.url||typeof photo.data?.file!=='string'||photo.data.file.length>8_000_000||!/^base64:\/\/[A-Za-z0-9+/]+=*$/u.test(photo.data.file))){decisions.push({status:'denied'});return;}
  const id='900000:'+chat+':'+event.message_id,digest=hash(event),old=db.prepare('SELECT * FROM inbox WHERE id=?').get(id);
  if(old){decisions.push({id,status:old.hash===digest?'duplicate':'conflict'});return;}
  db.prepare('INSERT INTO inbox VALUES(?,?,?)').run(id,digest,'processing');speakers.set(chat,speaker);queries.set(chat,words.map(s=>s.data.text).join('\n'));
  try{
   images.delete(chat);
   if(photo){
    const data=Buffer.from(photo.data.file.slice(9),'base64');
    const attachment=await admitImage({data,mediaType:'image/png',name:'photo.png'});
    images.set(chat,{attachment,sha256:createHash('sha256').update(data).digest('hex'),mid:event.message_id,user:event.user_id,time:event.time,...(!words.length?{imageOnly:true}:{})});
   }
   // The pinned transport renders media as a file path. Admit the supplied
   // bytes separately and bind the native image block to this exact group turn.
   const body=words.length?words:[{type:'text',data:{text:'[图片]'}}];
   await bridge.handleInbound(photo?{...event,message:body,raw_message:body.map(s=>s.data.text).join('')}:event);const session=bridge.chats.get(chat)?.sessionId;if(!session)throw Error('onebot_session_missing');await ctx.agents.get(session)?.whenIdle();await bridge.outbound.chainTail(chat);
   const receipt=ordinary.state().recent.find(r=>r.session_id===session);if(!receipt||receipt.status!=='recorded')throw Error('onebot_turn_not_recorded');db.prepare('UPDATE inbox SET status=? WHERE id=?').run('processed',id);decisions.push({id,status:'processed',receiptId:receipt.id});}
  catch(e){db.prepare('UPDATE inbox SET status=? WHERE id=?').run('needs_review',id);failures.push({id,error:e.message});}
  finally{images.delete(chat);}
 }).catch(e=>failures.push({error:e.message}));};
 bridge.start();await connection.start();await until(()=>connection.connected&&peer?.readyState===1);
 return {ordinary,actions,decisions,failures,
  async event(event){const before=decisions.length+failures.length;await until(()=>connection.connected&&peer?.readyState===1);peer.send(JSON.stringify(event));await until(()=>decisions.length+failures.length>before,30000);await tail;},
  async reconnect(){peer.terminate();await until(()=>!connection.connected);await until(()=>connection.connected&&peer?.readyState===1,12000);},
  loseNextReceipt(){dropReceipt=true;},
  ledger(){return {inbox:db.prepare('SELECT * FROM inbox').all(),outbox:db.prepare('SELECT * FROM outbox').all()};},
  close
 };
 }catch(e){await close();throw e;}
}
