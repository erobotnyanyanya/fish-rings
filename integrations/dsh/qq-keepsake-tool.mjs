import {readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {createUserMessage} from '@deepseek-ai/dsh-llm';
import {calendarDay,dayLabel} from '../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';

const messageId=/^-?[1-9]\d{0,19}$/u;
const roomId=/^(?:group|private):[1-9]\d{0,15}$/u;
const prefix='mcp__snowluma__';
const reads=new Set(['qq_get_unread_messages','qq_wait_for_messages','qq_get_recent_messages']);
const tokenPattern=/^[A-Za-z0-9_-]{16,160}$/u;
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
function claimInQuestion(text){
 if(!/(?:怎么知道|怎么确定|从哪(?:里|儿)?知道|凭什么说)/u.test(text))return;
 const quoted=text.match(/[“「]([^”」]{3,60})[”」]/u);
 if(quoted)return quoted[1];
 return text.match(/是([^是，。？！；?]{3,60}?)的?[？?]?\s*$/u)?.[1];
}
function provenanceQuotes(claim,result){
 if(!claim||result.next)return;
 if(!result.items.length)return ['我现在能查到的原话还不足以核对「'+claim+'」这个说法的来由。'];
 if(result.items.length!==1)return;
 const {selectedSource,matchedReplies}=result.items[0];
 const replies=matchedReplies?.filter(reply=>reply.quote.includes(claim));
 if(!selectedSource||replies?.length!==1)return;
 const [reply]=replies;
 return [
  selectedSource.date+'，'+selectedSource.sender+'的 QQ 原话（消息 '+selectedSource.messageId+'）是：「'+selectedSource.quote+'」',
  reply.date+'，我说过：「'+reply.quote+'」'
 ];
}
function message(row){
 if(!row||row.isSelf!==false||!messageId.test(String(row.messageId))||!/^\d{1,16}$/.test(String(row.userId))||
    typeof row.plain!=='string'||!row.plain.trim()||row.plain!==row.tail||row.plain.length>=200||row.hasForward||row.hasMedia||
    row.kind==='poke'||!Number.isSafeInteger(row.time)||row.time<=0)throw Error('这条 QQ 原消息暂时无法完整核对。');
 return {messageId:String(row.messageId),userId:String(row.userId),sender:String(row.sender??row.userId),text:row.plain,at:row.time};
}
const instructions='主人要求纠正、保存共同纪念、以后再答或商量、跳过、暂停、继续小传统时，直接调用 fish_rings_qq_keepsake。只处理当前主人消息。需要旧的 QQ 原话时从本聊天读取真实 messageId。重访、改状态或追问时先 find，按返回的 id 读详情，核对后来的纠正。主人问你某个说法从哪来、怎么知道时，先用该说法中有辨识度的短词查 find。matchedReplies 是你当时说的话，selectedSource 是选中的 QQ 原话。按各自的 date 核对先后。引述从 quote 照摘，转述用自己的话。只有 find 成功返回 queried 时，returnedCount 才是本页匹配条数。其他状态照回执说明数量未知，在发起查询的地方答复。问出处时，先回答此刻能否凭原话核对来由；依据不够就直说暂时核对不了。群聊里你在回答主人。提到另一位发言人的话时用那位群友的署名，称呼亲属时也带上发言人。只有说的是同一件事才能作证。无论是否查到，都调用当前 QQ 的发送工具把答复送给主人。自己的联想照原意说。相似条目有多个就问是哪一个。保存后按返回结果回答，署名为小鲸鱼的留言和回答按原句转达，未取得回应要如实说明。';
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
  turn.request={room,token,id:String(latest.messageId)};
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
    const room=header.match(/(?:^|\n)【(?:唤醒|回复检查|主动机会)】((?:group|private):\d+)\r?\n/u)?.[1];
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
 const tool=defineTool({
  name:'fish_rings_qq_keepsake',description:instructions+' correct 留下纠正；moment 共同纪念；question 留问题，revisit 隔日作答后揭开旧答案；tradition 商量，join/skip/pause/resume 记一次参与、跳过、暂停或恢复。结果带 replyMessages 时，将这些话按顺序原样发到当前 QQ 聊天。留空是已经作出的选择。find 可按关键词查询，传 id 回读详情。群聊只用本群来源。',
  parameters:{action:{type:'string',required:true,enum:['find','correct','moment','question','revisit','tradition','join','skip','pause','resume']},
   id:{type:'string',description:'主人顺着刚才的共同纪念留问题时，填那条纪念的 id（可先 find）；隔日重访填问题的 id，暂停或继续填小传统的 id。单独留新问题可以省略。'},
   title:{type:'string',description:'简短主题。'},prompt:{type:'string',description:'从主人 QQ 原消息直接摘出完整问题，保留原字。'},activity:{type:'string',description:'想一起做的活动。'},
   sourceIds:{type:'string',description:'逗号分隔的本聊天原消息 messageId，第一条是选中原话，后面可列纠正依据。省略时用主人当时这条 QQ 消息。'},
   quote:{type:'string',description:'从第一条原消息选中的连续原话。'},query:{type:'string',description:'用短词查本聊天的标题、QQ 原句或小鲸鱼已经分享的留言与回答；查不到可缩短关键词。'},before:{type:'string',description:'find 上一页的 next。'}},
  output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
  async execute(args,{agent,signal}){
   const id=agent?.id,turn=turns.get(id),request=turn?.request,app=turn?.app;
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
    const res=await fetch(url,{headers:{'x-agent-token':request.token},redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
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
    const claim=args.action==='find'&&!args.id&&!args.before?claimInQuestion(context.message.text):undefined;
    // The model may have picked a bystander's keyword instead of the owner's claim.
    if(args.action==='find'&&args.query&&!args.id&&!args.before&&!result.items.length){
     if(claim&&claim!==args.query){
      const related=await app.qqKeepsakes.act(context,{action:'find',query:claim},guard);
      if(related.items.length)result={...related,matchedQuery:claim,message:'最初的关键词没找到记录，这一页匹配的是主人追问中的原词。翻页时用 matchedQuery 作关键词。'};
     }
    }
    await guard();
    if(args.action==='find'){
     const returnedCount=result.items.length;
     const groupQuestion=request.room.startsWith('group:')&&claim;
     const provenanceReply=provenanceQuotes(claim,result);
     const attribution=groupQuestion?{
      questionBy:{role:'主人',sender:context.message.sender,quote:context.message.text},
      reading:'回答提问人时，对照 selectedSource 和 matchedReplies 说明哪句有依据、哪句是联想。涉及群友时，写群友的署名并直接引用其原话，保留引文里的人称。'
     }:{};
     return JSON.stringify({ok:true,status:'queried',returnedCount,...result,...attribution,...(provenanceReply?{replyMessages:provenanceReply}:{}),...(!returnedCount?{message:'这次在当前聊天可读的记录中找到 0 条匹配。单凭这次结果不足以核对出处，也无法判断更早是否保存过。'}:{})});
    }
    const replies=result.saved&&replyMessages(args.action,result.entry);
    return JSON.stringify(replies?{replyMessages:replies,...result}:result);
   }catch(error){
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
  return {...decision,messages:[...decision.messages,createUserMessage({source:{kind:'plugin:qq-keepsake-guide'},content:[{type:'text',text:instructions}]})]};
 });
 return ()=>{closed=true;turns.clear();offHint();offTool();offEvent();};
}
