// The suggestion lives on the captured turn. Offsets point into the assistant's
// original words; stopping or correcting that source also hides the card.
const future=/^(?:(?:接下来|下次|下一步|下回)[，, ]*)?我(?:自己|也|还|下次|接下来)?(?:想|打算)(?:试试|试着|尝试|试|先|再|把|用|做|画|写|挑|比较|看看)/u;
export function suggestionExcerpt(input){
 if(input?.assistantKind!=='model_reply'||input.rehearsal!=='none'||input.synthetic||!Array.isArray(input.dialogue))return null;
 const lines=input.dialogue.filter(m=>m.role==='assistant');
 if(lines.length!==1||typeof lines[0].text!=='string')return null;
 const question=input.dialogue.find(m=>m.role==='user')?.text??'';
 if(asksSuggestionProgress(question)||/(?:上次|那次|当时|刚才|之前).{0,30}(?:想试|说过|怎么样了)/u.test(question))return null;
 const text=lines[0].text;
 for(const m of text.matchAll(/(?:^|(?<=[。！!\n]))\s*([^。！？!?\n]+)([。！!]|$)/gu)){
  const line=m[1].trim();
  if(!future.test(line)||line.length>320||/[“”「」"<>]|还没想好|不知道|不确定要不要|先不做|不想做了|算了|说着玩|如果你/u.test(line))continue;
  const detail=line.replace(/^.{0,24}?想试(?:点别的|一试|试看|一下)?[：:]\s*/u,'');
  if(!/(?:把.{1,24}(?:看|挑|写|画|放|比|试|做)|(?:看看|看一遍|比较|挑出|画|写|描|做|用|听|观察|试做|试着|收集|整理|找出|辨认|练习).{2,})/u.test(detail))continue;
  return {start:m.index+m[0].indexOf(detail),length:detail.length};
 }
 return null;
}

// Build the partial index once. Existing libraries use the same extraction as
// new turns and retain their original timestamps and evidence identifiers.
export function indexChatSuggestions(db){
 if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='chat_activity_suggestions'").get())return;
 db.transaction(()=>{
  const update=db.prepare("UPDATE companion_evaluations SET data=json_set(data,'$.chatSuggestion',json(?)) WHERE id=?");
  const scan=db.prepare("SELECT rowid,id,data FROM companion_evaluations WHERE rowid>? AND json_extract(data,'$.input.assistantKind')='model_reply' ORDER BY rowid LIMIT 128");
  let cursor=0;
  for(;;){
   const batch=scan.all(cursor);if(!batch.length)break;
   for(const row of batch){const s=suggestionExcerpt(JSON.parse(row.data).input);if(s)update.run(JSON.stringify(s),row.id);}
   cursor=batch.at(-1).rowid;
  }
  db.exec("CREATE INDEX chat_activity_suggestions ON companion_evaluations(json_extract(data,'$.channel'),json_extract(data,'$.createdAt')) WHERE json_extract(data,'$.chatSuggestion') IS NOT NULL");
 })();
}
export const asksSuggestionProgress=q=>/^(?:还记得[，, ]*)?(?:上次|上回|之前|昨天|前天)?(?:说的|提的|聊的)?(?:那件事|那回事|那个(?:打算|想法|建议)|想试的那件事)(?:后来|现在)?(?:怎么样了|怎样了|有进展吗|进展如何|做了吗)[？?。！!\s]*$/u.test(q.trim());

// A question about an earlier claim must identify what the speaker said.
export function selectionBasisTarget(query){
 const m=/^(?:那|可是|不过|所以)?你(?:上次|上回|之前|先前|当时|原来)(?:怎么|为什么|为啥)(?:会)?说(?:的)?(?:是|选的是|挑的是)[“「]?([^，,。？?！!“”「」\n]{2,32})[”」]?(?:[？?。]|$)/u.exec(query.trim());
 return m?.[1].trim()??null;
}

// An explicit first-person correction names both the replacement and the
// previously misremembered object. The reported inspection is speaker testimony.
export function selectionCorrection(words){
 if(typeof words!=='string'||/[？?“”「」<>]|如果|可能|好像|应该|不确定|记不清|也许/u.test(words))return null;
 const match=/^(?:我(?:刚刚?|后来|又|重新)?(?:翻|看|查|核对)(?:了|过)?(?:一下|下)?(?:照片|相片|记录|笔记|票根)[，,。]\s*)?(?:那晚|那天|那回|那次|昨晚|当时)(?:我们|咱们|咱俩)?最(?:后|终)(挑|选)(?:中|出)?的(?:就是|是)([^，,。！？\n]{2,64})[，,。]\s*我把([^，,。！？\n]{2,32})记错了[。！!]?$/.exec(words.trim());
 if(!match||match[2].includes(match[3]))return null;
 return {verb:match[1],previous:match[3]};
}

export function selectionResult(words){
 if(typeof words!=='string'||/[？?“”「」<>]|如果|可能|不确定|记不清/u.test(words))return null;
 return /^(?:那晚|那天|那回|那次|昨晚|后来)?(?:我们|咱们|咱俩)最(?:后|终)(挑|选)(?:中|出)?的(?:就是|是).+/u.exec(words)?.[1]??null;
}
