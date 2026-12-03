import {asksSupportExchange,clauses,combine,visible} from './support-exchange.mjs';
import {permissionClaim,permissionEvidence,permissionFallback,permissionRepair,permissionSlots} from './support-permission.mjs';
import {selectedSubject,subjectRecord} from './support-subject.mjs';
import {jointRolePrompt,roleClaim,roleEvidence,roleFallback,rolePieces,roleRepair,roleSlots,writePairedHistory} from './support-roles.mjs';
import {asksOwnReply,asksWhichRound,replyRound,roundChoice} from './support-reply-rounds.mjs';
import {completeMembers,labeledReceiptPrompt,receiptClaim,receiptFallback,receiptHistory,receiptPieces,receiptPrompt,receiptQuestion} from './support-receipt-speakers.mjs';

const firstTime=/头一句|第一句|起初|当初|最初|最早|一开始|刚开始|最先/u;
const laterTime=/后来|之后|随后|后面|再提起|隔了.{0,5}(?:阵|轮|会)|过了.{0,5}(?:阵|轮|会)/u;
const preference=/(?:想|希望).{0,8}(?:怎么|怎样)(?:陪|聊)|你想我先.{0,20}还是/u;
const request=/(?:听我(?:把|说|讲)|让我.{0,12}(?:讲|说)完|我想把.{0,12}(?:讲|说)(?:完|出来))/u;
const resume=/还想|接着|继续|说回|刚才那件事|刚刚那件事/u;
const change=/换个?话题|说点别的|另外一件|放一.{0,3}(?:音乐|曲子)|听(?:音乐|录音|歌|笛|曲)/u;
const denial=/先不|还不|不(?:能|会|行|可以|方便|愿意)|没(?:有)?(?:答应|同意)|未(?:能|答应)|不一定/u;
const possible=/也许|可能|或许|说不[定准]|没准|到时再看|不一定|还没定/u;
const later=/晚[些点]|过[一会阵]|稍后|回头|迟[点些]/u;
const canListen=/(?:(?:现在|这会儿|此刻)?(?:能|可以|愿意|有空|方便)[先来]?听|先听你|我听着|听你(?:说|讲)|答应|同意)/u;
const acknowledge=/看到|看见|读到|收到|已读/u;
function meaning(s){
 if(possible.test(s))return 'possible';
 if(denial.test(s))return 'other';
 if(canListen.test(s))return 'listen';
 return acknowledge.test(s)?'ack':'other';
}
function timeSlots(question){
 if(!/(?:我|主人|我的答复|怎么接)/u.test(question)||!/(?:怎么.{0,4}(?:接|答|回|表态)|(?:接|答|回).{0,6}(?:什么|哪|怎样)|答应|说能听|答复|表态)/u.test(question))return [];
 return ['first','later'].filter(key=>(key==='first'?firstTime:laterTime).test(question));
}
function hasDirectAnswer(s){
 if(/[？?“”「」"]|你(?:是说|说过)|(?:他|她)(?:说|让)/u.test(s))return false;
 const kind=meaning(s);
 return kind!=='other'&&(kind!=='possible'||/有空|空闲|腾出|有时间|能听|听你|顾得上/u.test(s));
}
const quoteTopic=q=>q.match(/^(?:说起|回到|提到|说到|关于)?([^，,。？?]{1,26}?)(?:那会儿|那一回|那阵子|那次|那回|那天)/u)?.[1];
export function supportTimeline(frame,chat){
 const current=frame.currentDialogue?.length===1&&frame.currentDialogue[0];
 if(frame.workspace!=='own'||frame.speaker||current?.role!=='user')return null;
 const question=current.text,roles=roleSlots(question),permission=permissionSlots(question),slots=permission.length?permission:timeSlots(question);
 const aboutReply=asksOwnReply(question),choice=roundChoice(question);
 const speech=receiptQuestion(question);
 if(!speech&&!aboutReply&&!choice&&!roles.length&&(!slots.length||!permission.length&&asksSupportExchange(question)))return null;
 const rows=chat.filter(m=>m.source?.kind!=='fish-rings-memory'&&!(m.role==='system'&&m.source?.kind==='system-prompt')).map(visible);
 if(rows.at(-1)?.role!=='user'||rows.pop().text!==question)return null;
 if(speech)return receiptHistory(question,speech,rows);
 const topic=quoteTopic(question);
 if((roles.length||aboutReply||choice)&&!permission.includes('now')){
  const previous=rows.at(-2),answer=rows.at(-1);
  if(choice&&!(previous?.role==='user'&&(roleSlots(previous.text).length||asksOwnReply(previous.text))&&answer?.role==='assistant'&&asksWhichRound(rolePieces(answer.text).at(-1)??'')))return null;
  const anchor=choice?previous.text:question;
  const name=/那(?:会儿|一回|阵子|次|回|天)[，,]/u.test(anchor)?quoteTopic(anchor):null;
  const scopedTopic=name&&!/^(?:我|你|咱们|之前|后来|先前|刚才|当时|最初|起初|最早|最后)$/u.test(name)?name:null;
  const e=roleEvidence(question,roles.length?roles:['listener'],rows,scopedTopic,
   q=>roleSlots(q).length||permissionSlots(q).length||timeSlots(q).length||asksSupportExchange(q)||asksOwnReply(q)||roundChoice(q),choice??replyRound(question));
  if(roles.length)return e;
  if(e.rounds){
   const firstOpening=rows.indexOf(e.rounds[0].opening);
   const olderRequest=slots.length&&rows.slice(0,firstOpening).some((r,i)=>r?.role==='assistant'&&
    rows[i-1]?.role==='user'&&(preference.test(rows[i-1].text)||request.test(r.text)));
   if(!olderRequest)return e;
  }
 }
 if(!slots.length||!permission.length&&asksSupportExchange(question))return null;
 const starts=[];
 for(let i=1;i<rows.length;i++){
  const fish=rows[i],before=rows[i-1];
  if(fish?.role!=='assistant'||before?.role!=='user'||timeSlots(before.text).length||permissionSlots(before.text).length||asksSupportExchange(before.text))continue;
  if(!preference.test(before.text)&&(!request.test(fish.text)||resume.test(fish.text)||/[“「"]/u.test(fish.text)))continue;
  starts.push({i,context:[rows[i-2]?.text,before.text,fish.text].filter(Boolean).join('\n')});
 }
 // “我看到了” can follow an ordinary account of a setback, even when the
 // whale never used a recognisable request for support. It anchors the
 // exchange but does not itself supply evidence of agreement to listen.
 if(permission.length&&!starts.length){
  // Prefer the historical acknowledgment. In conversations without one,
  // a direct offer (or a bare offer answering an explicit topic) can anchor
  // the exchange. Several candidate exchanges remain ambiguous.
  for(let i=1;i<rows.length;i++){
   if(rows[i]?.role==='user'&&rows[i-1]?.role==='assistant'&&/^我看到了[。！!]?$/u.test(rows[i].text)){
    starts.push({i:i-1,context:rows.slice(Math.max(0,i-4),i).map(r=>r?.text??'').join('\n')});
   }
  }
  if(!starts.length){
   for(let i=1;i<rows.length;i++){
    const owner=rows[i],fish=rows[i-1];
    if(owner?.role!=='user'||fish?.role!=='assistant')continue;
    if(selectedSubject(owner)?.directOffer||selectedSubject(fish)&&/^我(?:现在|这会儿)?(?:愿意|可以|能)听[。！!]?$/u.test(owner.text)){
     starts.push({i:i-1,context:[fish.text,owner.text].join('\n')});
    }
   }
  }
 }
 if(!starts.length)return null;
 const matches=topic?starts.filter(s=>s.context.includes(topic)):starts;
 if(permission.length)return permissionEvidence(question,slots,rows,matches.length===1?matches[0]:null,topic,new Set(starts.map(s=>s.i)));
 const evidence={question,slots,first:null,later:null,link:'missing'};
 if(matches.length!==1)return evidence;
 const start=matches[0].i,first=rows[start+1];
 if(first?.role==='user')evidence.first=first;
 if(!slots.includes('later'))return evidence;
 const linked=[],unlinked=[],startIndices=new Set(starts.map(s=>s.i));
 let otherSubject=false;
 for(let i=start+2;i<rows.length;i++){
  const r=rows[i],prev=rows[i-1];
  if(!r){otherSubject=true;continue;}
  if(change.test(r.text)||startIndices.has(i))otherSubject=true;
  if(r.role!=='user'||change.test(r.text)||!hasDirectAnswer(r.text))continue;
  const named=topic&&r.text.includes(topic);
  const recalled=prev?.role==='assistant'&&resume.test(prev.text)&&
   (topic&&prev.text.includes(topic)||!otherSubject&&/刚[才刚]那件事/u.test(prev.text));
  if(named||recalled){linked.push(r);otherSubject=false;}
  else if(!otherSubject&&['possible','listen'].includes(meaning(r.text)))unlinked.push(r);
 }
 if(linked.length===1){evidence.later=linked[0];evidence.link='same-topic';}
 else if(!linked.length&&unlinked.length===1){evidence.later=unlinked[0];evidence.link='unspecified';}
 return evidence;
}

const line=(role,text)=>({role,content:[{type:'text',text}]});
const bare=s=>s.trim().replace(/[，,。.!！；;]+$/u,'');
const label={first:'最初',later:'后来',past:'当时答应听',now:'现在的聊法'};
function timeOf(s){
 const outside=s.replace(/[“「"][^”」"]*[”」"]/gu,'');
 return firstTime.test(outside)?'first':laterTime.test(outside)?'later':null;
}
function oneClaim(s,permission){
 return clauses(s,rest=>/^(?:而|但)?(?:后来|随后|之后|一开始|起初|最初|第一句)/u.test(rest)||permission&&(/^(?:但是|可是|不过|所以|但|可)?(?:现在|眼下|这会儿|我先|那我)/u.test(rest)||/^(?:当然)?(?:能|可以|不能|不行)[。！!]?$/u.test(rest)));
}
function supported(text,key,evidence,parts){
 if('speakers' in evidence)return receiptClaim(text,key,evidence,parts);
 if('wish' in evidence)return roleClaim(text,key,evidence);
 if(key==='past'||key==='now')return permissionClaim(text,key,evidence);
 const source=evidence[key]?.text,explicit=timeOf(text);
 if(!source||explicit&&explicit!==key)return false;
 const claim=bare(text);
 const actor=claim.replace(/^(?:我记得|我记着)/u,'');
 const raw=actor.replace(/^(?:(?:可|而|但)(?=后来|起初)|当时|最初|起初|刚开始|一开始|第一句|头一句|后来|随后|之后|最先|最早|那会儿)|^(?=你|主人)/u,'').replace(/^[，,\s]+/u,'');
 if(/^(?:我|她|他|小鲸鱼)/u.test(raw)||/^你(?:让我|想让我)(?:听|先听)/u.test(raw))return false;
 const norm=raw.replace(/^(?:你|主人)(?:当时|最初|起初|一开始|第一句|头一句|后来|随后|之后|最先|最早)?/u,'').replace(/^[，,\s]+/u,'');
 const quoted=/^(?:那句(?:话)?的意思是(?:你说)?|(?:当时)?的意思是(?:你说)?|(?:只(?:是)?|就|是)?(?:说(?:了句|过|的是|了)?|回(?:答说|的是|了句|了)?|答的是|表示))[：:,，\s]*[“「"](.+)[”」"]$/u.exec(norm);
 if(quoted)return bare(quoted[1])===bare(source);
 if(/现在|这会儿|此刻/u.test(norm)&&!explicit&&!/当时|那时|那会儿|说过/u.test(claim))return false;
 if(/[“”「」"？?]|听完|听过|已经听|一直|一定听|答应过以后|因为|所以/u.test(norm))return false;
 const body=norm.replace(/^(?:只(?:是)?|就|是)?(?:跟我说|告诉我|回复说|回答说|回应说|回了句|表示|说的是|说过|说了句|说|回我)?[：:,，\s]*/u,'');
 switch(meaning(source)){
  case 'ack':return /^(?:你|自己)?(?:已(?:经)?)?(?:看见|看到|读到|收到)(?:了)?(?:我(?:刚)?发的)?(?:那条|这条)?(?:话|信息|消息)?(?:了)?$/u.test(body)&&
    /^(?:嗯[，,])?(?:我|这条消息我)?(?:已经)?(?:看见|看到|读到|收到)(?:了)?(?:这条消息)?[。！!]?$/u.test(source);
  case 'listen':return !denial.test(norm)&&!possible.test(norm)&&!later.test(norm)&&(/^(?:你|自己)?(?:当时|那时|现在|那会儿|这会儿)?(?:已经)?(?:能|可以|愿意|方便|有空)(?:先)?听(?:我(?:说|讲)(?:话|了|完)?)?(?:了)?$/u.test(body)||
    /^(?:是)?(?:答应|同意)(?:了)?(?:先?听我(?:讲|说)(?:话)?)?(?:了)?$/u.test(body))&&
    /^(?:好[，,])?我(?:现在|这会儿)?(?:可以|能|愿意|有空)听(?:你(?:说|讲))?[。！!]?$/u.test(source);
  case 'possible':return /^(?:你|自己)?(?:晚[些点]|过一阵|稍后|回头)?(?:也许|可能|或许|说不定|没准)(?:晚[点些])?(?:才)?(?:有空|能腾出空|有时间)(?:[，,]到时再看)?$/u.test(body)&&
    /^(?:我)?(?:晚[些点]|过一阵|稍后|回头)?(?:也许|可能|或许|说不定|没准)(?:晚[点些])?(?:才)?(?:有空|能腾出空|有时间)(?:[，,]到时再看)?[。！!]?$/u.test(source)&&
    (!later.test(source)||later.test(body));
  default:return false;
 }
}
function answerPieces(text,evidence){
 if('speakers' in evidence)return receiptPieces(text,evidence);
 if('wish' in evidence)return rolePieces(text);
 const pieces=oneClaim(text,'state' in evidence);
 // A whale can acknowledge the invitation and express uncertainty in two
 // short sentences. Keep them together when they form one supported answer.
 if(evidence.state==='open'&&evidence.subjectSlots?.includes('now')&&!evidence.subjects.now){
  for(let i=1;i<pieces.length;i++){
   const pair=pieces[i-1]+pieces[i];
   if(permissionClaim(pair,'now',evidence)){pieces.splice(i-1,2,pair);break;}
  }
 }
 return pieces;
}
function fallback(key,evidence){
 if('speakers' in evidence)return receiptFallback(key,evidence);
 if('wish' in evidence)return roleFallback(key,evidence);
 if(key==='past'||key==='now')return permissionFallback(key,evidence);
 const src=evidence[key]?.text;
 if(!src)return key==='later'?'后来你有没有答应听这件事，我拿不准。':'你第一句怎么回的，我记不准。';
 if(key==='later'&&evidence.link==='unspecified')return '你后来提过：“'+src+'”我拿不准你指的是不是刚才那件事。';
 return '你'+label[key]+'说：“'+src+'”';
}
export async function writeTimeline(evidence,call,firstAnswer,readAgain,updated=false){
 const {slots}=evidence;
 const sources=Object.fromEntries(slots.map(key=>[label[key],evidence.subjectSlots?.includes(key)?subjectRecord(key,evidence):evidence[key]?.text??null]));
 const draft=firstAnswer??await call('low','speakers' in evidence?receiptPrompt(evidence):'wish' in evidence?jointRolePrompt(evidence):[line('system','你是小鲸鱼，回主人的私信。用自己的话回答所问的时点。'),line('user',JSON.stringify({问题:evidence.question,对话依据:sources,后来是否接回原话题:evidence.link}))]);
 const pieces=answerPieces(draft.text,evidence),kept=new Set(),parts=[],audit={};
 for(const key of slots){
  const src=evidence[key],unlinked=key==='later'&&evidence.link==='unspecified';
  const canWrite=!!src||key==='listener'&&evidence.differentReplies;
  const keep=canWrite&&!unlinked&&pieces.findIndex((p,i)=>!kept.has(i)&&supported(p,key,evidence,pieces));
  if(typeof keep==='number'&&keep>=0){
   kept.add(keep);audit[key]={origin:'retained',text:pieces[keep]};parts.push(pieces[keep]);continue;
  }
  if(key==='past'&&evidence.pairedPast&&evidence.subjectSlots.includes(key)){
   const result=await writePairedHistory(evidence,pieces,call,p=>permissionClaim(p,key,evidence));
   audit[key]=result;parts.push(result.text);continue;
  }
  if(key==='speakers'){
   const result=await completeMembers(evidence,pieces.filter((p,i)=>!kept.has(i)),call,audit.firstSpeaker);
   if(result){
    if(result.origin==='retained')kept.add(pieces.findIndex((p,i)=>!kept.has(i)&&p===result.text));
    audit[key]=result;parts.push(result.text);continue;
   }
  }
  if(canWrite&&!unlinked){
   const who='你是小鲸鱼，正在回复发送原话的人。照下面的口吻，用第二人称转述他当时说的意思。只写一句中文私信。';
   // An external draft or a joint answer has not yet been written from
   // the first turn alone. Use the indexed prompt only after that attempt.
   const usedFirstExchange=!firstAnswer&&key==='firstSpeaker'&&slots.length===1;
   const request='speakers' in evidence?receiptPrompt(evidence,key,undefined,usedFirstExchange):'wish' in evidence?roleRepair(key,evidence):'state' in evidence?permissionRepair(key,evidence):[line('system',who),line('user','我最初说“我带了钥匙。”你记得我当时怎么说吗？'),line('assistant','你最初说你带了钥匙。'),line('user','我'+label[key]+'说“'+src.text+'”你记得我当时怎么说吗？')];
   const repair=await call('low',request);
   const edits=answerPieces(repair.text,evidence);
   const valid=edits.find(p=>supported(p,key,evidence,edits));
   if(valid){
    audit[key]={origin:'rewritten',text:valid};parts.push(valid);continue;
   }
   if(key==='firstSpeaker'&&evidence.exchanges&&JSON.stringify(readAgain())===JSON.stringify(evidence)){
    const labeled=await call('low',labeledReceiptPrompt(evidence,key));
    const text=answerPieces(labeled.text,evidence).find(p=>supported(p,key,evidence));
    if(text){audit[key]={origin:'rewritten',text};parts.push(text);continue;}
   }
   if(key==='speakers'){
    const result=await completeMembers(evidence,edits,call,audit.firstSpeaker,'rewritten');
    if(result){audit[key]=result;parts.push(result.text);continue;}
   }
  }
  const text=fallback(key,evidence);
  const origin=!src?'uncertain':'speakers' in evidence||evidence.subjectSlots?.includes(key)?'evidence-summary':key==='now'?'state-fallback':unlinked?'unlinked-quote':'source-quote';
  audit[key]={origin,text};parts.push(text);
 }
 let text=combine(parts);
 if(kept.size===pieces.length&&slots.every(key=>audit[key].origin==='retained'))text=draft.text;
 const latest=readAgain();
 if(JSON.stringify(latest)!==JSON.stringify(evidence)){
  const topicChanged=latest?.state==='open'&&JSON.stringify(latest.subjects?.now)!==JSON.stringify(evidence.subjects?.now);
  if(!updated&&evidence.state==='open'&&(latest?.state==='paused'||topicChanged)&&latest.question===evidence.question&&
     JSON.stringify([latest.past,latest.subjects?.past])===JSON.stringify([evidence.past,evidence.subjects?.past])){
   const revised=await writeTimeline(latest,call,{text},readAgain,true);
   const prior=topicChanged?'beforeTopicChange':'beforePause';
   return {...revised,supportTimeline:{...revised.supportTimeline,[prior]:{draft:draft.text,discarded:text}}};
  }
  return {text:'',withheld:true,corrections:[],supportTimeline:{stale:true}};
 }
 return {text,corrections:[],supportTimeline:{draft:draft.text,evidence,...audit}};
}
