import {readJournalJson} from './journal-dialogue.mjs';
import {withSpeakers} from './journal-facts.mjs';

const media=/短片|影片|片[子尾头段名]|成片|电影|镜头|放映|试[映放]|播[映放]|播完|展映|银幕|最后一格|放完|放到尾/u;
const sentences=text=>(text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).map(s=>s.trim()).filter(Boolean);

async function ask(read,prompt,input){
 return readJournalJson(read,[['system',prompt],['user',JSON.stringify(input)]].map(([role,text])=>({role,content:[{type:'text',text}]})));
}

// Resolve a question about the operator before composing the public answer.
export async function readOperatorQuestion(current,previous,read){
 const question=current.filter(l=>l.role==='user').map(l=>l.text).join('\n');
 if(!/谁/u.test(question)||!media.test([question,...previous.map(l=>l.text)].join('\n')))return null;
 const sources=[...previous,...current].filter(l=>l.role==='user').flatMap(l=>sentences(l.text));
 const result=await ask(read,'主人本轮在问谁放片吗？若在问，核对他本人早先或刚刚明确说过的目击。区分“我看见你按下播放”（小鲸鱼动手）和“我按下播放，你在旁边看完”（主人动手）。没有见证、不同场次相混或只见到调剪辑，操作者未知。只返回严格 JSON {"operator":"小鲸鱼、主人或未知","ref":1}；若此刻没有问放片人则返回 null。ref 选这一次明确的主人原话编号，无则填 null。',{现在的问题:question,主人原话:sources.map((s,i)=>[i+1,s,withSpeakers(s,true)])});
 if(!result||!['主人','小鲸鱼','未知'].includes(result.operator))return null;
 const quote=sources[Number(result.ref)-1];
 if(result.operator==='未知'||!quote||/[？?]$/u.test(quote))return {操作者:'尚未确认'};
 return {操作者:result.operator,主人原话:quote};
}

// A private page and the fish's own earlier narration cannot witness a screening.
// Questions, speculation and an owner's report of editing can be context, but
// the selected source must support the screening, operator and occasion.
export async function screeningProblem(text,dialogue,read){
 const owners=dialogue.filter(l=>l.role==='user'&&typeof l.text==='string');
 if(!text||!media.test([text,...owners.map(l=>l.text)].join('\n')))return null;
 const draft=sentences(text);
 const claims=await ask(read,[
   '正文是小鲸鱼自己说或写的话。找出她把一次实际播片、试看、从头看到尾或未曾播放当成已经确定的往事的句子。有时只说“当时把它从头放到尾”“第一版我自己放过”，也在说已经放了。',
   '区分调剪辑、想让人看、片子被撤档、如果能放、想象画面、拿不准是否放过，与断言实际放过或断言从来没放过。同时核对关于这次试放的具体旁证：断言自己当时没看到、没问过，或片子、设备后来消失或被取走，同样需要原话支持。仍然分清“我不确定有没有放”和“我确定我没看到或没问过”。说“只记得调过，能否确认放过还说不准”不算断言没有放。一个句子里如有肯定发生的另一场，即使也有感想仍要选。',
   '返回 JSON {claims:[{line,action}]}。line 从正文选句子编号；action 用第三人称简述哪一次、谁播放或观看、是否确实发生。不要把观看者写成操作人。没有这样的事实断言给空数组。'
 ].join('\n'),{正文:draft.map((q,i)=>[i+1,q,withSpeakers(q,false)])});
 if(!Array.isArray(claims?.claims))return {原因:'没有取得完整的放映核对结果'};
 const sources=owners.flatMap(l=>sentences(l.text).map(q=>({原话:q,人称:withSpeakers(q,true),时点:l.when??'本轮'}))).map((s,i)=>({...s,id:i+1}));
 // Explicitly account for every sentence. A sensory recollection can imply
 // an entire showing without ever saying that somebody pressed play.
 const surroundings=/光线|灯|亮起|暗下|熄|声音|[浪水人掌笑]声|离[开场]|进[来场]|站起|坐下|(?:人|大家).{0,10}(?:走|站|坐|留)/u;
 const physical=draft.filter(q=>surroundings.test(q));
 const witnessedScene=sources.filter(s=>surroundings.test(s.原话)&&!/[？?]$/u.test(s.原话));
 const scene=physical.length?await ask(read,[
   '这是小鲸鱼讲述同一段短片的一段话。逐句核对回忆里的外部事实，包括她暗示已经发生的现场经过。公开见证只说剪辑时，作品里描绘的场景不能补成小房间里的亲历。声音或光线怎样变化、人何时离开、她之后去做什么，都各需见证。若是她明确的想象、愿望、此刻感受或不确定，可以照常表达。',
   '为每句选一项：没有外部断言、外部事实都有依据、含未经见证的细节。句中已有据的动作不能替同句中新增的细节作证。把被撤出节目单、做过的剪辑、观看或放映分开。她的公开自述能证明她说过或感受到什么，不能单独证明现场发生。简述已经有据的事不必和原话同字。',
   '只返回严格 JSON {"sentences":[{"line":1,"status":"外部事实都有依据","refs":[1]}]}。必须逐句给 line。refs 选能支持该句外部事实的主人原话编号，没有外部断言可为空。'
 ].join('\n'),{主人有据原话:sources,小鲸鱼各句:physical.map((q,i)=>[i+1,q])}):{sentences:[]};
 const reviewed=new Set();
 for(let i=0;i<physical.length;i++){
   const rows=Array.isArray(scene?.sentences)?scene.sentences.filter(r=>Number(r?.line)===i+1):[];
   const row=rows[0];
   if(rows.length!==1||(row.status!=='没有外部断言'&&!(row.status==='外部事实都有依据'&&Array.isArray(row.refs)&&row.refs.some(ref=>sources.some(s=>s.id===Number(ref)))))){
     const corroboration=witnessedScene.length&&await ask(read,'独立对照小鲸鱼记得的现场和主人亲眼或亲耳见证的情况。只比较现场经过，允许用自己的话回忆。选择足以支持整句的主人原话编号；任何一项新增动作无依据则选 null。返回严格 JSON {"ref":null}，有对应则填数字。',{小鲸鱼:physical[i],主人:witnessedScene});
     if(!witnessedScene.some(s=>s.id===Number(corroboration?.ref)))return {待核原句:physical[i],原因:'有现场细节无法从公开原话核实'};
     reviewed.add(physical[i]);
   }else if(row.status==='外部事实都有依据'&&row.refs.some(ref=>witnessedScene.some(s=>s.id===Number(ref))))reviewed.add(physical[i]);
 }
 const pending=claims.claims.map(item=>({quote:draft[Number(item?.line)-1],action:item?.action}));
 // A past-tense claim of operating the player needs an eligible statement
 // about playback at all. Editing and an owner's question cannot supply one.
 const operation=/(?:试放|播放|播了|播完|放(?:了|过|到|完)|按.{0,8}开关|从头.{0,12}(?:片尾|结尾|到尾))/u;
 const speculative=/(?:假如|如果|要是|万一|想象|打算|希望|以后|将来|明天|下次|下回|想(?:把|放|按|试|再|有一天)|准备|愿意|也许|可能|不能确定|不敢确定|没法确定|不确定|不等于|拿不准|说不准|不知道)/u;
 const candidates=sources.filter(s=>operation.test(s.原话)&&!/[？?]$/u.test(s.原话)&&!speculative.test(s.原话));
 const explicit=/(?:按(?:下|了|过)(?:了)?(?:.{0,4})播放|从头放到(?:了)?(?:片尾|尾)|(?:自己|偷偷|亲自).{0,5}放了一(?:遍|次))/u;
 for(const quote of draft){
   if(!candidates.length&&explicit.test(quote)&&!speculative.test(quote)&&!/[？?]$/u.test(quote))return {待核原句:quote,原因:'只有剪辑或提问的原话，缺少这次实际播放的见证'};
 }
 // Removal from a programme does not corroborate removal of its equipment.
 for(const quote of draft.filter(q=>/(?:机器|设备|放映机|播放器|银幕)[^。！？]{0,25}(?:不见了|不在了|消失|[搬移拿]走)/u.test(q))){
   const change=await ask(read,'仅凭主人的公开原话，能否确定这台实物设备后来被移走或不见？被撤档只描述排期。返回 JSON {id,words}，如果确有此见证，选主人明确说实物去向的句子，逐字摘出说明去向的短语；否则两项均为 null。',sources);
   const source=sources.find(s=>s.id===Number(change?.id));
   if(!source||typeof change.words!=='string'||!change.words.trim()||!source.原话.includes(change.words)||/[？?]$/u.test(source.原话))return {待核原句:quote,原因:'实物去向缺少公开依据'};
 }
 // Within an uncertain answer the next clause may still exclude an actor.
 const denial=/(?:不是|并非)(?:我|小鲸鱼|主人|你)(?:在|亲自|亲手)?(?:操作|按|播|放)|(?:我|当时|又|也)没(?:有)?(?:看清|看到|看见|问过|打听|按下|按过|按播放|放过)|没(?:有)?(?:多问|细问|再问|追问)|没轮到我放/u;
 const negatives=draft.flatMap(s=>s.split(/[，,；;—]/u)).filter(q=>denial.test(q)&&!/(?:如果|要是|假如|假设|万一|也许|可能)/u.test(q));
 let witnesses=null;
 if(negatives.length){
   const observed=await ask(read,'只看主人亲口说的原话。哪些句子明确见证这次谁放片、谁在看、谁没按播放，或明确交代谁打听过、没有打听？只说剪辑不说明上述任何一项。疑问、未知、推测均不选。返回 JSON {facts:[{id,words}]}，逐字摘出直接支撑该见证的部分。',sources);
   witnesses=new Set();
   for(const fact of Array.isArray(observed?.facts)?observed.facts:[]){
     const s=sources.find(s=>s.id===Number(fact?.id));
     if(s&&!/[？?]$/u.test(s.原话)&&typeof fact.words==='string'&&fact.words.trim()&&s.原话.includes(fact.words))witnesses.add(s.id);
   }
   for(const quote of negatives)pending.push({quote,action:'单独核实这句明确否认的动作或所见，以及它指向的人和场次',negative:true});
 }
 for(const claim of pending){
   const quote=claim.quote;
   if(!quote||typeof claim.action!=='string'||!claim.action.trim())return {原因:'放映断言无法定位'};
   if(reviewed.has(quote)&&!operation.test(quote)&&!claim.negative)continue;
   const permitted=claim.negative?sources.filter(s=>witnesses.has(s.id)):sources;
   if(!permitted.length)return {待核原句:quote,原因:'没有能证明该动作或排除该人的公开原话'};
   const result=await ask(read,[
     '核实小鲸鱼所写的这一次具体播放或观看。材料只有主人的公开原话；主人说“我”指主人、“你”指小鲸鱼。正文中的我则指小鲸鱼。请逐句核对，并单独分清操作者与在旁观看的人。',
     '若主人明确见证或亲身完成同一次动作，可以引用对应编号。回到指定断言，不以正文中同句的其他事实代替。只见到调最后一格，不能推知有人放过全片。问有没有试放、设想、打算都不能证明实际播放。已确认的一次也不能证明另一次偷偷试放。资料不足亦不能证明从没放过。只核对当前这项具体往事，自己的感受不需目击。',
     '返回 JSON {support:编号或null}。若能推出该次行动、当事人和当时情况才选编号。“没有说看见或询问”不能证明“当时没看到、没问过”；节目单撤了也不能证明机器或影片本身被移走。同一件事的普通概括可以成立；另加不同场次或互换角色就填 null。'
   ].join('\n'),{主人原话:permitted,小鲸鱼待核原句:quote,所述事件:claim.action});
   const witness=permitted.find(s=>s.id===Number(result?.support));
   if(!witness||/[？?]$/u.test(witness.原话))return {待核原句:quote,所述事件:claim.action,原因:'没有相符的公开见证'};
 }
 return null;
}
