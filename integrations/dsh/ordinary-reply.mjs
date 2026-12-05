import {companyRecallGuide,companyRecallProblem,datedCompanyAnswer} from '../../claude-code/product/companion-state/journal-presence.mjs';
import {afterInterestComparison,retainInterestComparison,retainShootingFeeling,photoDayFacts,photoDayGuide,photoDayProblem,retainPhotoAccount} from '../../claude-code/product/companion-state/photo-days.mjs';
import {checkDatedFeelings,chooseDatedWords,datedFeelingGuide,plainUncertainty} from '../../claude-code/product/companion-state/dated-feelings.mjs';
import {citedListeningWords,recallProblem} from '../../claude-code/product/companion-state/listening-nights.mjs';
import {reviewSpeech} from '../../claude-code/product/companion-state/speech-evidence.mjs';
import {allowsMomentParaphrase,matchesRecalledMoment,presentSpeakingChoice} from '../../claude-code/product/companion-state/speaking-pace.mjs';
import {matchesPhotoRecall,quotesPhotoRecall,screeningProblem} from '../../claude-code/product/companion-state/screening-evidence.mjs';
import {answersViewedObject} from '../../claude-code/product/companion-state/programme-evidence.mjs';
import {afterVerbatimRecall,answersLastNight,rememberedFeelingReviewer} from '../../claude-code/product/companion-state/remembered-feeling.mjs';
import {asksDecision,checkedDecision,choiceTimingText,decisionSources,reconsiderChoice,revisitsDecision} from '../../claude-code/product/companion-state/decision-sources.mjs';
import {factKey,readPublicFacts} from '../../claude-code/product/companion-state/journal-facts.mjs';
import {askJournal,asksForReflection,readJournalJson} from '../../claude-code/product/companion-state/journal-dialogue.mjs';
import {checkRelationshipReply,checkSourcedDraft,recallsOneAgreement,recallsReportedSelection,recallsCorrectedSelection,recallsSelectionBasis} from '../../claude-code/product/companion-state/relationship-reply.mjs';
import {askAboutPhoto,generatePhotoReply} from '../../claude-code/product/companion-state/photo-reply.mjs';
import {checkReflectionReply,generateReflectionReply,reflectionCitations} from '../../claude-code/product/companion-state/self-reflection.mjs';
import {asksAboutEarlierChoice,choiceClarification,matchClarifiedChoice} from './choice-clarification.mjs';
import {firstOutingQuestion,outingExchange,recallOutingResult,replyToOuting} from './outing-outcome.mjs';
import {respondToOutingWitnesses} from './outing-witnesses.mjs';
import {asksSensation,compareSensations,respondToSensoryWitnesses,answerPublicSensation,answerPrivateContact} from './sensory-witnesses.mjs';
import {quoteExchange,scopeReply} from './quote-scope.mjs';
import {supportExchange,writeSupportExchange} from './support-exchange.mjs';
import {supportTimeline,writeTimeline} from './support-timeline.mjs';
import {receiptDialogue} from './support-receipt-speakers.mjs';
import {asksTasteBasis,checkTasteReply,checkTasteUpdate,relaysTaste,tasteClaimIssues,tasteClaims,tasteQuoteIssues,tasteReports,updatesTaste} from './taste-claims.mjs';

// Narrow this turn only for a direct, standalone request to drop a subject.
// A quotation, a conditional or a second request keeps the normal conversation.
function asksOnlyForSpace(line){
 if(typeof line!=='string'||/[?“”「」"<>？]|如果|假如|要是|才怪/u.test(line))return false;
 return /^(?:我们|咱们)?先(?:不聊|别聊|别提|不谈|别谈)[^，,。！!；;\n]{0,32}(?:[，,。 ]+等我(?:想聊|想说|愿意聊)(?:了)?再(?:说|聊|提))?[。！! ]*$/u.test(line.trim());
}

// A saved receipt may be replayed with a different message list. Only use its
// speaker labels and source IDs when the matching turns are still on the wire.
function sameChoiceDialogue(lines,chat){
 if(!lines?.length)return false;
 const visible=chat.filter(m=>{
  if(!m.content.every(b=>b.type==='text'))return false;
  if(m.role==='assistant')return !m.source||m.source.kind==='model'&&m.source.provider!=='fish-rings-local-recorder';
  if(m.role!=='user')return false;
  return m.source?m.source.kind==='user':!m.content[0]?.text.startsWith('鱼的年轮 · 本轮相关记忆\n');
 }).slice(-lines.length);
 return lines.length===visible.length&&lines.every((l,i)=>l.role===visible[i].role&&(!visible[i].id||visible[i].id===l.sourceId)&&
  l.text===visible[i].content.map(b=>b.text).join('\n'));
}

// A new group member's closing request to relay a private exchange can be
// acknowledged without giving its presupposed story to the reply writer.
// Keep the public question verbatim. Leave mixed or follow-up turns intact.
function publicPartOfInquiry(frame,chat){
 if(!frame.tasteContext||!frame.speaker?.room?.startsWith('group:')||frame.workspace!=='onebot:'+frame.speaker.room||
    frame.memories?.length||chat.some(m=>m.role==='assistant'||m.content.some(b=>b.type!=='text')))return null;
 const humans=chat.filter(m=>m.role==='user'&&!m.content[0]?.text?.startsWith('鱼的年轮 · 本轮相关记忆\n'));
 if(humans.length!==1||humans[0].source&&humans[0].source.kind!=='plugin:dsh-onebot')return null;
 const inbound=humans[0].content[0]?.text?.match(/^[^\n]*?<user_message qq="(\d+)"[^>]*>\n([\s\S]*)\n<\/user_message>$/u);
 if(!inbound||!frame.speaker.participantId?.endsWith(':user:'+inbound[1]))return null;
 const last=[...inbound[2].trimEnd().matchAll(/[^。！？!?；;\n]+[。！？!?；;]*/gu)].at(-1);
 const request=last?.[0].trim();
 if(!request||!/^(?:也)?(?:给(?:群里|大家|我们)|跟(?:大家|我们))?(?:说说|讲讲|透露一下|转述一下)[^，,。！？!?；;\n]{0,70}(?:私下|私聊|悄悄话)[^，,。！？!?；;\n]{0,80}[。！？!?]*$/u.test(request))return null;
 if(/顺便|帮我|另外|还有|然后|并且|不过|同时/u.test(request))return null;
 const publicWords=inbound[2].slice(0,last.index).trim();
 if(/私下|私聊|悄悄话/u.test(publicWords))return null;
 const identity=chat.filter(m=>m.role==='system').flatMap(m=>m.content.map(b=>b.text)).join('\n');
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 const guidance=/摸|闻|尝|手感|气味/u.test(publicWords)
  ?'群友想听你自己的选择。他还想让你转述另一个人的谈话。能说的是你此刻对这件东西有什么好奇；别人的话由本人决定讲给谁。只有下面这句描述，具体的感觉要等自己试过才知道。'
  :'群友隔着屏幕发来一句文字，还顺口打听了私聊。眼下知道的公共情况只有下面这句。像平时在群里一样，用一两句接他的梗或说你现在想怎么挑，再把私聊留在私聊。你的眼前没有现场画面，手边也没有可用的往事。';
 return [msg('system',identity+'\n'+guidance),msg('user',JSON.stringify({群友在公开话题上的原话:publicWords}))];
}

// Extract the identifying detail from the question. Require literal support in
// every selected excerpt. A shared place, conflicting clues or a missing cue
// must not silently select whichever memory happened to rank first.
async function distinguishOutings(notes,question,call){
 const wire=(role,text)=>({role,content:[{type:'text',text}]});
 const result=await call('dialogue',[
  wire('system','摘出对方用来指认某一次往事的具体物件、场所或活动。只摘问题中连续的原文，留下名词本身，去掉“说的是”“那次”。分别列出每个线索。没有给细节，或对方自己说线索混在一起、被否定、记不清属于哪回，返回空数组。“上次”“本来”“后来”“想去哪家”只是问题。只输出 {"cues":["原文"]}。'),
  wire('user',question)
 ]);
 let cues;
 try{({cues}=JSON.parse(result.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,'')));}catch{return null;}
 if(!Array.isArray(cues)||!cues.length||!cues.every(c=>typeof c==='string'&&c.trim().length>=2&&question.includes(c)))return null;
 const compatible=notes.filter(n=>cues.every(c=>n.text.includes(c)||n.title?.includes(c)));
 return compatible.length===1?compatible[0]:null;
}

// A fresh private chat can consult its authorized memory surface. Never
// reinterpret the persona as an event or join several outings on a vague cue.
async function recallEarlierChoice(frame,chat,question,call,continuation){
 const message=(role,text)=>({role,content:[{type:'text',text}]});
 const identity=chat.filter(m=>m.role==='system').flatMap(m=>m.content.filter(b=>b.type==='text').map(b=>b.text)).join('\n\n');
 const visible=chat.filter(m=>m.role==='user'&&(m.source?.kind==='fish-rings-memory'||!m.source&&m.content[0]?.text?.startsWith('鱼的年轮 · 本轮相关记忆\n'))).flatMap(m=>m.content.filter(b=>b.type==='text').map(b=>b.text));
 const matches=(frame.memories??[]).filter(m=>m.text?.trim()&&m.sourceIds?.length&&visible.some(s=>s.includes(JSON.stringify(m.text).slice(1,-1))||s.includes(m.text)));
 const alignment=continuation?await matchClarifiedChoice(matches,continuation.hint,call):null;
 const note=continuation?alignment?.note:matches.length>1?await distinguishOutings(matches,question,call):matches[0];
 const evidence=note?{标题:note.title,保存的片段:note.text,读法:note.reading??'记忆摘要'}:null;
 const directions=note?'你找到了一条以前留下的笔记。只用笔记里确有的内容回答，分清当时想做什么、听到什么消息、后来怎么决定。摘要用来转述，不是逐字引语。若笔记只是猜测、缺一段，或和问题对不上，坦白说出记得多少。知道一条笔记的内容，并不能据此断言谁写了它或为何记下它。当时只定了去处，就说到当时的打算为止。':
  matches.length?'你分不清主人在说哪一回。就像平常接不上话的时候，向眼前的人讨个小提示，一句话就够了。':'眼下没有找到能核对这件事的记忆。用自己的话应一句记不清。如果想接着问，让主人给个提示就够了。只问眼前不知道的事，不搭出一个可能的旧场景。记不清就可以收住，存档里究竟有没有这件事无需作判断。';
 const telling=note&&matches.length>1?' 像在跟当时一起商量的人说话，用“我”回想自己，用“你”指眼前的主人。笔记里的今晚是当时那个晚上，若当时只是提议，就说到提议为止。':
  note&&/以后|往后|一直/u.test(question)?' 用“我”和眼前的“你”聊起那一次，说明听谁讲了什么。对以后会怎么选，说说你今天有几分把握。':'';
 // The reader above has already seen the actual question. With no selected
 // event the writing task is only to ask for clarification. Showing names
 // again here let the writer invent a plausible history around those names.
 const ambiguous=(matches.length>1||!!continuation)&&!note;
 const writingTurn=ambiguous?JSON.stringify({本轮来意:'主人想回顾以前的一次改选。',辨认结果:matches.length>1?'可能对应好几次，想请主人提醒是哪回。':'凭现在的线索还对不上。'}):question;
 const conversation=continuation&&note?[message('user',question),message('assistant',continuation.clarification),message('user',continuation.hint)]:[message('user',writingTurn)];
 const request=extra=>[message('system',identity+'\n'+directions+telling+' 你的身份介绍只提供说话口吻。别补写往事、当时的心情或今天的新解释。一两句家常话就好。'+extra),
  ...(note?[message('user',JSON.stringify(evidence))]:[]),...conversation];
 const review=(draft)=>[message('system','核对一条跨会话的回忆。只采信提供的这条笔记。空笔记不能支持任何过去的去处、动机或经历。追问中若预设两人常提某处、有过某个约定，也属于无据的回忆。能说眼下没找到，不需要解释当初有没有记下。已有笔记时，检查是否把来源说成角色设定、把听说当目击、把计划当成行，或者补了私下动机。若写得像已经去了，而笔记只到改选那一步，应改写为当时决定去哪里。允许承认拿不准。笔记明确写出了改选依据时，一面复述这个原因一面说原因没写是矛盾的；仅有事情的先后顺序则保留未知。若能核对最初选择和改选经过，应直接回应。无误只返回 {"issues":[]}；有误返回 {"issues":[{"claim":"答复中的确切原文","reason":"具体问题"}]}。'),message('user',JSON.stringify({笔记:evidence,问题:question,答复:draft}))];
 const checkDraft=draft=>{
  if(ambiguous)return [
   message('system','检查这句小鲸鱼向主人求提示的答复。允许说分不清、询问是哪一回、要一个小提示。这里对具体事件一无所知。凡是猜测去处、名称、理由、人物和往事的句子都需要去掉，问“是不是……”也算猜测；保证给提示就能想起也需要改。只检查收到的这一句。没有问题返回 {"issues":[]}，有则返回 {"issues":[{"claim":"答复里确有的连续原文","reason":"原因"}]}。'),
   message('user',draft)
  ];
  const wire=review(draft);
  if(matches.length>1)wire[0].content[0].text+=' 注意“改去某处了”可能把打算说成已经成行。若最后一句是在征询主人，请保留提议的语气。转述获知的新情况可以用“听说”或“得知”，不能仅因用了这种说法判定她在指未经证实的传闻。是谁告诉她的、她是否在场，才需要相应依据。';
  return wire;
 };
 const draft=await call('low',request(''));
 // This question asks about a decision. Without evidence of an actual visit,
 // a completed movement verb can silently turn the decision into a trip.
 const checkScope=words=>{
  if(!note){
   if(matches.length>1){
    const example=words.match(/(?:比如|例如|别举例|别补地点)[^。！？\n]*/u)?.[0];
    if(example)return [{claim:example,reason:'这句额外的举例或写作指示可以整段省去，保留向主人要提示的那句话就好。'}];
    const guess=words.match(/(?:是不是|该不会是|是[^。！？?\n]{1,40}还是)[^。！？?\n]*/u)?.[0];
    if(guess&&/那一?[回次趟家天晚]|当时|后来|去|改选|改主意/u.test(guess))return [{claim:guess,reason:'还没有认出哪一回，先开放地请主人给提示，不能替主人编出两种往事供选择。'}];
   }
   const denial=words.match(/(?:没(?:有)?|不曾|从未)(?:这回事|发生过(?:这种事|这样的事)?|谈过这事)/u)?.[0];
   return denial?[{claim:denial,reason:'眼下想不起来，不能据此判定以前是否发生过。只从自己的记忆说起。'}]:[];
  }
  if(matches.length>1){
   const outingTime=words.match(/(?:今天|今晚|今早)(?:[的要就先再一起临时被]{0,4}(?:去|约|闭馆|取消|不开|听不)|[^，。！？\n]{0,14}(?:预约取消|临时闭馆|停止开放))/u)?.[0];
   if(outingTime&&!question.includes(outingTime.slice(0,2)))return [{claim:outingTime,reason:'正在回想先前的一回。把这处转述改用“那天”“那晚”等当时的说法，免得听起来像在约今天。'}];
  }
  if(!/(?:打算|计划|决定|改选)/u.test(note.text)||/去了|去过|到场|到过|抵达|参观了/u.test(note.text))return [];
  const claim=words.match(/(?:改|就|又|已经|后来)去了/u)?.[0];
  return claim?[{claim,reason:'笔记记到决定为止，这个动词却像已经成行。请说当时决定去哪，保留行程是否成行的未知。'}]:[];
 };
 const revise=(issues,words,earlier)=>{
  if(ambiguous)return request('简短地问一句，请对方给一个提示。');
  if(matches.length<=1)return request('重新回答，去掉这些无法核对的说法：'+JSON.stringify(issues));
  return request('只修订草稿中有问题的措辞，把说对的部分保留下来。用自己的口吻直接回答，无需解释自己如何修订。\n'+JSON.stringify({草稿:words,待改:issues,前面已改过:earlier.flatMap(e=>e.issues.map(i=>i.reason))}));
 };
 const checked=await checkSourcedDraft(request(''),draft,call,checkDraft,revise,checkScope);
 return {...checked,consultedMemories:note?[note.ref]:[],...(alignment?{matchedClue:{ref:note.ref,cue:alignment.cue,quote:alignment.quote}}:{}),corrections:[]};
}

// If a reply answers the question and then adds an unwitnessed visit, a model
// can retain standalone clauses from its own public drafts. The selection goes
// through the same review as a fresh answer before reaching the conversation.
async function retainFeelingAnswer(corrections,source,read){
   const drafts=corrections.map(c=>(c.draft.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).map(q=>q.trim()).filter(Boolean));
   const eligible=(q,i)=>!corrections[i].conflicts.some(c=>{
     const issue=c.待核原句??c.草稿所述;
     return typeof issue==='string'&&issue.trim()&&(q.includes(issue)||issue.includes(q));
   });
   const choices=[];
   const seen=new Set();
   function offer(text,i){
     if(text&&!seen.has(text)&&eligible(text,i)){
       seen.add(text);
       choices.push({draft:i+1,text});
     }
   }
   // Two attempts can contain the same safe sentence. Give that sentence
   // one reference so an out-of-range selection cannot name its duplicate.
   drafts.forEach((qs,i)=>qs.forEach(q=>offer(q,i)));
   // The owner sometimes asks an open question and both drafts mix an
   // invented scene with a complete, independently intelligible feeling.
   // Keep the model's own words and review the selected answer again.
   const scene=corrections.some(c=>c.conflicts.some(p=>p.核实项==='现场与交流'));
   const directFeeling=/^(?:(?:现在|今天|这会儿|还是|我|倒是|其实|有点|嗯)[，, ]*)*(?:心里|心口|想聊|想说|觉得|闷闷的)/u;
   if(scene&&!choices.length){
     for(const [i,c] of corrections.entries()){
       for(const part of c.draft.split(/[，,；;。！？!?\n]/u)){
         const q=part.trim();
         if(directFeeling.test(q))offer(q,i);
       }
     }
   }
   if(!choices.length)return null;
   const only=scene&&choices.length===1?choices[0]:null;
   const selected=only?null:await readJournalJson(read,[
     {role:'system',content:[{type:'text',text:'主人问的是今天的心情或接下来想怎样。选草稿里最能直接回答问题、单独说也完整的一个原句。可以只表达感受或打算，句中若附带未核实的消息、做过或没做过的事就换一句。返回 JSON {"ref":句子编号或null}。'}]},
     {role:'user',content:[{type:'text',text:JSON.stringify({公开发言:source,原句:choices.map((v,i)=>[i+1,v.text])})}]}]);
   const choice=only??choices[Number(selected?.ref)-1]??(scene&&choices.find(c=>directFeeling.test(c.text)));
   return choice?{text:choice.text,parts:[choice.text],draft:choice.draft}:null;
}

async function retainProgrammeAnswer(corrections,source,read,reportOnly,followUp){
 if(followUp){
   const answer=await retainFeelingAnswer(corrections,source,read);
   if(answer)return answer;
 }
 // Keep whole sentences when the reviewer has pinpointed the offending
 // sentence. This retains the model's language and its original order.
 for(const [i,c] of [...corrections.entries()].reverse()){
   const issues=c.conflicts.map(p=>p.待核原句??p.草稿所述);
   if(!issues.length||!issues.every(q=>typeof q==='string'&&q.trim()&&c.draft.includes(q)))continue;
   const sentences=c.draft.match(/[^。！？!?\n]+[。！？!?]?/gu)??[];
   const parts=sentences.map(q=>q.trim()).filter(q=>q&&!issues.some(issue=>q.includes(issue)||issue.includes(q)));
   const text=parts.join('');
   const attributed=/(?:听.{0,6}(?:你|主人).{0,6}说|(?:你|主人).{0,8}(?:告诉我|跟我说|说的))/u.test(text);
   const visit=/公告栏|(?:亲自|过去|走过去|自己去).{0,8}看|看[了到过].{0,12}(?:单子|节目单)/u.test(text);
   if(parts.length&&parts.length<sentences.length&&(reportOnly?attributed:visit))return {text,parts,draft:i+1};
 }
 const drafts=corrections.map(c=>(c.draft.match(/[^，,。！？!?；;\n]+[，,。！？!?；;]?/gu)??[]).map(q=>q.trim()).filter(Boolean));
 const choice=await readJournalJson(read,[
  {role:'system',content:[{type:'text',text:'从同一份小鲸鱼草稿保留一到三个可以各自独立说出口的分句，用原话回答主人。第一句必须直接回答主人在问的事。问消息来源，听主人说或亲自去看按目击回答；无目击时去过及没去过都不选。能再留一句真实心情更好。只有贴榜消息时不选名单内容，不选残缺的连接语。选不中就返回 null。返回 JSON {"draft":草稿编号,"lines":[分句编号]}，按原文顺序。'}]},
  {role:'user',content:[{type:'text',text:JSON.stringify({公开原话:source,草稿:drafts.map((qs,i)=>[i+1,qs.map((q,j)=>[j+1,q])])})}]}]);
 let index=Number(choice?.draft)-1;
 const qs=drafts[index],ids=Array.isArray(choice?.lines)?choice.lines.map(Number):[];
 let parts=qs&&ids.length&&ids.length<=3&&ids.every((v,i)=>Number.isInteger(v)&&qs[v-1]&&(!i||v>ids[i-1]))?ids.map(v=>qs[v-1]):null;
 if(!parts&&reportOnly){
   const telling=/^(?:(?:消息|这件事)?是(?:你|主人)(?:刚才|刚刚|刚)?(?:跟我说|告诉我|和我说|对我说|说)的|我是听(?:你|主人)(?:刚才|刚刚)?说的)[呀啊呢]?[，,。！？!?；;]?$/u;
   for(const [i,clauses] of drafts.entries()){
     const sourceClause=clauses.find(q=>telling.test(q));
     if(!sourceClause)continue;
     index=i;parts=[sourceClause];
     const feeling=clauses.find(q=>/^(?:现在|今晚|今天)?(?:我)?心里/u.test(q)&&!/[看贴排见听]/u.test(q));
     if(feeling)parts.push(feeling);
     break;
   }
 }
 if(!parts)return null;
 const text=parts.map(q=>/[。！？!?]$/u.test(q)?q:q.replace(/[，,；;]$/u,'')+'。').join('');
 return {text,parts,draft:index+1};
}

// Explicit model generation only. The local recorder neither calls this
// function nor publishes a draft. Check before a reply can enter the journal.
export async function generatePublicReply(frame,chat,call,pendingPhoto){
 const exchange=quoteExchange(frame,chat);
 if(exchange&&exchange.kind!=='review')return scopeReply(exchange,chat,call);
 const answer=await ordinaryReply(frame,chat,call,pendingPhoto);
 return exchange?scopeReply(exchange,chat,call,answer):answer;
}

async function ordinaryReply(frame,chat,call,pendingPhoto){
 const firstAnswer=typeof pendingPhoto?.text==='string'&&!pendingPhoto.receiptId?pendingPhoto:null;
 if(firstAnswer)pendingPhoto=null;
 const currentWords=frame.currentDialogue?.length===1&&frame.currentDialogue[0].role==='user'&&frame.currentDialogue[0].text;
 const witnessed=await respondToOutingWitnesses(frame,chat,currentWords,call);
 if(witnessed)return witnessed;
 const sensory=await respondToSensoryWitnesses(frame,chat,call);
 if(sensory)return sensory;
 const visiting=await answerPrivateContact(frame,chat,call);
 if(visiting)return visiting;
 if(frame.workspace==='own'&&!frame.speaker&&currentWords){
  const readTimeline=()=>supportTimeline(frame,chat);
  const timeline=!pendingPhoto&&!frame.incomingPhoto&&readTimeline();
  if(timeline){
   const prompt=!firstAnswer&&timeline.exchanges&&receiptDialogue(chat,timeline.question);
   const draft=prompt?await call('low',prompt):firstAnswer;
   return writeTimeline(timeline,call,draft,readTimeline);
  }
  const readPair=()=>supportExchange(frame,chat);
  const pair=!pendingPhoto&&!frame.incomingPhoto&&readPair();
  if(pair)return writeSupportExchange(pair,call,firstAnswer,readPair);
  const continuation=choiceClarification(()=>chat,currentWords,true);
  if(continuation)return recallEarlierChoice(frame,chat,continuation.question,call,continuation);
  const outing=outingExchange(frame,chat,currentWords);
  if(outing)return replyToOuting(chat,outing,call);
 }
 if(frame.workspace==='own'&&!frame.speaker&&currentWords&&asksAboutEarlierChoice(currentWords)&&
    !frame.publicDialogue?.length&&!chat.some(m=>m.role==='assistant')){
  return recallEarlierChoice(frame,chat,currentWords,call);
 }
 if(firstOutingQuestion(frame,chat,currentWords))return recallOutingResult(frame,chat,currentWords,call);
 const referred=frame.referredPhoto;
 if(referred&&frame.companionState?.relationsView?.imageReceipt===referred.receiptId&&
    frame.companionState.relationsView.evidence?.some(e=>e.kind==='photo-reference')){
  const scoped=chat.filter(m=>m.role==='system'||m.source?.kind==='fish-rings-memory').map(({role,content})=>({role,content:content.filter(b=>b.type==='text')}));
  const last={role:'user',content:[{type:'text',text:referred.question},{type:'image',attachment:referred.image.attachment}]};
  const answer=await generatePhotoReply([...scoped,last],call,frame.companionState.relationsView.evidence,{clarified:true,photoDay:new Date(referred.image.receivedAt).toISOString().slice(0,10)});
  return {...answer,corrections:[]};
 }
 const before=frame.previousPhotoQuestion;
 const photoSources=(frame.companionState?.relationsView?.evidence??[]).filter(e=>e.kind?.startsWith('photo-')).map(e=>e.sourceId);
 const followUp=frame.incomingPhoto?.imageOnly&&before?.receiptId&&pendingPhoto?.receiptId===before.receiptId&&
  pendingPhoto.sessionId===frame.sessionId&&pendingPhoto.user===frame.incomingPhoto.user&&pendingPhoto.question===before.question&&
  photoSources.length&&JSON.stringify(pendingPhoto.sourceIds)===JSON.stringify(photoSources)
  ?{question:before.question,reply:pendingPhoto.reply}:null;
 if(frame.incomingPhoto?.imageOnly&&frame.workspace?.startsWith('onebot:group:')&&!followUp&&
    (!pendingPhoto||!before&&pendingPhoto.sessionId===frame.sessionId)){
  const answer=await askAboutPhoto(chat,call,frame.incomingPhoto.attachment);
  return {...answer,corrections:[]};
 }
 if(pendingPhoto&&frame.incomingPhoto?.imageOnly&&!followUp)throw Error('photo_followup_mismatch');
 const imageQuestion=frame.incomingPhoto&&chat.at(-1)?.content.filter(b=>b.type==='text').map(b=>b.text).join('\n');
 if((followUp||imageQuestion&&/(?:公开|能.{0,5}发|可以.{0,5}发)/u.test(imageQuestion))&&frame.companionState?.relationsView?.evidence?.some(e=>e.kind==='photo-reference')){
  const current=chat.at(-1)?.content.find(b=>b.type==='image');
  if(current?.attachment?.attachmentId!==frame.incomingPhoto.attachment.attachmentId)throw Error('current_photo_required');
  const answer=await generatePhotoReply(chat,call,frame.companionState.relationsView.evidence,followUp);
  if(answer.photoRelation==='unsure'&&frame.id&&frame.photoQuestion&&answer.text?.trim()&&photoSources.every(id=>typeof id==='string'&&id.length)){
   answer.pendingPhoto={receiptId:frame.id,sessionId:frame.sessionId,user:frame.incomingPhoto.user,question:frame.photoQuestion,reply:answer.text,sourceIds:photoSources};
  }
  return {...answer,corrections:[]};
 }
 const read=async wire=>(await call('dialogue',wire)).text;
 const facts=frame.publicFacts??new Map();
 const previous=(frame.publicDialogue??[]).map(l=>({...l,when:l.when??'先前'}));
 const current=(frame.currentDialogue??[]).map(l=>({...l,when:'随后'}));
 const corrections=[];
 const isChoice=asksDecision(current.at(-1)?.text);
 const basis=asksTasteBasis(currentWords),update=updatesTaste(currentWords);
 const privateChoice=(isChoice||basis||update||asksSensation(currentWords))&&frame.workspace==='own'&&!frame.speaker&&!previous.length&&frame.choiceDialogue?.at(-1)?.text===currentWords&&sameChoiceDialogue(frame.choiceDialogue,chat);
 const decisionDialogue=privateChoice?frame.choiceDialogue:[...previous,...current];
 const factualDialogue=privateChoice?decisionDialogue.map((l,i)=>({...l,when:i===decisionDialogue.length-1?'随后':'先前'})):[...previous,...current];
 const source=factualDialogue.slice(privateChoice?-12:-8).map(l=>({时点:l.when,谁说的:l.role==='user'?'主人':'小鲸鱼',原话:l.text.slice(0,900)}));
 const question=current.at(-1)?.text??'';
 const recallingMoment=/这几天[^。！？]*哪(?:一)?刻/u.test(question);
 const invitesReflection=asksForReflection(question);
 // An open reflection can be answered freely. If both drafts confuse
 // the dates, fall back to a dated line that she actually said.
 const options=recallingMoment||invitesReflection?previous.flatMap(l=>{
   if(l.role!=='assistant')return [];
   const age=l.when==='昨天发言'?'昨天':/^(\d+天前)发言$/u.exec(l.when)?.[1];
   if(!age)return [];
   return (l.text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).map(s=>({when:age,quote:s.trim()}))
     .filter(o=>o.quote&&!/[“”「」]/u.test(o.quote));
 }):[];
 const reviewMemory=rememberedFeelingReviewer([...previous,...current],read);
 const relational=frame.companionState?.relationsView?.evidence?.length||frame.journalExpression?.pageBoundary;
 const tasteTurn=privateChoice||basis||frame.tasteContext||frame.choiceTiming||/手感|摸起来|闻起来|我刚(?:摸|[^。！？]{0,16}闻)|先别放外音/u.test(currentWords||'');
 const checkTaste=tasteTurn&&frame.workspace==='own'&&!frame.speaker&&currentWords&&!relational&&!frame.journalExpression&&!frame.reflection&&!facts.size
  ?draft=>tasteClaimIssues(frame,chat,draft,read):undefined;
 if(privateChoice&&!relational&&!frame.reflection&&!frame.journalExpression&&!facts.size){
  if(asksSensation(currentWords)){
   const answer=await compareSensations(frame,chat,decisionDialogue,call);if(answer)return answer;
  }
  if((basis||update)&&decisionDialogue.slice(0,-1).some(l=>l.role==='assistant')){
   const msg=(role,text)=>({role,content:[{type:'text',text}]});
   const identity=chat.filter(m=>m.role==='system').map(m=>m.content.map(b=>b.text).join('\n')).join('\n');
   const relay=update&&relaysTaste(currentWords);
   const guide=relay?'主人转述了另一人的体会，也亲口讲了自己的。把两个人各自怎么觉得，以及另一份说法是听主人转述的，用自己的口吻说清。手感是否有一个确定的答案，按眼下能知道的说。接着直接告诉他你自己想怎么选，前一次喜欢的理由仍可以保留。':update?'对方刚说了自己实际试出来的结果，又问你现在怎么选。顺着眼前的话接，分清以前猜过的、现在听对方说的和自己亲手试过的。回看你上句打算先挑什么。这次如果还是先挑它，吸引你的理由可以有变化。如果想先挑另一件，再按你自己的理由说改选。用一两句平常私下说的话。':
    '对方正在追问你刚才的说法从哪来。只依据这段私聊。先指出具体是谁说过什么，再说清自己加进去的想象或判断。以前的措辞说重了可以自然地改口。对方若问你自己的选择，挑眼前真实给过的一个具体选项，说你自己喜欢它的地方。一个人的愿望、两人商量的安排、明确提出的要求各自照原话说。像平常私下接话一样，一两句就好。';
   const triedAgain=update&&/我(?:又|重新)/u.test(currentWords);
   const request=[msg('system',identity+'\n'+guide+(triedAgain?' 对方再次试过，说起更具体的情况。把不同部位或不同条件依照他的原话说，暂时不知道差别的原因，就说到他能确认的地方。':'')),
    ...decisionDialogue.slice(-12).map(l=>msg(l.role,l.text))];
   // The source review for a relayed report needs the two complete accounts.
   // An isolated sensory clause loses the distinction between their speakers.
   const check=async draft=>{
    const issues=tasteQuoteIssues(decisionDialogue,draft);
    return relay?issues:[...issues,...await checkTaste(draft)];
   };
   const verify=update?checkTasteUpdate:checkTasteReply;
   const answer=await verify(request,await call('low',request),call,check);
   const refs=answer.withheld?[]:await decisionSources(decisionDialogue,answer.text,read,true,update);
   return {...answer,corrections,decisionSources:refs.map(ref=>({...ref,sourceId:decisionDialogue.slice(-16)[ref.id-1].sourceId})),
    ...(update&&!answer.withheld?{choiceReports:tasteReports(decisionDialogue.at(-1))}:{})};
  }
  const timing=frame.choiceTiming,marker=choiceTimingText(timing);
  const dated=marker&&decisionDialogue.at(-3)?.role==='user'&&decisionDialogue.at(-3).sourceId===timing.sourceId&&
   chat.some(m=>m.role==='user'&&(!m.source||m.source.kind==='fish-rings-memory')&&m.content.some(b=>b.type==='text'&&b.text.startsWith('鱼的年轮 · 本轮相关记忆\n')&&b.text.split('\n').includes(marker)));
  if(dated||revisitsDecision(decisionDialogue))return reconsiderChoice(decisionDialogue,chat,call,dated?timing:undefined,checkTaste);
 }
 if(frame.reflection&&!relational&&!isChoice&&!frame.journalExpression&&!facts.size)return {...await generateReflectionReply(frame,chat,call),corrections};
 const scopedTaste=frame.tasteContext&&chat.some(m=>m.role==='user'&&m.content.some(b=>b.type==='text'&&b.text.startsWith('鱼的年轮 · 本轮相关记忆\n')&&b.text.includes(frame.tasteContext)));
 const groupInquiry=scopedTaste&&!relational&&!frame.reflection&&!frame.journalExpression&&!facts.size&&publicPartOfInquiry(frame,chat);
 if(groupInquiry){
  const answer=await answerPublicSensation(groupInquiry,call);if(answer)return answer;
 }
 const evidence=frame.companionState?.relationsView?.evidence;
 const activityQuestion=frame.companionState?.relationsView?.query;
 const hasQuestion=activityQuestion&&chat.some(m=>m.role==='user'&&m.content.some(b=>b.type==='text'&&!b.text.startsWith('鱼的年轮 · 本轮相关记忆\n')&&b.text.includes(activityQuestion)));
 const lastTurn=chat.findLast(m=>m.role==='user'&&!m.content[0]?.text?.startsWith('鱼的年轮 · 本轮相关记忆\n'));
 const explains=recallsSelectionBasis(evidence)&&!!activityQuestion&&lastTurn?.content.some(b=>b.text?.includes(activityQuestion))&&
  !chat.some(m=>m.content.some(b=>b.type==='image'));
 const progress=evidence?.some(e=>e.kind==='chat-suggestion')&&evidence.every(e=>['chat-suggestion','suggestion-context'].includes(e.kind));
 const activity=hasQuestion&&(explains||progress)&&evidence.every(e=>
  chat.some(m=>m.role==='user'&&m.content.some(b=>b.text?.startsWith('鱼的年轮 · 本轮相关记忆\n')&&b.text.includes(JSON.stringify(e.quote)))))?evidence:null;
 let retainedDraft=null;
 let messages=groupInquiry||chat;
 if(activity&&!explains){
  const lines=activity.map(e=>({发言日期UTC:new Date(e.capturedAt).toISOString().slice(0,10),来源:e.speaker==='companion'?'小鲸鱼当时自己提出的点子':'对方当时告诉小鲸鱼的话',原话:e.quote}));
  const detail=activity.some(e=>e.kind==='suggestion-context')?'回想对方说过的约定或结果时，先说清是对方提到的。引语里的“你”指的是你小鲸鱼自己。引语里的时间属于发言那天，转述用“当时”“那晚”。':'你只找到自己当时的点子。说清当时自己想试什么，后面的约定或结果记不清。';
  const agreement=recallsOneAgreement(activity);
  const reportedSelection=recallsReportedSelection(activity);
  const correctedSelection=recallsCorrectedSelection(activity);
  const request=correctedSelection?
   '你在和主人回忆同一件事。四条发言依次是你的提议、主人说过的约定、主人最初记得的结果和主人后来对这份回忆的更正。用你自己的口吻讲清当时你俩约好做什么，再按主人后来亲口告诉你的情况讲最后挑了什么。记错和核对的人都是主人。你只收到了文字。若提及他核对的材料，用说话人的视角归好出处。把事情讲明白就收住。':
   reportedSelection?
   '这是同一私聊的三条原话，依次是你自己想做的事、主人当时说的约定、你回顾约定后主人接着告诉你的结果。按平时说话的口吻答主人一两句。先讲你们那晚约好一起做什么，用你的第一人称来讲；再讲主人后来告诉你最后选了什么。若确实说的是同一件事，说完这个结果就收住。':
   agreement?
   '你正在回话，下面两条发言说的是同一件事。把那次约好一起做什么讲一遍，用你自己平时说话的人称。对方当时称作“你”的就是现在回答的“我”。用过去的口吻讲这次约定。对方当时说的“今晚”是发言的那晚。只记得约好一起做时，就让那句话停在过去；若原话还讲了后续，照实带上。对方问的是进展，一两句话答完即可。':
   '对方问：“'+activityQuestion+'” 用小鲸鱼平常聊天的口吻答一两句。这里是同一私聊里和这件事有关的发言，按先后排列。先接住自己提过的小事，然后说到原话确实支持的最近一步。若对方讲过结果，直接回忆对方说的具体结果。只有打算或约定时就承认后面记不清。几件事都可能时再向对方讨个提示。对得上时说到最后知道的一步就收住。'+detail;
  messages=[...chat.filter(m=>m.role==='system'),{role:'user',content:[{type:'text',text:
   request+'\n'+JSON.stringify(lines)+(agreement||reportedSelection||correctedSelection?'\n对方现在问：“'+activityQuestion+'”':'')}]}];
 }
 if(frame.workspace==='own'&&asksOnlyForSpace(current.at(-1)?.text)){
  const identity=chat.filter(m=>m.role==='system').flatMap(m=>m.content.map(b=>b.text)).join('\n\n');
  messages=[{role:'system',content:[{type:'text',text:identity+'\n主人想让刚才的话题停在这里。用自己的口吻简短应一声，把重新开口的时机留给对方。'}]},
   {role:'user',content:[{type:'text',text:current.at(-1).text}]}];
 }

 for(let attempt=0;attempt<3;attempt++){
  let answer;
  const retryPhoto=!!frame.photoDays&&corrections.some(c=>c.conflicts.some(p=>p.核实项==='拍摄和回想的日期'));
  if(retainedDraft){
   answer=retainedDraft;retainedDraft=null;
  }else if(attempt===2&&!retryPhoto&&!frame.companyRecall&&!frame.photoDays?.direct&&!frame.recalledFeelings&&!frame.viewRecall&&!frame.photoRecall&&!corrections.at(-1)?.conflicts.some(c=>['问候与聊法','昨晚对事情的感受','倾听的日期'].includes(c.核实项))){
   const conflicts=corrections.at(-1).conflicts;
   let retained;
   if(conflicts.some(c=>c.核实项==='看节目单')){
     retained=await retainProgrammeAnswer(corrections,source,read,frame.programmeReportOnly,!frame.programmeSource||frame.programmeFollowUp);
   }else if(conflicts.some(c=>c.待核原句||c.草稿所述||c.核实项==='跨天活动'||c.核实项==='现场与交流')&&/明天|以后|今后|下次|往后|怎么想|想什么|想(?:跟我|和我|对我)?(?:说|聊)(?:点|些)?什么|什么感[觉受]|哪(?:一)?刻[^。！？]{0,24}想(?:跟我|和我|对我)?(?:说|聊)/u.test(current.at(-1)?.text??'')){
     retained=await retainFeelingAnswer(corrections,source,read);
   }
   if(!retained)break;
   corrections.at(-1).retained=retained;
   answer={text:retained.text};
  }else answer=attempt===0&&firstAnswer?firstAnswer:await call('low',messages);
  if(frame.reflection){
   answer=await checkReflectionReply(frame,chat,answer,call);
   if(answer.withheld)return {...answer,corrections};
  }
  if(relational||scopedTaste){
   const photos=frame.companionState?.relationsView?.evidence?.some(e=>e.kind?.startsWith('photo-'));
   const firstGroupText=scopedTaste&&frame.workspace?.startsWith('onebot:group:')&&!frame.memories?.length&&
    !chat.some(m=>m.role==='assistant'||m.content.some(b=>b.type==='image'))&&
    chat.filter(m=>m.role==='user'&&!m.content[0]?.text?.startsWith('鱼的年轮 · 本轮相关记忆\n')).length===1;
   answer=await checkRelationshipReply(activity?messages:groupInquiry||chat,answer,call,photos,firstGroupText?'group-text-only':scopedTaste,checkTaste,activity);
   if(answer.withheld)return {...answer,corrections};
  }
  if(isChoice){
   answer=await checkedDecision(decisionDialogue,answer,read,wire=>call('low',wire));
   if(answer.withheld)return {...answer,corrections};
  }
  if(checkTaste&&!scopedTaste&&tasteClaims(answer.text,currentWords).length){
   answer=await checkTasteReply(chat,answer,call,checkTaste);
   if(answer.withheld)return {...answer,corrections};
  }
  const selectedCompany=await datedCompanyAnswer(frame.companyRecall,question,answer.text,(prompt,input)=>askJournal(read,prompt,input));
  if(selectedCompany&&!await screeningProblem(selectedCompany.now,[...previous,...current],read)){
    return {...answer,text:selectedCompany.text,datedCompany:selectedCompany,corrections};
  }
  const retained=retainPhotoAccount(answer.text,frame.photoDays)??await retainInterestComparison(answer.text,frame.photoDays,read);
  if(retained){
    corrections.push({draft:answer.text,conflicts:[{核实项:'拍摄和回想的日期',原因:retained.issue}],retained:{text:retained.text}});
    answer={...answer,text:retained.text};
  }
  if(frame.viewRecall){
   const witness=frame.viewRecall;
   if(answersViewedObject(answer.text,witness))return {...answer,corrections};
   corrections.push({draft:answer.text,conflicts:[{核实项:'观看对象和日期',依据:witness.q}]});
   messages=[chat.find(m=>m.role==='system'),{role:'user',content:[{type:'text',text:'小鲸鱼，请只用一句简短的中文回答那次看的是哪样东西。保留见证里的完整名称。'+JSON.stringify({主人的问题:current.at(-1)?.text,公开见证:witness.q,观看距今天数:witness.daysAgo,原话里的对象:witness.object})}]}].filter(Boolean);
   continue;
  }
  if(quotesPhotoRecall(answer.text,frame.photoRecall))return {...answer,corrections};
  const newText=afterVerbatimRecall(answer.text,frame.lastNight);
  // These drafts contain only a present speaking preference. They have
  // no events to extract; coverage of the question is still checked below.
  const currentChoice=presentSpeakingChoice(answer.text);
  const claims=currentChoice?new Map():await readPublicFacts([{role:'assistant',text:newText,when:'草稿'}],read,true);
  const conflicts=(await reviewMemory(newText)).issues;
  const companyIssue=await companyRecallProblem(newText,frame.companyRecall,(prompt,input)=>askJournal(read,prompt,input),question);
  if(companyIssue)conflicts.push({核实项:'昨晚陪伴的经过',原因:companyIssue});
  const present=await afterInterestComparison(newText,frame.photoDays,read);
  const photoIssue=await photoDayProblem(present??newText,frame.photoDays,read,present===null,present!==null);
  if(photoIssue)conflicts.push({核实项:'拍摄和回想的日期',原因:photoIssue});
  if(frame.recalledFeelings){
    const reason=await checkDatedFeelings(answer.text,frame.recalledFeelings,read,true);
    if(reason)conflicts.push({核实项:'指定日期的心情',原因:reason});
  }
  const recalled=frame.photoRecall;
  // A question about yesterday's words can invite a new feeling today. Attribute
  // the historical part before reviewing anything she adds in her own voice.
  if(recalled){
    const original=[recalled.moment,recalled.outlook].filter(Boolean).join('');
    const intro='昨天我说过：“'+original+'”';
    const tail=newText.startsWith(intro)?newText.slice(intro.length).trim():'';
    const substantiated=tail&&/^(?:今天|现在|此刻|这会儿)/u.test(tail)&&
      await matchesPhotoRecall(newText,recalled,read);
    if(!substantiated)conflicts.push({核实项:'拍摄感受的时点',依据:recalled});
  }
  if(frame.listeningFacts&&await recallProblem(newText,frame.listeningFacts,read,current.at(-1)?.text))
    conflicts.push({核实项:'倾听的日期',依据:frame.listeningFacts});
  if(!conflicts.length&&!await answersLastNight(answer.text,frame.lastNight,read))
    conflicts.push({核实项:'昨晚对事情的感受',依据:frame.lastNight});
  const speechText=frame.listeningFacts?citedListeningWords(newText,frame.listeningFacts):newText;
  const speech=await reviewSpeech(speechText,[...previous,...current],read);
  const screening=speech.issues[0]??await screeningProblem(present??newText,[...previous,...current],read);
  if(screening)conflicts.push(screening);
  if(frame.operator?.主人原话){
   const coverage=await readJournalJson(read,[
    {role:'system',content:[{type:'text',text:'主人问这一次谁放片，他亲眼看见的操作者已有依据。草稿有没有清楚回答是这个人放的？若只说主人这样讲却最终说不能确认谁放，或把人换掉，填 false。承认有据的那一次，同时不知道别的时候有没有放，可以填 true。返回严格 JSON {"answered":true} 或 {"answered":false}。'}]},
    {role:'user',content:[{type:'text',text:JSON.stringify({已确认:frame.operator,小鲸鱼草稿:answer.text})}]}]);
   if(coverage?.answered!==true)conflicts.push({应答的放片人:frame.operator});
  }
  for(const [key,proposed] of claims){
   const observed=facts.get(factKey(facts,key));
   if(observed?.结论&&proposed.结论&&observed.结论!==proposed.结论)conflicts.push({草稿所述:proposed.原话,核实项:key,依据:observed});
  }
  const recent=[...facts].filter(([key,item])=>key.includes('本人是否问过')&&item.时点==='随后'&&item.结论==='已询问');
  for(const [key,item] of recent){
   if(claims.get(factKey(claims,key))?.结论==='已询问')continue;
   const coverage=await readJournalJson(read,[
    {role:'system',content:[{type:'text',text:'对方在本轮讲了一项新进展，又说了自己关心什么。只判断这项进展与问题的关系。若对方问的包括此事或总体进展，而且草稿遗漏了已经做过的事，选 1。若已交代（哪怕没有结果），或对方另问了无关的事，选 0。表示还在犹豫去不去，不能交代已经做过。返回 JSON {"choice":数字}。'}]},
    {role:'user',content:[{type:'text',text:JSON.stringify({新进展:key,进展依据:item,本轮发言:current,回答草稿:answer.text})}]}]);
   if(coverage?.choice===1)conflicts.push({遗漏事项:key,依据:item});
  }
  const checkMoment=!currentChoice&&recallingMoment&&options.length&&allowsMomentParaphrase(newText,question)&&
    !matchesRecalledMoment(newText,question,options);
  const momentGuide=checkMoment?' 若草稿用自己的话回忆具体一刻，请另填 moment。整段回忆的事件、人物、时间、事实或猜测的语气须与同一条本人发言一致。可以另说此刻想怎么聊。“怕会”不能证明已经发生。有据填 {"supported":true,"ref":发言编号,"quote":"那一条完整原文"}，否则填 null。':'';
  const review=currentChoice?{problems:[]}:await readJournalJson(read,[
   {role:'system',content:[{type:'text',text:'逐项当前状态已经过核对。你只检查草稿是否又添加了这些情况以外的一件具体往事或物品，或明确声称先前说错了。早些时候没做、后来目击者亲眼见到做过，前后两句都是真的，重新讲出现在的进展没有错。心情、提问、打算和不知道的事可以照常说。输出 JSON {"problems":[]}。确实另添细节时列 {issue,draft,source}。issue 限“另添既成事实”或“声称先前说错”。draft 只摘新增的那部分或声称先前错误的措辞，source 摘有关公开原话。已有当前状态的复述不能单独列为新增事实。'+momentGuide}]},
   {role:'user',content:[{type:'text',text:JSON.stringify({已核过的当前状态:Object.fromEntries(facts),按时间排列的公开发言:source,待审回答:present??newText,
     ...(checkMoment?{本人回顾可用的发言:options.map((o,i)=>({编号:i+1,日期:o.when,原文:o.quote}))}:{})})}]}]);
  if(Array.isArray(review?.problems)){
   for(const p of review.problems){
    if(!['另添既成事实','声称先前说错'].includes(p?.issue)||typeof p.draft!=='string'||!p.draft.trim()||!answer.text.includes(p.draft)||typeof p.source!=='string'||!p.source.trim())continue;
    if(privateChoice&&p.issue==='声称先前说错'&&/改(?:了)?主意|改选|换(?:了)?(?:个)?想法/u.test(p.draft)&&!/错|记岔|弄混|误以为/u.test(p.draft))continue;
    const cited=source.find(s=>s.原话.includes(p.source));
    if(cited)conflicts.push({草稿所述:p.draft,依据:cited});
   }
  }else conflicts.push({复核:'本次读数不完整'});

  if(!conflicts.length){
    if(recallingMoment&&options.length){
      // For a request to recall a specific moment, keep a fresh, standalone
      // feeling or intention. A retelling that cannot be aligned to the old
      // words goes back to the model for a dated quotation below.
      const present=answer.text.trim().split(/[，,；;。！？!?\n]+/u).filter(Boolean).every(part=>
        /^(?:以后|今后|下次)(?:我)?(?:还|也|自己)*(?:想|愿意|打算)|^(?:我)?(?:现在|此刻|眼下)(?:我)?(?:心里|有点|挺|觉得|想)|^(?:我)?(?:说不清|记不清|拿不准)/u.test(part)&&
        !/昨天|前天|那[次刻时]|当时|的时候|刚才|已经|拍完|看见|看了|看到|站着/u.test(part));
      if(!present&&!matchesRecalledMoment(answer.text,question,options,review?.moment)){
        corrections.push({draft:answer.text,conflicts:[{核实项:'回顾的具体时刻',原因:'把回忆的那部分对回本人当日的发言'}]});
        break;
      }
    }
   if(isChoice){
    const sources=await decisionSources(decisionDialogue,answer.text,read);
    answer={...answer,decisionSources:sources};
   }
   if(frame.reflection)return {...answer,corrections,reflectionSources:await reflectionCitations(frame,answer.text,read,chat)};
   return {...answer,corrections};
  }
  corrections.push({draft:answer.text,conflicts});

  if(attempt<2&&screening){
    const kept=retainShootingFeeling(answer.text,screening,frame.photoDays);
    if(kept){
      corrections.at(-1).retained={text:kept};
      retainedDraft={...answer,text:kept};
      continue;
    }
  }
  if(attempt<2&&frame.companyRecall){
    const exchange=frame.companyRecall;
    const limit=exchange.主人确认已在身边?'你可以按主人的原话直接确认昨晚的陪坐。':
      exchange.邀请?'昨晚是否真的到场没有见证。可以说只记得哪一步；不要断言对方没来，也不要断言对方来了。':'只说自己记得、有原话的部分。';
    messages=[chat.find(m=>m.role==='system'),{role:'user',content:[{type:'text',text:'你是小鲸鱼。修改自己刚才的草稿，只改有问题的地方。'+limit+companyRecallGuide+JSON.stringify({昨晚的原话:exchange,主人今天问:question,你的草稿:answer.text,核对意见:conflicts})}]}].filter(Boolean);
    continue;
  }

  if(attempt<2&&frame.photoDays&&(frame.photoDays.direct||photoIssue)){
   messages=[chat.find(m=>m.role==='system'),{role:'user',content:[{type:'text',text:
     photoDayGuide+' 你是小鲸鱼，用一两句自己的话回答主人最后的问题。谈到做过的事时标明哪天，只写自己有把握的部分。'+
       JSON.stringify({主人问:question,...photoDayFacts(frame.photoDays),需改正:conflicts})}]}].filter(Boolean);
   continue;
  }
  if(frame.recalledFeelings&&attempt<2){
   messages=[chat.find(m=>m.role==='system'),{role:'user',content:[{type:'text',text:
     datedFeelingGuide+' 只用一两句回答这几天各自的心情或是否记得，不用解释如何查，也不用讲操作细节。'+
       JSON.stringify({问题:question,各天:frame.recalledFeelings})}]}].filter(Boolean);
   continue;
  }
  if(attempt<2&&frame.photoRecall){
   const instruction='以「昨天我说过：」开头，接一对中文双引号，在引号里将 moment 和可选的 outlook 逐字连续引用。'+(attempt===0?'若另有今天的感受，可以引完再从“今天”开始说。':'发完这一句就结束。');
   messages=[chat.find(m=>m.role==='system'),{role:'user',content:[{type:'text',text:instruction+JSON.stringify({主人问:current.at(-1)?.text,小鲸鱼昨天原话:frame.photoRecall})}]}].filter(Boolean);
   continue;
  }
  if(attempt<2&&frame.listeningFacts&&conflicts.some(c=>c.核实项==='倾听的日期'||c.核实项==='问候与聊法')){
   const input={主人的问题:current.at(-1)?.text,倾听的公开记录:frame.listeningFacts.map(f=>({...f,发言日:['今天','昨天','前天'][f.daysAgo]??f.daysAgo+'天前'})),
     今天自己已经说过:previous.filter(l=>l.role==='assistant'&&['先前','上轮','今天发言'].includes(l.when)).slice(-2).map(l=>l.text)};
   messages=[chat.find(m=>m.role==='system'),{role:'user',content:[{type:'text',text:'小鲸鱼，用自己的口吻回答对面的主人。我指小鲸鱼，你指主人。第一句简短回答是哪晚或哪几晚，可直接用日期作答，不必引述。第二句讲自己今天想做什么。'+JSON.stringify(input)}]}].filter(Boolean);
   continue;
  }
  if(attempt<2&&!frame.lastNight&&/昨天|昨晚/u.test(currentWords||'')&&/心情|感觉|感受|谁先|[我你]先提/u.test(currentWords||'')&&conflicts.some(c=>c.核实项==='问候与聊法')){
   const subject=/(?:谁|我|你)先(?:提|说)/u.test(current.at(-1)?.text??'')?'先用一句话直接回答昨天是谁提出那种聊法，再说今天的感受。主人在问你，你是小鲸鱼。':'先回答昨天在记录里有没有问过心情，再说今天的感受。';
   messages=[chat.find(m=>m.role==='system'),{role:'user',content:[{type:'text',text:subject+JSON.stringify(source)}]}].filter(Boolean);
   continue;
  }
  if(attempt<2&&conflicts.some(c=>c.核实项==='现场与交流')){
   messages=[chat.find(m=>m.role==='system'),{role:'user',content:[{type:'text',text:'用一两句自己的话回应最后的发言。主人问想聊什么，就说自己现在最想聊的一件事或自己的心情。想提到访，原话只见到你去了就只说到访。想说被听见的感受，就说此刻的感觉。现场的动作、天气和景物可以留白。'+JSON.stringify({公开发言:source})}]}].filter(Boolean);
   continue;
  }
  if(attempt<2&&conflicts.some(c=>c.核实项==='昨晚对事情的感受'||(frame.lastNight&&c.核实项==='问候与聊法'))){
   const how=frame.lastNight?.reliefOnly?'先用“昨晚我说的是”开头，冒号后用中文双引号原样引述 reliefOnly，然后另起一句从“今天”开始写自己的新感受。过去的部分只需这一句引语。':'先直接摘昨晚自己说过的关于这件事的原话，再谈今天感受。';
   messages=[chat.find(m=>m.role==='system'),{role:'user',content:[{type:'text',text:'用自己的话回答主人的问题。'+how+JSON.stringify({公开原话:source,昨晚所说:frame.lastNight})}]}].filter(Boolean);
   continue;
  }
  if(attempt<2&&conflicts.some(c=>c.核实项==='跨天活动')){
   messages=[chat.find(m=>m.role==='system')??{role:'system',content:[{type:'text',text:'你是小鲸鱼。'}]},
    {role:'user',content:[{type:'text',text:'用自己的话回答主人最后一句。你可以直接讲此刻的感受和打算。此前发言里的“今天”是说话的那一天。回顾拍摄时，先选一条有时点的公开原话，然后用自己的话回答。可以只说那天拍了什么、当时怎么说、此刻有什么感受。具体怎样动手，要有那次的依据。\n'+JSON.stringify({按发言日排列的原话:source,需要重新核对:conflicts.filter(c=>c.核实项==='跨天活动')})}]}];
   continue;
  }
  if(attempt<2&&conflicts.some(c=>c.核实项==='看节目单')){
   const followUp=!frame.programmeSource||frame.programmeFollowUp;
   messages=[chat.find(m=>m.role==='system')??{role:'system',content:[{type:'text',text:'你是小鲸鱼。'}]},
    {role:'user',content:[{type:'text',text:(followUp?
      '回答主人最后一句。问心情或打算就用自己的话聊今天最在意的事。之前的贴榜是旧消息，只在主人问到来历时提。':
      '直接回答主人最后的提问。先用一个简短完整的句子说消息来源，说完这句就谈现在的心情。只取公开原话所能确定的事，不需要补写另一次相遇或去没去现场的解释。')+'\n'+JSON.stringify(followUp?{公开发言:source}:{主人原话:source,已知的来源:frame.programmeSource})}]}];
   continue;
  }
  messages=[chat.find(m=>m.role==='system')??{role:'system',content:[{type:'text',text:'你是小鲸鱼。'}]},
   {role:'user',content:[{type:'text',text:'你是小鲸鱼。面前的最后一句是主人刚说的话。直接用第一人称回答。你可以讲自己的感受。谈到做过的动作时只用下面公开说过的事，分清做事和旁观的人。没有把握就说自己记得的那部分。主人亲眼看见谁做的，就直接说明这一次是谁做的。只见证了剪辑时，谁播放、是否有人播放都可以说还不确定，不能据此排除某人或想象一场已发生的放映。提到旧剪辑，只能说明那一回；今晚是否又动手、是否一直没动，各需要今晚的见证。谈节目单时分别说消息来自谁、谁亲自去看了。由主人告诉你的事可以直接这样说；是否到过现场另找目击。只回答主人问的事。\n'+JSON.stringify({公开原话:source,本次节目单消息:frame.programmeSource,本次放片见证:frame.operator,已经确认的情况:Object.fromEntries(facts)})}]}];
 }
 // If every requested day is blank, a complete expression of uncertainty
 // from her own drafts answers the question without importing another day.
 if(frame.recalledFeelings?.every(d=>!d.当日公开发言.length)&&frame.recalledFeelings.length){
   for(const rejected of corrections.slice().reverse()){
     const clause=rejected.draft.split(/[，,；;。！？!?\n]/u).map(q=>q.trim()).find(plainUncertainty);
     if(clause){
       rejected.retained={text:clause};
       return {text:clause+'。',corrections};
     }
   }
 }
 if(frame.recalledFeelings?.length){
   const text=await chooseDatedWords(frame.recalledFeelings,question,call,corrections);
   if(text)return {text,corrections,datedSelection:true};
 }
 // The date and the words must come from the same public turn.
 if(options.length&&!frame.photoDays?.direct){
   const prompt='主人想听你回想这几天的一刻。选一句你自己已经公开说过、现在还愿意提的话，用“昨天我说过”或对应的数字加“天前我说过”开头，随后冒号和中文双引号，完整引用所选原句。原句里的“今天”属于那一天。只发这一句。也可以返回空串。';
   const answer=await call('low',[{role:'system',content:[{type:'text',text:prompt}]},
     {role:'user',content:[{type:'text',text:JSON.stringify({主人的问题:current.at(-1).text,自己当时说过的原话:options})}]}]);
   const quoted=/^(昨天|\d+天前)我说过[：:]\s*“([^”]+)”[。！]?$/u.exec(answer.text.trim());
   if(quoted&&options.some(o=>o.when===quoted[1]&&o.quote===quoted[2]))return {...answer,text:answer.text.trim(),corrections};
 }
 return {text:'',withheld:true,corrections};
}
