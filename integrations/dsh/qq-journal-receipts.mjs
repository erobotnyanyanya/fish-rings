import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

const prefix='mcp__snowluma__';
const readTools=new Set(['qq_get_unread_messages','qq_get_recent_messages','qq_wait_for_messages']);
const sendTools=new Set(['qq_send_message','qq_send_burst','qq_reply']);
function json(value){
 if(typeof value!=='string'||value.length>256000)return null;
 try{return JSON.parse(value);}catch{return null;}
}
export function outgoingTexts(args){
 let lines=args.messages??args.text??args.message;
 if(typeof lines==='string'&&/^\s*[\["]/.test(lines)){
  const decoded=json(lines);
  if(typeof decoded==='string'||Array.isArray(decoded))lines=decoded;
 }
 return (Array.isArray(lines)?lines:[lines]).filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim());
}
function inboundId(row,owner){
 return row?.isSelf!==true&&row?.isOwner===true&&String(row.userId)===owner&&
  typeof row.messageId==='string'&&/^-?\d{1,20}$/.test(row.messageId)?row.messageId:null;
}
function remember(turn,rows,owner){
 if(!Array.isArray(rows))return;
 for(const row of rows){
  const id=inboundId(row,owner);
  if(id){turn.ids.add(id);if(turn.ids.size>100)turn.ids.delete(turn.ids.values().next().value);}
 }
}
export function belongsToQqTurn(turn,event){
 // DSH emits user/message on the session without a turn number, between
 // turn/start and the following tool calls. Tool receipts always carry a turn.
 return event.data?.turn===turn.turn||
  (event.type==='user/message'&&event.data?.turn===undefined);
}
export function observeQqJournal(turn,event,owner){
 const data=event.data,room='private:'+owner;
 if(!belongsToQqTurn(turn,event))return null;
 if(event.type==='user/message'){
  if(!['user','plugin:dsh-onebot','plugin:dsh-qq-link'].includes(data.source?.kind))return null;
  for(const block of data.content??[]){
   if(block.type!=='text'||typeof block.text!=='string'||!['【唤醒】','【回复检查】','【主动机会】'].some(tag=>block.text.includes(tag+room+'\n')))continue;
   const packet=block.text.split('\n【本次消息快照】\n')[1]?.split('\n',1)[0];
   remember(turn,json(packet)?.messages,owner);
  }
 }else if(event.type==='tool/call'){
  if(!data.name?.startsWith(prefix)||typeof data.callId!=='string')return null;
  const name=data.name.slice(prefix.length);
  if(!readTools.has(name)&&!sendTools.has(name))return null;
  const args=json(data.arguments);
  if(args?.key!==room)return null;
  if(turn.calls.size>=40)turn.calls.delete(turn.calls.keys().next().value);
  // Keep only the outgoing text. Bridge credentials never enter the recorded dialogue.
  const items=outgoingTexts(args);
  turn.calls.set(data.callId,{name,items,ids:[...turn.ids]});
 }else if(event.type==='tool/result'){
  const message=data.message,call=turn.calls.get(message?.toolCallId);
  if(!call)return null;
  turn.calls.delete(message.toolCallId);
  if(data.error||message.isError===true||message.source?.callId!==message.toolCallId)return null;
  const body=message.content?.length===1&&message.content[0].type==='text'&&json(message.content[0].text);
  if(body?.ok!==true||body.key!==room)return null;
  if(readTools.has(call.name)){remember(turn,body.newMessages??body.messages,owner);return null;}
  if(!call.ids.length||!call.items.length||call.items.length>11||call.items.some(text=>text.length>=200)||
   body.sent!==call.items.length||body.failed!==0)return null;
  return {callId:message.toolCallId,ids:call.ids,items:call.items};
 }
 return null;
}

// Resolve candidate IDs through the bridge's private-room read API. Wake prompts
// can supply IDs, but none of their text is ever treated as a QQ quotation.
export async function bridgeConsoleToken(bridgeHome,config){
 let token=String(config.consoleToken??'').trim();
 if(!/^[A-Za-z0-9_-]{16,128}$/.test(token))token=(await readFile(join(bridgeHome,'state','console-token'),'utf8')).trim();
 if(!/^[A-Za-z0-9_-]{16,128}$/.test(token))throw Error('qq_journal_auth');
 return token;
}
export async function ownerRecent(bridgeHome,owner){
 const config=JSON.parse(await readFile(join(bridgeHome,'config.json'),'utf8'));
 if(String(config.ownerQQ)!==owner)throw Error('qq_journal_owner_changed');
 const port=config.consolePort??3100;
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('qq_journal_endpoint');
 const token=await bridgeConsoleToken(bridgeHome,config);
 const room='private:'+owner,url=new URL('/api/socialV2/recent','http://127.0.0.1:'+port);
 url.searchParams.set('key',room);url.searchParams.set('limit','100');
 const res=await fetch(url,{headers:{'x-console-token':token},redirect:'error',signal:AbortSignal.timeout(4500)});
 if(!res.ok)throw Error('qq_journal_receipts_unavailable');
 const data=await res.json();
 if(data.ok!==true||data.key!==room||!Array.isArray(data.messages))throw Error('qq_journal_receipt_scope');
 return data.messages;
}

export function receiptDialogue(rows,owner,receipt,startedAt,enabledAt){
 const {items,ids}=receipt,first=items[0],matches=[];
 for(let i=0;i<=rows.length-items.length;i++){
  if(rows[i].isSelf!==true||rows[i].plain!==first.slice(0,200)||rows[i].time<startedAt)continue;
  if(items.every((text,k)=>rows[i+k]?.isSelf===true&&rows[i+k].plain===text.slice(0,200)))matches.push(i);
 }
 if(matches.length!==1)return null;
 const at=matches[0],inputs=[];
 for(let i=at-1;i>=0&&rows[i].isSelf===false;i--){
  const row=rows[i],id=inboundId(row,owner);
  if(!id||!ids.includes(id))continue;
  if(!Number.isSafeInteger(row.time)||row.time<enabledAt||row.time>rows[at].time)return null;
  // The bridge clips its receipt at 200 characters. Do not store a fragment as a full utterance.
  if(typeof row.plain!=='string'||!row.plain.trim()||row.plain.length>=200||row.plain!==row.tail||
   row.hasMedia||row.hasForward||row.kind==='poke')return null;
  inputs.unshift({role:'user',text:row.plain});
 }
 if(!inputs.length||inputs.length+items.length>12||!Number.isSafeInteger(rows[at].time))return null;
 return {dialogue:[...inputs,...items.map(text=>({role:'assistant',text}))],observedAt:rows[at].time};
}
