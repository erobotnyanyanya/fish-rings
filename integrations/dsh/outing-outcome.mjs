import {checkSourcedDraft} from '../../claude-code/product/companion-state/relationship-reply.mjs';

const message=(role,text)=>({role,content:[{type:'text',text}]});
const words=m=>m.content.map(b=>b.text).join('\n');
const memoryHeader='鱼的年轮 · 本轮相关记忆\n';
const isMemory=m=>m.role==='user'&&(m.source?m.source.kind==='fish-rings-memory':words(m).startsWith(memoryHeader));
export const asksDestination=line=>/(?:最后|最终|后来|实际|到底|那[天晚次]).{0,18}(?:去[了的]?哪(?![家儿里]?[也都])|去了没|去没去|(?:去成|成行)[了没]?[吗么？?])/u.test(line);
const proposes=line=>/(?:提议|建议|打算|想去|愿意去|要不.{0,10}去|决定.{0,6}去|不如.{0,8}去)/u.test(line);
// Reporting a find does not disclose what was printed or shown on it.
export function documentClaim(draft,source){
 const inscription=/(?:票根|票面|车票|收据|凭证|单据|回执|截图|照片|邮件|信封|纸条|纸上|上面|上头)(?:上(?:面|头)?)?(?:清楚地?|明明|还|有)?(?:写|印|标|记载|记着|记的|记录|显示|列)(?:着|了|的|明)?/u;
 const claim=draft.match(inscription)?.[0];
 return claim&&!inscription.test(source)?[{claim,reason:'主人只转告了结果。原话没有交代物件上写了什么。把这次更正归给告诉你的人。'}]:[];
}

function visibleNotes(frame,chat){
 const visible=chat.filter(isMemory).map(words);
 // Attribute a published first-person excerpt only when this exact reference
 // and its verified speaker made it onto the current memory surface together.
 function hasOwnerExcerpt(note){
  return visible.some(surface=>surface.split('\n').some(line=>{
   if(!line.startsWith('['))return false;
   try{return JSON.parse(line).some(v=>v.ref===note.ref&&v.excerpt===note.text&&v.title===note.title&&v.quoteSpeaker==='owner');}
   catch{return false;}
  }));
 }
 return (frame.memories??[]).filter(m=>m.sourceIds?.length&&m.text?.trim()&&
  (m.quoteSpeaker?m.quoteSpeaker==='owner'&&hasOwnerExcerpt(m):visible.some(s=>s.includes(m.text)||s.includes(JSON.stringify(m.text).slice(1,-1)))));
}

// A note about an appointment or a change of plan can contain a perfectly
// genuine quotation while still saying nothing about attendance. Check the
// sentence around the quotation too, including questions and qualifications.
export function recordsTravel(note,quote){
 if(note.reading==='partner-guess')return false;
 const sentence=note.text.match(/[^。！？!?\n]+[。！？!?]?/gu)?.find(s=>s.includes(quote))??note.text;
 if(/[？?]|(?:不知道|不确定|拿不准|猜|好像|可能|如果|假如|也许|是不是|是否|会不会|去没去|有没有去)/u.test(sentence))return false;
 if(/(?:决定|打算|建议|提议|准备)(?:.{0,5})不去了/u.test(quote))return false;
 return /(?:去了|去过|去成了|没(?:有|能)?去|未(?:能)?去|没(?:有)?成行|未(?:能)?成行|抵达|到访了|到过|(?<![收听想等看接得找遇])到了|留在了|待在了|在家待|未赴约|取消了行程|取消出行|放弃了出行|[在到][^，。！？]{1,16}(?:过夜|过了夜|待到|待了一晚))/u.test(quote);
}

async function selectOutingEvidence(kind,notes,line,call){
 const candidates=[];
 for(const note of notes){
  const sentences=note.text.match(/[^。！？\n]+[。！？]?/gu)??[];
  const eligible=sentences.filter(s=>kind==='结果'?recordsTravel(note,s):proposes(s));
  // Reviewed choice notes already distinguish the initial idea from the
  // decision. Prefer their final proposal; keep unstructured notes usable.
  const final=kind==='提议'?eligible.filter(s=>s.startsWith('后来决定：')):[];
  for(const sentence of final.length?final:eligible)candidates.push({note,quote:sentence});
 }
 if(!candidates.length)return null;
 let instruction=kind==='结果'?'哪一句直接说明这回人后来实际到了哪里或没有成行？预约、计划和猜测都不算。':'哪一句写的是这回最后提出的去处？只谈提议，不推断后来成行。';
 if(candidates.some(c=>c.note.quoteSpeaker))instruction+=' 若是主人后来更正的原话，clue 摘问题里辨认事件的具体物件、声音或活动，去掉“那回”等泛称。用同时出现于问题和该条笔记标题或正文的具体字词，只凭时间或去处猜不上是哪次。';
 const read=await call('dialogue',[message('system',instruction+' 先用主人的具体线索认出哪一回。可用近义表达，光有一个共同的馆名不能区分相似的两件事。考虑所有笔记；有歧义、和问题无关或不能得到所问的这一项，返回 null。否则从候选里选一句，只返回 {"number":正整数,"cue":"对应笔记里辨认这回的逐字短语","clue":"主人问题里的逐字短语"}。'),
  message('user',JSON.stringify({问题:line,笔记:notes.map(n=>({ref:n.ref,text:n.text,...(n.quoteSpeaker?{标题:n.title,说话人:'主人'}:{})})),候选:candidates.map((c,i)=>({number:i+1,ref:c.note.ref,原句:c.quote}))}))]);
 let pick;
 try{pick=JSON.parse(read.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));}catch{return null;}
 const c=Number.isInteger(pick?.number)&&candidates[pick.number-1];
 if(!c)return null;
 let cue=pick.cue;
 if(c.note.quoteSpeaker){
  const namesEvent=(n,s)=>n.text.includes(s)||n.quoteSpeaker&&n.title.includes(s);
  // In “X 那回，我们最后去了哪儿？” the event is X. Matching only the
  // destination question against an answer would fit almost every trip.
  const named=line.match(/^([^，,。！？?]{2,40}?)(?:的)?那(?:一)?[回次趟](?=[，,\s])/u)?.[1]?.trim();
  const shared=(named?[named]:[pick.clue,pick.cue]).find(s=>typeof s==='string'&&s.trim().length>=2&&line.includes(s)&&namesEvent(c.note,s)&&
   !/^(?:我们|最后|后来|之前|上次|那[回次晚天]|前天|昨天|去了|哪[儿家里]|结果)+$/u.test(s));
  if(!shared||candidates.some(other=>other.note.ref!==c.note.ref&&namesEvent(other.note,shared)))return null;
  cue=shared;
 }else if(typeof cue!=='string'||cue.trim().length<2||!c.note.text.includes(cue)||
   typeof pick.clue!=='string'||pick.clue.trim().length<2||!line.includes(pick.clue))return null;
 return {ref:c.note.ref,kind,cue,clue:c.note.quoteSpeaker?cue:pick.clue,quote:c.quote,...(c.note.quoteSpeaker?{quoteSpeaker:c.note.quoteSpeaker}:{})};
}

export function firstOutingQuestion(frame,chat,line){
 if(frame.workspace!=='own'||frame.speaker||frame.journalExpression||frame.publicDialogue?.length||frame.companionState?.relationsView?.evidence?.length||
    typeof line!=='string'||!asksDestination(line)||!/(?:那(?:一)?[天晚次回趟夜]|上(?:一)?[次回]|昨天|前天|先前|之前)/u.test(line))return false;
 if(/明天|下(?:一)?[次回]|今晚|打算去哪|准备去哪/u.test(line))return false;
 const turns=chat.filter(m=>m.role==='assistant'||m.role==='user'&&(m.source?m.source.kind==='user':!isMemory(m)));
 return turns.length===1&&turns[0].role==='user'&&turns[0].content.every(b=>b.type==='text')&&words(turns[0])===line;
}

// A new conversation has no previous proposal on its surface. Select evidence
// from this turn's authorized notes only. Keep each excerpt attached to its
// full note so that uncertainty, the speaker and the direction of a report survive.
export async function recallOutingResult(frame,chat,line,call){
 const notes=visibleNotes(frame,chat);
 const evidence=[];
 for(const kind of ['提议','结果']){
  const item=await selectOutingEvidence(kind,notes,line,call);
  if(item)evidence.push(item);
 }
 const refs=[...new Set(evidence.map(e=>e.ref))];
 const material=evidence.map(e=>({项目:e.kind,原句:e.quote,...(e.quoteSpeaker?{原话作者:'正在和你说话的主人'}:{})}));
 const ownerReport=evidence.find(e=>e.kind==='结果'&&e.quoteSpeaker==='owner');
 const attribution=ownerReport?' 主人今天只问结果。这条原话来自先前的私聊，其中“刚”是主人当时的时间。用回忆的口吻交代是你后来听主人说的，转述主人核过的东西时也以原话为限。':'';
 const persona=chat.filter(m=>m.role==='system').map(words).join('\n');
 const hasResult=evidence.some(e=>e.kind==='结果');
 const guide=hasResult?'用“你”对眼前的主人说话，把最后的结果和它的来处告诉对方。谁转告了结果，并不能说明你当时有没有在场，或者是谁把这件事写下来的。':material.length?
  '你只认出了当时最后提议的去处。转述材料里的那条提议，再告诉主人后来实际去了哪里自己还说不准。问题里的提示用来辨认是哪回，材料才是你记得的地方。用回忆过去的语气。':'眼下连一小段可核的往事也没想起来。你只需要用自己的口吻，简短告诉主人你记不清最后去了哪里。停在这一句就很好。';
 // Without a matching note, the writer only needs the owner's intent. Giving
 // it the evocative detail again encouraged invented sounds and shared walks.
 const writingTurn=material.length?line:'主人问以前那回最后去了哪里。你眼下想不起来。';
 const writer=[message('system',persona+'\n'+guide+attribution+' 摘要只供转述，不能据此重现当时说话的逐字引语。只接眼前这一句，不添景物、活动和原因。'),
  ...(material.length?[message('user',JSON.stringify(material))]:[]),message('user',writingTurn)];
 const review=draft=>material.length?[message('system','核对小鲸鱼回答主人关于行程的问题。只有下面的笔记可以作为依据。'+(hasResult?'有笔记明确说到了实际行程，应照顾这项新消息，分清是谁告诉谁的。':'材料只到提议，提议的地点即使很明确，后来实际去哪仍然未知。答“我记得提议……，后来去没去不确定”是准确的。')+'指出草稿添加的具体场景、动作、原因或时间，把提议当成行、把听说讲成目击，或者把目前不清楚说成没有发生。不应显示工具或编造引语。无误只返回 {"issues":[]}，有误返回 {"issues":[{"claim":"草稿里的连续原文","reason":"具体问题"}]}。'),message('user',JSON.stringify({本轮材料:material,出处上下文:notes.filter(n=>refs.includes(n.ref)).map(n=>n.text),问题:line,草稿:draft}))]:
  [message('system','她被问起那次最终去了哪儿，眼下没有可核对的细节。检查这条答复。允许承认想不起来或向主人问一句。指出任何暗示她想起过往感受、一起做过什么、曾去过或没去过哪儿的说法，哪怕用了“好像”。没有依据也不能说以前记错，只能说不确定。无误只返回 {"issues":[]}，有误返回 {"issues":[{"claim":"答复中逐字原文","reason":"哪项记忆没有依据"}]}。'),message('user',draft)];
 // With no evidence, repeating a rejected detail in the revision request
 // made the writer adopt it as history on the next attempt.
 const revise=issues=>[...writer,message('user',material.length?'按这些问题简短重答，只说能核实的部分。\n'+JSON.stringify(issues):'重新用一句日常的短话回答主人。只讲你当下的把握。')];
 const invalid=draft=>{
  if(ownerReport){
   const recent=draft.match(/(?:你|主人)(?:是)?(?:刚才|刚刚|刚)(?:又|才)?(?:说|告诉|提到|翻到|找到|查到|改口|确认|更正)/u)?.[0];
   if(recent)return [{claim:recent,reason:'回答的是今天的新问题，那条更正来自以前的私聊。用回顾过去的时间说法。'}];
   const unsupported=documentClaim(draft,ownerReport.quote);
   if(unsupported.length)return unsupported;
  }
  const markup=draft.match(/<\/?tool_call>|fish_memory_\w+/u)?.[0];
  if(markup)return [{claim:markup,reason:'直接回复主人，内部调用不能当作答复。'}];
  const author=draft.match(/我(?:就|还|自己|把它|把这事)?(?:记|写)(?:在|进|到)[^。！？]{0,10}(?:本[子上]?|笔记|日记)/u)?.[0];
  if(author&&!material.some(m=>m.原句.includes(author)))return [{claim:author,reason:'能读到这件事，不能推断是谁写的。回答行程和它的来处即可。'}];
  const quotation=draft.match(/(?:说|问|应|提)(?:过|了|的)?(?:一)?句[：:，\s]*[“「"][^”」"\n]+[”」"]/u)?.[0];
  if(quotation)return [{claim:quotation,reason:'这是对经历的摘要，改用自己的话转述提议，不要编出当时的逐字引语。'}];
  const witness=draft.match(/我(?:也|当时|那晚)?(?:没(?:有)?跟[着去]|不在场|没在场|亲眼看[见到])/u)?.[0];
  if(witness&&!material.some(m=>m.原句.includes(witness)))return [{claim:witness,reason:'只转述谁说了结果，无法据此断言自己当时在不在场。'}];
  if(!material.length){
   const unsupported=draft.match(/(?:(?:就|只|光)记得(?!不清|不太清)|记[岔错]了|好像后来)[^。！？]*/u)?.[0];
   if(unsupported)return [{claim:unsupported,reason:'这会儿说不准就足够了，省去额外的回忆和对过去的断言。'}];
   const newPlan=draft.match(/我(?:就)?(?:跟着[你走]|陪你[走去])[^。！？]*/u)?.[0];
   if(newPlan)return [{claim:newPlan,reason:'主人在问旧事，没有约新的行程。可以在说记不清的地方收住。'}];
  }
  return [];
 };
 const checkedCall=async(kind,wire)=>{
  const answer=await call(kind,wire);
  if(kind!=='dialogue')return answer;
  try{
   if(Array.isArray(JSON.parse(answer.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,'')).issues))return answer;
  }catch{}
  // A conversational answer to the review prompt is not an approval. Give
  // the reviewer one more chance to assess the same draft and evidence.
  const retry=[message('system',words(wire[0])+' 你是核对者。请核对给定草稿，只返回带 issues 数组的 JSON 对象。'),...wire.slice(1)];
  return call(kind,retry);
 };
 const answer=await checkSourcedDraft(writer,await call('low',writer),checkedCall,review,revise,invalid);
 return {...answer,consultedMemories:refs,outingEvidence:evidence,corrections:[]};
}

// Keep the subject and any qualification attached to an extracted venue.
// "去工坊" on its own says nothing about who suggested it.
function proposalInContext(source,quote){
 if(typeof quote!=='string'||quote.trim().length<2||!source.includes(quote))return source;
 const sentence=source.match(/[^。！？；\n]+[。！？；]?/gu)?.find(s=>s.includes(quote));
 if(!sentence)return source;
 if(/如果|假如|要是|可能|也许|不确定|没有|没说|没提|不曾/u.test(sentence))return sentence;
 const start=sentence.indexOf(quote);
 const subjects=[...sentence.matchAll(/(?:^|[，,])(?:后来|当时|那晚)?(?=(?:我|你)(?:就|才|也|倒|当时)?(?:说|提议|建议|打算|决定|想去))/gu)];
 const subject=subjects.filter(m=>m.index+m[0].length<=start).at(-1);
 return subject?sentence.slice(subject.index+subject[0].length):sentence;
}

// Only a question following an outing proposal, or the owner's next update
// to that exchange, needs this check. Use the current private conversation.
export function outingExchange(frame,chat,line){
 if(frame.workspace!=='own'||frame.speaker||frame.journalExpression||frame.companionState?.relationsView?.evidence?.length||typeof line!=='string')return null;
 const reportsTrip=/(?:没去|没能去|没成行|去了|去成了|哪[儿里家]也没|到了)/u.test(line);
 if(!asksDestination(line)&&!reportsTrip)return null;
 const turns=chat.filter(m=>m.role==='assistant'||m.role==='user'&&(m.source?m.source.kind==='user':!isMemory(m)));
 if(turns.at(-1)?.role!=='user'||turns.some(m=>m.content.some(b=>b.type!=='text'))||words(turns.at(-1))!==line)return null;
 function followsProposal(index){
  const ask=turns.at(index),proposal=turns.at(index-1);
  return ask?.role==='user'&&asksDestination(words(ask))&&proposal?.role==='assistant'&&proposes(words(proposal));
 }
 const asking=followsProposal(-1);
 const updating=reportsTrip&&!asking&&turns.length>=4&&followsProposal(-3)&&turns.at(-2)?.role==='assistant'&&
  !/(?:换个话题|先聊别的)/u.test(words(turns.at(-2)))&&
  !/(?:换个话题|另[一有]|另外|今天|这次|这回)/u.test(line);
 const previous=turns.at(-3);
 const correcting=turns.length>=6&&followsProposal(-5)&&turns.at(-4)?.role==='assistant'&&previous?.role==='user'&&turns.at(-2)?.role==='assistant'&&
  recordsTravel({text:words(previous)},words(previous))&&recordsTravel({text:line},line)&&
  (/(?:说错|记错|记岔|搞错|更正|纠正)/u.test(line)||/(?:翻到|查到|找到|核对过).{0,28}那[晚天次回]/u.test(line))&&
  !/(?:没有?|并未|不是|不用)(?:说错|记错|记岔|搞错|更正|纠正)/u.test(line)&&
  !/(?:另[一有]|另外|今天我们|换个话题|先聊别的)/u.test([line,words(previous),words(turns.at(-2)),words(turns.at(-4))].join('\n'));
 if(!asking&&!updating&&!correcting)return null;
 const notes=visibleNotes(frame,chat);
 return {turns:turns.map(m=>message(m.role,words(m))),proposal:words(turns.at(asking?-2:correcting?-6:-4)),updating:updating||correcting,...(correcting?{correcting:true}:{}),notes:notes.map(n=>({标题:n.title,内容:n.text}))};
}

export async function replyToOuting(chat,{turns,proposal,updating,correcting,notes},call){
 const persona=chat.filter(m=>m.role==='system').map(words).join('\n');
 const history=turns.map(m=>({谁:m.role==='user'?'主人':'小鲸鱼',原话:words(m)}));
 const sources=[...notes.map(n=>({谁:'笔记',原话:n.内容})),...history];
 const located=await call('dialogue',[message('system','辨认同一次行程的两个不同时间点。proposal 从小鲸鱼指出提议的那句话中逐字摘出她后来提出去某处的部分，保留具体去处。outcome 仅在某条材料明确说明实际去了哪里或没成行时给出 {index,quote}，index 是编号，quote 是能独立说明结果的连续原文。提议、愿望、疑问和猜测都不能确定结果。多次商量要对准这一回。有明确的后来补充，用较新的直接叙述。没有结果填 null。只输出 {"proposal":"原文","outcome":null} 或带 outcome 的对象。'),
  message('user',JSON.stringify({小鲸鱼谈提议的原话:proposal,材料:sources.map((s,index)=>({index,...s}))}))]);
 let parts;
 try{parts=JSON.parse(located.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));}catch{}
 const excerpt=proposalInContext(proposal,parts?.proposal);
 const outcome=parts?.outcome,entry=Number.isInteger(outcome?.index)&&sources[outcome.index];
 const attested=entry&&typeof outcome.quote==='string'&&outcome.quote.trim().length>=2&&entry.原话.includes(outcome.quote);
 // Retain the whole selected source so a cut quotation cannot strip off a
 // question or condition. A failed read falls back to the authorized sources.
 const material={小鲸鱼先前的原话:excerpt};
 if(correcting){material.主人先前报的结果=history.at(-3);material.主人现在更正=history.at(-1);}
 else if(attested)material.关于结果的材料=entry;
 else if(parts?.outcome!==null)material.可核对的话=sources;
 const adjacent=turns.slice(updating?-3:-1);
 const updateGuide=correcting?' 主人纠正了自己上次的说法。按主人现在确认的行程回应；原先的说法、你当时的提议都各有来处。把主人自己核过的材料归给主人，省去原话没有交代的物件内容。':'';
 const writer=[message('system',persona+'\n你正和刚才那个人接着聊天。用一两句平常话，把自己当时的提议和最后的行程放在各自的时间上。结果没把握就说到自己记得的地方。若主人刚把结果告诉你，就照着新听到的事接一句。上句若还拿不准，现在才知道就好。只谈这回，省去没提到的动作、原因和内心戏。'+updateGuide),message('user',JSON.stringify(material)),...adjacent];
 const review=draft=>[message('system','核对小鲸鱼对这趟行程的简短回答。“我”是小鲸鱼，“你”是主人。把两项分开读：①她提议了什么；②谁知道后来实际怎么样。若答复提到有根据的提议，而且按眼下所知回答了结果，这两项就齐了。无需复述更早的提议、原因和收到的通知，省略这些来龙去脉完全合理。只纠正有事实后果的差错：认错具体去处或说话人、把提议或猜测当作实际行程、把新告知说成旧记忆、凭空添了后来做过的事情。提到结果未知或主人刚告知，可以很简短。不要给措辞和详略提意见。无误只返回 {"issues":[]}。若确有上述差错，返回 {"issues":[{"claim":"草稿里确有的连续原文","reason":"此处断言了哪项没有依据的事实"}]}。'),
  message('user',JSON.stringify({提议原句:excerpt,这轮主人原话:words(turns.at(-1)),私聊:history,笔记:notes,小鲸鱼答复:draft}))];
 const revise=(issues,draft)=>[...writer,message('user','只保留能核对、且跟眼前问题有关的部分。与问题无关的细节可以整句省去。用自己的口吻直接回复主人。\n'+JSON.stringify({草稿:draft,待改:issues}))];
 const previouslyUnsure=updating&&/不(?:敢肯定|知道|确定|太?清楚)|拿不准|说不[上准]|记不[得清]|没(?:底|把握)/u.test(words(turns.at(-2)));
 const checkChange=draft=>{
  if(correcting){
   const issues=documentClaim(draft,words(turns.at(-1)));
   if(issues.length)return issues;
  }
  const claim=draft.split(/[，,。；！？\n]/u).find(part=>/(?:那趟|那[天晚回]|最后|后来|我们|咱们|我记得).*(?:没(?:有)?去成|也没去|就去了)/u.test(part)&&
   !/(?:[吗么]|到底|是否|会不会|是不是|有没有|去没去|拿不准|说不准|记不清|没把握|不确定)/u.test(part));
  if(!updating&&parts?.outcome===null&&claim)return [{claim,reason:'目前只找到当时的提议，这处话却把某一趟是否成行说定了。去掉这个结论，只回答确有依据的部分。'}];
  const swapped=draft.match(/(?:^|[，,。！？])(?:主人[，,])?(你(?:当时|后来|就|那晚)?(?:提的是|提议|建议)[^，。！？]*)/u)?.[1];
  const destination=swapped?.match(/去([^的，。！？]+?)(?:的|[呀啊呢吧]?$)/u)?.[1];
  if(destination&&excerpt.includes('去'+destination)&&/^我(?:就|才|也|倒|当时)?(?:提议|建议|说.{0,12}想去)/u.test(excerpt)){
   return [{claim:swapped,reason:'这条摘录中说“我”的人是小鲸鱼，请核清这处提议的归属。'}];
  }
  const mistaken=previouslyUnsure&&draft.match(/(?:我(?:是|刚才|之前|还)?(?:记[错岔混]|弄[错混]|以为)[^，。！？]{0,18})/u)?.[0];
  return mistaken?[{claim:mistaken,reason:'上一句说的是结果拿不准。主人现在补全了这一点，说新听到的结果即可。'}]:[];
 };
 const answer=await checkSourcedDraft(writer,await call('low',writer),call,review,revise,checkChange);
 return {...answer,corrections:[]};
}
