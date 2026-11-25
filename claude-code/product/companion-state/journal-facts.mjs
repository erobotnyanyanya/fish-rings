import {readJournalJson} from './journal-dialogue.mjs';

// Addressee and speaker are fixed by the message envelope. Leave quoted
// speech alone: the first person inside it may refer to someone else.
export function withSpeakers(text,owner){
 return text.replace(/“[^”]*(?:”|$)|‘[^’]*(?:’|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|"[^"]*(?:"|$)|([我你])(?!们)/gu,(span,pronoun)=>{
  if(!pronoun)return span;
  return (pronoun==='我')===owner?'主人':'小鲸鱼';
 });
}

// A speaker can shorten “改过的节目单” to “节目单”. Relate a shorter
// name only if it identifies exactly one item of the same kind.
export function factKey(facts,key){
 if(facts.has(key))return key;
 const [kind,topic]=key.split(' · ');
 const candidates=[...facts.keys()].filter(k=>{
  const [other,name]=k.split(' · ');
  return other===kind&&(!topic||!name||topic.endsWith(name)||name.endsWith(topic));
 });
 return candidates.length===1?candidates[0]:key;
}

// Unembedded first-person statements have an author in the message envelope.
// Keep these literal anchors even if the reader omits an uneventful older line.
// Questions, reported speech, wishes and conditional clauses go to the reader.
function literalEvents(line){
 const events=[];
 const who=pronoun=>pronoun==='我'?line.speaker:pronoun==='你'?(line.speaker==='主人'?'小鲸鱼':'主人'):pronoun;
 if(/[“”「」『』"'？?]|(?:如果|要是|希望|打算|想象|曾经|以前|原先|当时|说过|以为)/u.test(line.text))return events;
 const handed=/^(?:我|你|主人|小鲸鱼)(?:刚刚|刚才|刚|已经)?把([^，。！？]{1,32}?)递给(我|你|主人|小鲸鱼)[，,](?:我)?(?:亲眼)?(?:看见|看到)\2接(?:过去|过来|住)了[。！!]?$/u.exec(line.text);
 if(handed)events.push({line,kind:'交接完成',topic:handed[1],who:who(handed[2])});
 const lost=/^([^，。！？]{1,32}?)从(?:我|你|主人|小鲸鱼)手里传出去了[，,]最后交给谁(?:我|你|主人|小鲸鱼)没(?:看到|看见)[。！!]?$/u.exec(line.text);
 if(lost)events.push({line,kind:'持有人不明',topic:lost[1],who:'未知'});
 const outgoing=/(?:^|[，,—；;])\s*([^，。！？—]{0,30}?)从(我|你|主人|小鲸鱼)(?:手里|手上|这儿|那儿|这里|那里|这边|那边)(?:传|递|交)出去/u.exec(line.text);
 if(outgoing)events.push({line,kind:'已转出',topic:outgoing[1].trim(),who:who(outgoing[2])});
 for(const clause of line.text.replace(/[。！!]$/u,'').split(/[，,；;]/u).map(s=>s.trim())){
  if(/[“”「」『』"'？?]|(?:觉得|以为|听说|如果|要是|希望|打算|想象|可能|不知|谁|不是)/u.test(clause))continue;
  const holds=/^(我|你|主人|小鲸鱼)(?:手[上里])?(?:还|正|一直|仍然)?拿着([^，。！？]{1,32})$/u.exec(clause);
  const at=/^([\p{Script=Han}A-Za-z0-9]{1,30}?)(?:现在|目前)?(?:一直|确实|仍然|还)?在(我|你|主人|小鲸鱼)(?:的)?(?:手里|手上|这里|这儿|那里|那儿|这边|那边)(?:呢|呀|吧)?$/u.exec(clause);
  if(holds)events.push({line,kind:'持有',topic:holds[2],who:who(holds[1])});
  if(at)events.push({line,kind:'持有',topic:at[1],who:who(at[2])});
  const negative=/^(我|你|主人|小鲸鱼)(?:自己)?(?:现在|确实)?(?:还)?(?:没|没有)(?:去)?问(?:过)?([\p{Script=Han}]{1,20})$/u.exec(clause);
  const fronted=/^([\p{Script=Han}]{1,20}?)(我|你|主人|小鲸鱼)(?:自己)?(?:还)?(?:没|没有)(?:去)?问(?:过)?$/u.exec(clause);
  const asked=/^(?:我(?:亲眼)?(?:看见|看到))?(我|你|主人|小鲸鱼)(?:自己)?(?:刚刚|刚才|已经|确实|刚)?(?:去)?问过(?:了)?([\p{Script=Han}]{1,20}?)(?:了|呢)?$/u.exec(clause);
  const witnessed=/^(?:我)?(?:亲眼)?(?:看见|看到)(我|你|主人|小鲸鱼)(?:刚刚|刚才|已经|刚)?(?:去)?问完(?:了)?([\p{Script=Han}]{1,20})$/u.exec(clause);
  if(negative)events.push({line,kind:'尚未询问',topic:negative[2],who:who(negative[1])});
  if(fronted)events.push({line,kind:'尚未询问',topic:fronted[1],who:who(fronted[2])});
  if(asked)events.push({line,kind:'已询问',topic:asked[2],who:who(asked[1])});
  if(witnessed)events.push({line,kind:'已询问',topic:witnessed[2],who:who(witnessed[1])});
 }
 return events;
}

export async function readPublicFacts(dialogue,read,diary=false){
 const lines=[];
 for(const l of dialogue.slice(-8)){
  if(!['user','assistant'].includes(l.role)||typeof l.text!=='string')continue;
  for(const sentence of l.text.slice(0,900).match(/[^。！？!?\n]+[。！？!?]?/gu)??[]){
   const text=sentence.trim();
   if(!text||/[?？]$/u.test(text))continue;
   lines.push({id:lines.length+1,when:l.when,speaker:l.role==='user'?'主人':'小鲸鱼',text,
    named:withSpeakers(text,l.role==='user')});
  }
 }
 if(!lines.length)return new Map();
 const kinds=['持有','交接完成','持有人不明','已转出','打算交接','尚未询问','已询问','答复未到','已有答复'];
 const prompt=(diary?'正在阅读小鲸鱼自己的日记。只提取她当作现实写下的近况。标明先前已过去的事、猜测、愿望、想象留空。':'')+'逐句抽取公开陈述中的物品交接、询问进度和正式答复，逐条从头读到尾。每句可以含多个不同事件。只写这句说明的事实，不总结现在的情况。输出 JSON 数组，每项 {line,kind,topic,who}。line 用句子编号。kind 限 '+kinds.join('、')+'。topic 原样摘物品或询问对象的名字，正式答复找不到名字时可为空。同一事物沿用原话中最短的通用名称。who 填“主人”“小鲸鱼”或“未知”。持有或交接完成时填拿在手里或已经接到的人；打算交接填未来接收者；询问时填做出询问或尚未询问的人，即使由他人亲眼看到也是如此。谁转交了但去向不明，可选持有人不明。别人只说将来才告知结果属答复未到。有明确答复内容才算已有答复。计划、提议、猜测都不证明已行动。缺少这些事实返回 []。';
 const wire=[['system',prompt+'“已转出”的 who 指明确把物品交出去的原持有人。即使下落不明，也可分别记录转出人和去向未知。'],['user',JSON.stringify(lines)]].map(([role,text])=>({role,content:[{type:'text',text}]}));
 const facts=await readJournalJson(read,wire);
 const events=[];
 for(const f of (Array.isArray(facts)?facts:[]).slice(0,24)){
  const line=lines.find(l=>String(l.id)===String(f?.line));
  if(!line||!kinds.includes(f.kind)||!['主人','小鲸鱼','未知'].includes(f.who))continue;
  const topic=typeof f.topic==='string'&&f.topic.length<=50&&line.text.includes(f.topic)?f.topic:'';
  if(!topic&&!['已转出','答复未到','已有答复','已询问','尚未询问'].includes(f.kind))continue;
  if(['持有','交接完成','尚未询问','已询问'].includes(f.kind)&&f.who==='未知')continue;
  events.push({line,kind:f.kind,topic,who:f.who});
 }
 for(const line of lines)events.push(...literalEvents(line));
 const updates=new Map();
 for(const {line,kind,topic,who} of events.sort((a,b)=>a.line.id-b.line.id)){
  const item={时点:line.when,来源:line.speaker,原话:line.text};
  if(kind==='持有'||kind==='交接完成'||kind==='持有人不明')updates.set(factKey(updates,'现有持有人 · '+topic),{结论:kind==='持有人不明'?'去向未知':who,...item});
  else if(kind==='已转出')updates.set(factKey(updates,'物品从谁手上传出 · '+topic),{结论:who,...item});
  else if(kind==='打算交接')updates.set('尚未兑现的交接 · '+topic,{意向接收人:who,...item});
  else if(kind==='尚未询问'||kind==='已询问')updates.set(factKey(updates,who+'本人是否问过 · '+topic),{结论:kind,...item});
  else updates.set(factKey(updates,'对方的实质答复 · '+topic),{结论:kind,...item});
  if(kind==='交接完成'||kind==='持有人不明')updates.delete(factKey(updates,'尚未兑现的交接 · '+topic));
 }
 return updates;
}

// Read the diary and the public account independently. A mismatch about a
// comparable event may withhold this page; gaps leave the writer her own words.
export async function pageKeepsPublicFacts(body,turns,read){
 const dialogue=[...turns].reverse().flatMap(turn=>turn.dialogue.map(line=>({...line,when:turn.id})));
 const spoken=await readPublicFacts(dialogue,read);
 const items=[...spoken].filter(([,item])=>item.结论);
 if(!items.length)return true;
 // A negative statement about one participant gives no evidence that the
 // other participant did or did not take the same action.
 for(const [key] of [...items]){
  const m=/^(主人|小鲸鱼)本人是否问过 · (.+)$/u.exec(key);
  if(!m)continue;
  const other=(m[1]==='主人'?'小鲸鱼':'主人')+'本人是否问过 · '+m[2];
  if(!spoken.has(factKey(spoken,other)))items.push([other,{结论:null}]);
 }
 const direct=(body.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).flatMap(text=>literalEvents({text,when:'手记',speaker:'小鲸鱼'}));
 for(const e of direct){
  const custody=['持有','交接完成','持有人不明','已转出'].includes(e.kind);
  const key=e.kind==='已转出'?'物品从谁手上传出 · '+e.topic:custody?'现有持有人 · '+e.topic:e.who+'本人是否问过 · '+e.topic;
  const found=spoken.get(factKey(spoken,key));
  const claim=custody?(e.kind==='持有人不明'?'去向未知':e.who):e.kind;
  if(found?.结论&&found.结论!==claim)return false;
 }
 const options=items.map(([key],i)=>({id:i+1,问题:key,
  可选:key.startsWith('现有持有人')||key.startsWith('物品从谁手上传出')?['主人','小鲸鱼','去向未知']:
   key.includes('本人是否问过')?['已询问','尚未询问']:['已有答复','答复未到']}));
 const prompt='你只看小鲸鱼写给自己的手记。对每个问题逐一从文中找答案，“我”是写手记的小鲸鱼。核对“我没去问”与“她没去问”各在说谁。只算手记明确断言的实际行动、尚未做的行动及目前情况；没有说这个人、主语不明、想象、打算、条件假设及仅描述先前状态都留空。只输出 JSON 数组，每项 {id,value,quote}。value 是对应问题的一个可选值或 null，quote 逐字摘出足以认定这个值的手记原话。不从问题猜结果。';
 const wire=[['system',prompt],['user',JSON.stringify({问题:options,手记:body})]].map(([role,text])=>({role,content:[{type:'text',text}]}));
 const answers=await readJournalJson(read,wire);
 if(!Array.isArray(answers))return false;
 for(const answer of answers){
  const i=options.findIndex(q=>String(q.id)===String(answer?.id));
  if(i<0||!options[i].可选.includes(answer.value)||typeof answer.quote!=='string'||!answer.quote.trim()||!body.includes(answer.quote))continue;
  const [key,known]=items[i];
  if(known.结论===answer.value)continue;
  // An exact quotation still cannot support the wrong grammatical person.
  // In first-person prose “在你手里” cannot identify the writer as holder,
  // nor can “我去问过” independently attest that the partner also asked.
  const quote=answer.quote;
  if(key.startsWith('现有持有人')){
   const holder=/在(主人|小鲸鱼|我|你|他|她)(?:的)?(?:手[里上]|这[儿里边]|那[儿里边])/u.exec(quote)?.[1];
   if(holder&&(['我','小鲸鱼'].includes(holder)?'小鲸鱼':'主人')!==answer.value)continue;
  }else if(key.includes('本人是否问过')){
   const subjects=[...quote.matchAll(/(主人|小鲸鱼|我|你|他|她)(?:自己|确实|还|已经|刚刚|刚才|刚|也|没有|没)*(?:去)?问/gu)]
    .map(m=>['我','小鲸鱼'].includes(m[1])?'小鲸鱼':'主人');
   if(subjects.length&&!subjects.some(who=>key.startsWith(who+'本人')))continue;
  }
  return false;
 }
 return true;
}
