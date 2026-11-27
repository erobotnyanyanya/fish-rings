import {checkSourcedDraft} from '../../claude-code/product/companion-state/relationship-reply.mjs';

const message=(role,text)=>({role,content:[{type:'text',text}]});
const words=m=>m.content.map(b=>b.text).join('\n');
const memoryHeader='鱼的年轮 · 本轮相关记忆\n';
const isMemory=m=>m.role==='user'&&(m.source?m.source.kind==='fish-rings-memory':words(m).startsWith(memoryHeader));
const asksDestination=line=>/(?:最后|最终|后来|实际|到底|那[天晚次]).{0,18}(?:去[了的]?哪(?![家儿里]?[也都])|去了没|去没去|(?:去成|成行)[了没]?[吗么？?])/u.test(line);
const proposes=line=>/(?:提议|建议|打算|想去|愿意去|要不.{0,10}去|决定.{0,6}去|不如.{0,8}去)/u.test(line);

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
 if(!asking&&!updating)return null;
 const visible=chat.filter(isMemory).map(words);
 const notes=(frame.memories??[]).filter(m=>m.sourceIds?.length&&m.text?.trim()&&visible.some(s=>s.includes(m.text)||s.includes(JSON.stringify(m.text).slice(1,-1))));
 return {turns:turns.map(m=>message(m.role,words(m))),proposal:words(turns.at(asking?-2:-4)),updating,notes:notes.map(n=>({标题:n.title,内容:n.text}))};
}

export async function replyToOuting(chat,{turns,proposal,updating,notes},call){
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
 if(attested)material.关于结果的材料=entry;
 else if(parts?.outcome!==null)material.可核对的话=sources;
 const adjacent=turns.slice(updating?-3:-1);
 const writer=[message('system',persona+'\n你正和刚才那个人接着聊天。用一两句平常话，把自己当时的提议和最后的行程放在各自的时间上。结果没把握就说到自己记得的地方。若主人刚把结果告诉你，就照着新听到的事接一句。上句若还拿不准，现在才知道就好。只谈这回，省去没提到的动作、原因和内心戏。'),message('user',JSON.stringify(material)),...adjacent];
 const review=draft=>[message('system','核对小鲸鱼对这趟行程的简短回答。“我”是小鲸鱼，“你”是主人。把两项分开读：①她提议了什么；②谁知道后来实际怎么样。若答复提到有根据的提议，而且按眼下所知回答了结果，这两项就齐了。无需复述更早的提议、原因和收到的通知，省略这些来龙去脉完全合理。只纠正有事实后果的差错：认错具体去处或说话人、把提议或猜测当作实际行程、把新告知说成旧记忆、凭空添了后来做过的事情。提到结果未知或主人刚告知，可以很简短。不要给措辞和详略提意见。无误只返回 {"issues":[]}。若确有上述差错，返回 {"issues":[{"claim":"草稿里确有的连续原文","reason":"此处断言了哪项没有依据的事实"}]}。'),
  message('user',JSON.stringify({提议原句:excerpt,这轮主人原话:words(turns.at(-1)),私聊:history,笔记:notes,小鲸鱼答复:draft}))];
 const revise=(issues,draft)=>[...writer,message('user','只保留能核对、且跟眼前问题有关的部分。与问题无关的细节可以整句省去。用自己的口吻直接回复主人。\n'+JSON.stringify({草稿:draft,待改:issues}))];
 const previouslyUnsure=updating&&/不(?:敢肯定|知道|确定|太?清楚)|拿不准|说不[上准]|记不[得清]|没(?:底|把握)/u.test(words(turns.at(-2)));
 const checkChange=draft=>{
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
