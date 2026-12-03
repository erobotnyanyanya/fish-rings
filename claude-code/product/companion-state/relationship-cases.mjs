import {asksSuggestionProgress,selectionBasisTarget,selectionCorrection,selectionResult,suggestionExcerpt} from './chat-suggestions.mjs';
import {observedOriginal} from '../memory-tree/observed-original.mjs';

const markers={resolved:['没有误会了','误会解开了','已经和好','我接受道歉','已经说清楚'],paused:['先别提','晚点再谈','先不聊','先放一放','先缓缓'],invited:['现在可以聊','我想接着谈','咱们再说说','我愿意继续谈'],open:['我有意见','我有点介意','我很介意','我觉得被误解','我们有误会','有点误会','我很生气']};
const detailStarts={boundary:['我不愿意','我不同意','我同意'],practice:['我习惯','我们约好','我们说好','咱们说好','咱俩说好','咱们约好','咱俩约好']};
const hints=[...Object.values(markers).flat(),...Object.values(detailStarts).flat()];
const predicate="json_extract(data,'$.sourceId') IS NOT NULL AND ("+hints.map(word=>"instr(json_extract(data,'$.input.dialogue'),'"+word+"')>0").join(' OR ')+")";
const indexed=new WeakSet();
const preferenceQuestion=/(?:你(?:自己)?[^。！？?]{0,24})?(?:更?喜欢|偏爱|中意|想选|会选|更想去|更想要|更想看)[^。！？?]{0,6}哪|你(?:自己)?(?:的)?(?:喜好|口味)/u;
const statedTaste=/(?:^|[。！？!？\n]\s*)我(?:自己|倒是|个人|这回|这次)?(?:更喜欢|比较喜欢|还是喜欢|会选|想选|偏爱|喜欢|好奇|想知道|想弄清|对[^。！？]{1,24}(?:感兴趣|好奇))/u;
// An idea is kept with its question and speaker, including uncertainty.
const directedIdea=/你(?:自己|还|也|更|最|会|下次|下回|上次|上回|刚才|刚刚|那时|当时|以后|后来|接下来|下一步|之前|本来|原本|现在|说过|说|提到|提过)*(?:想(?:先|再|自己|亲手)?(?:试|尝试|做|画|写|用|把)|打算(?:先|再|怎么|做))/u;
export const asksOwnIdea=line=>typeof line==='string'&&directedIdea.test(line);
const ownIdea=/(?:^|[。！？!？\n，,]\s*)(?:(?:下次|接下来|下一步)[，, ]*)?我(?:自己|倒是|还|也|有点|下次|接下来|下一步)?(?:想(?:先|再|自己|亲手)?(?:试|尝试|做|画|写|用|把)|打算(?:先|试|做|画|写|用|把))/u;
const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
const genericWords=new Set('上次 之前 当时 后来 先前 原来 从前 过去 记得 记住 回想 怎么 为什么 什么 哪个 哪张 哪家 哪种 哪本 选择 选项 理由 觉得 喜欢 中意 更喜欢 自己 你的 我的 一张 时候 主人 小鲸鱼 那次 比较 以前 最近 偏爱 口味 喜好 想选 还是 更想 好奇 兴趣 分歧 默契 介意 哪些 怎么样 说好 打算 哪儿 我们 咱们 咱俩 之间 已经 后续 修复 约定 意见 这件 事情 那件 下次 下一步 接下来 打算 想试 想做 试试 尝试 什么事 感兴趣 偏好 这点 问过'.split(' '));

function spokenPreference(input){
 if(input?.assistantKind!=='model_reply'||input.rehearsal!=='none'||input.synthetic)return null;
 const question=userWords({input});
 const replies=input.dialogue.filter(m=>m.role==='assistant');
 if(!question||replies.length!==1||replies[0].text.length>1400||/(?:上次|当时|还记得|之前).{0,30}(?:喜欢|选|想试|想先试|打算)|(?:以前|上次|之前)怎么想/u.test(question))return null;
 const quote=replies[0].text.trim();
 // A question about taste can receive a refusal or an uncertain answer. Keep
 // the actual words as a reply, not as a categorical personality attribute.
 const intention=ownIdea.test(quote)||asksOwnIdea(question);
 if(!intention&&!statedTaste.test(quote)&&!(preferenceQuestion.test(question)&&/你(?:自己)?[^，。！？?]{0,18}(?:喜欢|偏爱|中意|想选|会选|更想)/u.test(question)))return null;
 return {question,quote,...(intention?{intention:true}:{})};
}

const suggestionReport=words=>!/[？?]/u.test(words)&&/(?:我们|咱俩|咱们)(?:约好|说好)|(?:后来|那晚|昨晚|昨天|最后|实际|刚才|已经|完成了|做完了)/u.test(words);
export function hasPersonalObservation(input){
 if(input?.rehearsal!=='none'||input.synthetic)return false;
 const words=userWords({input},!!input.participant);
 return !!words&&(!!relationStep(words)||!!detail(words)||!!spokenPreference(input)||!!suggestionExcerpt(input)||!!selectionResult(words)||!!selectionCorrection(words)||photoPair(words)||photoWish.test(words)||
  /^我(?:刚才|刚刚)?(?:说|指)的是/u.test(words)&&photoMention.test(words));
}

export function chatSubjectTerms(query){
 const terms=new Set();
 let previous='';
 for(const {segment,isWordLike} of segmenter.segment(query)){
  if(isWordLike&&segment.length>=2&&!genericWords.has(segment))terms.add(segment.toLowerCase());
  // ICU can split a short noun such as 星图 into two one-character words.
  const single=isWordLike&&/^\p{Script=Han}$/u.test(segment)&&!/[你我他她它的地得这那哪了对在有想和吗么呢是还会上下为]/u.test(segment);
  if(single&&previous)terms.add(previous+segment);
  previous=single?segment:'';
 }
 return [...terms];
}

function tasteTerms(query){
 if(!asksOwnIdea(query)&&!preferenceQuestion.test(query)&&!(/你/u.test(query)&&/喜欢|偏爱|偏好|好奇|感兴趣/u.test(query))&&!/(?:你.{0,12}(?:当时|上次|之前)|(?:当时|那次)为什么).{0,16}(?:挑|选|喜欢)/u.test(query))return [];
 return chatSubjectTerms(query);
}

function personalStatement(line){
 if(typeof line!=='string'||line.length>800||/[?？“「"<>]|如果|假如|要是|除非|听说|转述|代.{0,3}说/u.test(line))return null;
 const words=line.trim();
 let named=words.match(/^(?:关于|说到|对于|因为|就)([^，。！：,:]{1,35}?)(?:这件事|那件事|的问题|这事|那事)?[，,：:]\s*(.+)$/u);
 if(!named){
  const plain=words.match(/^([^，。！：,:]{1,35}?)(?:这件事|那件事|这事|那事|的时候)?[，,：:]\s*((?:我|咱们|咱俩|已经|误会|现在可以聊|先别提).+)$/u);
  if(plain&&!/^(?:我|你|他|她|咱|已经|先别提)|说|转告|告诉|表示|提到|觉得|听到|听见/u.test(plain[1]))named=plain;
 }
 return {topic:named?.[1]?.trim(),words:(named?.[2]??line).trim()};
}
export function relationStep(line){
 const statement=personalStatement(line);
 if(!statement)return null;
 // Match what the speaker asserts, not a word embedded in a denial or report.
 for(const [step,phrases] of Object.entries(markers)){
  for(const phrase of phrases){
   if(!statement.words.startsWith(phrase))continue;
   const rest=statement.words.slice(phrase.length);
   if(!/^(?:了)?(?:[。，,！!；;\s]|$)/u.test(rest)&&!(step==='paused'&&/^(?:这个|这件事|那个|那件事)[了吧。！!，,\s]*$/u.test(rest)))continue;
   if(/才怪|这只是.{0,4}假设|我收回(?:这句|刚才)/u.test(rest))continue;
   return {step,topic:statement.topic};
  }
 }
 return null;
}
function detail(line){
 const s=personalStatement(line);
 if(!s)return null;
 if(!s.topic){
  // An explicit first-person photo boundary also occurs in ordinary introductions.
  const match=s.words.match(/^(?:我是[^。，,！？<>]{1,32}[。，,！!]\s*)*(我(?:不愿意|不同意|同意))这张(合照|照片)(?:被)?(?:公开|发布|发出去)[。！!]?$/u);
  return match?{kind:'boundary',topic:match[2]}:null;
 }
 for(const [kind,starts] of Object.entries(detailStarts)){
  if(starts.some(word=>s.words.startsWith(word)))return {kind,topic:s.topic};
 }
 return null;
}
export function projectRelations(events){
 const cases=[],unassigned=[],statements=new Map();
 for(const e of events){
  const fact=detail(e.quote);
  if(fact)statements.set(JSON.stringify([e.participant,fact.topic,fact.kind]),{...e,...fact});
  const action=relationStep(e.quote);if(!action)continue;
  const active=cases.filter(c=>c.participant===e.participant&&c.phase!=='resolved');
  const matching=action.topic?active.filter(c=>c.topic===action.topic):active;
  if(action.step==='open'&&(action.topic?matching.length===0:!active.length)){
   cases.push({id:e.id,participant:e.participant,topic:action.topic??null,phase:'open',steps:[e]});continue;
  }
  if(matching.length!==1||(!action.topic&&action.step==='open')){unassigned.push(e);continue;}
  matching[0].phase=action.step;matching[0].steps.push(e);
 }
 return {items:cases,statements:[...statements.values()],unassigned,waiting:cases.some(c=>c.phase==='paused'),invited:cases.some(c=>c.phase==='invited')};
}
function userWords(job,requireWrapped=false){
 if(!Array.isArray(job.input?.dialogue))return null;
 const users=job.input.dialogue.filter(x=>x.role==='user');
 if(users.length!==1)return null;
 const line=users[0].text;
 if(typeof line!=='string')return null;
 if(!job.input.participant||!line.includes('<user_message'))return requireWrapped?null:line;
 // The bridge attests the sender separately. Never take a nickname or quoted
 // forward as a first-person statement. Keep the unmodified capture in the tree.
 const wrapped=line.match(/^(?:\[[^\]\r\n]*\]\s*)?<user_message qq="(\d+)"[^<>]*>\s*([^<>]+?)\s*<\/user_message>$/u);
 return wrapped&&job.input.participant.endsWith(':user:'+wrapped[1])?wrapped[2]:null;
}
const photoMention=/(?:合照|合影|照片|连拍|[这那哪两一]张|第[一二三四五六七八九十\d]+张|公开相册)/u;
const photoPair=line=>/(?:两张|连拍)/u.test(line)&&/(?:照片|合照|合影|连拍)/u.test(line)&&/(?:第一张|前一张)/u.test(line)&&/(?:第二张|后一张)/u.test(line);
const photoWish=/^(?:(?:那|这|其中一|第[一二三四五六七八九十\d]+)张(?:合照|照片)?[，,、 ]*)?我(?:自己)?(?:不太想|不想|不愿意|不太愿意|暂时不想|还没想好|愿意|同意)(?:公开|被公开|发(?:出去|出来|到公开相册)?)(?:了)?[。！!\s]*$/u;

// These short, single-occasion boundaries also exist in older topic records.
function singlePhotoBoundary(line){
 const fact=detail(line);
 return fact?.kind==='boundary'&&(/这张(?:照片|合照)/u.test(line)||
  /^(?:照片|合照|合影|连拍)$/u.test(fact.topic)&&/^我(?:同意|不同意|不愿意)(?:公开|发布|发出去)[。！!\s]*$/u.test(personalStatement(line).words));
}
// Preserve the attributed exchange. A pointer names an object, it cannot
// strengthen a hesitation into a prohibition or give permission for a sibling.
function recentPhotoExchange(turns){
 let evidence=[];
 const speakers=new Set();
 for(const t of turns){
  const line=t?.quote,statement=personalStatement(line);
  if(statement&&photoPair(line)&&!/^我.*(?:说|指)的是/u.test(line)){
   evidence=[{...t,kind:'photo-set'}];speakers.clear();continue;
  }
  if(!evidence.length)continue;
  if(statement&&(photoWish.test(line)||singlePhotoBoundary(line))){
   speakers.add(t.participant);evidence.push({...t,kind:'photo-wish'});continue;
  }
  if(statement&&/^我(?:刚才|刚刚)?(?:说|指)的是/u.test(line)&&photoMention.test(line)){
   if(speakers.has(t.participant))evidence.push({...t,kind:'photo-reference'});
   continue;
  }
  // A question is not a new decision. An unrelated or unreadable turn
  // breaks the short exchange rather than attaching a pointer to an old set.
  if(line&&photoMention.test(line)&&/[?？]/u.test(line))continue;
  evidence=[];speakers.clear();
 }
 return evidence;
}
const archiveOptions=job=>({captured:!['completed','no_change'].includes(job.status)});
async function photoEvidence(db,agency,sources,channel,bound,imageTurn){
 const rows=db.prepare(`SELECT data FROM companion_evaluations WHERE json_extract(data,'$.channel')=?
 AND json_extract(data,'$.bindingHash')=? ORDER BY rowid DESC LIMIT 24`).all(channel,bound.hash).reverse();
 const jobs=new Map();
 const turns=rows.map(row=>{
  const j=JSON.parse(row.data);
  if(!j.input?.participant||j.input.rehearsal!=='none'||j.input.synthetic||!j.sourceId)return null;
  const quote=userWords(j,true);
  if(!quote||quote.length>800)return null;
  jobs.set(j.id,j);
  const name=j.input.dialogue.find(l=>l.role==='user').text.match(/<user_message qq="\d+" nickname="([^"<>]{1,64})"/u)?.[1];
  return {id:j.id,participant:j.input.participant,sourceId:j.sourceId,quote,...(name?{name}:{})};
 });
 // A bare image normally ends this exchange. Only look through the exact
 // native-image turn that the recorder bound to this sender's clarification.
 const last=turns.at(-1),job=last&&jobs.get(last.id);
 if(imageTurn&&last?.quote==='[图片]'&&last.participant===imageTurn.participant&&
    job.turnKey?.endsWith(':'+imageTurn.receipt)&&await observedOriginal(sources,c=>agency.binding(c),channel,last.id,job,archiveOptions(job))){
  turns.pop();
 }
 const exchange=recentPhotoExchange(turns);
 for(const e of exchange){
  const verified=await observedOriginal(sources,c=>agency.binding(c),channel,e.id,jobs.get(e.id),archiveOptions(jobs.get(e.id)));
  if(!verified)return {multiple:true,photos:[]};
  if(Number.isSafeInteger(verified.turn.capturedAt))e.capturedAt=verified.turn.capturedAt;
 }
 return {multiple:exchange.length>0,photos:exchange};
}
async function chatSuggestionView(db,agency,sources,channels,reader,progress,basisTarget){
 const where="json_extract(data,'$.channel') IN (SELECT value FROM json_each(?))";
 const speaker="(? IS NULL OR COALESCE(json_extract(data,'$.input.participant'),'local-owner')=?)";
 const args=[JSON.stringify(channels),reader??null,reader??null];
 const rows=db.prepare("SELECT data FROM companion_evaluations WHERE "+where+" AND "+speaker+" AND json_extract(data,'$.chatSuggestion') IS NOT NULL ORDER BY json_extract(data,'$.createdAt') DESC,rowid DESC LIMIT 32").all(...args);
 const candidates=rows.map(row=>JSON.parse(row.data));
 const cards=[],notes=[];
 let basis;
 const verified=job=>observedOriginal(sources,c=>agency.binding(c),job.channel,job.id,job,archiveOptions(job));
 for(const j of candidates){
  const original=await verified(j);if(!original)continue;
  const q=userWords(j,!!j.input.participant);if(!q)continue;
  const line=original.turn.dialogue.find(m=>m.role==='assistant').text;
  const {start,length}=j.chatSuggestion;
  const proposal=line.slice(start,start+length);
  if(!proposal||cards.some(c=>c.proposal===proposal))continue;
  cards.push({id:j.id,sourceId:j.sourceId,proposal,quote:line,question:q,at:j.createdAt});
  if(cards.length===(progress?3:8))break;
 }
 if(progress&&cards.length===1){
  const card=cards[0],terms=chatSubjectTerms(card.proposal).filter(t=>!['这些','那些','能不能','那一','这一','一遍','慢慢','试着','试点','能否'].includes(t));
  const recent=db.prepare("SELECT data FROM companion_evaluations WHERE "+where+" AND "+speaker+" AND json_extract(data,'$.sourceId') IS NOT NULL AND json_extract(data,'$.input.rehearsal')='none' ORDER BY json_extract(data,'$.createdAt') DESC,rowid DESC LIMIT 64").all(...args);
  for(const row of recent.reverse()){
   const j=JSON.parse(row.data),words=userWords(j,!!j.input.participant);
   if(j.id===card.id||j.createdAt<card.at||!words||j.input.synthetic||!suggestionReport(words))continue;
   let afterReplySourceId,correctsSourceId,earlierReply;
   const correction=selectionCorrection(words);
   if(correction||terms.filter(t=>words.includes(t)).length<2){
    const verb=correction?.verb??selectionResult(words);
    if(!verb||!j.activityParentId||!card.proposal.includes(verb))continue;
    if(correction){
     // Bind the retraction to the visible result and the exact reply being
     // corrected. Shared subject words alone cannot replace a reported choice.
     if(notes.length!==2||selectionResult(notes[1].quote)!==verb||
        !notes[1].quote.split(/的(?:就是|是)/u).at(-1).includes(correction.previous))continue;
     correctsSourceId=notes[1].sourceId;
    }else if(notes.length!==1)continue;
    if(!notes[0].quote.includes(verb)||!/(?:我们|咱俩|咱们)(?:约好|说好)/u.test(notes[0].quote))continue;
    const row=db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(j.activityParentId);
    const parent=row&&JSON.parse(row.data);
    if(!parent||parent.channel!==j.channel||parent.input.participant!==j.input.participant||parent.input.assistantKind!=='model_reply'||
       parent.createdAt<notes.at(-1).at||parent.createdAt>j.createdAt||!asksSuggestionProgress(userWords(parent,!!parent.input.participant)??''))continue;
    const archived=await verified(parent),reply=archived?.turn.dialogue.find(m=>m.role==='assistant')?.text;
    if(!reply||!reply.includes(verb)||!/(?:约好|说好)/u.test(reply)||terms.filter(t=>reply.includes(t)).length<2)continue;
    if(correction&&!reply.includes(correction.previous))continue;
    afterReplySourceId=parent.sourceId;
    if(correction&&basisTarget?.endsWith(correction.previous)&&notes[1].quote.includes(basisTarget)&&reply.includes(basisTarget)){
     earlierReply={sourceId:parent.sourceId,quote:reply,capturedAt:parent.createdAt,kind:'selection-reply',speaker:'companion'};
    }
   }
   if(!await verified(j))continue;
   if(earlierReply){
    const initial=notes[1];
    basis=[{sourceId:initial.sourceId,quote:initial.quote,capturedAt:initial.at,kind:'selection-report',speaker:'current'},earlierReply,
     {sourceId:j.sourceId,quote:words,capturedAt:j.createdAt,kind:'selection-correction',speaker:'current',correctsSourceId,afterReplySourceId}];
   }
   notes.push({sourceId:j.sourceId,quote:words,at:j.createdAt,...(afterReplySourceId?{afterReplySourceId}:{}),...(correctsSourceId?{correctsSourceId}:{})});
  }
 }
 return {cards,notes:notes.slice(-6),...(basis&&notes.at(-1)?.sourceId===basis.at(-1).sourceId?{basis}:{})};
}
export async function relationshipCases(db,agency,sources,channel,participant,query='',imageTurn=null,{channels=[channel],reader=participant,listSuggestions=false}={}){
 const bound=await agency.binding(channel),group=bound.audience?.kind==='group';
 if(!indexed.has(db)){
  db.exec("CREATE INDEX IF NOT EXISTS relation_source_channel ON companion_evaluations(json_extract(data,'$.channel'),json_extract(data,'$.bindingHash')) WHERE json_extract(data,'$.sourceId') IS NOT NULL");indexed.add(db);
 }
 const basisTarget=selectionBasisTarget(query);
 const progress=asksSuggestionProgress(query)||!!basisTarget;
 const suggestions=(listSuggestions||progress)&&bound.audience?.kind==='private'?await chatSuggestionView(db,agency,sources,channels,reader,progress,basisTarget):null;
 if(listSuggestions)return {suggestions};
 const terms=tasteTerms(query),preferences=[];
 const onlyIdea=asksOwnIdea(query)&&!preferenceQuestion.test(query);
 const data=db.prepare(`SELECT data FROM companion_evaluations WHERE json_extract(data,'$.channel') IN (SELECT value FROM json_each(?))
 AND json_extract(data,'$.sourceId') IS NOT NULL AND (${predicate} OR (?=1 AND json_extract(data,'$.input.assistantKind')='model_reply')) ORDER BY rowid`);
 const rows=data.all(JSON.stringify(channels),Number(terms.length>0));
 const events=[],visible=new Set();
 for(const row of rows){
  const job=JSON.parse(row.data),who=job.input.participant??'local-owner';
  if((group&&!job.input.participant)||(participant&&who!==participant)||job.input.rehearsal!=='none'||job.input.synthetic)continue;
  if(group&&reader&&!who.startsWith(reader.split(':user:')[0]+':user:'))continue;
  const line=userWords(job,!!job.input.participant);
  if(!line)continue;
  const personal=terms.length&&who===(reader??'local-owner')&&spokenPreference(job.input);
  const taste=personal&&(!onlyIdea||personal.intention)&&terms.some(term=>personal.question.includes(term)||personal.quote.includes(term));
  const relational=!!relationStep(line)||!!detail(line);
  if(!taste&&!relational)continue;
  if(job.bindingHash!==(await agency.binding(job.channel)).hash)continue;
  const base={id:job.id,sourceId:job.sourceId,at:job.createdAt,participant:who};
  if(relational)events.push({...base,quote:line});
  // Once the captured original exists, its speaker and words can be checked
  // while the evaluator is queued. Old completed recordings keep their format.
  if(!await observedOriginal(sources,c=>agency.binding(c),job.channel,job.id,job,archiveOptions(job)))continue;
  visible.add(job.id);
  if(taste)preferences.push({...base,...personal});
 }
 const recent=group&&!participant&&photoMention.test(query)&&!photoPair(query)?await photoEvidence(db,agency,sources,channel,bound,imageTurn):null;
 const photos=recent?.photos??[];
 if((await agency.binding(channel)).hash!==bound.hash)throw Error('continuity_stale');
 const grouped=projectRelations(events),items=grouped.items.filter(c=>c.steps.every(s=>visible.has(s.id)));
 // An old “this picture” cannot identify one frame in a new pair.
 const multiple=group&&(recent?.multiple||/(?:连拍|两张)/u.test(query));
 const statements=grouped.statements.filter(s=>visible.has(s.id)&&!(multiple&&s.kind==='boundary'&&singlePhotoBoundary(s.quote)));
 return {items,photos,statements,...(basisTarget?(suggestions?.basis?{selectionBasis:suggestions.basis}:{}):suggestions?.cards.length?{suggestions}:{}),...(preferences.length?{preferences:preferences.slice(-3)}:{}),unassigned:grouped.unassigned.filter(s=>visible.has(s.id)),waiting:items.some(c=>c.phase==='paused'),invited:items.some(c=>c.phase==='invited')};
}
