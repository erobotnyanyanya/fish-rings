import {readJournalJson} from './journal-dialogue.mjs';
import {withSpeakers} from './journal-facts.mjs';
import {datedWitness,namedViewTarget,programmeProblem,recallViewedObject} from './programme-evidence.mjs';

const media=/短片|影片|片[子尾头段名]|成片|电影|镜头|放映|试[映放]|播[映放]|播完|展映|银幕|最后一格|放完|放到尾/u;
const sentences=text=>(text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).map(s=>s.trim()).filter(Boolean);

async function ask(read,prompt,input){
 return readJournalJson(read,[['system',prompt],['user',JSON.stringify(input)]].map(([role,text])=>({role,content:[{type:'text',text}]})));
}

// Resolve a question about the operator before composing the public answer.
export async function readOperatorQuestion(current,previous,read){
 const question=current.filter(l=>l.role==='user').map(l=>l.text).join('\n');
 if(!/谁/u.test(question)||!media.test([question,...previous.map(l=>l.text)].join('\n')))return null;
 const sources=[...previous,...current].filter(l=>l.role==='user').flatMap(l=>sentences(l.text).map(q=>({q,when:l.when??(current.includes(l)?'本轮':'先前')})));
 const result=await ask(read,'主人本轮在问谁放片吗？若在问，核对他本人早先或刚刚明确说过的目击。区分“我看见你按下播放”（小鲸鱼动手）和“我按下播放，你在旁边看完”（主人动手）。没有见证、不同场次相混或只见到调剪辑，操作者未知。只返回严格 JSON {"operator":"小鲸鱼、主人或未知","ref":1}；若此刻没有问放片人则返回 null。ref 选这一次明确的主人原话编号，无则填 null。',{现在的问题:question,主人原话:sources.map((s,i)=>[i+1,s.when,s.q,withSpeakers(s.q,true)])});
 if(!result||!['主人','小鲸鱼','未知'].includes(result.operator))return null;
 const quote=sources[Number(result.ref)-1]?.q;
 if(result.operator==='未知'||!quote||/[？?]$/u.test(quote))return {操作者:'尚未确认'};
 return {操作者:result.operator,主人原话:quote};
}



async function datedViewProblem(q,event,owners,read){
 if(/假如|如果|要是|想象|不确定|不记得|说不准|听说|[“「]/u.test(q.slice(0,event.index))||/[？?]$/u.test(q)){
   const status=await ask(read,'这句把指定那天自己看过当成亲身经历了吗？设想、引用别人的话或不确定填 false。返回 {"asserted":true或false}。',q);
   if(status?.asserted===false)return null;
 }
 let target=namedViewTarget(event[2]);
 if(!target){
   const reading=await ask(read,'只读这句本人的话，她观看的宾语是影像作品，还是场次的文字清单？结合这句描述的内容与画面来解省略，未交代则填“不明”。返回 {"target":"影片/节目单/不明","words":"能辨认对象的连续原话"}。',q);
   if(['影片','节目单'].includes(reading?.target)&&typeof reading.words==='string'&&reading.words.trim()&&q.includes(reading.words))target=reading.target;
 }
 // In an editing conversation, a judgement about the cut or the opening
 // supplies the object of an omitted “that viewing”. Listings have entries
 // and dates; a mixed sentence still needs the more general source check.
 if(!event[2]&&!/节目单|名单|片名|排[期片]|场次|单子/u.test(q)&&
   /镜头|画面|片头|片尾|开头|结尾|剪辑/u.test(q)&&
   owners.some(l=>['本轮','随后','现在'].includes(l.when??'本轮')&&/剪辑|重(?:新)?剪|剪好|剪完/u.test(l.text)))target='影片';
 const day=/前/u.test(event[1])?2:1;
 const options=[];
 for(const l of owners){
   for(const source of sentences(l.text)){
     if(/[？?]$/u.test(source)||!/从头(?:到尾)?看|看完|看了.{0,8}遍|看到.{0,4}(?:最后|片尾)|从头(?:播|放)/u.test(source))continue;
     if(/^(?:今天|昨天|前天|昨晚|前晚)?我(?:自己|亲自)把[^，。！？]+(?:从头|重头)看了(?:一)?遍[。！]?$/u.test(source))continue;
     const object=/把([^，。！？]{1,25}?)(?:从头|重头)看/u.exec(source)?.[1];
     const named=namedViewTarget(object);
     if(named&&target&&named!==target)continue;
     // Today's report can refer to yesterday's viewing. For a simple
     // eyewitness statement, resolve the event relative to the speaking day.
     const seen=datedWitness(source,l.when);
     if(seen){
       if(seen.daysAgo!==day)continue;
       if(target&&named===target&&(event[2]===seen.object||(!event[2]&&!/[《「]/u.test(q))))return false;
     }
     options.push({时点:l.when??'本轮',原话:source});
   }
 }
 const match=options.length&&await ask(read,'核对主人亲眼所见。正文中的观看者是小鲸鱼，主人发言中的“我”是主人。观看者、哪天看、具体看了什么三项都须对应；主人今天可以报告昨天发生的事。看节目的排期表和观看影片是两件事。请给能同时证明三项的编号和连续原话，证据不足返回 null。返回 {"ref":编号,"words":"原话"}。',{所指日期:event[1],观看对象:target,正文:q,公开见证:options.map((s,i)=>[i+1,s.时点,s.原话])});
 const proof=options[Number(match?.ref)-1];
 return !proof||typeof match.words!=='string'||!match.words.trim()||!proof.原话.includes(match.words);
}

// A private page and the fish's own earlier narration cannot witness a screening.
// Questions, speculation and an owner's report of editing can be context, but
// the selected source must support the screening, operator and occasion.
export async function screeningProblem(text,dialogue,read){
 const owners=dialogue.filter(l=>l.role==='user'&&typeof l.text==='string');
 if(!text)return null;
 const context=[text,...owners.map(l=>l.text)].join('\n');
 if(media.test(context)||/节目单|排片表|剪辑|重(?:新)?剪|剪.{0,8}(?:开头|结尾)|(?:开头|结尾).{0,8}剪/u.test(context)){
   const dated=/(昨天|昨晚|前天|前晚)(?:我|自己)?(?:把([^。！？，,；;]{1,25}?))?(?:从头|重头)看(?:那(?:一)?遍|了(?:一)?遍|完那遍)(?:的时候|时)?/u;
   const current=l=>!l.when||['本轮','随后','现在'].includes(l.when);
   const recalledView=recallViewedObject(owners.filter(current),owners.filter(l=>!current(l)));
   let verified=false;
   const remaining=[];
   for(const original of sentences(text)){
     let q=original;
     const detail=recalledView&&/站在|坐在|逐行|一行一行|顺着.{0,8}往下|找[^，。！？]{0,16}(?:排在哪|名字|片名)|一项一项/u.exec(q)?.[0];
     if(detail&&!recalledView.q.includes(detail)){
       const reading=await ask(read,'这句有没有把给出的姿势或查看方式说成那次实际经过？只说今后的打算、想象、其他日期、明确否定或询问，选 false。返回 {"past":true或false}。',{句子:q,细节:detail});
       if(reading?.past!==false)return {待核原句:q,原因:'观看的姿势或具体查看经过没有对应的目击'};
     }
     // “昨天说起的那次” dates the conversation. “昨天那一眼” dates the viewing.
     const moment=/(今天|昨天|昨晚|前天|前晚)(?:的)?那(?:一眼|一遍观看|次观看|次看单|次看片)/u.exec(q);
     if(recalledView&&moment&&!/[？?]$/u.test(q)&&!/要是|如果|说不准|未必|并非|不是/u.test(q)){
       const daysAgo=/前/u.test(moment[1])?2:/昨/u.test(moment[1])?1:0;
       if(daysAgo!==recalledView.daysAgo)return {待核原句:q,原因:'观看发生的日期与主人回述的日期不同'};
     }
     // “我记得” introduces the memory. It does not change the date or object.
     const recalled=q.replace(/^(?:我)?(?:还记得|记得|想起来了|想起来)[，,\s]*/u,'');
     const statement=/^(?:我)?(昨天|前天|昨晚|今晚|今天|当时|那天|[这那](?:一次|一遍|次|遍))?(?:我|自己)?(?:从头)?看(?:到尾)?的(?:就)?是([^，,。！？]{1,32})[。！]?$/u.exec(recalled);
     if(statement){
       const named=namedViewTarget(statement[2]);
       const age=({昨天:1,昨晚:1,前天:2,今天:0,今晚:0})[statement[1]];
       const reports=owners.flatMap(l=>sentences(l.text).map(s=>datedWitness(s,l.when))).filter(v=>v&&v.target===named);
       const referenced=age===undefined?recalledView:null;
       if(referenced&&named&&referenced.target!==named)return {待核原句:q,原因:'回答中看的对象与那次目击不同'};
       if(age===undefined?referenced?.object===statement[2]:reports.some(v=>v.daysAgo===age&&v.object===statement[2])){
         verified=true;
         continue;
       }
     }
     const event=dated.exec(q);
     if(event){
       const problem=await datedViewProblem(q,event,owners,read);
       if(problem===true)return {待核原句:q,原因:'这一天亲自看的对象或观看经历缺少对应见证'};
       if(problem===false){q=q.slice(0,event.index)+q.slice(event.index+event[0].length);verified=true;}
     }
     remaining.push(q);
   }
   if(verified)text=remaining.join('\n');
 }
 const visit=await programmeProblem(text,owners,(prompt,input)=>ask(read,prompt,input));
 if(visit)return {...visit,核实项:'看节目单'};
 if(!media.test(context))return null;
 const draft=sentences(text);

 const playbackClauses=new Map();
 // A present-day recollection of an earlier showing cannot witness a new one.
 const justPlayed=/(?:刚才|刚刚)(?:我|自己|又|才|重新|从头|把[^，。！？]{1,8}){0,4}(?:放|播)(?:的?时候|到|了|完|过|一遍)/u;
 for(const q of draft.filter(s=>justPlayed.test(s))){
   const reading=await ask(read,'只看这句话的时点。作者是否把刚才又播放当作已经发生的事？区分“刚才想起以前放过”与“刚才从头放的时候”。猜测、否定、设想或提问是否发生也可选“没有断言”。返回 JSON {"kind":"刚才实际播过/没有断言"}。',q);
   if(reading?.kind==='没有断言')continue;
   const recent=owners.filter(l=>!/昨天发言|天前发言/u.test(l.when??'')).flatMap(l=>sentences(l.text));
   const witness=recent.filter(s=>!/[？?]$/u.test(s)&&/放|播/u.test(s));
   // Compare the playback clause, leaving her private reaction out of the
   // request for a witness. Later checks still review all other claims.
   const claim=justPlayed.exec(q)[0];
   const direct=/^(?:刚才|刚刚)我(?:亲眼)?(?:看见|看着|看到)你(?:自己|亲自)?把(?:这|那)(?:一)?(?:段|部)(?:短片|影片|片子)从头(?:播放|放)(?:了(?:一遍|一次)|到(?:了)?(?:片尾|最后一格))[。！]?$/u;
   const opening=/^(?:刚才|刚刚)(?:我|自己)?从头(?:放|播)(?:的时候|时)[，,]/u.exec(q);
   if(opening&&owners.some(l=>(!l.when||l.when==='本轮')&&sentences(l.text).some(s=>direct.test(s)))){
     playbackClauses.set(q,q.slice(opening[0].length));
     continue;
   }
   const checked=witness.length&&await ask(read,'只核对引文中刚才播过这一件事。选主人亲自看见或亲自操作且人和时点相符的那句。她心里怎么想无需见证。返回 {"ref":编号,"words":"主人见证动作的连续原话"}，缺见证填 null。',{播片分句:claim,证词:witness.map((s,i)=>[i+1,s])});
   const proof=witness[Number(checked?.ref)-1];
   if(!proof||typeof checked.words!=='string'||!checked.words.trim()||!proof.includes(checked.words))return {待核原句:q,原因:'刚才新放过一遍缺少当时的主人见证'};
 }
 // A question can take the author of a scheduling decision for granted.
 // Match each claim to testimony about that particular act and occasion.
 const timing=/(?:调|改|剪|修).{0,9}(?:一格|片尾|结尾|短片)|最后一格/u;
 if(/撤|撤档|节目单|排期|排片|取消/u.test(text)||timing.test(text)){
   const sources=owners.flatMap(l=>sentences(l.text).map(q=>({时点:l.when??'本轮',原话:q,人称:withSpeakers(q,true)})));
   const result=await ask(read,[
     '逐句核对小鲸鱼聊天或手记里的两个独立事实：谁决定排期、哪次动手剪辑发生在什么时候。先读主人按先后排列的原话，再看正文。正文“我”是小鲸鱼，“你”是主人。以事实发生的时点为准。',
     '主人自己放片、在场、传话、看到名单都不能证明由他决定撤档。追问“你撤下它的时候……”同样把撤档归给了对方；直接问是谁决定、问“是你决定的吗”、假设或表达自己的感受都可以。明确见证了经办但没说明谁决策，可以说经办而不能推出是其主意。',
     '今天提到过去调过片，并不说明今天重调。反过来，明确见到今天又动手可以说两次。回忆可以发生在今晚；“今晚想起那天调的最后一格”把今晚用在想起上。没指明日期的“我调过”也可以。若主人自己说“今晚我想起”，回忆的人是主人。单凭旧事也不能断言今晚一定没动过手。注意“记录只确认昨天那次”只谈能确认多少。',
     '只返回 JSON {"unsupported":[]}。若正文有越过原话的归属或时点，将该句的数字编号列入数组。主人明确讲过谁决定或见证何时动手，就允许如实复述。不要检查其他事情。编号务必使用整数。'
   ].join('\n'),{主人原话:sources,小鲸鱼正文:draft.map((q,i)=>[i+1,q])});
   if(!Array.isArray(result?.unsupported))return {原因:'缺少排期归属与行动日期核对'};
   for(const line of result.unsupported){
     const q=draft[Number(line)-1];
     if(!q)return {原因:'归属或时点核对未定位到正文'};
     if(/撤|取消|排期/u.test(q)&&/[？?]|想问|想知道/u.test(q)){
       const decisions=sources.filter(s=>!/[？?]$/u.test(s.原话)&&/决定|定下|拍板|主意|要求撤/u.test(s.原话));
       if(decisions.length){
         // Read the question on its own. Asking about a possible motive does
         // not require the owner to have previously disclosed that motive.
         const question=await ask(read,'这是小鲸鱼的话。“我”是小鲸鱼，“你”是主人。只按句义区分问句预设：1 只认定主人决定撤档，想问动机；2 只认定小鲸鱼决定撤档，想问动机；0 另有事实前提或其他情形。把片子从节目单撤下在排期语境中指撤档。假如问句另讲了一个具体的现场动作或把动机当作已知，则选 0。回答严格 JSON {"choice":数字}。',q);
         const actor=({1:'主人',2:'小鲸鱼'})[question?.choice];
         if(actor){
           const proof=await ask(read,'只读主人原话。选一句明确表明指定人决定撤档的话；只放过片或仅知道撤档消息均不能选。返回严格 JSON {"ref":编号或null}。',{指定人:actor,主人原话:decisions.map((s,i)=>[i+1,s.人称])});
           const ref=Number(proof?.ref);
           if(Number.isInteger(ref)&&decisions[ref-1])continue;
         }
       }
     }
     return {待核原句:q,原因:'决定排期的人或这一次动手的时点缺少对应原话'};
   }
 }
 const unedited=/(?:没(?:有)?|未)(?:再|又)?(?:发生|做|有)(?:了)?(?:任何|什么|其他|其它|别的|新的)(?:事|动作|操作|改动|调整)|(?:只有|只是)(?:想起|回忆)[^。！？]{0,15}(?:没有|并无)(?:行动|动作|操作|改动)|没(?:有)?(?:再|又|重新)?(?:动过?剪辑|调(?:过|整|剪辑|片尾|最后一格)|剪过|剪片)|没(?:有)?(?:再|重新)调(?:一[次遍下])?(?:了)?(?:[，。！？；]|$)/u;
 // Editing a frame does not identify a device, storage medium or its position.
 const equipment=/芯片|磁带|胶卷|硬盘|磁盘|存储卡|记忆卡|剪辑台|播放器|放映机/u;
 for(const q of draft.filter(q=>equipment.test(q))){
   const sources=owners.flatMap(l=>sentences(l.text)).filter(s=>equipment.test(s)&&!/[？?]$/u.test(s));
   const result=await ask(read,'小鲸鱼是否在叙述亲历的器材、介质或操作？若只比喻、设想或询问，填 fictional:true。否则填 false，并选择确实提到这个物件且足以见证所述动作、位置或去向的主人原话编号；没有填 null。仅说剪过一格，不能证明用过某个设备或停留在某个位置。返回严格 JSON {"fictional":false,"ref":null}。',{小鲸鱼原句:q,有关器材的主人原话:sources.map((s,i)=>[i+1,s])});
   if(result?.fictional!==true&&!sources[Number(result?.ref)-1])return {待核原句:q,原因:'原话没有见证这项器材或其使用经过'};
 }
 for(const q of draft.filter(q=>unedited.test(q))){
   if(/不(?:能|敢|好)(?:确[认定]|说)|不确定|拿不准|说不准|是否|有没有|假如|如果|要是/u.test(q))continue;
   const sources=owners.flatMap(l=>sentences(l.text).map(s=>({原话:s,发言时点:l.when??'本轮'})));
   const negatives=sources.filter(s=>!/[？?]$/u.test(s.原话)&&/没|未|全程只|一直只/u.test(s.原话));
   const result=negatives.length&&await ask(read,'正文明确否认小鲸鱼在所说的那次动手剪辑。只有主人原话确实交代同一时段她没动手，才选对应编号。知道她昨天动过、今天提到昨天或今天没有人提及新剪辑，都不能证明今天没有做。只返回 JSON {"ref":编号或null}。',{正文:q,主人原话:negatives.map((s,i)=>[i+1,s])});
   if(!negatives[Number(result?.ref)-1])return {待核原句:q,原因:'没有能确认这个时段未再动手剪辑的见证'};
 }
 const claims=await ask(read,[
   '正文是小鲸鱼自己说或写的话。找出她把一次实际播片、试看、从头看到尾或未曾播放当成已经确定的往事的句子。节目单或公告栏看完了是在读文字，这种查看已经单独核对；只有确实说影片播过或被观看才选。即使同段还在回忆昨天看片，也要分清每一个“看”的对象。有时只说“当时把它从头放到尾”“第一版我自己放过”，也在说已经放了。',
   '区分调剪辑、想让人看、片子被撤档、如果能放、想象画面、拿不准是否放过，与断言实际放过或断言从来没放过。同时核对关于这次试放的具体旁证：断言自己当时没看到、没问过，或片子、设备后来消失或被取走，同样需要原话支持。仍然分清“我不确定有没有放”和“我确定我没看到或没问过”。说“只记得调过，能否确认放过还说不准”不算断言没有放。一个句子里如有肯定发生的另一场，即使也有感想仍要选。',
   '返回 JSON {claims:[{line,action}]}。line 从正文选句子编号；action 用第三人称简述哪一次、谁播放或观看、是否确实发生。不要把观看者写成操作人。没有这样的事实断言给空数组。'
 ].join('\n'),{正文:draft.map((q,i)=>{
   // A witnessed opening has already been checked. Keep its remaining
   // assertions at the same line number for all later corroboration.
   const remaining=playbackClauses.get(q)??q;
   return [i+1,remaining,withSpeakers(remaining,false)];
 })});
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
   if(typeof claim.action==='string'&&/公告栏|节目单|排片表|名单/u.test(claim.action)&&!/放片|播[放映]|放映|片尾|短片|影片|成片/u.test(claim.action)&&!claim.negative)continue;
   if(!quote||typeof claim.action!=='string'||!claim.action.trim())return {原因:'放映断言无法定位'};
   if(reviewed.has(quote)&&!operation.test(quote)&&!claim.negative)continue;
   const permitted=claim.negative?sources.filter(s=>witnesses.has(s.id)):sources;
   if(!permitted.length)return {待核原句:quote,原因:'没有能证明该动作或排除该人的公开原话'};
   const result=await ask(read,[
     '核实小鲸鱼所写的这一次具体播放或观看。材料只有主人的公开原话；主人说“我”指主人、“你”指小鲸鱼。正文中的我则指小鲸鱼。请逐句核对，并单独分清操作者与在旁观看的人。时点是主人说出原话的日期：昨天发言时说“刚才亲眼看见她放完”，今天说“昨天我放过那一遍”即可引用。今天的回忆不增加一场播放。',
     '若主人明确见证或亲身完成同一次动作，可以引用对应编号。回到指定断言，不以正文中同句的其他事实代替。只见到调最后一格，不能推知有人放过全片。问有没有试放、设想、打算都不能证明实际播放。已确认的一次也不能证明另一次偷偷试放。资料不足亦不能证明从没放过。只核对当前这项具体往事，自己的感受不需目击。',
     '返回 JSON {support:编号或null}。若能推出该次行动、当事人和当时情况才选编号。“没有说看见或询问”不能证明“当时没看到、没问过”；节目单撤了也不能证明机器或影片本身被移走。同一件事的普通概括可以成立；另加不同场次或互换角色就填 null。'
   ].join('\n'),{主人原话:permitted,小鲸鱼待核原句:quote,所述事件:claim.action});
   const witness=permitted.find(s=>s.id===Number(result?.support));
   if(!witness||/[？?]$/u.test(witness.原话))return {待核原句:quote,所述事件:claim.action,原因:'没有相符的公开见证'};
 }
 return null;
}
