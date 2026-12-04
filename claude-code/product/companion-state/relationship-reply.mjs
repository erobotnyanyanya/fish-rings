const message=(role,text)=>({role,content:[{type:'text',text}]});

// A single proposal followed by the other speaker's explicit agreement.
export function recallsOneAgreement(evidence){
 return Array.isArray(evidence)&&evidence.length===2&&evidence[0].kind==='chat-suggestion'&&
  evidence[1].kind==='suggestion-context'&&!/[？?]|不过|但是|如果|也许|另(?:一|外)|记不清|不确定/u.test(evidence[1].quote)&&
  /^(?:我们|咱们|咱俩)(?:当时|那时|那天)?(?:约好|说好)/u.test(evidence[1].quote);
}

export function recallsReportedSelection(evidence){
 return Array.isArray(evidence)&&evidence.length===3&&recallsOneAgreement(evidence.slice(0,2))&&
  evidence[2].kind==='suggestion-context'&&evidence[2].speaker==='current'&&!!evidence[2].afterReplySourceId;
}

export function recallsCorrectedSelection(evidence){
 return Array.isArray(evidence)&&evidence.length===4&&recallsOneAgreement(evidence.slice(0,2))&&
  evidence.slice(2).every(e=>e.kind==='suggestion-context'&&e.speaker==='current')&&
  !!evidence[3].afterReplySourceId&&!!evidence[2].sourceId&&evidence[3].correctsSourceId===evidence[2].sourceId;
}

export function recallsSelectionBasis(evidence){
 if(!Array.isArray(evidence)||evidence.length!==3)return false;
 const [report,reply,correction]=evidence;
 return report.kind==='selection-report'&&report.speaker==='current'&&reply.kind==='selection-reply'&&reply.speaker==='companion'&&
  correction.kind==='selection-correction'&&correction.speaker==='current'&&!!report.sourceId&&!!reply.sourceId&&
  correction.correctsSourceId===report.sourceId&&correction.afterReplySourceId===reply.sourceId;
}

// The reviewer points to the words that answer each part. A true omission is
// actionable; a supported paraphrase needs no rewrite.
function selectionCoverage(parsed,draft,askedAboutAccess){
 if(!Array.isArray(parsed?.issues))return null;
 const fields=[['earlier','说出你当初听谁讲了哪个结果，所以那次才会这样答。'],['later','说清对方后来依据什么更正了哪一个结果。']];
 if(askedAboutAccess)fields.push(['access','对方还问你自己是否见过核对用的材料。按这次实际听到或看到的情况直接回答。']);
 const issues=[...parsed.issues];
 for(const [key,reason] of fields){
  const span=parsed[key];
  if(span===null)issues.push({claim:draft,reason});
  else if(typeof span!=='string'||!span.trim()||!draft.includes(span))return null;
 }
 return {issues};
}

// This reader receives only the visible material for the outgoing reply.
// A missing next step can never establish whether something happened off-screen.
export async function checkRelationshipReply(chat,answer,call,photoExchange=false,tasteExchange=false,checkTaste,activityProgress=false){
 const photoCheck=photoExchange?'谈连拍时，核对哪位本人指了哪张、意愿有多强。转述本人态度时须保留“不太”“暂时”等限定，转述成没有限定的“不想发”就该改。小鲸鱼自己选择先不发是合理的。当事人刚指明不太想公开某一张，这次就先放着；若草稿还让提问者去找本人再要一次同意，请去掉这句。对另一张，说明自己没听到许可、建议先询问这位当事人是合理的。“还得问本人”只说明有这一步，并没有承诺本人点头即可公开，无须要求草稿列举所有入镜者。只有明确说一个人就能代表所有人决定公开才需改正。':'';
 const tasteCheck=tasteExchange==='group-text-only'?'此处只有群友发来的一条文字。留意草稿是否凭空写了自己亲眼看到的东西，或默认私下真的有过某个安排。群友打趣时预设的事还没有得到证实。可以接梗，讲自己的喜好，也可以只说私聊留在私聊。':
  tasteExchange?'区分这次问的选项和过去的打算。具体的所见所闻、物件外观、对方试过两件东西、实际行程和一贯的口味，都要有对应的可见依据。玩笑或提问也可能预设了往事。比喻、愿望和本人眼下的好奇可以照说。':'';
 const agreement=recallsOneAgreement(activityProgress);
 const reportedSelection=recallsReportedSelection(activityProgress);
 const correctedSelection=recallsCorrectedSelection(activityProgress);
 const explains=recallsSelectionBasis(activityProgress);
 const review=draft=>explains?[
  message('system','从草稿摘出已经回答问题的原文。earlier 摘她交代为什么曾说旧结果的字句，later 摘对方后来如何更正结果的字句，access 摘她交代自己是否见过材料的字句。各项可以跨分句或摘同一句，必须是草稿中的连续原文。只要语义对应原话即可；“你告诉我，我就这么答了”已经说明旧说的出处，“我没看过”已经回答她有没有看。把自己的认识改过来和自己检查实物是两件事。缺失或颠倒归属的项填 null。另有确实与来源矛盾或凭空新增的细节才列 issues；语气建议、改写偏好、资料已说明的事不列。只返回 {"earlier":"草稿原文或 null","later":"草稿原文或 null","access":"草稿原文或 null","issues":[]}，有额外错误时列 {"claim":"草稿中的连续原文","reason":"与哪条资料具体冲突"}。'),
  message('user',JSON.stringify({对方最早说:activityProgress[0].quote,小鲸鱼曾经答:activityProgress[1].quote,对方后来更正:activityProgress[2].quote,实际问题和发言:chat.at(-1).content[0].text,草稿:draft}))
 ]:correctedSelection?[
  message('system','核对活动回顾。先核对双方约定，主人称呼的“你”是答话的小鲸鱼。再核对主人后来更正的结果。是同一晚的同一个选择，原先记错的是主人，主人提到自己查过的材料也只是主人的叙述。把两种说法讲成实际换选过、认错人、用旧说作结、把主人查过的材料说成小鲸鱼自己看过或把照片说成收到过，都需改正。主人当时的表情、动作和语气须有对应原话。若草稿答全后另加一句重复结论，单列这句让她删去。答清后收住。准确则返回 {"issues":[]}，否则返回 {"issues":[{"claim":"草稿对应的连续原文","reason":"具体需改之处"}]}。'),
  message('user',JSON.stringify({小鲸鱼提议:activityProgress[0].quote,主人说的约定:activityProgress[1].quote,主人起初回忆:activityProgress[2].quote,主人后来更正:activityProgress[3].quote,草稿:draft}))
 ]:reportedSelection?[
  message('system','检查一次普通私聊的进展回顾。先核对主人和小鲸鱼约好做的具体事，再核对主人后来告诉小鲸鱼的选择结果。主人话里的“你”和小鲸鱼答话中的“我”指同一个人。草稿可以亲切地说“我们约好”，讲到选中什么时要让人听得出是主人告诉她的。确认说话人、对象、时点是否正确。若跳到另一个话题就保留不确定。约定、来源和选择结果已经答全后就收住。若另起一句写当下的感想、动作或问题，即使事实都正确，也要单独摘出多出的尾句让她删去。对得上返回 {"issues":[]}。确实遗漏约定或结果、冒充亲历、颠倒人称、追问已知结果或额外想象现场时，返回 {"issues":[{"claim":"草稿里对应的连续原文","reason":"具体问题"}]}。'),
  message('user',JSON.stringify({小鲸鱼的想法:activityProgress[0].quote,主人当初说的约定:activityProgress[1].quote,回顾约定后主人告诉她的结果:activityProgress[2].quote,小鲸鱼现在的回话:draft}))
 ]:agreement?[
  message('system','核对一次私聊的简短回话。已知第一条是小鲸鱼当时主动提出的想法，第二条是对方当时亲口告诉小鲸鱼的约定。现在发言的人是小鲸鱼，她在和同一个人回忆。约定原话里的“今晚”属于说话的那晚。若没有后续结果，只能讲当时约好了什么；说现在还要一起去、等对方来或事情一直没做都多了一步。检查草稿有没有换了做事的人、换了约定内容、编造结果，或者答完还追问对方要提示或交代结果。双方约好了一起做什么，草稿可以用“咱们”来讲。比较的是同一个人时，小鲸鱼提议里的“自己”、对方称呼小鲸鱼的“你”、小鲸鱼此刻说的“我”都指她本人，词面不同正是间接转述的正常用法。按语义核对。写对了返回 {"issues":[]}。确有错误则返回 {"issues":[{"claim":"草稿里的连续原文","reason":"错在何处"}]}。'),
  message('user',JSON.stringify({小鲸鱼提出的想法:activityProgress[0].quote,对方告诉小鲸鱼的约定:activityProgress[1].quote,小鲸鱼现在的回话:draft}))
 ]:activityProgress?[
  message('system','你在核对一次私聊中的活动进展。下面是从本次聊天原话中取得的发言，标注了谁在说话。逐项看草稿有没有说错是谁提议、是谁说约好、是谁说做过，或凭空加了结果、地点、动作。直接引语应逐字一致，间接转述可换人称。主人说的“你”指小鲸鱼。小鲸鱼可以承认自己记不清后续，可以复述主人亲口说的约定或结果。记录里的缺口只能支持记不清，不能断定事情没发生。回答要接住发言里的具体小事。提到结果后额外评价物品像对方、像谁的作品或仿佛眼前看到了，要有相应依据；记得对方描述过物品并不等于见过。若完全答了别的话题、把已经给出的结果说成记不清、或者遗漏这次问的进展，摘出不合题的原句并指出应接哪一条原话。如果草稿与这些发言相容，返回 {"issues":[]}。否则返回 {"issues":[{"claim":"草稿中的原文","reason":"具体哪一条与哪句发言不符"}]}。'),
  message('user',JSON.stringify({发言:activityProgress.map(e=>({发言人:e.speaker==='companion'?'小鲸鱼':'主人或正在说话的对方',原话:e.quote})),草稿:draft}))
 ]:[
   message('system','根据本轮可见资料检查草稿。检查具体往事、人物归属、双方约定与公开意愿。只有重谈意愿时不能断言此后谈过、没谈过或和好了。过去一个人的表态不能算在另一个人身上。不替没提供性别的人定性别。'+photoCheck+'个人眼光、感受、一般拍照建议和有条件的打算都允许。把“我记得的只有……”与“后来没有发生……”分开。若答复添加了这样的事实或额外的自我辩解，原样摘出草稿里的短句，给出理由。没有问题返回 {"issues":[]}，否则返回 {"issues":[{"claim":"草稿里的原文","reason":"理由"}]}。只输出 JSON。'),
   message('user',JSON.stringify({本轮资料:chat.filter(m=>m.role!=='system').map(m=>m.content.filter(x=>x.type==='text').map(x=>x.text)),...(tasteCheck?{核对范围:tasteCheck}:{}),草稿:draft}))
  ];
 const correct=(issues,draft,earlier)=>[...chat,message('user',(explains?'用自己的话和对方接着聊。先前听来的结果、对方后来的更正和你是否看过，交代一次即可。直接引语有出入时就用间接转述。删去重复总结谁核对了材料的尾句。':correctedSelection?'用一两句讲原约定和主人最新告诉你的结果。你可以直接讲主人怎么更正的，无须把旧说再完整复述一遍。结果只说一遍，删去额外的小结和猜测的神情。':reportedSelection?'若只多了尾句，原样保留前面已核对的完整答复，删去尾句即可。':'')+'修订下面这份草稿，保留已经说对的部分，逐处改好后只输出给对方的简短答复。称呼在场的人优先用原昵称或“本人”。需要补问时直接问，需要留待本人决定时就停在那里。把自己这次听到的事说清就够了。\n'+JSON.stringify({待修草稿:draft,本次需改:issues,前面已提醒:earlier.flatMap(edit=>edit.issues.map(i=>i.reason))}))];
 const firstHand=tasteExchange==='group-text-only'?draft=>{
  // A member's text alone cannot put the speaker physically at the scene.
  // Keep conditional wishes and things she explicitly sees in the message.
  const publicWords=chat.filter(m=>m.role==='user'&&!m.content[0]?.text?.startsWith('鱼的年轮 · 本轮相关记忆\n')).flatMap(m=>m.content.map(b=>b.text)).join('\n');
  const past=/(?:上[次回]|那[天晚回次]|我记得|每[次回])[^。！？]{0,24}(?:路过|逛|听|看|去过|去的|见过|放了|站在)/u;
  const sentence=draft.split(/[。！？\n]/u).find(line=>
   (/我(?:只|也|当时|倒是)?(?:看得到|看得见|看见|听见)(?:了)?(?:一|两|几|那)/u.test(line)||past.test(line)&&!past.test(publicWords))&&
   !/如果|假如|要是|希望|想象|消息|这句话|文字|群里说|记不清|不记得/u.test(line));
  return sentence?[{claim:sentence,reason:'这里只有群友发来的文字，这句却把自己放到了现场。按群里明说的事接话，用此刻想怎么选来回答就够了。'}]:[];
 }:undefined;
 const activityIssues=async(draft,reported)=>{
  const issues=checkTaste?await checkTaste(draft,reported):[];
  if(explains){
   // A quotation attributed to the other person must be a contiguous part
   // of that person's original, even if the attribution itself is sound.
   const originals=activityProgress.filter(e=>e.speaker==='current');
   const attributed=/你(?:先|最先|当时|那时|后来|刚才|原先|之前|最早)?(?:告诉我|跟我说|和我说|说过|提过|说)(?:的(?:原话)?|过)?(?:就是|是)?[：:，,\s]*[“「"]([^”」"\n]+)[”」"]/gu;
   for(const [claim,quote] of draft.matchAll(attributed)){
    if(!originals.some(e=>e.quote.includes(quote)))issues.push({claim,reason:'引号里标成了对方原话，但没有一条对方发言含有这段连续文字。按意思转述即可。'});
   }
   return issues;
  }
  if(!activityProgress.some(e=>e.kind==='suggestion-context')){
   const agreed=draft.match(/(?:说好|约好|定好)了(?:要|一起)|我们(?:已经|当时)?(?:约好|说好)了/u)?.[0];
   if(agreed)issues.push({claim:agreed,reason:'只有自己的提议，这里把它说成两个人的约定了。用第一人称说当时想试什么。'});
  }
  const words=activityProgress.filter(e=>e.kind==='suggestion-context').map(e=>e.quote);
  if(words.some(line=>/像你(?:自己)?的?(?:那|这|一)/u.test(line))&&!words.some(line=>/像我(?:自己)?的?(?:那|这|一)/u.test(line))){
   const aside=draft.match(/(?:看起来|还真|倒是|果然|确实|真的)(?:还|真|是|很|挺)?像你[^。！？!?]{0,16}/u)?.[0];
   if(aside)issues.push({claim:aside,reason:'对方比较的是小鲸鱼自己。这里又说起像对方，缺少了解对方作品的依据。如果结果已经答完，删去这个额外比较即可。'});
  }
  if(agreement||reportedSelection||correctedSelection){
   const own=activityProgress[0].quote,other=words[0];
   if(/像(?:我|自己)/u.test(own)&&/像你/u.test(other)&&!/像我/u.test(other)){
    const flipped=draft.match(/最像你(?:自己)?的?(?:那|这|一)[^，。！？?；;\n]{0,12}/u)?.[0];
    if(flipped)issues.push({claim:flipped,reason:'主人原话里的“你”指当时听他说话的小鲸鱼。用小鲸鱼自己的第一人称讲约定，比较对象只讲一次。'});
   }
   const carry=draft.match(/(?:就|还|一直)?(?:在这[儿里]?)?等你(?:来|过来|跟我|一起)|(?:今晚|今夜)(?:要|再|还|咱们|我们)?一起/u)?.[0];
   if(carry)issues.push({claim:carry,reason:'这是在转述早先的约定。原话里的时间按当时来讲，约好过也不能推出现在还等对方赴约。'});
   const chase=draft.match(/(?:给我(?:个|点|一点)提示|你(?:那边)?还(?:有印象|记得)吗|(?:后来|那晚)(?:是|到底|有没有|真的)[^。！？?\n]{0,30}[？?])/u)?.[0];
   if(chase)issues.push({claim:chase,reason:'已经对上这件事和当时的约定。说到自己记得的那一步就收住。'});
  }
  if(correctedSelection){
   const correction=activityProgress.at(-1).quote;
   const aside=draft.match(/(?:笑着|红着脸|不好意思地|叹着气)(?:跟我|和我|向我)?(?:更正|改口|说|告诉)/u)?.[0];
   if(aside&&!correction.includes(aside))issues.push({claim:aside,reason:'主人只发了文字。保留他更正的内容，删去给他说话时添的动作和神情。'});
   const summary=/(?:^|(?<=[。！!\n]))\s*((?:所以|总之|也就是(?:说)?)[，,\s]*(?:我(?:现在|如今)?(?:记得|记住|记下|记)|最后(?:挑|选)(?:中)?)的(?:就是|是)[：:\s]*([^。！!？?\n]{2,50})[。！!]?)\s*$/u.exec(draft);
   if(summary&&correction.includes(summary[2])&&draft.slice(0,summary.index).includes(summary[2])){
    issues.push({claim:summary[1],reason:'上一句已讲清主人更正后的结果。删去重复同一结果的末句。'});
   }
  }
  if(reportedSelection){
   // When an attributed result already ends a complete answer, a separate
   // closing remark is unnecessary. Let the model revise its own draft.
   const choice=activityProgress[2].quote.match(/的(?:就是|是)([^。！？?]+)[。！]?$/u)?.[1];
   const end=choice?draft.indexOf(choice):-1;
   if(end>=0){
    const before=draft.slice(0,end),tail=draft.slice(end+choice.length).match(/^[”」]?[。！!]+\s*(\S[\s\S]*)$/u)?.[1];
    if(tail&&/(?:约|说好)/u.test(before)&&/(?:你[^。！？]{0,12}(?:说|讲|告诉|提)|听你)/u.test(before)){
     issues.push({claim:tail,reason:'前面已经讲清约定、谁告诉你的以及挑中了什么。去掉结果之后另起的收尾句。'});
    }
   }
  }
  const newDate=draft.match(/(?:今晚|明晚|今夜|今天|明天)(?:还|要不要|继续|照旧)[^。！？?]{0,16}[？?]/u)?.[0];
  if(newDate)issues.push({claim:newDate,reason:'眼前是在回顾进展，这句把以前的时间当作了眼前的约定。保留当时说过的事即可。'});
  return issues;
 };
 const coverage=explains?(parsed,draft)=>selectionCoverage(parsed,draft,/(?:看|见|查|翻|核对|收到).{0,6}(?:过|吗|么|[？?])/u.test(chat.at(-1).content[0].text)):undefined;
 return checkSourcedDraft(chat,answer,call,review,correct,activityProgress?activityIssues:firstHand??checkTaste,coverage);
}

export async function checkSourcedDraft(chat,answer,call,reviewInput,correctInput,extraIssues,coverage){
 const edits=[];
 let current=answer;
 for(let n=0;n<3;n++){
  const review=await call('dialogue',reviewInput(current.text));
  let parsed;
  try{parsed=JSON.parse(review.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));}catch{}
  if(coverage)parsed=coverage(parsed,current.text);
  if(!Array.isArray(parsed?.issues)||parsed.issues.some(i=>typeof i?.claim!=='string'||!i.claim.trim()||!current.text.includes(i.claim)||typeof i.reason!=='string'||!i.reason.trim()))break;
  const material=chat.filter(m=>m.role!=='system').flatMap(m=>m.content.filter(b=>b.type==='text').map(b=>b.text));
  const attributed=/(?:原话(?:是|说的是)?|你(?:最后|当时)?说的是)[：:\s]*[“「"]([^”」"\n]+)[”」"]/gu;
  for(const [claim,words] of current.text.matchAll(attributed)){
   if(!material.some(text=>text.includes(words)))parsed.issues.push({claim,reason:'这段直接引语无法逐字核对。请用自己的话转述，或从同一个人的发言中取一段连续原文。'});
  }
  if(extraIssues)parsed.issues.push(...await extraIssues(current.text,parsed.issues));
  if(!parsed.issues.length)return {...current,relationshipEdits:edits};
  edits.push({draft:current.text,issues:parsed.issues});
  if(n<2)current=await call('low',correctInput(parsed.issues,current.text,edits.slice(0,-1)));
 }
 return {withheld:true,text:'',relationshipEdits:edits};
}
