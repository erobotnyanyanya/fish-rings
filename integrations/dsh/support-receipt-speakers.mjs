import {clauses,combine,visible} from './support-exchange.mjs';

const receipt=/^我看到了[。！!]?$/u;
const literal=/[“「"]我看到了[。！!]?[”」"]/u;
const namedLine=/^(?:我指的是|我问的是|说回|回到)[“「"]我看到了[。]?[”」"]这句话[。！!]?$/u;
const asksPhrase=s=>/^(?:(?:主人|请问)[，,]?)?(?:你(?:刚才|这次)?(?:是)?(?:指|问|说)(?:的)?(?:是)?)?哪(?:一)?句(?:话)?(?:呢|呀|啊|吗)?[？?]$/u.test(s.trim());
const first=/^(?:是)?(?:咱俩|我们俩)?谁(?:先|最先|最早)说(?:的|了|过)?$/u;
const people=/^(?:咱俩|咱们俩|咱们两个|我们俩|我们两个)(?:都)?(?:有)?谁说过$/u;
export function receiptQuestion(q){
 if(namedLine.test(q))return {quoted:true,clarifies:true,slots:[]};
 const quoted=literal.test(q);
 const body=q.replace(literal,'□').replace(/(?:之前那句|说起|那句)?□(?:这句(?:话)?)?/u,'')
  .replace(/^(?:回想一下|回头想想)[，,]/u,'');
 const parts=body.split(/[？?，,。]/u).map(s=>s.trim()).filter(Boolean);
 if(!parts.length||!parts.every(s=>first.test(s)||people.test(s)))return null;
 return {quoted,slots:[...(parts.some(s=>first.test(s))?['firstSpeaker']:[]),...(parts.some(s=>people.test(s))?['speakers']:[])]};
}
function hasReferent(rows){
 // Follow only the uninterrupted exchange about this exact line.
 for(let i=rows.length-1;i>=1;i-=2){
  const answer=rows[i],question=rows[i-1];
  if(answer?.role!=='assistant'||question?.role!=='user'||/[“「"]/u.test(answer.text.replace(/[“「"]我看到了[。！!]?[”」"]/gu,'')))return false;
  const prev=receiptQuestion(question.text);
  if(!prev)return false;
  if(prev.quoted)return true;
 }
 return false;
}
export function receiptHistory(question,ask,rows){
 let pendingQuestion;
 if(ask.clarifies){
  const previous=rows.at(-2),reply=rows.at(-1);
  const pending=previous?.role==='user'&&receiptQuestion(previous.text);
  if(!pending?.slots.length||pending.quoted||reply?.role!=='assistant'||!asksPhrase(reply.text))return null;
  ask={...ask,slots:pending.slots};
  pendingQuestion=previous.text;
 }
 if(!ask.quoted&&!hasReferent(rows)){
  // An unrelated exchange broke the reference. Reopen this narrow flow
  // only if the pair were already discussing this utterance explicitly.
  const last=rows.at(-2);
  if(last?.role!=='user'||/(?:我指的是|我问的是|说回|回到)[“「"]/u.test(last.text))return null;
  const anchor=rows.findLast(r=>r?.role==='user'&&receiptQuestion(r.text)?.quoted);
  return anchor?{question,slots:['phrase'],speakers:null,phrase:{anchor,last}}:null;
 }
 const speakers=[],roles=new Set(),exchanges=[];
 let firstSpeaker=null;
 for(const [i,row] of rows.entries()){
  if(!row||!receipt.test(row.text)||roles.has(row.role))continue;
  // A readback immediately requested by the other speaker is a quotation.
  if(/^(?:(?:请|你|再|帮我|把这句话|把那句话)\s*)*(?:复述|重复|照着念|原样念)|^(?:那句|刚才的)?原(?:话|句)是什么[？?]$/u.test(rows[i-1]?.text??''))continue;
  if(!speakers.length&&!rows.slice(0,i).includes(null))firstSpeaker=row;
  if(ask.slots.includes('firstSpeaker')){
   // Only replay an actual, visible user/assistant turn. Never invent a
   // missing counterpart to make the history alternate.
   const start=row.role==='user'?i:i-1;
   const user=rows[start],reply=rows[start+1];
   if(user?.role!=='user'||reply?.role!=='assistant')exchanges.push(null);
   else if(exchanges.at(-1)?.[0]!==user)exchanges.push([user,reply]);
  }
  speakers.push(row);roles.add(row.role);
 }
 return {question,slots:ask.slots,firstSpeaker,speakers:speakers.length?speakers:null,...(firstSpeaker&&exchanges[0]?{exchanges}:{}),...(pendingQuestion?{pendingQuestion}:{})};
}

const line=(role,text)=>({role,content:[{type:'text',text}]});
export function receiptDialogue(chat,question){
 const rows=chat.filter(m=>m.role==='user'||m.role==='assistant').map(visible);
 if(rows.some(r=>!r)||rows.at(-1)?.role!=='user'||rows.at(-1).text!==question)return null;
 return [line('system','你是小鲸鱼，正在跟主人说话，用第一人称回答。按发言次序回忆。用自己的话简短回答。'),...rows.map(r=>line(r.role,r.text))];
}
const name=row=>row.role==='user'?'主人':'小鲸鱼';
const person=row=>row.role==='user'?'你':'我';
const who=row=>row.role==='user'?'(?:你|您|主人)':'(?:我|小鲸鱼)';
const pair='(?:咱俩|咱们(?:两人|俩|两个)|我们(?:两人|俩|两个)?|你我(?:俩)?|我(?:和|跟)(?:你|主人)|(?:你|主人)(?:和|跟)我|我俩|你和小鲸鱼|主人和小鲸鱼|小鲸鱼和主人)';
const subject='(?:这句(?:话)?|那句(?:话)?|这句话|那句话|□)';
const said='(?:说(?:过了?|了)?(?:的)?|讲过)';
const clean=s=>s.trim().replace(/[。，,！!；;]+$/u,'').replace(literal,'□')
 .replace(/^(?:之前|当时)(?=(?:这|那)句话)/u,'')
 .replace(/^(?:那句)?□(?:这句话)?[，,]?(?=是|你|我|主人|小鲸鱼)/u,'□')
 .replace(/(说(?:了|过)?)[：:]\s*(?=□)/u,'$1').replace(/^我[（(]小鲸鱼[）)]/u,'我').replace(/^你[（(]主人[）)]/u,'你')
 .replace(/^(?:回头想想[，,]|我记得[，,]?|记得[，,]?)/u,'');
const exact=(pattern,s)=>new RegExp('^(?:'+pattern+')$','u').test(s);
function saidBy(s,row,short=false){
 const a=who(row);
 return exact('(?:是)?'+a+'(?:也)?(?:曾经|曾)?'+said+'(?:'+subject+')?(?:的)?|'+subject+'(?:是)?'+a+said+'|'+said+subject+'的(?:人)?是'+a,s)||
  exact(a+'(?:也)?说(?:过)?(?:自己|'+a+')?(?:已经)?看到了',s)||
  short&&exact('(?:是)?'+a,s);
}
function wasFirst(s,row,short){
 const a=who(row),order='(?:先|首先|最先|最早|第一个)';
 return exact('(?:'+subject+'|这|那)?(?:是)?'+a+'(?:是)?'+order+'(?:开口)?'+said+'(?:'+subject+')?(?:的)?|(?:是)?'+order+'说(?:过)?(?:'+subject+')?的(?:人)?(?:就)?是'+a,s)||
  exact('(?:是)?'+a+order+'说(?:自己|'+a+')?(?:已经)?看到了(?:的)?',s)||
  short&&exact('(?:是)?'+a+'|(?:'+subject+')?是'+a+'说的',s);
}
function singleClaim(part,key,e){
 if(key==='phrase')return asksPhrase(part);
 const s=clean(part);
 if(key==='firstSpeaker')return !!e.firstSpeaker&&wasFirst(s,e.firstSpeaker,e.slots.length===1);
 if(!e.speakers)return false;
 if(e.speakers.length===1)return saidBy(s,e.speakers[0],e.slots.length===1);
 return exact('(?:'+subject+')?(?:是)?'+pair+'(?:当时)?(?:都有?|各自)(?:曾)?'+said+'(?:'+subject+')?(?:的)?|(?:'+subject+')?'+pair+'说过的|(?:说过(?:'+subject+')?的(?:人)?是)'+pair,s)||
  exact(pair+'都说(?:过)?自己(?:已经)?看到了',s)||
  e.slots.length===1&&exact('(?:是)?'+pair,s);
}
function splitClaims(text){
 const parts=clauses(text,s=>/^(?:后来|当时)?(?:其实)?(?:咱俩|我们|咱们|你我|你和我|我和你|(?:你|我|主人|小鲸鱼)也|先说|是[你我])/u.test(s),false);
 for(let i=parts.length-2;i>=0;i--){
  if(/[，,]$/u.test(parts[i])&&/^(?:那句)?□(?:这句话)?$/u.test(clean(parts[i])))parts.splice(i,2,parts[i]+parts[i+1]);
 }
 return parts;
}
function answersBoth(parts,e){
 if(!e.firstSpeaker||!e.speakers||parts.length!==2)return false;
 const index=parts.findIndex(p=>wasFirst(clean(p),e.firstSpeaker,false));
 if(index<0)return false;
 const other=parts[1-index];
 if(singleClaim(other,'speakers',e))return true;
 const speaker=e.speakers.find(r=>r.role!==e.firstSpeaker.role);
 return !!speaker&&saidBy(clean(other),speaker);
}
export function receiptPieces(text,e){
 const parts=splitClaims(text);
 return e?.slots.length===1&&!e.phrase&&answersBoth(parts,e)?[text]:parts;
}
export function receiptClaim(part,key,e,otherParts=[]){
 if(key==='firstSpeaker'&&e.firstSpeaker&&e.slots.includes('speakers')&&e.speakers?.length===2&&
    exact('(?:是)?'+who(e.firstSpeaker),clean(part))&&otherParts.some(p=>p!==part&&singleClaim(p,'speakers',e)))return true;
 return singleClaim(part,key,e)||(e.slots.length===1&&!e.phrase&&answersBoth(splitClaims(part),e));
}
function records(e){return (e.speakers??[]).map(r=>name(r)+'说：“'+r.text+'”').join('\n');}
function firstExchangePrompt(exchange,repair){
 const guide='你是小鲸鱼，正在回复主人。下面摘的是最早出现这句话的一轮原消息。每轮第一条是主人发给你的，第二条是你自己回主人的。用“你”称主人，用“我”称自己。';
 const question=line('user','之前这句话是谁先说的？用一句话回答谁先说了“我看到了”。');
 const turns=exchange.map(r=>line(r.role,r.text));
 if(repair){
  // Only the verified receipt is quoted in the index. The neighbouring
  // utterance remains in its original role, never in a system message.
  const index=exchange.map((r,i)=>(i+1)+' '+name(r)+'：'+(receipt.test(r.text)?'“'+r.text+'”':'其他发言')).join('\n');
  return [line('system',guide+'\n最早一轮的发言索引如下。\n'+index),...turns,question];
 }
 return [line('system',guide+'下面的一问一答示范另一件无关的事，示范后再看本次原消息。'),
  line('user','我收好了。'),line('assistant','嗯。'),line('user','上面谁先说“我收好了”？'),line('assistant','你先说的。'),
  line('user','嗯。'),line('assistant','我扣好了。'),line('user','上面谁先说“我扣好了”？'),line('assistant','我先说的。'),
  ...turns,question];
}
export function receiptPrompt(e,key,row,usedFirstExchange=false){
 if(e.phrase)return [line('system','把下面的意思用口语说出来，只写一个简短的问句。'),line('user','我想问对方指的是哪一句话。')];
 if(e.exchanges&&(key==='firstSpeaker'||!key&&e.slots.length===1))return firstExchangePrompt(e.exchanges[0],usedFirstExchange);
 if(!key&&e.exchanges?.every(Boolean)){
  return [line('system','你是小鲸鱼，正在跟主人说话，用第一人称回答。按发言次序回忆。用自己的话简短回答。'),
   ...e.exchanges.flat().map(r=>line(r.role,r.text)),line('user',e.pendingQuestion??e.question)];
 }
 return labeledReceiptPrompt(e,key,row);
}
export function labeledReceiptPrompt(e,key,row){
 const query=key==='firstSpeaker'?'这句话是谁先说的？回答时带上“先说”的意思。':
  row?'这条记录是谁说的？用“我”或“你”补一句那个人也说过。':key==='speakers'?'咱俩谁说过这句话？把说过的人都答上。':e.pendingQuestion??e.question;
 const selected=row??(key==='firstSpeaker'?e.firstSpeaker:null);
 const source=selected?(key==='firstSpeaker'?'最早的原话，':'')+name(selected)+'说：“'+selected.text+'”':records(e);
 return [line('system','你是小鲸鱼，正和主人说话。发言记录按时间排列。用自己的话答，称自己为“我”，称主人为“你”。问先后就说谁先说的，问谁说过就答全说过的人。'),
  line('user',[source,query].filter(Boolean).join('\n'))];
}
export function receiptFallback(key,e){
 if(key==='phrase')return '你指的是哪句话？';
 if(key==='firstSpeaker')return e.firstSpeaker?'是'+person(e.firstSpeaker)+'先说的。':'谁先说的，我记不准。';
 if(!e.speakers)return '我没找准是谁说过这句话。';
 return e.speakers.length===2?'咱俩都说过“我看到了”。':person(e.speakers[0])+'说过“我看到了”。';
}
// A single correct speaker is a supported part of the answer to “who said
// it?”. Keep it and repair only the other speaker's part.
export async function completeMembers(e,pieces,call,answeredFirst,origin='retained'){
 if(e.speakers?.length!==2)return null;
 if(answeredFirst&&e.firstSpeaker){
  const other=e.speakers.find(row=>row.role!==e.firstSpeaker.role);
  const otherClaim=pieces.find(p=>saidBy(clean(p),other));
  if(otherClaim)return {origin,text:otherClaim,with:'firstSpeaker'};
 }
 const parts=e.speakers.map(row=>{
  const word=pieces.find(p=>saidBy(clean(p),row)||e.firstSpeaker?.id===row.id&&wasFirst(clean(p),row,false));
  return word?{origin,text:word}:null;
 });
 if(!parts.some(Boolean))return null;
 for(const [i,row] of e.speakers.entries()){
  if(parts[i])continue;
  const response=await call('low',receiptPrompt(e,'speakers',row));
  const word=receiptPieces(response.text).find(p=>saidBy(clean(p),row));
  parts[i]=word?{origin:'rewritten',text:word}:{origin:'source-quote',text:person(row)+'也说过“'+row.text+'”'};
 }
 const ordered=[...parts].sort((a,b)=>pieces.includes(a.text)&&pieces.includes(b.text)?pieces.indexOf(a.text)-pieces.indexOf(b.text):Number(pieces.includes(b.text))-Number(pieces.includes(a.text)));
 const words=ordered.map(p=>p.text);
 const text=words.length===pieces.length&&words.every((word,i)=>word===pieces[i])?words.join(''):combine(words);
 return {origin:'composed',text,parts:Object.fromEntries(e.speakers.map((r,i)=>[r.role,parts[i]]))};
}
