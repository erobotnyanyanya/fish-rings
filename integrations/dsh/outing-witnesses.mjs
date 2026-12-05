import {asksDestination,documentClaim,recordsTravel} from './outing-outcome.mjs';
import {checkSourcedDraft} from '../../claude-code/product/companion-state/relationship-reply.mjs';

const msg=(role,body)=>({role,content:[{type:'text',text:body}]});
const text=m=>m.content.map(b=>b.text).join('\n');
const memory=m=>m.role==='user'&&(m.source?m.source.kind==='fish-rings-memory':text(m).startsWith('鱼的年轮 · 本轮相关记忆\n'));
const assertion=line=>typeof line==='string'&&line.length<=500&&!/[？?]/u.test(line)&&/(?:去的是|去了|去过|到的是|到过|没(?:有|能)?去)/u.test(line);
// Only use a verbatim, named place at the end of a simple arrival statement
// for the mechanical check. A more involved account goes to the reader.
const namedPlace=line=>line.match(/(?:去的是|去了|到的是|到了)([^，。！？、“”「」\s]{1,24}(?:馆|园|场|站|台|店|院|楼|塔|港|码头))[。！]?$/u)?.[1]?.replace(/^(?:那|这|一)(?:家|座|间|个)/u,'');
const unsure=/不(?:太|大|敢|好)?(?:确定|肯定|认定|说定|断定|判定|确定下来)|说不[太清准上]|说不出|拿不准|没(?:有)?(?:把握|法|能确定)|还得.{0,6}(?:核|确认)|无(?:法|从)确定|定不[了下]|对不上|不能.{0,8}(?:确定|断定|下结论|定论)|不敢.{0,5}(?:定|认)|不下结论/u;

export function groupOutingReport(frame,line){
 return frame.speaker?.relation==='group-member'&&frame.speaker.room?.startsWith('group:')&&frame.workspace==='onebot:'+frame.speaker.room&&
  assertion(line)&&/(?:我.{0,3}记得|我印象|印象[中里]|我记得好像|好像那[天晚]|那[天晚](?:我们|咱们))/u.test(line)?line:null;
}
function attributed(note){
 if(!note.sourceIds?.length||note.truncated||note.reading==='partner-guess'||note.quoteSpeaker)return null;
 const quoted=note.text?.match(/^([^，。：“”「」\s]{1,22})在群里说[：:]\s*[“「]([^“”「」\n]{1,500})[”」][。.]?$/u);
 if(!quoted||!assertion(quoted[2]))return null;
 return {name:quoted[1],quote:quoted[2]};
}
export function outingWitnessGuide(frame){
 if(frame.groupOutingReport){
  const onlyReport=frame.turn===1&&!frame.memories?.some(n=>assertion(n.text))&&!frame.companionState?.relationsView?.evidence?.length;
  return (onlyReport?'眼前只有这位群友说自己记得，没有小鲸鱼当时去过或记得某个地方的依据。你对去处拿不准。':'按这段群聊已有的依据，分清谁对去处有印象。')+'用一两句自然的话把他记得的地方还给他。想问的话，让他自己说怎么想起来的，省去选项、想象的场景和未经证实的其他说法。';
 }
 if(frame.workspace==='own'&&!frame.speaker&&asksDestination(frame.currentDialogue?.[0]?.text??'')&&frame.memories?.some(attributed))
  return '先对准是哪一次，再按人讲清谁记得去哪儿。收到的是各自的说法；即使其中一人说查过凭据，你也只能转述此人怎么讲。若两处对不上，实际去了哪家还说不准，就在这里收住。';
 if(frame.workspace==='own'&&!frame.speaker&&frame.outingAccounts?.主人在这段私聊的原话&&!frame.outingAccounts.同一件事的群聊摘录)
  return '你记得的是主人后来告诉你的那句话。如果对方说查到了一样东西，可以先说对方查到后怎么告诉你的，再顺着那句话带出去处。用你平常的口气，说完去处就收住。先前商量过的安排、谁先前怎么记的，这次没有问到。';
 return '';
}
export function visibleNotes(frame,chat){
 const shown=chat.filter(memory).flatMap(m=>text(m).split('\n').flatMap(s=>{
  if(!s.startsWith('['))return [];
  try{const arr=JSON.parse(s);return Array.isArray(arr)?arr:[];}catch{return [];}
 }));
 return (frame.memories??[]).filter(note=>shown.some(s=>s.ref===note.ref&&s.title===note.title&&s.excerpt===note.text&&s.quoteSpeaker===note.quoteSpeaker&&!s.truncated));
}

function conversationEvent(line){
 // “那晚” alone has no identifying detail. A named occasion can occur in the
 // question itself or in the owner's immediately preceding outing discussion.
 return line?.match(/^(?:是|就是|说的是)?([^，。！？?]{2,45}?(?:的)?那(?:一)?[回次趟])(?:[，。！？?]|$)/u)?.[1]??null;
}
function adjacentOwnerAccount(line){
 if(!assertion(line)||/["「“”」]|(?:转发|照抄|复制|听.{0,8}说|他说|她说|如果|假如)/u.test(line))return false;
 const ownTrip=/(?:我们|咱们|我俩|咱俩|我)(?:那晚|那天|当时|最后|后来|最终|其实|应该|可能|好像|也许|一起|还是|才|就|都|也|没能|没有|没)*去/u;
 if(!ownTrip.test(line))return false;
 return recordsTravel({text:line},line)||/(?:我猜|我(?:也)?不确定|我印象中|好像|可能|也许)/u.test(line);
}
function privateReports(frame,readHistory,line,notes){
 if(frame.workspace!=='own'||frame.enabled===false||frame.speaker||frame.journalExpression||frame.companionState?.relationsView?.evidence?.length||!line||!asksDestination(line))return null;
 const reports=notes.flatMap(note=>{const r=attributed(note);return r?[{...r,note}]:[];});
 const ownerNotes=notes.filter(n=>n.quoteSpeaker==='owner'&&n.sourceIds?.length&&!n.truncated&&n.reading!=='partner-guess');
 const turns=readHistory().filter(m=>m.role==='assistant'||m.role==='user'&&(m.source?m.source.kind==='user':!memory(m)));
 if(turns.at(-1)?.role!=='user'||text(turns.at(-1))!==line||turns.at(-2)?.role!=='assistant'||turns.at(-3)?.role!=='user')return null;
 const owner=text(turns.at(-3));
 const direct=adjacentOwnerAccount(owner);
 if(!direct&&!recordsTravel({text:owner},owner))return null;
 const users=turns.slice(0,-3).filter(m=>m.role==='user').map(text);
 const current=conversationEvent(line),ownerEvent=conversationEvent(owner);
 const previous=users.map(conversationEvent).filter(Boolean).at(-1);
 const occasion=ownerEvent??previous;
 if(current&&current!==occasion||/(?:另(?:外|一)(?:一)?[晚夜天次趟]|换个话题)/u.test(owner))return null;
 if(!occasion){
  const when=line.match(/[那这](?:晚|天|次|回|趟)|昨天|前天/u)?.[0];
  if(!direct||!when||!owner.includes(when))return null;
 }
 // Reject other topics after the last identified occasion. An unanchored,
 // later report in a long conversation must not inherit an earlier event.
 const since=users.slice(users.findLastIndex(s=>conversationEvent(s)===previous)+1);
 if(!ownerEvent&&previous&&(since.some(s=>!asksDestination(s)&&!recordsTravel({text:s},s))||since.length>4))return null;
 const matched=occasion?reports.filter(r=>r.note.title.includes(occasion)):[];
 const ownerNote=ownerNotes.find(n=>n.text===owner);
 // An adjacent statement and the published quote refer to the same speaker.
 // A second account in the authorized notes needs its own event match.
 if(!matched.length){
  const relevantTurns=!ownerNote&&direct?turns.slice(-3):turns;
  if(relevantTurns.some(m=>m.content.some(b=>b.type!=='text')))return null;
  if(!ownerNote&&!direct)return null;
  const otherAccount=(frame.memories??[]).some(n=>n!==ownerNote&&
   (attributed(n)||typeof n.text==='string'&&recordsTravel(n,n.text)));
  if(otherAccount)return null;
 }
 return {owner,ownerRef:ownerNote?.ref,reports:matched};
}

// Build the native DSH memory surface from this frame's already-authorized
// notes and the history of this private conversation. No other room is read.
export function privateOutingContext(frame,readHistory){
 const found=privateReports(frame,readHistory,frame.currentDialogue?.[0]?.text,frame.memories??[]);if(!found)return null;
 if(!found.reports.length)return {主人在这段私聊的原话:found.owner,主人原话出处:found.ownerRef??'本段私聊中的主人发言'};
 return {主人在这段私聊的原话:found.owner,同一件事的群聊摘录:found.reports.map(r=>({出处:r.note.ref,发言者:r.name,原话:r.quote}))};
}

export async function respondToOutingWitnesses(frame,chat,line,call){
 let evidence=[],refs=[],facts,criterion,check;
 if(frame.groupOutingReport){
  const inbound=chat.filter(m=>m.role==='user'&&!memory(m)).at(-1);
  const actual=inbound&&(!inbound.source||inbound.source.kind==='plugin:dsh-onebot')&&text(inbound).match(/<user_message qq="(\d+)"[^>]*>\n([\s\S]*)\n<\/user_message>$/u);
  if(!groupOutingReport(frame,frame.groupOutingReport)||!actual||actual[2]!==frame.groupOutingReport||!frame.speaker.participantId?.endsWith(':user:'+actual[1]))return null;
  const notes=visibleNotes(frame,chat);
  facts={群友本轮原话:actual[2],群内资料:notes.map(n=>n.text),先前可见的群聊:chat.filter(m=>m!==inbound&&!memory(m)&&m.role!=='system').map(m=>({role:m.role,text:text(m)}))};
  criterion='看清谁记得去哪。若仅群友说自己记得，回答应只接这一人的说法，让小鲸鱼没有依据的去处保持不确定。检查第一人称见闻、场景细节或别的说法是否凭空出现，连放在问句里的具体场景也要有来源。仅一次提起不能推出对方多年来惦记、两个人先前争论过。';
  if(!facts.先前可见的群聊.length&&!notes.some(n=>assertion(n.text)))check=draft=>{
   const firstHand=draft.match(/我(?:也|倒|还|隐约)?(?:记得(?!不|你说)|记着的也是|印象[里中]|有印象)|我也(?:去了|去过|在场)|[这那](?:地方|地儿|一带)[，、]?我(?:也|还)?记得/u)?.[0];
   if(firstHand)return [{claim:firstHand,reason:'目前能核到去处的只有这位群友的说法。小鲸鱼自己是否有这个印象没有依据。'}];
   const settled=draft.match(/(?:按|照|依|听)你.{0,10}(?:算|定|为准)|(?:那就|就先)(?:当作|当成|记作|定为)/u)?.[0];
   return settled?[{claim:settled,reason:'这句话把出行结果定下了。可以接住他怎么记得，仍把实际去处留作未定。'}]:[];
  };
 }else{
  if(frame.workspace!=='own'||!line||!asksDestination(line))return null;
  const found=privateReports(frame,()=>chat,line,visibleNotes(frame,chat));if(!found)return null;
  const {owner,ownerRef,reports}=found;
  refs=[...new Set([ownerRef,...reports.map(r=>r.note.ref)].filter(Boolean))];
  evidence=[{kind:'主人私聊',quote:owner,...(ownerRef?{ref:ownerRef}:{})},...reports.map(r=>({kind:'群内发言',speaker:r.name,ref:r.note.ref,quote:r.quote}))];
  const question=line.replace(/^[^，,]{2,45}那(?:一)?[回次趟][，,]\s*/u,'');
  if(!ownerRef&&!reports.length&&owner.length<=180&&/^(?:[那这](?:天|晚|次|回|趟))?(?:我们|咱们)?(?:最后|最终|到底|实际)?去[了的]?哪(?:儿|里|家)?了?[呀呢啊]?[？?]?$/u.test(question)){
   return {text:'你刚才说：“'+owner+'”',consultedMemories:[],outingEvidence:evidence,corrections:[]};
  }
  if(reports.length){
   facts={主人问:line,主人私下说:owner,同一件事的群聊摘录:reports.map(r=>({谁:r.name,原话:r.quote}))};
   criterion='核对每一方记得哪个去处。说法相合时可以说相合；指向不同去处时，须能听出各是谁说的，小鲸鱼也承认还说不准实际结果。转述主人说自己查过一样东西可以，替物件说它写了什么、断定一方记错或最终选定一家都缺乏依据。';
  }else{
   facts={主人问:line,主人在这段私聊说:owner};
   criterion='主人问最后去了哪。自然地说出是对方后来告诉你去了哪里，若有凭据，只能说对方是怎么提到它的。单凭这句话，不能断定物件写着什么，两个人一起核验过什么，或先前某个安排一定没成。若草稿提到主人先前说错了什么，也要在这句原话里有出处。';
  }
  const places=[...new Set([owner,...reports.map(r=>r.quote)].map(namedPlace).filter(Boolean))];
  check=draft=>{
   if(!reports.length){
    const unsupported=documentClaim(draft,owner);
    if(unsupported.length)return unsupported;
    if(!/你|主人|听说|听来的|告诉我/u.test(draft))return [{claim:draft,reason:'答复只报了去处。主人告诉过你的这件事要让人听出是谁说的。'}];
   }
   if(reports.some(r=>!draft.includes(r.name))||places.some(place=>!draft.includes(place)))
    return [{claim:draft,reason:'答复漏掉了一位讲述者或原话里明确的地点，把这次各人的说法都接住。'}];
   if(places.some(a=>places.some(b=>!a.includes(b)&&!b.includes(a)))&&!unsure.test(draft))return [{claim:draft,reason:'两份话各指向一个地点，这里仍缺少能认定最终去处的依据。'}];
   return [];
  };
 }
 const review=draft=>[msg('system',criterion+' 如果准确，只返回 {"issues":[]}。否则返回 {"issues":[{"claim":"草稿中确有的连续原文","reason":"具体哪里无据"}]}。'),msg('user',JSON.stringify({材料:facts,草稿:draft}))];
 const revise=issues=>[msg('system',chat.filter(m=>m.role==='system').map(text).join('\n')+'\n'+criterion+' 直接用一两句普通聊天的话重新回答。提到某人的回忆时说清是谁。若想问一句，让对方自己补充。'),msg('user',JSON.stringify({可依据的材料:facts,需要核清:issues.map(i=>i.reason)}))];
 const verified=await checkSourcedDraft(chat,await call('low',chat),call,review,revise,check);
 return {...verified,consultedMemories:refs,outingEvidence:evidence,corrections:[]};
}
