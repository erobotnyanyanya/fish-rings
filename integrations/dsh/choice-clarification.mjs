const text=m=>m.content.filter(b=>b.type==='text').map(b=>b.text).join('\n');

export function asksAboutEarlierChoice(line){
 return /(?:上次|上回|那次|上个月|先前|之前|以前).{0,20}(?:本来|原本|最初|一开始).{0,20}(?:想|选|打算).{0,30}(?:为什么|怎么|什么让).{0,8}(?:改|换|变)/u.test(line);
}

// Only consult the immediately preceding exchange on this conversation's
// surface. Injected context and retired memory blocks are not human turns.
export function choiceClarification(readHistory,hint,includesCurrent=false){
 if(typeof hint!=='string'||hint.length>120||!/(?:那|这|的)(?:一)?(?:次|回|趟)(?:[呀啊呢哦。！!\s]*)$/u.test(hint))return null;
 if(/(?:不想|不再|先不|别再|别)(?:聊|谈|提|说|问|回顾)|换个话题/u.test(hint))return null;
 const turns=readHistory().filter(m=>m.role==='assistant'||m.role==='user'&&(m.source?m.source.kind==='user':!text(m).startsWith('鱼的年轮 · 本轮相关记忆\n')));
 if(includesCurrent){
  const last=turns.pop();
  if(last?.role!=='user'||text(last)!==hint)return null;
 }
 const [ask,reply]=turns.slice(-2);
 if(ask?.role!=='user'||reply?.role!=='assistant')return null;
 const question=text(ask),clarification=text(reply);
 const asksForHint=/(?:哪一?[次回趟][^。！？\n]{0,10}[呀呢吗啊？?]|(?:给我|给个|能给|提个|再说|多说|补个|帮我)[^。！？\n]{0,15}(?:提示|线索|醒|细节)|提醒我一下)/u.test(clarification);
 if(!asksAboutEarlierChoice(question)||!asksForHint)return null;
 return {question,clarification,hint};
}

// Find an alignment, then independently check that the clue singles it out
// among the currently readable notes. A negative judgment never supplies a
// quotation. The source link always belongs to the positively aligned note.
export async function matchClarifiedChoice(notes,hint,call){
 if(!notes.length)return null;
 const candidates=notes.map(({ref,text})=>({编号:ref,笔记:text}));
 async function read(instruction,data){
  const message=(role,text)=>({role,content:[{type:'text',text}]});
  const answer=await call('dialogue',[message('system',instruction),message('user',JSON.stringify(data))]);
  try{return JSON.parse(answer.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));}catch{return null;}
 }
 const located=await read('找出主人指认的是哪一次商量。一次商量包括最初的想法、收到的消息和后来打算；主人可能只提其中一个细节，不需要知道最后去了哪里。比较所有笔记，找与这个细节所说的物件与动作吻合的片段。可以换词，也可以省略没有否定的细节。若只有一条有具体依据，返回 {"ref":"编号","cue":"提示中的逐字短语","quote":"这条笔记中的逐字短语"}。共同主题、只凭名字、多条都符合、提示互相矛盾或全都不符，返回 null。', {提示:hint,候选:candidates});
 if(typeof located?.ref!=='string')return null;
 const note=notes.find(n=>n.ref===located.ref);
 if(!note||typeof located.cue!=='string'||located.cue.trim().length<2||!hint.includes(located.cue)||
    typeof located.quote!=='string'||located.quote.trim().length<2||!note.text.includes(located.quote)||
    notes.some(n=>n!==note&&(n.ref===note.ref||n.text.includes(located.quote))))return null;
 const others=candidates.filter(n=>n.编号!==note.ref);
 if(others.length){
  const checked=await read('寻找第二种有文字依据的解释。只在剩下的笔记中寻找那次活动的实际线索。如果也有一段写到主人提示的那个具体细节，返回 {"alternatives":[{"ref":"另一个编号","quote":"其中的连续原文"}]}。若只是同一个馆或同类活动，具体细节不同，返回 {"alternatives":[]}。若提示明确否定已对上的细节、混合两件事或有相矛盾的限定，返回 null。不要假定已经到场。',{主人提示:hint,已经对上的短语:located.quote,剩下的笔记:others});
  if(!Array.isArray(checked?.alternatives)||checked.alternatives.length)return null;
 }
 return {note,cue:located.cue,quote:located.quote};
}
