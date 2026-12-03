import {visibleNotes} from './outing-witnesses.mjs';
import {checkSourcedDraft} from '../../claude-code/product/companion-state/relationship-reply.mjs';

const surface='鱼的年轮 · 本轮相关记忆\n';
const body=m=>m.content.map(b=>b.text).join('\n');
const message=(role,text)=>({role,content:[{type:'text',text}]});
export const asksTasteBasis=line=>typeof line==='string'&&/(?:哪句话|从哪.{0,3}(?:听|看)出来|怎么知道|怎么会觉得|凭什么说)/u.test(line)&&
 /(?:想|喜欢|先翻|先听|手感|摸起来|闻起来)/u.test(line);
const tried=/我(?:刚|又|重新|亲手|亲自)[^。！？]{0,18}(?:摸|闻|尝|听了|试了)/u;
export const relaysTaste=line=>typeof line==='string'&&/(?:跟我说|告诉我)[^。！？]{0,30}(?:摸|闻|尝|听)/u.test(line)&&
 /(?:^|[。！？])我(?:自己)?(?:摸|闻|尝|听)(?:着|到|起来)/u.test(line);
export const updatesTaste=line=>typeof line==='string'&&(tried.test(line)||relaysTaste(line))&&/挑哪|选哪|怎么选|还想/u.test(line);

// Keep the incoming account available independently of the reasons the model
// elects to cite. Questions and guesses by the assistant are not reports.
export function tasteReports(line){
 return updatesTaste(line?.text)?sensoryReports(line):[];
}
export function sensoryReports(line){
 if(line?.role!=='user'||!line.sourceId||typeof line.text!=='string')return [];
 const relayed=relaysTaste(line.text);
 return [...line.text.matchAll(/[^。！？!?\n]+[。！？!?]*/gu)].flatMap(match=>{
  const s=match[0];
  if(/[？?“「"]|如果|假如|假设|要是/u.test(s))return [];
  if(!tried.test(s)&&!(relayed&&/(?:跟我说|告诉我)|^我(?:自己)?(?:摸|闻|尝|听)/u.test(s)))return [];
  return [{speaker:'主人',role:'user',sourceId:line.sourceId,quote:s,offset:match.index}];
 });
}
const senses=/手感|摸|触感|柔软|发硬|软|光滑|粗糙|闻|香味|气味|墨味|油墨|出声/u;
const certain=/(?:一定|肯定|必定|准是)[^，。！？]{0,18}(?:摸|软|硬|滑|糙|香|气味|有味|没味)/u;
const recollectedSense=/(?:手感|触感|质感|气味|香味).{0,8}(?:我.{0,3})?(?:记得|记着|还记)|我(?:还|明明)?记得[^。！？]{0,30}(?:摸|手感|触感|闻)/u;
const allSound=/不能(?:碰|听|有)(?:一点|任何)?声音|一点声音都不能/u;
const onMyBehalf=/你(?:既然|还|特意|专门|是)?(?:替|帮|为了?)我(?:先|去)?(?:闻|摸|试|打听|看|听)/u;
const indirectExperience=/(?:算(?:是)?|就当(?:是)?)(?:已经)?(?:闻|摸|听|尝|试)过/u;
const preservation=/(?:保存|保养|保管)得[^，。！？]{0,6}(?:硬|软|滑|香)/u;
const control=/(?:没人|谁来|你(?:在|要|来)?|有人)(?:再)?(?:管|催|盯)|管(?:我|着我|气氛)|逼我|非要我|终于(?:自由|解放)|(?:装|假装)安静|(?:不用|不必|用不着)(?:再)?(?:憋着|忍着|迁就)|不能(?:碰|听|有)(?:一点|任何)?声音|一点声音都不能/u;

export function privateTasteGuide(frame){
 if(frame.workspace!=='own'||frame.speaker||frame.journalExpression||frame.reflection||frame.incomingPhoto||frame.companionState?.relationsView?.evidence?.length)return '';
 const question=frame.currentDialogue?.at(-1)?.text??'';
 if(/(?:跟我说|告诉我|听.{1,8}说)/u.test(question)&&/手感|触感|气味/u.test(question)){
  return '对方同时讲了自己的体验和别人告诉他的体验。想起谁怎么说，就把说法连回那个人，别人那份是听眼前的人转述的。两种说法可以并存。若问的是你自己的选择，也说说你在意什么。';
 }
 if(frame.choiceTiming||/哪句话.{0,10}(?:这样想|这么想)|先别放外音/u.test(question)){
  return '分开说自己想做什么、愿意为对方做什么、对方实际提出了什么请求。以前一起挑是怎样商量的，就按双方原话说。当事人确认某件事真的做了，只能确认他说到的细节。曾经提议的动作和想象的情景不能算作回忆。若只要求某一种做法，时间和范围也照原话。说明自己的感受时，可以保留不同喜好。';
 }
 if(frame.tasteContext||/摸起来|闻起来|手感|我刚摸/u.test(question)){
  return '亲手试过、听人描述、自己想象的细节各有来处。可以因为一个想象而喜欢某件东西，顺口说清自己猜的是哪部分。对方刚报告了实感，就按他说的更新。';
 }
 return '';
}

export function tasteClaims(draft,question){
 const sensoryQuestion=/手感|摸起来|闻起来|什么味|摸过|我刚摸|纸挺/u.test(question??'');
 return (draft.match(/[^。！？!?\n]+[。！？!?]*/gu)??[]).flatMap(text=>{
  const social=control.test(text);
  const physical=certain.test(text)||recollectedSense.test(text)||indirectExperience.test(text)||preservation.test(text)||(sensoryQuestion&&senses.test(text));
  const behalf=onMyBehalf.test(text);
  return social||physical||behalf?[{text,social,physical,behalf}]:[];
 });
}

// An assistant's earlier wording can explain what she is correcting. It
// cannot serve as the owner's statement or establish an object's properties.
export async function tasteClaimIssues(frame,chat,draft,read){
 const claims=tasteClaims(draft,frame.currentDialogue?.at(-1)?.text);
 if(!claims.length)return [];
 const entries=chat.filter(m=>m.content?.length&&m.content.every(b=>b.type==='text')&&
  (m.role==='user'&&(m.source?m.source.kind==='user':!body(m).startsWith(surface))||
   m.role==='assistant'&&(!m.source||m.source.kind==='model'&&m.source.provider!=='fish-rings-local-recorder')))
  .slice(-12).map(m=>({who:m.role==='user'?'主人':'小鲸鱼',text:body(m)}));
 for(const note of visibleNotes(frame,chat))if(note.sourceIds?.length)entries.push({who:'已准用的摘要',text:note.text});
 const prompt='逐条看待核句在完整答复中是什么意思。若只是愿望、明确当作想象、一般比喻或在纠正自己说重了，标“主观”。若断定物件的手感、味道或发声情况，或断定对方在强迫、管束、禁止某事，须标“有据”并选择真正支持这一断言的原话，或标“需改”。只有写过字、印了花样，都不能证实手感或气味。某人想安静不等于他管束同伴；仅某种播放方式受限时，不能推成所有声音都不许。小鲸鱼以前猜过不能作事实依据。转述谁真的试过要分清。每条按顺序只给 {"checks":[{"kind":"主观|有据|需改","source":原话编号,"quote":"连续原文"}]}。“主观”和“需改”不用提供出处。';
 const purpose=claims.some(c=>c.behalf)?' 对方报告自己试过，只说明做了什么。如果说对方特意替小鲸鱼做了这件事，要有对方直接讲明目的的原话。':'';
 const result=await read([message('system',prompt+purpose),message('user',JSON.stringify({原话:entries.map((s,i)=>({编号:i+1,谁:s.who,内容:s.text})),完整答复:draft,待核句:claims.map(c=>c.text)}))]);
 let checks;
 try{checks=JSON.parse(result.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu,'')).checks;}catch{}
 return claims.flatMap(({text,social,behalf},i)=>{
  const check=Array.isArray(checks)&&checks.length===claims.length?checks[i]:null;
  const src=check&&Number.isInteger(check.source)&&entries[check.source-1];
  if(indirectExperience.test(text)&&!entries.some(s=>s.who==='小鲸鱼'&&/(?:我亲手|我亲自|我自己)(?:摸|闻|尝|听|试)(?:过|了)/u.test(s.text))){
   return [{claim:text,reason:'只有对方报告试过。可以说听了他的描述之后自己如何想，是否亲自试过要分清。'}];
  }
  if(preservation.test(text)&&!entries.some(s=>s.who==='主人'&&/保存|保养|保管/u.test(s.text))){
   return [{claim:text.match(preservation)[0],reason:'刚听到的是物件现在的质感。质感是怎样形成或保存下来的还不清楚。'}];
  }
  const grounded=check?.kind==='有据'&&typeof check.quote==='string'&&check.quote.trim()&&src&&src.text.includes(check.quote)&&
   (src.who!=='小鲸鱼'||!social&&/亲手|我摸过|我闻过/u.test(check.quote))&&
   (!recollectedSense.test(text)||src.who==='小鲸鱼'&&/亲手|我摸过|我闻过/u.test(check.quote))&&
   (!allSound.test(text)||!/外音|外放|扬声器|喇叭/u.test(check.quote)||allSound.test(check.quote))&&
   (!behalf||src.who==='主人'&&/替你|帮你|为你|为了你|给你/u.test(check.quote))&&
   (!social||/不许|不准|不让|不要|不能|不可以|别|只准|要求|命令|必须|禁止|催|逼|管|盯/u.test(check.quote));
  const retract=/说得(?:太满|太重|太肯定|不准|过了)|说重|说满|收回|不该|改口|猜.{0,3}(?:偏|错)|没(?:真|亲手)?摸过/u.test(text);
  const imagined=/猜|想象|可能|也许|或许|大概|说不准|说不上来|不替.{0,4}定|没法.{0,12}说成|不知道|不清楚|没闻|闻不出|想知道|想闻|想亲手|亲手摸摸看|好奇|会不会|是不是|像是|仿佛|要是|如果/u.test(text);
  const reportedWish=/(?:你刚说|听你说|照你说)[^。！？]{1,55}我(?:还|更)?想先/u.test(text);
  if(grounded||check?.kind==='主观'&&(retract||!behalf&&!certain.test(text)&&(social?/不[是想]|不觉得|好像|我怕|担心|如果|假如/u.test(text):imagined||reportedWish)))return [];
  return [{claim:text,reason:behalf?'对方做了什么可以照说。把对方动手的动机留给他自己说。':social?'按主人亲口说的来处和范围转述他的意愿。自己愿意迁就或想选别的都可以，只说自己为什么选。':
   '只把本人实际试过或明确转述过的质感当事实。可以留下心里的画面，把还不知道的部分说成猜想，保留原来吸引自己的具体细节。'}];
 });
}

export async function checkTasteReply(chat,answer,call,check){
 let current=answer;
 for(let attempt=0;attempt<3;attempt++){
  const issues=await check(current.text);
  if(!issues.length)return current;
  if(attempt<2)current=await call('low',[...chat,message('user','只修正下面没有说准的地方，直接回眼前的人。可以承认之前的措辞不合适；用原话解释自己的选择。\n'+JSON.stringify({草稿:current.text,需改:issues}))]);
 }
 return {text:'',withheld:true};
}

export function tasteQuoteIssues(lines,draft){
 return [...draft.matchAll(/(?:你(?:刚才|刚|曾经)?说(?:过|的)?|我(?:刚才|刚|以前)?说(?:过|的)?|我那句|那句)[：:\s]*[“「]([^”」]+)[”」]/gu)].flatMap(([claim,quote])=>{
  const role=claim.startsWith('你')?'user':claim.startsWith('我')?'assistant':null;
  if(lines.some(l=>(!role||l.role===role)&&l.text.includes(quote)))return [];
  return [{claim,reason:'这段带引号的话不能逐字对回相应发言。用自己的话转述意思，或者从原句中取一段连续原文。'}];
 });
}

export async function checkTasteUpdate(chat,answer,call,check){
 const lines=chat.filter(m=>m.role!=='system').map(m=>({谁:m.role==='user'?'主人':'小鲸鱼',原话:body(m)}));
 const relay=relaysTaste(lines.at(-1)?.原话);
 const perspective='对方刚亲口说了自己的体验，又转述了别人的体验。核对两份说法各自归给谁，别把转述当作小鲸鱼亲耳听那人说，也别替所有人定下一个客观结果。小鲸鱼本人的愿望或不确定可以照说。';
 const review=draft=>[message('system','核对听到新消息后的这条答复。物件有什么标记、字迹、气味，谁试过或为什么去试，须能回到原话；写成“想看看某个已有的标记是什么样”也要先有人说过这个标记存在。真正开放的疑问、类比和明确想象都可以。对比小鲸鱼上回和眼下打算先选的东西，分清改的是理由还是先后次序。喜欢什么由她自己选。只输出 {"issues":[]}；有问题时给 {"issues":[{"claim":"草稿中连续原文","reason":"具体指出哪里缺少哪一条依据"}]}。'),message('user',JSON.stringify({原话:lines,草稿:draft}))];
 const revise=(issues,draft)=>[...chat,message('user','只修正下面没有对上原话的细节，留下有来处的理由和自己的选择。直接接刚才那句话。\n'+JSON.stringify({草稿:draft,需改:issues}))];
 const reviewAccounts=draft=>{
  const messages=review(draft);
  messages[0].content[0].text+=' '+perspective;
  return messages;
 };
 return checkSourcedDraft(chat,answer,call,relay?reviewAccounts:review,revise,check);
}
