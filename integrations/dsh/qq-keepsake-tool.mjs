import {readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {createUserMessage} from '@deepseek-ai/dsh-llm';
import {bridgeConsoleToken} from './qq-journal-receipts.mjs';
import {calendarDay,dayLabel} from '../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';

const messageId=/^-?[1-9]\d{0,19}$/u;
const roomId=/^(?:group|private):[1-9]\d{0,15}$/u;
const prefix='mcp__snowluma__';
const reads=new Set(['qq_get_unread_messages','qq_wait_for_messages','qq_get_recent_messages']);
const tokenPattern=/^[A-Za-z0-9_-]{16,160}$/u;
const sealFailed='这次没能确认问题和今天的原答已封存。';
const sealSaved='问题和今天的原答已封存。下次重访时，我会先独立作答。';
const sealGuide='主人私聊要求留题时，先调用 question。当天的答案仅在封存时单独生成。成功或失败都只用 qq_send_message 发送返回的那一句回执，别现场作答、猜答或另存随手记。';
function singleText(messages){
 if(typeof messages==='string'&&/^\s*[\["]/u.test(messages))messages=parse(messages);
 return Array.isArray(messages)&&messages.length===1?messages[0]:messages;
}
function parse(text){try{return JSON.parse(text);}catch{return null;}}
function replyMessages(action,entry){
 const first=entry.events[0];
 if(action==='question')return ['我把「'+first.prompt+'」留好了。下次重访，我先答一次，再一起看这次留下的答案。'];
 if(action==='moment'){
  const saved='你的这句「'+first.selected.quote+'」已经存进共同纪念了。';
  if(first.replyStatus==='unavailable')return [saved+'当时没能取得我的留言。'];
  return [saved,first.reply?.quote?'我也留了一句：「'+first.reply.quote+'」':'这次我留空。'];
 }
 if(action==='revisit'){
  const current=entry.events.find(e=>e.action==='revisit');
  if(current)return ['这次（'+dayLabel(calendarDay(current.at))+'）我答的是：「'+current.reply.quote+'」','上次（'+dayLabel(calendarDay(first.at))+'）我留的是：「'+first.reply.quote+'」'];
 }
}
function incoming(rows){return Array.isArray(rows)?rows.filter(r=>r&&r.isSelf!==true&&messageId.test(String(r.messageId??''))).at(-1):null;}
function provenanceTerms(text){
 if(!/(?:怎么知道|怎么确定|从哪(?:里|儿)?知道|凭什么说|(?:为什么会?|为啥会?|怎么会)(?:觉得|以为|认为))/u.test(text))return [];
 const quote=text.match(/[“「]([^”」]{3,60})[”」]/u)?.[1];
 const claim=text.match(/是([^是，。？！；?]{3,60}?)的?[？?]?\s*$/u)?.[1];
 // A paraphrase may still name the original object (那盏灯、这本手册).
 const subject=text.match(/[那这][张本盏块条幅枚件把支个台]([\p{Script=Han}]{1,12}?)是/u)?.[1];
 return [...new Set([quote??claim,subject].filter(Boolean))];
}
function message(row){
 if(!row||row.isSelf!==false||!messageId.test(String(row.messageId))||!/^\d{1,16}$/.test(String(row.userId))||
    typeof row.plain!=='string'||!row.plain.trim()||row.plain!==row.tail||row.plain.length>=200||row.hasForward||row.hasMedia||
    row.kind==='poke'||!Number.isSafeInteger(row.time)||row.time<=0)throw Error('这条 QQ 原消息暂时无法完整核对。');
 return {messageId:String(row.messageId),userId:String(row.userId),sender:String(row.sender??row.userId),text:row.plain,at:row.time};
}
function peerQuote(visible,rows,ownerQQ){
 if(!visible||String(visible.userId)===ownerQQ)return;
 const matches=rows.filter(r=>String(r.messageId)===String(visible.messageId));
 const row=matches[0];
 if(matches.length!==1||row.isOwner!==false||String(row.userId)!==String(visible.userId)||row.plain!==visible.plain)return;
 try{
  const m=message(row);
  return {role:'群友',sender:m.sender,messageId:m.messageId,date:dayLabel(calendarDay(m.at)),quote:m.text};
 }catch{return;}
}
const instructions='主人要求纠正、保存共同纪念、以后再答或商量、跳过、暂停、继续小传统时，直接调用 fish_rings_qq_keepsake。只处理当前主人消息。需要旧的 QQ 原话时从本聊天读取真实 messageId。重访、改状态或追问时先 find，按返回的 id 读详情，核对后来的纠正。主人追问旧说法的出处或问你当时为什么这么想时，先用 find 查当时的原话。可用说法里的短词或所指事物的名称。matchedReplies 是命中关键词的原答，relatedReplies 是同一问题另一天已公开的原答，selectedSource 是选中的 QQ 原话。核对刚才的转述或被追问依据时，把刚发到 QQ 的那句话和带日期的原句对照。核对两句话说的是谁或什么、各有多肯定；有出入就指出具体用词。追问某句话是否早就说过时，在答复里交代原发言人当时说了什么、你在哪天用了这个说法，以及你刚才怎样解释。按原话区分说过的判断和给过的理由。解释当时的理由时，按日期核对当时已经知道什么；原话没有交代的动机要区分回想和猜测。引述从 quote 照摘，转述用自己的话。核对开头或句序时，从带日期的完整原答数句；引用所问的整句，定位另一处用词时也保留它前面的句首原字。只有 find 成功返回 queried 时，returnedCount 才是本页匹配条数。其他状态照回执说明数量未知，在发起查询的地方答复。查出处后自己组织回答，按可读原话判断能核对到什么。群聊里你在回答主人。提到另一位发言人的话时用那位群友的署名，称呼亲属时也带上发言人。只有说的是同一件事才能作证。无论是否查到，都调用当前 QQ 的发送工具把答复送给主人。相似条目有多个就问是哪一个。保存后按返回结果回答，署名为小鲸鱼的留言和回答按原句转达，未取得回应要如实说明。';
export function attachQqKeepsakes(ctx,config,getApp){
 if(!config)return ()=>{};
 const {ownerQQ,bridgeHome}=config;
 if(typeof bridgeHome!=='string'||!isAbsolute(bridgeHome)||typeof ownerQQ!=='string'||!/^\d{5,15}$/.test(ownerQQ))throw Error('qq_keepsake_config');
 const turns=new Map();
 let closed=false;
 async function roomFor(id){
  if(!id||closed)return null;
  try{
   const {sessions}=JSON.parse(await readFile(join(bridgeHome,'state','sessions.json'),'utf8'));
   const rooms=Object.entries(sessions).filter(([,session])=>session===id).map(([room])=>room);
   return rooms.length===1&&roomId.test(rooms[0])&&(rooms[0].startsWith('group:')||rooms[0]==='private:'+ownerQQ)?rooms[0]:null;
  }catch{return null;}
 }
 function update(turn,room,token,rows){
  const latest=incoming(rows);
  if(!latest)return;
  const id=String(latest.messageId);
  if(turn.seal?.id!==id||turn.seal.room!==room){
   turn.seal=null;
   if(room==='private:'+ownerQQ&&/(?:给以后留个问题|留(?:个|一道|一个|下这个|下一个)问题|封存.{0,10}(?:原答|答案)|(?:原答|答案).{0,6}封存)/u.test(latest.plain??'')){
    turn.seal={room,id,reply:null};
   }
  }
  const preceding=room.startsWith('group:')?rows[rows.lastIndexOf(latest)-1]:undefined;
  turn.request={room,token,id:String(latest.messageId),peer:preceding?.isOwner===false?preceding:undefined};
 }
 const offEvent=ctx.on('session/event',(session,event)=>{
  const id=session?.id,data=event.data;
  if(!id||closed)return;
  if(event.type==='turn/start'){turns.set(id,{turn:data.turn,calls:new Map(),app:getApp()});return;}
  const turn=turns.get(id);
  if(!turn||data.turn!==turn.turn&&!(event.type==='user/message'&&data.turn===undefined))return;
  if(event.type==='turn/end'){turns.delete(id);return;}
  if(event.type==='user/message'){
   if(!['user','plugin:dsh-onebot','plugin:dsh-qq-link'].includes(data.source?.kind))return;
   turn.request=null;
   for(const part of data.content??[]){
    if(part.type!=='text')continue;
    const [header,packet]=part.text.split('\n【本次消息快照】\n');
    const room=header.match(/(?:^|\n)【(?:唤醒|回复检查|主动机会)】((?:group|private):\d+)(?:\r?\n|$)/u)?.[1];
    const token=header.match(/【会话令牌】([A-Za-z0-9_-]+)(?:（|\s|$)/u)?.[1];
    if(room&&tokenPattern.test(token??'')&&packet)update(turn,room,token,parse(packet.split('\n',1)[0])?.messages);
   }
  }else if(event.type==='tool/call'&&data.name?.startsWith(prefix)){
   const name=data.name.slice(prefix.length),args=parse(data.arguments);
   if(!args||!roomId.test(args.key??''))return;
   if(['qq_mark_read','qq_set_wake_config'].includes(name))turn.request=null;
   if(reads.has(name)&&tokenPattern.test(args.token??'')){
    if(turn.calls.size>=12)turn.calls.delete(turn.calls.keys().next().value);
    turn.calls.set(data.callId,{room:args.key,token:args.token,name});
   }
  }else if(event.type==='tool/result'){
   const m=data.message,call=turn.calls.get(m?.toolCallId);if(!call)return;
   turn.calls.delete(m.toolCallId);
   if(data.error||m.isError||m.source?.callId!==m.toolCallId)return;
   const body=m.content?.length===1&&parse(m.content[0].text);
   if(body?.ok===true&&body.key===call.room)update(turn,call.room,call.token,body.newMessages??body.messages);
  }
 });
 // A private sealed question has one deliverable on QQ: the storage receipt.
 // Apply the limit at the native outbound boundary, even if the model improvises.
 const offSeal=ctx.on('tools/pre-execute',async(exec,next)=>{
  const seal=turns.get(exec.agent?.id)?.seal;
  if(!seal||!exec.name.startsWith(prefix))return next();
  const name=exec.name.slice(prefix.length);
  if(reads.has(name)||name==='qq_mark_read'||name==='qq_set_wake_config')return next();
  if(seal.notify===false)return {kind:'deny',reason:'本轮没有可核对的主人来信。封存未确认，请在当前入口报告。'};
  if(name==='qq_send_message'&&seal.reply&&exec.arguments?.key===seal.room&&
     singleText(exec.arguments.messages)===seal.reply&&exec.arguments.atUserId==null&&exec.arguments.replyToMessageId==null)return next();
  return {kind:'deny',reason:seal.reply?'仅向当前主人私聊发送以下一句回执：'+seal.reply:'先用 fish_rings_qq_keepsake 的 question 留题，等封存回执再发言。'};
 });
 const tool=defineTool({
  name:'fish_rings_qq_keepsake',description:instructions+' correct 留下纠正；moment 共同纪念；question 留问题，revisit 隔日作答后揭开旧答案；tradition 商量，join/skip/pause/resume 记一次参与、跳过、暂停或恢复。保存或重访的结果带 replyMessages 时，将这些话按顺序原样发到当前 QQ 聊天。留空是已经作出的选择。find 可按关键词查询，传 id 回读详情。有 matchedQuery 时用它翻页。群聊只用本群来源。',
  parameters:{action:{type:'string',required:true,enum:['find','correct','moment','question','revisit','tradition','join','skip','pause','resume']},
   id:{type:'string',description:'主人顺着刚才的共同纪念留问题时，填那条纪念的 id（可先 find）；隔日重访填问题的 id，暂停或继续填小传统的 id。单独留新问题可以省略。'},
   title:{type:'string',description:'简短主题。'},prompt:{type:'string',description:'从主人 QQ 原消息直接摘出完整问题，保留原字。'},activity:{type:'string',description:'想一起做的活动。'},
   sourceIds:{type:'string',description:'逗号分隔的本聊天原消息 messageId，第一条是选中原话，后面可列纠正依据。省略时用主人当时这条 QQ 消息。'},
   quote:{type:'string',description:'从第一条原消息选中的连续原话。'},query:{type:'string',description:'用短词查本聊天的标题、QQ 原句或小鲸鱼已经分享的留言与回答；查不到可缩短关键词。'},before:{type:'string',description:'find 上一页的 next。'}},
  output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
  async execute(args,{agent,signal}){
   const id=agent?.id,turn=turns.get(id),request=turn?.request,app=turn?.app;
   const ownerRoom='private:'+ownerQQ;
   const privateQuestion=args.action==='question'&&turn&&(request?.room??await roomFor(id))===ownerRoom;
   const seal=privateQuestion?{room:ownerRoom,id:request?.id??turn.seal?.id,notify:!!request||!!turn.seal?.id,reply:null}:null;
   if(seal)turn.seal=seal;
   const guard=async()=>{
    signal.throwIfAborted();
    if(!request||!app||app!==getApp()||turns.get(id)!==turn||turn.request!==request||await roomFor(id)!==request.room)throw Error('此处没有可以核对的 QQ 主人消息。');
   };
   let verified=false;
   try{
    await guard();
    const cfg=parse(await readFile(join(bridgeHome,'config.json'),'utf8')),port=cfg?.consolePort??3100;
    if(String(cfg?.ownerQQ)!==ownerQQ||!Number.isInteger(port)||port<1||port>65535)throw Error('qq_keepsake_config');
    const url=new URL('/api/socialV2/recent','http://127.0.0.1:'+port);
    url.searchParams.set('key',request.room);url.searchParams.set('limit','100');
    const consoleToken=await bridgeConsoleToken(bridgeHome,cfg);
    const res=await fetch(url,{headers:{'x-console-token':consoleToken,'x-agent-call':'1','x-agent-token':request.token},redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
    if(!res.ok)throw Error('当前 QQ 聊天的消息暂时无法核对。');
    const packet=await res.json(),rows=packet.messages;
    if(packet.ok!==true||packet.key!==request.room||!Array.isArray(rows)||String(incoming(rows)?.messageId)!==request.id)throw Error('QQ 已有新消息，请按当前发言重新判断。');
    const resolve=id=>{
     const matches=rows.filter(r=>String(r.messageId)===id);
     if(matches.length!==1)throw Error('找不到这条 QQ 原话。');
     return matches[0];
    };
    const actual=resolve(request.id);
    if(actual.isOwner!==true||String(actual.userId)!==ownerQQ)throw Error('只能由主人在本聊天发起。');
    const ids=args.sourceIds===undefined?[]:String(args.sourceIds).split(/[,，]/u).map(s=>s.trim());
    if(ids.length>4||ids.some(id=>!messageId.test(id)))throw Error('QQ 消息编号不正确。');
    if(!ids.length&&args.quote&&!actual.plain?.includes(args.quote)){
     const matched=rows.filter(row=>row.isOwner===true&&String(row.userId)===ownerQQ&&row.plain?.includes(args.quote));
     if(matched.length!==1)throw Error('这句原话没有唯一出处，请指明是哪一条。');
     ids.push(String(matched[0].messageId));
    }
    const evidence=[...new Set(ids)].map(id=>message(resolve(id)));
    if(evidence.length&&evidence[0].userId!==ownerQQ&&['question','moment','tradition'].includes(args.action))throw Error('共同记载选用主人自己的原话。');
    const context={scope:JSON.stringify([ownerQQ,request.room]),room:request.room,message:message(actual),evidence,qqRoute:turn.route};
    verified=true;
    let result=await app.qqKeepsakes.act(context,args,guard);
    await guard();
    if(privateQuestion){
     if(!result.saved||result.entry?.kind!=='question')throw Error('qq_seal_unconfirmed');
     seal.reply=sealSaved;
     return JSON.stringify({saved:true,repeated:result.repeated===true,id:result.entry.id,replyMessages:[sealSaved]});
    }
    if(args.action==='find'){
     const terms=args.query&&!args.id&&!args.before?provenanceTerms(context.message.text):[];
     for(const query of terms){
      if(result.items.length)break;
      if(query===args.query)continue;
      const related=await app.qqKeepsakes.act(context,{action:'find',query},guard);
      if(related.items.length)result={...related,matchedQuery:query};
     }
     await guard();
     const attribution={};
     if(terms.length&&request.room.startsWith('group:')){
      attribution.questionBy={role:'主人',sender:context.message.sender,quote:context.message.text};
      attribution.currentGroupQuote=peerQuote(request.peer,rows,ownerQQ);
     }
     return JSON.stringify({ok:true,status:'queried',returnedCount:result.items.length,...result,...attribution});
    }
    const replies=result.saved&&replyMessages(args.action,result.entry);
    return JSON.stringify(replies?{replyMessages:replies,...result}:result);
   }catch(error){
    if(seal&&!signal.aborted&&turns.get(id)===turn&&turn.seal===seal){
     seal.reply=sealFailed;
     return JSON.stringify({saved:false,status:'unconfirmed',replyMessages:[sealFailed]});
    }
    if(args.action!=='find'||signal.aborted)throw error;
    const status=verified?'unavailable':'not_queried';
    const message=verified?'未取得可核对的查询结果，本次匹配数量未知。':request?'本轮 QQ 来源未能通过核对，未执行查询，匹配数量未知。':'本轮没有可核对的主人 QQ 来信，未执行查询，匹配数量未知。';
    throw Error(JSON.stringify({ok:false,status,returnedCount:null,message}));
   }
  }
 });
 const offTool=ctx.tools.register(tool,{when:async({agent})=>!!await roomFor(agent?.id)});
 const offHint=ctx.on('agent/pre-step',async({agent,step,modelSelection},next)=>{
  const decision=await next();
  const turn=turns.get(agent?.id);
  if(turn&&modelSelection?.provider&&modelSelection.model)turn.route={provider:modelSelection.provider,model:modelSelection.model};
  if(step>1||decision?.kind!=='enter'||!await roomFor(agent?.id)||!decision.messages.length||decision.messages.some(m=>m.source?.kind==='plugin:qq-keepsake-guide'))return decision;
  return {...decision,messages:[...decision.messages,createUserMessage({source:{kind:'plugin:qq-keepsake-guide'},content:[{type:'text',text:instructions+sealGuide}]})]};
 });
 return ()=>{closed=true;turns.clear();offHint();offTool();offSeal();offEvent();};
}
