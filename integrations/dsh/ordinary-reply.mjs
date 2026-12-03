import {asksDecision,checkedDecision,choiceTimingText,decisionSources,reconsiderChoice,revisitsDecision} from '../../claude-code/product/companion-state/decision-sources.mjs';
import {factKey,readPublicFacts} from '../../claude-code/product/companion-state/journal-facts.mjs';
import {readJournalJson} from '../../claude-code/product/companion-state/journal-dialogue.mjs';
import {checkRelationshipReply,checkSourcedDraft,recallsOneAgreement,recallsReportedSelection,recallsCorrectedSelection,recallsSelectionBasis} from '../../claude-code/product/companion-state/relationship-reply.mjs';
import {askAboutPhoto,generatePhotoReply} from '../../claude-code/product/companion-state/photo-reply.mjs';
import {checkReflectionReply,generateReflectionReply,reflectionCitations} from '../../claude-code/product/companion-state/self-reflection.mjs';
import {asksAboutEarlierChoice,choiceClarification,matchClarifiedChoice} from './choice-clarification.mjs';
import {firstOutingQuestion,outingExchange,recallOutingResult,replyToOuting} from './outing-outcome.mjs';
import {respondToOutingWitnesses} from './outing-witnesses.mjs';
import {asksSensation,compareSensations,respondToSensoryWitnesses,answerPublicSensation,answerPrivateContact} from './sensory-witnesses.mjs';
import {quoteExchange,scopeReply} from './quote-scope.mjs';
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

// Explicit model generation only. The local recorder neither calls this
// function nor publishes a draft. Check before a reply can enter the journal.
export async function generatePublicReply(frame,chat,call,pendingPhoto){
 const exchange=quoteExchange(frame,chat);
 if(exchange&&exchange.kind!=='review')return scopeReply(exchange,chat,call);
 const answer=await ordinaryReply(frame,chat,call,pendingPhoto);
 return exchange?scopeReply(exchange,chat,call,answer):answer;
}

async function ordinaryReply(frame,chat,call,pendingPhoto){
 const currentWords=frame.currentDialogue?.length===1&&frame.currentDialogue[0].role==='user'&&frame.currentDialogue[0].text;
 const witnessed=await respondToOutingWitnesses(frame,chat,currentWords,call);
 if(witnessed)return witnessed;
 const sensory=await respondToSensoryWitnesses(frame,chat,call);
 if(sensory)return sensory;
 const visiting=await answerPrivateContact(frame,chat,call);
 if(visiting)return visiting;
 if(frame.workspace==='own'&&!frame.speaker&&currentWords){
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
 const previous=(frame.publicDialogue??[]).map(l=>({...l,when:'先前'}));
 const current=(frame.currentDialogue??[]).map(l=>({...l,when:'随后'}));
 const corrections=[];
 const isChoice=asksDecision(current.at(-1)?.text);
 const basis=asksTasteBasis(currentWords),update=updatesTaste(currentWords);
 const privateChoice=(isChoice||basis||update||asksSensation(currentWords))&&frame.workspace==='own'&&!frame.speaker&&!previous.length&&frame.choiceDialogue?.at(-1)?.text===currentWords&&sameChoiceDialogue(frame.choiceDialogue,chat);
 const decisionDialogue=privateChoice?frame.choiceDialogue:[...previous,...current];
 const factualDialogue=privateChoice?decisionDialogue.map((l,i)=>({...l,when:i===decisionDialogue.length-1?'随后':'先前'})):[...previous,...current];
 const source=factualDialogue.slice(privateChoice?-12:-8).map(l=>({时点:l.when,谁说的:l.role==='user'?'主人':'小鲸鱼',原话:l.text.slice(0,900)}));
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

 for(let attempt=0;attempt<2;attempt++){
  let answer=await call('low',messages);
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
  const claims=await readPublicFacts([{role:'assistant',text:answer.text,when:'草稿'}],read,true);
  const conflicts=[];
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
  const review=await readJournalJson(read,[
   {role:'system',content:[{type:'text',text:'逐项当前状态已经过核对。你只检查草稿是否又添加了这些情况以外的一件具体往事或物品，或明确声称先前说错了。早些时候没做、后来目击者亲眼见到做过，前后两句都是真的，重新讲出现在的进展没有错。心情、提问、打算和不知道的事可以照常说。输出 JSON {"problems":[]}。确实另添细节时列 {issue,draft,source}。issue 限“另添既成事实”或“声称先前说错”。draft 只摘新增的那部分或声称先前错误的措辞，source 摘有关公开原话。已有当前状态的复述不能单独列为新增事实。'}]},
   {role:'user',content:[{type:'text',text:JSON.stringify({已核过的当前状态:Object.fromEntries(facts),按时间排列的公开发言:source,待审回答:answer.text})}]}]);
  if(Array.isArray(review?.problems)){
   for(const p of review.problems){
    if(!['另添既成事实','声称先前说错'].includes(p?.issue)||typeof p.draft!=='string'||!p.draft.trim()||!answer.text.includes(p.draft)||typeof p.source!=='string'||!p.source.trim())continue;
    if(privateChoice&&p.issue==='声称先前说错'&&/改(?:了)?主意|改选|换(?:了)?(?:个)?想法/u.test(p.draft)&&!/错|记岔|弄混|误以为/u.test(p.draft))continue;
    const cited=source.find(s=>s.原话.includes(p.source));
    if(cited)conflicts.push({草稿所述:p.draft,依据:cited});
   }
  }else conflicts.push({复核:'本次读数不完整'});
  if(!conflicts.length){
   if(isChoice){
    const sources=await decisionSources(decisionDialogue,answer.text,read);
    answer={...answer,decisionSources:sources};
   }
   if(frame.reflection)return {...answer,corrections,reflectionSources:await reflectionCitations(frame,answer.text,read,chat)};
   return {...answer,corrections};
  }
  corrections.push({draft:answer.text,conflicts});
  messages=[chat.find(m=>m.role==='system')??{role:'system',content:[{type:'text',text:'你是小鲸鱼。'}]},
   {role:'user',content:[{type:'text',text:'根据公开发言与按时点核实的结果，直接用小鲸鱼的第一人称简短回应主人刚说的话。只说当下能答的部分。\n'+JSON.stringify({原话:source,各项已有依据:Object.fromEntries(facts)})}]}];
 }
 return {text:'',withheld:true,corrections};
}
