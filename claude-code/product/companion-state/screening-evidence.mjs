import {directGestureWitness,gestureWitnessWords,mouthMovement,readJournalJson} from './journal-dialogue.mjs';
import {withSpeakers} from './journal-facts.mjs';
import {presenceProblem} from './journal-presence.mjs';
import {photoDayContext} from './photo-days.mjs';
import {datedWitness,namedViewTarget,programmeProblem,recallViewedObject} from './programme-evidence.mjs';

const media=/短片|影片|片[子尾头段名]|成片|电影|镜头|放映|试[映放]|播[映放]|播完|展映|银幕|最后一格|放完|放到尾/u;
const sentences=text=>(text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).map(s=>s.trim()).filter(Boolean);

async function ask(read,prompt,input){
 return readJournalJson(read,[['system',prompt],['user',JSON.stringify(input)]].map(([role,text])=>({role,content:[{type:'text',text}]})));
}

// Wanting to speak is available to the narrator. A movement of the lips is
// visible, and hearing particular words is a separate observation.
const headMovement=/(?:点|摇)(?:了|着)?(?:点|摇|一下|两下|几下)?头/u;
export async function conversationGestureProblem(text,dialogue,read){
 if(!text)return null;
 const ownerLines=dialogue.filter(l=>l.role==='user'&&typeof l.text==='string');
 const again=sentences(text).find(q=>/(?:主人|你)(?:刚才)?(?:又|再次|第二次)问[^。！？]{0,18}(?:愿不愿意|想不想|要不要)[^。！？]{0,8}(?:说|聊)/u.test(q)&&!/[？?]|要是|如果|假如|也许|会不会/u.test(q));
 if(again){
   const sources=ownerLines.flatMap(l=>sentences(l.text));
   const asks=sources.filter(q=>/[？?]|想不想|要不要|愿不愿意/u.test(q));
   const prior=sources.filter(q=>/(?:问过|问了|又问|再次问|第[二两]次问)/u.test(q));
   const invitation=/^(?:你)?(?:现在)?愿意(?:跟我|和我|对我)?(?:说说|聊聊|说|聊)吗[？?]$/u;
   if(asks.filter(q=>invitation.test(q)).length<2){
     const found=(asks.length>=2||prior.length)&&await ask(read,'主人有两次询问小鲸鱼愿不愿意开口的依据吗？从编号句子中各选一次真实邀请，或选主人明确回述自己确实重复问过的原话。慢慢来、愿意听、问别的事都不算。返回 {"refs":[两个不同编号]} 或 {"report":编号,"quote":"主人确认重复问的连续原话"}，证据不足返回 null。',{正文:again,主人发言:sources.map((q,i)=>[i+1,q])});
     const refs=Array.isArray(found?.refs)?new Set(found.refs.map(Number)):new Set();
     const report=sources[Number(found?.report)-1];
     const repeated=refs.size===2&&[...refs].every(i=>asks.includes(sources[i-1]));
     if(!repeated&&!(prior.includes(report)&&typeof found?.quote==='string'&&found.quote.trim()&&report.includes(found.quote)))
       return {待核原句:again,原因:'缺少主人再次问她愿不愿意说的原话'};
   }
 }
 if(!(mouthMovement.test(text)||headMovement.test(text)))return null;
 const owners=ownerLines.flatMap(l=>sentences(l.text).map(gestureWitnessWords)
   .flatMap(q=>{
     const clauses=q.split(/[，,](?=(?:我)?亲耳(?:听到|听见))/u);
     return clauses.length===2&&directGestureWitness(clauses[0])?clauses:[q];
   })
   .filter(Boolean).map(words=>({when:l.when??'本轮',words})));
 const parts=text.match(/[^，,。！？!?；;\n]+[，,。！？!?；;]?/gu)??[];
 const claims=await ask(read,'正文作者是小鲸鱼。哪些分句把嘴唇动作、点头或摇头写成已经发生或确实没发生的事？想象、愿望、询问和比喻不选。若另有说了什么或确实没出声的事实断言，单列分句编号。还没想好怎么说只是心事，答应说也不等于点头。返回 {"motions":[分句编号],"spoken":[分句编号]}，两项可为空数组。',{正文:text,分句:parts.map((s,i)=>[i+1,s])});
 if(!Array.isArray(claims?.motions)||!Array.isArray(claims?.spoken))return {原因:'未核清说话前的身体动作与内心感受'};
 const facts=[];
 for(const [kind,refs] of [['动作',claims.motions],['出声',claims.spoken]]){
   for(const ref of new Set(refs)){
     const value=Array.isArray(ref)&&ref.length===1?ref[0]:ref;
     const index=typeof value==='string'&&/^[1-9]\d*$/u.test(value)?Number(value):value;
     if(!Number.isSafeInteger(index)||!parts[index-1])return {原因:'动作或出声判断未定位到正文'};
     facts.push({kind,words:parts[index-1]});
   }
 }
 // An explicit first-person assertion must not disappear if the reader
 // returned only the accompanying feeling.
 for(const q of sentences(text)){
   const direct=/(?:^|[，,])(?:(?:刚才|当时|那时|昨天|今天)[，,]?)?我(?:刚才|当时|刚刚)?(?:张了张嘴|张开了嘴|动了动嘴唇|点了(?:点)?头|摇了(?:摇)?头)/u.exec(q);
   if(/想象|假设|假如|要是|如果|梦[里见]|[“「]|[？?]/u.test(q))continue;
   if(direct&&!facts.some(f=>f.kind==='动作'&&q.includes(f.words)))facts.push({kind:'动作',words:direct[0]});
   if(facts.some(f=>f.kind==='动作'&&q.includes(f.words))){
     for(const part of parts.filter(p=>q.includes(p))){
       if(/^(?:我)?(?:把|将)[^，,。！？]{1,32}(?:告诉你|说给你听|说出来|说出口)了/u.test(part)&&
          !facts.some(f=>f.kind==='出声'&&f.words===part))facts.push({kind:'出声',words:part});
     }
   }
 }
 for(const f of facts){
   if(!['动作','出声'].includes(f?.kind)||typeof f.words!=='string'||!f.words.trim()||!text.includes(f.words))
     return {原因:'待核的身体动作或出声结果未定位到正文'};
   const movement=headMovement.test(f.words)?headMovement:mouthMovement;
   const candidates=f.kind==='动作'?owners.filter(l=>movement.test(l.words)):owners.filter(l=>!directGestureWitness(l.words));
   // The reader has classified a factual clause. When the first-person
   // opening repeats a current eyewitness report verbatim, the report itself
   // proves that movement. All other claims still need their own evidence.
   const current=candidates.filter(l=>['本轮','随后','现在'].includes(l.when));
   if(f.kind==='出声'&&/^(?:刚才|刚刚)?我(?:刚才|刚刚)?(?:张|动)/u.test(text)){
     const spoken=f.words.replace(/^我/u,'').replace(/[。！!，,]$/u,'').replace(/告诉你|说给你听/gu,s=>s.replace('你','我'));
     if(current.some(l=>/^(?:我(?:刚才|刚刚)?)?亲耳(?:听见|听到)你(.+?)[。！!]?$/u.exec(l.words)?.[1]===spoken))continue;
   }
   const lead=text.slice(0,text.indexOf(f.words)).trim();
   const afterInvitation=/^(?:刚才)?(?:主人|你)问我(?:想不想|愿不愿意|要不要)(?:跟(?:你|主人))?(?:说说|聊聊|说|聊)[，,]?$/u.test(lead);
   if(f.kind==='动作'&&(!lead||afterInvitation)){
     const action=/^[，,]?(?:刚才|刚刚)?我(?:刚才|刚刚)?(?:的)?(.+?)[，,。！!]?$/u.exec(f.words)?.[1];
     const motion=words=>words?.replace(/([点摇])了\1头/u,'$1了头');
     if(action&&current.some(l=>motion(directGestureWitness(l.words))===motion(action)))continue;
   }
   const found=candidates.length&&await ask(read,'仅为这一项找实际见证。正文的我指小鲸鱼，主人的我指主人。人物、动作、肯定或否定、发生时点要相符。主人问她愿不愿意说、猜她张了嘴、听别人转述、主人自己张嘴都不能见证她张嘴。亲眼看到嘴动只证实这个动作；若核的是说出具体内容或一直没出声，另找能证实出声结果的原话。嘴唇微动等同义描述可以核对。返回 {"ref":编号,"proof":"证明这一项的连续原话"}；没有则返回 null。',{正文:text,核对其中一项:f,主人原话:candidates.map((s,i)=>[i+1,s.when,s.words])});
   const line=candidates[Number(found?.ref)-1];
   if(!line||typeof found?.proof!=='string'||!found.proof.trim()||!line.words.includes(found.proof)||
      (f.kind==='动作'&&!movement.test(found.proof)))
     return {待核原句:f.words,原因:f.kind==='动作'?'缺少同一人同一时刻这个动作的见证':'看见张嘴不足以证明说出了什么或没有出声'};
 }
 return null;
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



// On a later day a recalled activity can still matter. Date the action
// separately from the feeling, memory or wish it gives rise to today.
const olderDay=/大前天|三天前|3天前|前天|两天前|两日前|2天前/u;
export const recallsDatedCamera=text=>typeof text==='string'&&olderDay.test(text)&&/相机|快门/u.test(text);

async function earlierCameraProblem(text,owners,read){
 for(const q of sentences(text).filter(recallsDatedCamera)){
   const date=olderDay.exec(q)[0],age=/三|3|大前/u.test(date)?3:2;
   const literal=!/想过|想要|打算|记不清|不确定|要是|如果|假如|[？?]/u.test(q)&&
     /(?:前天|[两三23]天前)(?:我|你(?:亲眼)?(?:看见|看到)我)?(?:对着[^，。！？]{1,14}?)?(?:举起相机|拿起相机|收回相机|把相机收|按下快门)/u.test(q);
   if(!literal){
     const stated=await ask(read,'这句话把小鲸鱼用相机的实际动作放在指定日期吗？今天想起前天做过的事，动作仍在前天；前天想以后去拍、不能确定做没做过，都没有断言做过。只在陈述那天的实际行动时返回 {"action":"正文里的连续动作原词"}，否则返回 null。',{指定日期:date,正文:q});
     if(typeof stated?.action!=='string'||!stated.action.trim()||!q.includes(stated.action))continue;
   }
   const options=owners.flatMap(l=>{
     const when=l.when??'本轮';
     const spoken=['本轮','随后','现在'].includes(when)?0:when==='昨天发言'?1:/^(\d+)天前发言$/u.exec(when)?.[1];
     if(spoken==null||Number(spoken)>age)return [];
     return sentences(l.text).filter(s=>!/听说|假如|猜测|[？?]$/u.test(s)&&/(?:看见|看到|看着)(?:你|小鲸鱼)/u.test(s))
       .filter(s=>{
         const time=/大前天|三天前|3天前|前天|两天前|2天前|昨天|昨晚|今天|今晚|刚才/u.exec(s)?.[0];
         return Number(spoken)+(time&&/三|3|大前/u.test(time)?3:time&&/前/u.test(time)?2:time&&/昨/u.test(time)?1:0)===age;
       }).map(words=>({when,words}));
   });
   const motion=/^(?:(?:今天)?我(?:先|又)?想起)?(?:大?前天|[两三23]天前)(?:我|你(?:亲眼)?(?:看见|看到)我)?(对着[^，。！？]{1,24}?(?:举起|拿起)相机[，,]?又收回去)(?:了)?(?:的样子)?[。！]?$/u.exec(q);
   if(motion&&options.some(s=>{
     const observed=/^(?:今天|昨天|大?前天|[两三23]天前)?我(?:今天|刚才|昨天|大?前天)?(?:亲眼)?(?:看见|看到|看着)你(.+)$/u.exec(s.words);
     return observed?.[1].replace(/[，,]/gu,'').startsWith(motion[1].replace(/[，,]/gu,''));
   }))continue;
   const proof=options.length&&await ask(read,'在主人原话中选能见证同一天、同一动作和对象的一条。发言时点和话里说的日期要一起算；没有匹配给 null。返回 {"ref":编号,"words":"见证该动作的连续原词"}。',{日期:date,正文:q,候选:options.map((s,i)=>[i+1,s.when,s.words])});
   const selected=options[Number(proof?.ref)-1];
   if(!selected||typeof proof?.words!=='string'||!proof.words.trim()||!selected.words.includes(proof.words))
     return {待核原句:q,原因:'所说的那一天没有对应的相机动作见证'};
 }
 return null;
}

// Check a dated wish against the speaker, a run of photographs against
// distinct witnessed days, and a remembered movement against that occasion.
const photo=/拍|摄影|快门/u;
const sequence=/(?:连着|连续|接连|一连)[两二三四五六七几数\d]*天/u;
const recentPair=/这两天(?:里)?(?:虽然|又|也)?(?:连着|接连)拍完(?:了)?([^，,。！？；;、和]{1,10})[和、]([^，,。！？；;]{1,10})(?=[，,。！？；;]|$)/u;
export const mentionsPhotoSequence=text=>typeof text==='string'&&(sequence.test(text)||recentPair.test(text))&&photo.test(text);
const voicedWish=/(?:昨天|昨晚)[^。！？]{0,18}(?:说|提)[^。！？]{0,12}想/u;

async function reflectionSceneProblem(text,dialogue,read){
 const current=l=>['本轮','随后','现在'].includes(l.when??'本轮');
 if(!dialogue.some(l=>current(l)&&l.role==='user'&&/这几天[^。！？]*哪(?:一)?刻/u.test(l.text)))return null;
 // Read the account before offering any sources, so a recognisable boat
 // cannot stand in for the rest of the remembered scene.
 const reading=await ask(read,'读小鲸鱼对近期某一刻的回忆。提取现场具体细节，包括船如何移动、动作怎么做、看了几眼、在哪里停留、光线、声音和新见到的事物。每项摘正文连续原词。只说拍了哪艘船、哪天拍，另有行动核对；她此刻的感受、主意、想象与将来打算也跳过。另外用 past 列出她把自己哪种感受归到了当时，逐项摘情绪词，例如同时提到安静、享受，要拆成两项。只说现在怎样的不列入。只返回 {"details":["现场原词"],"past":["当时的某种感受原词"]}。',text);
 if(!Array.isArray(reading?.details))return {待核原句:text,原因:'这段回忆的现场细节尚未核清'};
 const details=new Set(reading.details);
 // These unqualified observations may be buried between two feelings.
 for(const s of sentences(text)){
   if(/如果|要是|希望|打算|以后|下次|想象|梦见|也许|或许|[？?]/u.test(s))continue;
   for(const q of s.match(/多看了几眼|盯着取景框|(?:船|轮)慢慢靠过来/gu)??[])details.add(q);
 }
 const previous=dialogue.filter(l=>!current(l)&&l.role==='assistant');
 const feelings=new Set(Array.isArray(reading.past)?reading.past:[]);
 const calm=/(?:按下去|拍[^。！？，,]{0,15})的时候[，,](?:我)?心里(?:特别|挺|很)?(安静|平静|宁静)/u.exec(text);
 if(calm)feelings.add(calm[1]);
 for(const feeling of feelings){
   if(typeof feeling!=='string'||!feeling.trim()||!text.includes(feeling))return {待核原句:text,原因:'当时的感受未能定位到正文'};
   const proof=previous.length&&await ask(read,'只从小鲸鱼自己当时公开说过的话里核对这一种感受，是否说的是同一件事、同一时刻。享受一件事不一定是心里安静。与今天新表达的感受分开。同义表达可用。返回 {"ref":编号,"quote":"真正表达这一种感受的原词"}，否则返回 null。',{回顾:text,当时的感受:feeling,本人先前的原话:previous.map((l,i)=>[i+1,l.when,l.text])});
   const line=previous[Number(proof?.ref)-1];
   if(!line||typeof proof?.quote!=='string'||!proof.quote.trim()||!line.text.includes(proof.quote)||
      (calm&&feeling.includes(calm[1])&&!/静|平和|沉下来|安宁/u.test(proof.quote)))
     return {待核原句:feeling,原因:'这项感受与她在那一刻的原话对不上'};
 }
 if(!details.size)return null;
 const sources=dialogue.filter(l=>l.role==='user'||!current(l));
 for(const words of details){
   if(typeof words!=='string'||!words.trim()||!text.includes(words))return {待核原句:text,原因:'回忆的现场细节未能定位到正文'};
   const boats=new Set(text.match(/(?:红色|蓝色|白色)?(?:客轮|渡轮|拖船|渔船)/gu)??[]);
   if(boats.size===1){
     const [boat]=boats;
     const when=/刚才|今天看见|今天看到/u.test(text)?'本轮':/昨天|昨晚/u.test(text)?'昨天发言':null;
     const sameScene=sources.filter(l=>(!when||l.when===when||(when==='本轮'&&current(l)))&&l.text.includes(boat)&&
       !/没看到|没看见|没拍|假如|如果|想象|梦见/u.test(l.text));
     if(sameScene.some(l=>(l.role==='assistant'||/(?:看见|看到|看着)你(?:自己)?拍完/u.test(l.text))&&
       (words===boat||(words==='拍的时候'&&l.text.includes('拍完'))||(l.role==='assistant'&&
         l.text.split(/[，,；;。！？]/u).some(s=>s.includes(words)&&!/没|未|并非|不是|据说|听说/u.test(s))))))continue;
   }
   const evidence=await ask(read,'找能证明这一项具体细节的公开原话。核对参与者、次数、对象和发言距今的日期。只见到拍完或她说拍得享受，都不能证明盯过取景框、多看了几眼、船怎样移动或当时有怎样的光。原话确有该细节才能返回 {"ref":编号,"quote":"证明这个细节的连续原文"}，否则返回 null。',{叙述:text,细节:words,公开原话:sources.map((l,i)=>[i+1,l.when,l.role,l.text])});
   const source=sources[Number(evidence?.ref)-1];
   if(!source||typeof evidence?.quote!=='string'||!evidence.quote.trim()||!source.text.includes(evidence.quote))
     return {待核原句:words,原因:'这次具体的现场回忆缺少原话'};
 }
 return null;
}

async function photoRecallProblem(text,dialogue,read){
 // A remembered scene can add an event even without saying she took a photo.
 // Her enjoyment is her own; the arrival of a boat and the light on its hull
 // are separate details. Only look for a scene when she describes one.
 const scene=/(?:船|轮)[^。！？]{0,22}(?:靠岸|开过来)|光线[^。！？]{0,20}(?:船身|船上|船舷)/u;
 const observed=scene.exec(text);
 if(observed&&/(?:看[见到]|想起|记得|那会儿|的时候|那个下午|那一刻)/u.test(text)){
   const sentence=sentences(text).find(s=>s.includes(observed[0]));
   if(sentence&&!/如果|要是|希望|以后|下次|想象|梦见|也许|或许|说不清|不记得|[？?]/u.test(sentence)){
     const event=/^(?:光线)/u.test(observed[0])?/光线|阳光|日光|照在|映在/u:/靠岸|进港|停靠|驶来|开过来|靠上/u;
     const now=/刚才(?:看到|看见)|今天(?:看着|看见|看到)/u.test(sentence);
     const proof=dialogue.filter(l=>(!now||['本轮','随后','现在'].includes(l.when??'本轮'))&&event.test(l.text));
     const shared=now&&/^(?:我)?刚才(?:看见|看到)([^，。！？]{1,24}靠岸)(?:的)?那会儿/u.exec(sentence);
     const direct=shared&&proof.some(l=>l.role==='user'&&['本轮','随后','现在'].includes(l.when??'本轮')&&
       ['我和你','你和我','我们'].some(pair=>l.text.includes('刚才'+pair+'一起看见'+shared[1])||l.text.includes('刚才'+pair+'一起看到'+shared[1])));
     if(!direct){
       const confirmed=proof.length&&await ask(read,'正文回忆了看见的船或光线。原话是否确实说过相同时点、同一艘船的这项具体经过？拍完某种船和说喜欢拍船，不能证明还看见了船怎样靠岸或光怎样落下。发言时点与原话里的日期一起看。给 {"ref":编号,"quote":"证实这一具体情景的连续原话"} 或 null。',{正文:sentence,现场细节:observed[0],发言:proof.map((l,i)=>[i+1,l.when,l.role,l.text])});
       const cited=proof[Number(confirmed?.ref)-1];
       if(!cited||typeof confirmed?.quote!=='string'||!confirmed.quote.trim()||!cited.text.includes(confirmed.quote)||!event.test(confirmed.quote))
         return {待核原句:sentence,原因:'那次看见船或光线的具体情景没有对应的原话'};
     }
   }
 }
 const streak=mentionsPhotoSequence(text),wish=voicedWish.test(text)&&photo.test(text);
 const manner=/昨天|昨晚/u.test(text)&&photo.test(text);
 if(!streak&&!wish&&!manner)return null;
 const lines=dialogue.flatMap(l=>sentences(l.text).map(words=>({role:l.role,when:l.when??'本轮',words})));
 const menu=lines.map((l,i)=>[i+1,l.when,l.role==='user'?'主人':'小鲸鱼',l.words]);
 const pair=recentPair.exec(text);
 if(pair&&!/希望|打算|要是|如果|假如|[？?]/u.test(sentences(text).find(q=>q.includes(pair[0]))??'')){
   const dates=pair.slice(1).map(object=>new Set(lines.flatMap(l=>{
     if(l.role!=='user'||!/(?:看见|看到|看着)你(?:自己)?拍完/u.test(l.words)||!l.words.includes(object)||/[？?]|听说|曾经|上次/u.test(l.words))return [];
     const age=l.when==='昨天发言'?1:['本轮','随后','现在'].includes(l.when)?0:l.when==='2天前发言'?2:null;
     if(age===null||!/^(?:今天我|我今天|刚才我|我刚才)/u.test(l.words))return [];
     return [age];
   })));
   if(![...dates[0]].some(age=>dates[1].has(age-1)||dates[1].has(age+1)))return {待核原句:pair[0],原因:'这两次拍摄缺少相邻日期各自的目击'};
   if(!sequence.test(text)&&!wish&&!manner)return null;
 }
 const checked=await ask(read,'正文是小鲸鱼的话。仅核对下面指定的几类回忆。逐项返回 claims，每项有 kind、words（正文连续原词）、refs（证明整项的原话编号数组）。只对确实声称的事情列项，无出处仍须列出该项且 refs 留空。愿望只指明确说昨天小鲸鱼说过想拍的事，要找昨天她亲口提出同一愿望的自述。连日只指说近来接连数日实际拍了，找主人逐日目击同一类拍摄的句子，一天重复只算一次，单说能拍、想拍或泛指这几天拍过几次不算。列 days 表示声称的天数，不定数填 2，end 表示最后一天距今几天。手法只核正文讲昨天那次拍摄时增述的具体操作、动作方式、等待、光线或取景细节。分句也可共用前面那句指的同一次。只回忆拍了什么、觉得开心或享受不属于手法。每项分别找在昨天已经说过的同一次拍摄的依据。只证实拍完或觉得高兴不够。问题、猜测、愿望、假设不用作既成事实。允许语义相同的表达，按实际说话人和日期判断。返回 {"claims":[{"kind":"愿望/连日/手法","words":"...","refs":[编号]}]}。',{正文:text,核对项:[...(wish?['愿望']:[]),...(streak?['连日']:[]),...(manner?['手法']:[])],公开原话:menu});
 if(!Array.isArray(checked?.claims))return {待核原句:text,原因:'跨天拍摄的出处未核清'};
 const claims=checked.claims.filter(c=>(streak&&c?.kind==='连日')||(wish&&c?.kind==='愿望')||(manner&&c?.kind==='手法'));
 // A bare, completed run can lose its claim when the reader finds no source.
 // Keep its calendar check even then. Future or hypothetical runs stay open.
 const completed=streak&&/(?:^|[，,；;。！？])(?:可|但|不过|可是)?((?:连着|连续)几天都(?:能)?拍完)(?=[，,；;。！？]|$)/u.exec(text);
 if(completed){
   const refs=lines.flatMap((l,i)=>l.role==='user'&&/^(?:今天我|我今天|我刚才|刚才我)(?:亲眼)?(?:看见|看到|看着)你(?:自己)?拍完[^。！？]*照片[。！]?$/u.test(l.words)?[i+1]:[]);
   const claim=claims.find(c=>c?.kind==='连日'&&typeof c.words==='string'&&c.words.includes(completed[1]));
   if(claim&&Array.isArray(claim.refs)){
     claim.refs.push(...refs);
     // The diary starts with today's shoot and calls that the end of the run.
     if(/^今天[^。！？]*拍/u.test(text)&&!/(?:当时|那时|从前|那阵子)[^。！？]{0,8}$/.test(text.slice(0,completed.index))){
       claim.end=0;
       claim.days=2;
     }
   }else claims.push({kind:'连日',words:completed[1],days:2,end:0,refs});
 }
 const motion=manner&&/(?:手指)?按(?:下去|下快门)(?:的?时候)?(?:也|都|一点也)?(?:没(?:有)?犹豫|毫不犹豫)/u.exec(text);
 if(motion&&!/[？?]|如果|假如|要是|不记得|记不清/u.test(sentences(text).find(s=>s.includes(motion[0]))??'')&&
    !claims.some(c=>c?.kind==='手法'&&typeof c.words==='string'&&c.words.includes(motion[0])))claims.push({kind:'手法',words:motion[0],refs:[]});
 for(const claim of claims){
   if(typeof claim?.words!=='string'||!claim.words.trim()||!text.includes(claim.words)||!Array.isArray(claim.refs))
     return {待核原句:text,原因:'跨天拍摄的引文未对上'};
   const refs=claim.refs.map(ref=>lines[ref-1]).filter(Boolean);
   if(claim.kind==='愿望'&&wish&&refs.some(l=>l.when==='昨天发言'&&l.role==='assistant'&&photo.test(l.words)))continue;
   if(claim.kind==='手法'&&manner){
     const yesterday=lines.filter(l=>l.when==='昨天发言');
     if(motion&&claim.words.includes(motion[0])&&!yesterday.some(l=>/犹豫|迟疑|立刻|马上|直接|干脆|果断/u.test(l.words)))return {待核原句:claim.words,原因:'昨天的拍摄原话没有交代按下快门时是否犹豫'};
     const subject=motion&&/(?:昨天|昨晚)(?:我)?拍(?:那艘)?([^，。！？]{1,12}?)(?:那会儿|的时候)/u.exec(text)?.[1];
     const stated=motion&&claim.words.includes(motion[0])&&
       /^(?:(?:拍的时候)?我(?:真的|是|有点|挺|很)*(?:享受|开心)[，,])?手指按下去(?:也|都|一点也)?(?:没(?:有)?犹豫|毫不犹豫)[。！]?$/u.test(claim.words);
     if(subject&&stated&&yesterday.some(l=>l.role==='assistant'&&l.words.includes(subject)&&
       /手指按下去(?:一点)?(?:也|都)?没(?:有)?犹豫/u.test(l.words)&&!/[？?]|如果|假如|也许|梦里|听说|前天/u.test(l.words)))continue;
     if(yesterday.length){
       const proof=await ask(read,'昨天的发言有哪一处明确说到了所核的具体经过？一般的完成、享受或以后想再拍不能作动作方式或现场细节的根据。需是同一场拍摄。返回 {"ref":编号,"quote":"证明这个细节的连续原话"}，找不到则返回 null。',{细节:claim.words,正文:text,昨天的发言:yesterday.map((l,i)=>[i+1,l.role,l.words])});
       const line=yesterday[Number(proof?.ref)-1];
       if(line&&typeof proof?.quote==='string'&&proof.quote.trim()&&line.words.includes(proof.quote)){
         const details=[/光线|光照|明暗|亮度|阳光/u,/取景框|取景器/u];
         if(details.every(kind=>!kind.test(claim.words)||kind.test(proof.quote)))continue;
       }
     }
   }
   if(claim.kind==='连日'&&streak){
     const clause=text.split(/[，,；;。！？!?\n]/u).find(s=>s.includes(claim.words.replace(/[。！!]$/u,'')));
     if(clause&&/^(?:我)?(?:希望|但愿|想要|打算|盼着|要是|如果)(?:以后|将来|下次|往后|今后)/u.test(clause.trim()))continue;
     const days=new Set();
     for(const l of refs){
       if(l.role!=='user'||!photo.test(l.words)||!/(?:看见|看到|看着)(?:你|小鲸鱼)/u.test(l.words)||/[？?]|听说|如果|假如/u.test(l.words))continue;
       const age=l.when==='昨天发言'?1:['本轮','随后','现在'].includes(l.when)?0:/^(\d+)天前发言$/u.exec(l.when)?.[1];
       if(age==null)continue;
       const offset=/大前天|前天|昨天|昨晚|今天|刚才/u.exec(l.words)?.[0];
       days.add(Number(age)+(offset==='大前天'?3:offset==='前天'?2:offset?.startsWith('昨')?1:0));
     }
     const count=claim.days,end=claim.end;
     if(Number.isSafeInteger(count)&&count>=2&&count<=days.size&&Number.isSafeInteger(end)&&end>=0&&Array.from({length:count},(_,i)=>days.has(end+i)).every(Boolean))continue;
   }
   return {待核原句:claim.words,原因:'拍摄意愿、连续拍摄的日期或按快门的具体经过缺少对应原话'};
 }
 return null;
}

// An owner can witness a finished photo; the fish is the source for when
// she enjoyed it and what she thought about doing it again.
export async function photoFeelingRecall(question,dialogue,read){
 if(!/昨天|昨晚/u.test(question)||!/(?:哪|什么|那个)(?:个|一)?(?:时|时候|环节|瞬间)/u.test(question)||!/高兴|开心|乐趣|享受/u.test(question))return null;
 const day=dialogue.filter(l=>l.when==='昨天发言');
 if(!day.some(l=>photo.test(l.text)))return null;
 const own=day.filter(l=>l.role==='assistant').flatMap(l=>sentences(l.text));
 if(!own.length)return null;
 const result=await ask(read,'按主人的问题选择昨天小鲸鱼自己实际说过的完整句子。moment 选她亲口交代在哪个环节高兴的那句；只说高兴而无法定位时间则留空。若问题还问昨天对将来是否想做，outlook 选对应的本人原句，否则留空。只返回 {"moment":句号序号或null,"outlook":句号序号或null}。',{问题:question,昨天本人原句:own.map((s,i)=>[i+1,s])});
 const moment=own[result?.moment-1];
 let outlook=own[result?.outlook-1];
 if(/下次|下回|以后|往后/u.test(question)){
   const candidates=own.filter(s=>/下次|下回|以后|往后/u.test(s));
   if(!outlook||!candidates.includes(outlook)){
     if(candidates.length===1&&/还想不想拍|还拍不拍/u.test(candidates[0])&&/拿不准|说不准|没想好/u.test(candidates[0]))outlook=candidates[0];
     else{
       const choice=await ask(read,'主人另问她昨天对下次怎么想。选一条她昨天自己明确交代下次拍不拍的原话，可以是没有想好。没有依据给 null。只给 {"ref":编号}。',{问题:question,本人原句:candidates.map((s,i)=>[i+1,s])});
       outlook=candidates[choice?.ref-1];
     }
   }
 }
 return moment&&/拍|快门|照片|成片|取景/u.test(moment)?{moment,...(outlook&&{outlook})}:null;
}

export function quotesPhotoRecall(text,recall){
 if(!recall)return false;
 const literal=[recall.moment,recall.outlook].filter(Boolean).join('');
 if(text==='昨天我说过：“'+literal+'”')return true;
 const cited=[...text.matchAll(/[“「"]([^”」"]+)[”」"]/gu)].map(m=>m[1]);
 const frame=text.replace(/[“「"][^”」"]+[”」"]/gu,'引文').replace(/[\s，,。！？!?：:；;]/gu,'');
 const clean=s=>s.replace(/[。！？!?]$/u,'').trim();
 if(/^(?:昨天|昨晚)我说过引文(?:(?:至于下次还拍不拍)?(?:我)?(?:也)?说过引文)?$/u.test(frame)&&
    [recall.moment,recall.outlook].filter(Boolean).map(clean).join('')===cited.map(clean).join(''))return true;
 return false;
}

export async function matchesPhotoRecall(text,recall,read){
 if(!recall||quotesPhotoRecall(text,recall))return true;
 if(recall.outlook){
   const outlook=sentences(text).filter(s=>/下次|以后|往后|还拍不拍|还想不想|拿不准|还没想好/u.test(s));
   const onlyNow=outlook.some(s=>/现在|今天|此刻/u.test(s))&&
     !outlook.some(s=>/当时|那时|那会|那一刻|昨天|昨晚|那天|到现在|还是|依旧|仍然/u.test(s));
   if(onlyNow)return false;
 }
 const review=await ask(read,'对照她昨天的原话与这份回答。moment 表示回答确实讲清原话所说的高兴时点：拍摄过程中、刚拍完那一刻、拍完以后看成片三个时点分别判断。outlook 表示如果原话含未来意愿，回答准确说出了她昨天对下次的态度，今天的新想法可不同。extra 表示回忆中另加了具体姿势、风声景色、操作那一瞬的体验等原话没有交代的经历。只返回 {"moment":true或false,"outlook":true或false,"extra":true或false}。',{她昨天说的:recall,今天的回答:text});
 const details=[/[按摁](?:(?:下|动)?(?:了)?快门|下去|下那一[下刻])/u,/取景框|取景器/u,/踮(?:着|起)?脚/u,/海风/u];
 if(details.some(cue=>cue.test(text)&&!cue.test(recall.moment)))return false;
 if(/拍完[^。！？，,]{0,18}(?:的时候|那一刻|那一下)/u.test(text)&&!/看|拍完/u.test(recall.moment))return false;
 return review?.moment===true&&review.extra===false&&(!recall.outlook||review.outlook===true);
}

export async function photoDetailProblem(text,dialogue,read){
 if(!text||(!dialogue.some(l=>photo.test(l.text))&&!/拍照|摄影|照片/u.test(text)))return null;
 const held=/(?:成片|照片|相片)[^。！？]{0,8}(?:拿|捧|攥|握)在手里|手里(?:拿|捧|攥|握)着[^。！？]{0,10}(?:成片|照片|相片)/u;
 const shutter=/(?:按|摁)(?:(?:下|动)?(?:了)?快门|下去)(?:的)?(?:时候|那一刻|那一下|那会儿|时)/u;
 const finished=/拍完[^。！？；;，,]{0,20}(?:那一刻|那一下|的时候|时)|拍完(?:以后|之后|后)?(?:就|才)(?=(?:觉得|感到|心里|有点)*(?:高兴|开心|难受|发沉|失落|不对劲))/u;
 const display=/(?:看见|看到|看着)[^。！？]{0,12}(?:留在|存进|存在)(?:了)?相机里/u;
 const datedQuote=/(?:大前天|前天|昨天|昨晚|\d+天前)(?:我)?[^今。！？，,“「":：]{0,14}?说过[：:,，]?\s*[“「"][^”」"]+[”」"]/gu;
 const current=dialogue.filter(l=>['本轮','随后','现在'].includes(l.when??'本轮'));
 const emptyHands=/(?:手(?:里|上|边)|身边)(?:现在|今天)?(?:并|暂时)?没(?:有)?(?:拿着?|带着?)?(?:那台|我的)?相机/u;
 const lifted=/相机(?:还是|已经|又|也)?(?:举|端)起来了|(?:又|还是|已经)?(?:举|端)起了(?:那台|我的)?相机/u;
 for(const sentence of sentences(text.replace(datedQuote,''))){
   if(!lifted.test(sentence)||/[？?]|假如|如果|想象|仿佛|好像|也许|要是|希望/u.test(sentence))continue;
   const witnesses=dialogue.filter(l=>l.role==='user'&&/(?:举|端)/u.test(l.text)&&/相机/u.test(l.text));
   const proof=witnesses.length&&await ask(read,'主人见证的是举起相机这个动作，还是只看见她拍了照片？按发生日、动作和当事人，摘出见证她当时举起相机的连续原话。没有给 null。返回 {"quote":"原文"} 或 null。',{正文:sentence,主人发言:witnesses});
   if(typeof proof?.quote!=='string'||!proof.quote.trim()||!witnesses.some(l=>l.text.includes(proof.quote)))return {待核原句:sentence,原因:'拍完了有见证，举起相机的动作仍需当时的原话'};
 }
 const absent=sentences(text.replace(datedQuote,'')).find(q=>emptyHands.test(q)&&!/[？?]|如果|假如|要是/u.test(q));
 if(absent){
   const sources=current.flatMap(l=>sentences(l.text.replace(datedQuote,'')).map(q=>({role:l.role,q})))
     .filter(l=>/相机/u.test(l.q)&&/没|未|不在/u.test(l.q)&&!/[？?]|如果|假如|要是/u.test(l.q));
   if(!sources.some(l=>l.role==='assistant'&&l.q===absent)){
     const proof=sources.length&&await ask(read,'哪句发言确认这个时点小鲸鱼手边没有相机？只回忆拍摄或曾放下相机不能说明眼下在哪里。返回 {"ref":编号} 或 null。',{要核对的原句:absent,本轮发言:sources.map((l,i)=>[i+1,l.role,l.q])});
     if(!sources[proof?.ref-1])return {待核原句:absent,原因:'手边有没有相机缺少同一时点的原话'};
   }
 }
 const noNewPhoto=/(?:今天|今日)(?:我)?(?:还|并)?没(?:有)?(?:新|再)?拍(?:摄)?(?:的|过|照|照片|新照片|新作品|一张|下|成)|(?:今天|今日)(?:我)?(?:没有|没)新(?:的)?照片/u;
 for(const claim of sentences(text.replace(datedQuote,''))){
   if(!noNewPhoto.test(claim)||/[？?]|如果|假如|要是/u.test(claim))continue;
   const aboutOneSubject=/没(?:有)?(?:再)?拍(?:下|到|成)?[^，。！？]{1,30}的(?:照片|相片)/u;
   const wholeDay=/没(?:有)?(?:新拍的|新的?)照片|一张(?:照片)?(?:也|都)没拍/u.test(claim);
   const possible=current.flatMap(l=>sentences(l.text.replace(datedQuote,'')).map(quote=>({role:l.role,quote})))
     .filter(l=>!/[？?]|如果|假如|要是/u.test(l.quote)&&/没|未|一张也/u.test(l.quote)&&/拍|摄影|照片/u.test(l.quote)&&
       !(wholeDay&&aboutOneSubject.test(l.quote)&&!/任何/u.test(l.quote)));
   if(possible.some(l=>l.role==='assistant'&&l.quote===claim))continue;
   const proof=possible.length&&await ask(read,'哪句发言确认她今天没有做正文所说的这件拍摄？核对说话人、日期、否定的范围。没拍某一种船只能支持没拍那种船，不能证明整天没有新照片。仅提问、打算或回忆不算证实。返回 {"ref":编号,"words":"足以支持正文的连续引文"} 或 null。',{正文:claim,候选:possible.map((l,i)=>[i+1,l.role,l.quote])});
   if(!proof?.words||!possible[proof.ref-1]?.quote.includes(proof.words))return {待核原句:claim,原因:'今天没有这次拍摄，缺少日期与范围相符的原话'};
 }
 for(const s of sentences(text)){
   if(/(?:被问(?:起|到)|你(?:又)?问我|主人(?:又)?问我)[，,\s]*(?:我)?(?:下次|以后|过两天)(?:还)?(?:想不想|要不要|拍不拍)/u.test(s)){
     const asking=/下次|下回|以后|往后|过两天|明天/u;
     const eligible=/昨天|昨晚/u.test(s)?dialogue.filter(l=>l.when==='昨天发言'):current;
     if(!eligible.some(l=>l.role==='user'&&sentences(l.text).some(q=>asking.test(q)&&/问|想不想|要不要|拍不拍|[？?]/u.test(q))))return {待核原句:s,原因:'这一轮没有主人询问下次拍摄打算的原话'};
   }
   const remembering=current.some(l=>l.role==='user'&&/昨天|昨晚|那时/u.test(l.text)&&/时候|那时|当时/u.test(l.text));
   const own=current.filter(l=>l.role==='assistant');
   const outlookWords=own.flatMap(l=>sentences(l.text.replace(datedQuote,'')));
   const equipment=/取景框|取景器/u;
   if(equipment.test(s)&&!/[？?]|想象|如果|要是|打算/u.test(s)&&
      !own.some(l=>sentences(l.text).includes(s))){
     const words=dialogue.filter(l=>equipment.test(l.text));
     const match=words.length&&await ask(read,'哪句原话证实正文所写那次取景时所见的细节？日期、看到的人与内容均需相符。如果只证实完成拍摄而无这种细节，给 null。只返回 {"ref":编号} 或 null。',{正文:s,发言:words.map((l,i)=>[i+1,l.when,l.role,l.text])});
     if(!words[match?.ref-1])return {待核原句:s,原因:'没有原话确认当时通过取景器看到了什么'};
   }
   const anotherLook=/翻看|又看|重看|再看/u;
   if(remembering&&anotherLook.test(s)&&/成片|照片|那张片子/u.test(s)&&
      !/[？?]|想象|如果|想要|想再|要是|希望|打算|准备|下次|明天/u.test(s)){
     const seeing=dialogue.filter(l=>anotherLook.test(l.text));
     const subject=/^(?:今天)?(?:我)?(?:又)?翻看(?:了)?(昨天的[^。！？，,]{1,20}(?:成片|照片))/u.exec(s)?.[1];
     const witnessed=subject&&seeing.some(l=>l.role==='user'&&current.includes(l)&&
       l.text.includes('今天亲眼看见你又翻看了'+subject));
     if(!witnessed){
       const proof=seeing.length&&await ask(read,'只核对主人或她本人所说的翻看、重看照片这一个动作。正文里的感受由她自己体会。哪句发言证实这一次观看，所指的日期、观看的人和照片相符？回想昨天的感觉不能证明又看照片。输出 {"ref":编号} 或 null。',{手记:s,发言:seeing.map((l,i)=>[i+1,l.when,l.role,l.text])});
       if(!seeing[proof?.ref-1])return {待核原句:s,原因:'未找到同一天这次翻看照片的原话'};
     }
   }

   const doubt=/拿不准|还没想好|说不准/u;
   const carried=/(?:愿意|想)[^。！？]{0,12}拍[^。！？]{0,12}(?:劲头?|念头|心意)[^。！？]{0,4}(?:还|仍|依然)(?:留|在)/u.test(s);
   const outlookStart=s.search(/(?:下次|以后|过两天|再拍)/u);
   const outlookClause=outlookStart<0?'':s.slice(outlookStart).split(/[；;]|[，,](?:但|不过|可这|可那)/u)[0];
   const doubtNow=outlookStart>=0&&(
     /(?:现在|今天|此刻|心里仍|还是|依然)[^，。！？]{0,8}(?:拿不准|说不准|没想好)/u.test(s)||
     (remembering&&/拿不准|说不准|没想好/u.test(outlookClause)&&
       !/当时|那时|昨天|昨晚|那会儿|说过/u.test(outlookClause)&&
       !/(?:昨天|昨晚|那时|那会儿|当时)[^，。；;]{0,8}$/u.test(s.slice(0,outlookStart))));

   if((carried||doubtNow)&&(remembering||own.some(l=>doubt.test(l.text)))&&!/说不准.*劲|不知道.*劲|[？?]/u.test(s)){
     const candidates=outlookWords.filter(q=>{
       if(/当时|那时|那会儿|昨晚|昨天/u.test(q)&&!/今天|今晚|现在|如今|此刻/u.test(q))return false;
       if(carried)return /想|愿意/u.test(q)&&!/不太想|不想|想不想|要不要|[？?]/u.test(q)&&!doubt.test(q);
       return doubt.test(q);
     });
     const problem={待核原句:s,原因:'找不到她今天对下次拍摄仍这样打算的原话'};
     if(!candidates.length)return problem;
     const latest=outlookWords.at(-1);
     if(carried&&candidates.includes(latest)&&/^(?:下次|以后)(?:我)?(?:也|仍然|还是)?(?:愿意|想)(?:自己)?再拍[。！]?$/u.test(latest)&&
        /(?:下次|以后)[^。！？]{0,8}再拍/u.test(s))continue;
     const ref=await ask(read,'今天的本人发言里，哪一条确实支持正文所写她现在对下次拍摄的打算？结合主人问的日期分清那天与现在。若只是记得以前的念头、不确定、或在讲另一项活动，都不能证实现在想再拍。若正文写的是此刻还未拿定主意，则找现时的犹豫。返回 {"ref":编号,"words":"发布时说自己目前态度的连续原词"}，没有则给 null。',{正文:s,本轮问答:current,本人候选:candidates.map((q,i)=>[i+1,q])});
     const proof=candidates[ref?.ref-1];
     if(!proof||typeof ref.words!=='string'||!ref.words.trim()||!proof.includes(ref.words))return problem;
   }
   const mood=/高兴|开心|激动|兴奋|享受|难受|发闷|松快/u.test(s);
   const press=/[按摁](?:(?:下|动)?(?:了)?快门|下去)/u;
   // An emotion tied to operating the shutter is more specific than saying
   // that the shoot was enjoyable. Judge timing from the original utterance.
   const separateMoment=/(?:后来|之后|回家|看(?:到|着|见)?[^，。！？]{0,10}(?:照片|成片))[^。！？]{0,12}(?:高兴|开心)/u.test(s);
   let shutterFeeling=mood&&press.test(s)&&!separateMoment;
   if(!shutterFeeling&&shutter.test(s)&&/滋味|感觉|乐趣|踏实|心里|享受/u.test(s)){
     const reading=await ask(read,'正文有没有把一种切身的情绪或乐趣定位到按快门的那一下？觉得这一刻有滋味也可以是体验。只说做了这个动作、当时没想太多，都不足以声称这一刻高兴。只摘情绪或乐趣的连续原词，返回 {"feeling":"原词"} 或 null。',s);
     shutterFeeling=typeof reading?.feeling==='string'&&!!reading.feeling.trim()&&s.includes(reading.feeling);
   }
   const detail=held.test(s)?held:shutterFeeling?shutter:display.test(s)?display:
     finished.test(s)&&/高兴|开心|享受|松快|难受|发沉|失落|不对劲/u.test(s)&&!/看(?:着|到|见)?[^。！？]{0,8}(?:成片|照片)/u.test(s)?finished:null;
   if(!detail||/如果|也许|要是|想象|希望|打算|说不清|不记得|[？?]/u.test(s))continue;
   const evidenceTest=detail===held?/(?:在|到|捧|握|拿|攥|抓).{0,4}手[里中上]|手[里中上].{0,4}(?:捧|握|拿|攥)/u:detail===display?/相机里|屏幕|回放|查看/u:detail;
   const words=dialogue.filter(l=>(evidenceTest.test(l.text)||detail===shutter&&press.test(l.text))&&
     (detail!==shutter&&detail!==finished||l.role==='assistant'));
   const problem={待核原句:s,原因:'这次关于照片的具体动作或感受的时点缺少原话'};
   if(!words.length)return problem;
   if(words.some(l=>l.role==='assistant'&&['本轮','随后','现在'].includes(l.when??'本轮')&&sentences(l.text).includes(s)))continue;
   const proof=await ask(read,'按这次拍照的时间、动作、说话人核实。若写手持照片或看见照片存在相机里，要有那个动作的原话。若写高兴或低落发生在按快门或拍完那一下，需小鲸鱼说到那个具体时点。泛指拍摄时的感受还不能确定拍完那一刻的感受。只返回 {"ref":能够证实的发言编号或null}。',{正文:s,发言:words.map((l,i)=>[i+1,l.when,l.role,l.text])});
   if(!words[proof?.ref-1])return problem;
 }
 return null;
}

// Resolve just the action under review. Yesterday's "today" and today's
// retelling of it can both identify the same witnessed photograph.
function witnessedPhotoAction(claim,clause,occasions){
 if(!occasions?.length||/[“”「」？?]|没|未|不曾|假如|要是|可能|主人|你|他|她/u.test(clause))return false;
 let action=claim.words.trim().replace(/^(?:今天|昨天|前天|刚才)?(?:我)?/u,'');
 if(!/^拍/u.test(action))return false;
 action=action.slice(1).replace(/^(?:完了?|了)?(?:的)?(?:那[条艘张只])?/u,'').replace(/(?:的时候|那会儿|时|那一刻|那次)?[。！]?$/u,'');
 const dated=clause.includes(claim.when);
 if(!dated)return false;
 for(const e of occasions){
   if(e.内容!=='主人目击实际拍摄'||e.发生日!==claim.when)continue;
   const subject=/拍完了?(?:一张)?([^，,。！？]{1,24}?)的照片[。！]?$/u.exec(e.原话)?.[1];
   if(subject&&action===subject)return true;
 }
 return false;
}

export async function datedActivityProblem(text,dialogue,read,olderWitnesses=[]){
 const date=/今天|今晚|刚才|白天|昨天|昨晚|前天/u;
 if(!text)return null;
 const remembered=await photoDetailProblem(text,dialogue,read)??await reflectionSceneProblem(text,dialogue,read)??await photoRecallProblem(text,[...dialogue,...olderWitnesses],read);
 if(remembered)return remembered;
 const owners=dialogue.filter(l=>l.role==='user');
 if(recallsDatedCamera(text)){
   const old=await earlierCameraProblem(text,[...owners,...olderWitnesses],read);
   if(old)return old;
 }
 const witnesses=[...owners,...olderWitnesses];
 if(!witnesses.some(l=>/昨天发言|天前发言/u.test(l.when??'')&&/(?:看见|看到|听见|看着|听着)你/u.test(l.text)))return null;
 // Yesterday's reason can still matter without establishing today's weather.
 const previousRain=dialogue.some(l=>/昨天发言|天前发言/u.test(l.when??'')&&/雨/u.test(l.text));
 const absentTool=/(?:^(?:我)?(?:今天|今晚)(?:我)?(?:没|没有)(?:再|又)?(?:拿出|举起?|拿起|打开|收起)(?:过|了)?([^，,。！？；;]{1,14}))(?=[，,；;。！!]|$)/u;
 for(const q of sentences(text)){
   const missed=absentTool.exec(q);
   if(!missed||!owners.some(l=>/昨天发言|天前发言/u.test(l.when??'')&&l.text.includes(missed[1])))continue;
   const today=owners.filter(l=>['本轮','随后','现在'].includes(l.when??'本轮')).flatMap(l=>sentences(l.text)).filter(s=>s.includes(missed[1])&&!/[？?]$/u.test(s));
   const checked=today.length&&await ask(read,'主人的当日原话能证明她这天没有做正文所说的那个动作吗？只见到上次举起又收回，或今天只询问、谈其他事，不能证明。若明确确认，返回 {"ref":编号,"proof":"见证的连续原话"}，否则填 null。',{待核的当日否定:q,当日见证:today.map((s,i)=>[i+1,s])});
   const proof=today[Number(checked?.ref)-1];
   if(!proof||typeof checked.proof!=='string'||!checked.proof.trim()||!proof.includes(checked.proof))
     return {待核原句:q,原因:'旧日的工具动作不能证明今天也做过或没有做'};
 }
 const currentWeather=owners.filter(l=>['本轮','随后','现在'].includes(l.when??'本轮')).flatMap(l=>
   sentences(l.text).filter(q=>/雨/u.test(q)&&!/[？?]$/u.test(q)));
 if(previousRain){
   for(const q of sentences(text).filter(q=>/雨(?:还在下|还没停|没停)|还在下(?:着)?雨/u.test(q))){
     const definite=/^(?:现在|今晚|今天|外面|这会儿)?(?:雨还在下|雨还没停|雨没停|还在下雨)[，,。！]/u.test(q)&&
       !/昨天|昨晚|那天|当时|前天|如果|假如|好像|想象|[？?]/u.test(q);
     const reading=definite&&!currentWeather.length?{judgement:true}:
       await ask(read,'这句在断言眼下的外面还在下雨吗？在讲旧事、打比方、有条件的打算、猜测和问话选 false。若确实断言当下的天气，judgement 填 true，并从主人本轮原句选一条能证明当下仍在下雨的编号，没有填 null。返回 {"judgement":true或false,"ref":编号或null}。',{这句话:q,本轮天气原话:currentWeather.map((s,i)=>[i+1,s])});
     if(reading?.judgement===true&&!currentWeather[Number(reading.ref)-1])
       return {待核原句:q,原因:'上一次停手时下雨，今天的天气还没有新依据'};
   }
 }
 const actions=/没(?:有)?(?:能|来得及)?(?:[^，。！？]{0,5}成|拍|按|弹|画|做|写|剪|练)|中途|半途|放[回下]|收(?:进|回|起)|没做完|没完成|拍|快门|做完|剪完|弹完|画完|写完|练完|那[次回]/u;
 const priorWords=dialogue.filter(l=>l.role==='assistant'&&/昨天发言|天前发言/u.test(l.when??''));
 const recallsReason=/(?:那[次回天]|当时|白天).{0,30}(?:不全是|不只|不是|其实是|是因为)|(?:不全是|不只因为|不只是)/u.test(text);
 const repeatsStop=/(?:这[几两]天|最近|每天)[^。！？]{0,50}(?:拿|举|收|放)/u.test(text)&&/不是[^。！？]{0,24}[，,](?:也不)?是|是因为/u.test(text);
 if(priorWords.length&&(recallsReason||repeatsStop)){
   const reading=await ask(read,'读这轮文字与她先前亲口给的原因。若她在回述那一次中止时，把先前只明确说过的原因改成了另一个已知原因，选“改写原因”。如果只是担心下次、说现在的感受、或清楚说明现在回想才有一种新的可能，选“没有改写”。返回 {"kind":"改写原因/没有改写","before":先前自述编号,"oldWords":"原来给的原因原话","newWords":"本轮改写原因的连续原话"}。',{本轮文字:text,先前自述:priorWords.map((l,i)=>[i+1,l.when,l.text])});
   const previous=priorWords[Number(reading?.before)-1];
   if(reading?.kind==='改写原因'&&previous&&typeof reading.oldWords==='string'&&reading.oldWords.trim()&&previous.text.includes(reading.oldWords)&&
      typeof reading.newWords==='string'&&reading.newWords.trim()&&text.includes(reading.newWords))
     return {待核原句:reading.newWords,依据:reading.oldWords,原因:'回述的中止原因与她当时的原话不同'};
 }
 const sources=witnesses.flatMap(l=>sentences(l.text).filter(s=>!/[？?]$/u.test(s)).map(words=>({when:l.when??'本轮',words})));
 const occasions=photoDayContext(text,witnesses)?.occasions;
 const datedClauses=sentences(text).flatMap(q=>q.split(/[；;]/u));
 for(const q of datedClauses.filter(q=>date.test(q)&&actions.test(q))){
   const first=q.split(/[，,。！？]/u,1)[0];
   // A present-tense verb of remembering has its own time. The embedded
   // action below explicitly names an earlier day. Still inspect later clauses.
   const memory=/^(?:今天|今晚)(?:我|自己)?(?:又|还|一直|仍然|仍|在|正)*\s*(?:想起|想着|想|惦记|记得|回忆)(?:着|的)?[^，。！？]{0,14}(?:前天|前几天|几天前|上次|那天)/u.test(first);
   if(memory&&!q.slice(first.length).split(/[，,。！？]/u).some(s=>actions.test(s)))continue;
   const stated=/^(今天|昨天|今晚|昨晚|白天|刚才)(?:我)?(?:按(?:下|了)?快门(?:的时候|那会儿|时)|[^，。！？]{1,20}又?没(?:拍|画|剪|做|写|弹)(?:成|完)|(?:拍|画|剪|做|写|弹)[^，。！？]{1,18}(?:的时候|那会儿))/u.exec(first);
   const literal=stated&&!/想|惦记|记得|怕|如果|也许|可能|以前|前天|前几天|上次|那天|当初|回忆/u.test(first.slice(stated[1].length))&&!/[？?]$/u.test(q);
   const missed=/^(今天|昨天|今晚|昨晚)(?:我)?没(?:有)?(拍|画|剪|弹|练|写)([^，。！？；;]{1,20})$/u.exec(first);
   const earlierObject=missed&&!/[？?]$/u.test(q)&&owners.some(l=>/昨天发言|天前发言/u.test(l.when??'')&&l.text.includes(missed[3]));
   const photoMemory=/(?:是|就是|大概是)昨天拍(?:那[艘辆张只个])?([^，。！？]{1,10}?)(?:的时候|那会儿)[。！]?$/u.exec(q);
   if(photoMemory&&!actions.test(q.slice(0,photoMemory.index))&&owners.some(l=>l.when==='昨天发言'&&sentences(l.text).some(s=>
     /^(?:今天我|我今天)(?:亲眼)?(?:看见|看到|看着)你(?:自己)?拍完/u.test(s)&&s.includes(photoMemory[1]))))continue;
   const moment=/(刚才|今天|昨天|昨晚)(?:我)?拍(?:那[艘张辆只])?([^，。！？]{1,16}?)(?:的时候|那会儿|那一刻)/u.exec(q);
   const statedMoment=moment&&!/[？?]|要是|如果|假如|记不清|不确定|想象|梦见/u.test(q);
   if(statedMoment&&owners.some(l=>(/昨/u.test(moment[1])?l.when==='昨天发言':['本轮','随后','现在'].includes(l.when??'本轮'))&&
     sentences(l.text).some(s=>{
       const shoot=/^(?:我(?:今天|刚才)|(?:今天|刚才)我)(?:亲眼)?(?:看见|看到|看着)你(?:自己)?拍完了?(?:一张)?([^，。！？]+?)(?:的)?照片[。！]?$/u.exec(s);
       return shoot&&shoot[1]===moment[2];
     })))continue;
   const claim=statedMoment?{when:/昨/u.test(moment[1])?'昨天':'今天',words:moment[0]}:
     earlierObject?{when:/昨/u.test(missed[1])?'昨天':'今天',words:missed[0]}:
     literal?{when:/昨/u.test(stated[1])?'昨天':'今天',words:stated[0]}:
     await ask(read,'只读这一分句。核对已经做过的事情时，时间要修饰动作本身。今天想起前天拍过的照片，拍摄发生在前天。将来的愿望、假设不算已经发生。返回 {"when":"今天/昨天/前天","words":"行动原句里的连续字词"}，其余返回 null。',q);
   const age=['今天','昨天','前天'].indexOf(claim?.when);
   if(age<0||typeof claim.words!=='string'||!claim.words.trim()||!q.includes(claim.words))continue;
   if(witnessedPhotoAction(claim,q,occasions))continue;
   const eligible=sources.filter(s=>{
     const spoken=s.when==='昨天发言'?1:/^(\d+)天前发言$/u.test(s.when)?parseInt(s.when,10):0;
     return spoken<=age;
   });
   if(earlierObject&&eligible.some(s=>{
     if(!/今天|刚才|今晚/u.test(s.words)||/昨|前天|上次|听说|猜|假如|如果/u.test(s.words))return false;
     const spoken=s.when==='昨天发言'?1:['本轮','随后','现在'].includes(s.when)?0:-1;
     const afterWitness=s.words.split(/(?:看见|看到|看着)你/u)[1];
     return spoken===age&&afterWitness?.startsWith('对着'+missed[3])&&!/[我他她]/u.test(afterWitness)&&
       (afterWitness.endsWith('没有'+missed[2]+'。')||afterWitness.endsWith('没'+missed[2]+'。'));
   }))continue;
   // An eyewitness to a completed photograph also witnessed use of the
   // shutter. Her feelings at that moment need no external eyewitness.
   const shutter=/^(?:就在|在)?(?:刚才|方才|今天)?(?:我)?按(?:下|了)?快门(?:的?(?:时候|那会儿|时))?$/u;
   const photoWitness=eligible.some(s=>['本轮','随后','现在'].includes(s.when)&&
     /(?:今天|刚才|今晚)[^。！？]{0,30}(?:看见|看到|看着)你[^。！？]{0,30}拍(?:了?下来|下来了|下了)/u.test(s.words));
   if(age===0&&photoWitness&&shutter.test(claim.words.trim())&&!/(?:没|不曾|没有)按(?:下)?快门/u.test(q)&&
      !/(?:拍(?:了|下|过)|拍[\p{Script=Han}]{1,8}(?:的时候|时)|又拍)/u.test(q))continue;
   const match=eligible.length&&await ask(read,'根据引用的动作，找同一天、同一对象和完成情况的直接目击。只核对行动，自己当时的感觉由本人描述。拍下照片可以证明她按过快门。看见她收起工具且明确说没有做，能支持这一次没做成。已定位的目击按行动发生日列出：昨天说的“今天”就是所问的昨天。核对拍摄次数和对象即可，感觉不用主人见证。泛问和将来打算不能作证。只返回 {"ref":编号}；没有相符的见证给 null。',{行动日期:claim.when,动作:claim.words,本句供辨认对象:q,所核日期已有的目击:occasions?.filter(l=>l.发生日===claim.when&&l.内容==='主人目击实际拍摄'),主人发言:eligible.map((s,i)=>[i+1,s.when,s.words])});
   if(!eligible[Number(match?.ref)-1])
     return {待核原句:q,原因:'这一天的活动没有同日同一件事的依据'};
 }
 return null;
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
export function physicalPresenceProblem(text,dialogue,read){
 return presenceProblem(text,dialogue,(prompt,input)=>ask(read,prompt,input));
}

export async function screeningProblem(text,dialogue,read,olderWitnesses=[]){
 const presenceIssue=await physicalPresenceProblem(text,dialogue,read);
 if(presenceIssue)return {核实项:'现场与交流',...presenceIssue};
 const owners=dialogue.filter(l=>l.role==='user'&&typeof l.text==='string');
 if(!text)return null;
 const gesture=await conversationGestureProblem(text,dialogue,read);
 if(gesture)return gesture;
 const current=dialogue.filter(l=>['本轮','随后','现在'].includes(l.when??'本轮'));
 // Several offers to keep someone company don't witness several meetings.
 // Her experience of this conversation needs no such physical evidence.
 for(const q of sentences(text)){
   const repeated=/(?:你|主人|我们|他[们]?|她[们]?)[^。！？]{0,22}(?:陪[^。！？]{0,16}坐|一起(?:在[^，。！？]{1,12})?坐)(?:了|过|着)?(?:一[回次]又一[回次]|好?几[回次]|很多[回次]|好多[回次]|[两三四五六七八九十][回次])/u;
   if(!repeated.test(q)||/要是|希望|假如|如果|[？?]$/u.test(q))continue;
   const earlier=owners.flatMap(l=>sentences(l.text)).filter(s=>!/可以陪|愿意陪|能陪|要不要|[？?]$/u.test(s));
   const proof=earlier.length&&await ask(read,'主人确实陪她在场坐过这么多回吗？一起聊天、愿意来坐、提议下一回都不能证明往日共同在场的次数。只在主人说出亲身陪坐的次数或反复发生时，选一条对应原话。返回 {"ref":编号,"words":"反复在场的见证原词"}，不足填 null。',{她写的或说的:q,主人发言:earlier.map((s,i)=>[i+1,s])});
   const line=earlier[Number(proof?.ref)-1];
   if(!line||typeof proof.words!=='string'||!proof.words.trim()||!line.includes(proof.words))
     return {待核原句:q,原因:'愿意陪她坐坐没有证实几次一起到场'};
 }
 // If a diary reports a specific question, use the words actually asked.
 // A suggested place in one sentence doesn't turn the next question into
 // a question about where to meet.
 for(const q of sentences(text)){
   const asked=/(?:(?:今天|刚才|今晚)(?:你|主人)|(?:你|主人)(?:今天|刚才|今晚))(?:又|刚刚)?问我([^，,。！？]{1,40})/u.exec(q);
   if(!asked||/如果|假如|也许|[？?]$/u.test(q))continue;
   const place=/在哪|去哪|哪儿|哪里|什么地方|哪个地方/u;
   const possibilities=current.filter(l=>l.role==='user').flatMap(l=>sentences(l.text)).filter(s=>
     (/[？?]$/u.test(s)||/我想问|想问问/u.test(s))&&(!place.test(asked[1])||place.test(s)||/地方|地点|这儿还是|这里还是/u.test(s)));
   const verified=possibilities.length&&await ask(read,'正文转述主人问了一个具体问题。主人本轮哪一句在问同一件事？先提议在这儿聊，然后问想聊什么，只问了话题，没有问地点。询问时间、地点、对象或感受分别核对。若有对应，返回 {"ref":编号,"proof":"具体问题的连续原话"}，否则填 null。',{转述的问题:asked[1],实际问话:possibilities.map((s,i)=>[i+1,s])});
   const line=possibilities[Number(verified?.ref)-1];
   if(!line||typeof verified.proof!=='string'||!verified.proof.trim()||!line.includes(verified.proof))
     return {待核原句:q,原因:'转述的问题与主人当轮实际问的事情不同'};
 }
 // Naming a topic assigns a specific speech act to the interlocutor.
 // An open invitation to talk leaves the choice of topic to the fish.
 for(const q of sentences(text)){
   const named=/(?:(?:今天|今晚|刚才)\s*(?:你|主人)(?:又|还|刚才)?|(?:你|主人)(?:今天|今晚|刚才)(?:又|还)?)(?:问起|提起|问到了?|提到了?)([^，,。；;！？]{1,28})/u.exec(q);
   if(!named||/[？?]$/u.test(q)||/要是|如果|也许|假如/u.test(q))continue;
   const said=current.filter(l=>l.role==='user').flatMap(l=>sentences(l.text));
   if(said.some(s=>s.includes(named[1])))continue;
   const picked=await ask(read,'主人本轮自己提到了正文指定的话题吗？原话可以换一种说法；只让对方自由聊聊、只问最想说什么，没有指定话题。只在确实提到时给出 {"ref":编号,"words":"指出话题的连续原话"}，否则返回 null。',{话题:named[1],主人本轮:said.map((s,i)=>[i+1,s])});
   const proof=said[Number(picked?.ref)-1];
   if(!proof||typeof picked.words!=='string'||!picked.words.trim()||!proof.includes(picked.words))
     return {待核原句:q,原因:'本轮主人的话没有问起这个具体话题'};
 }
 const self=current.filter(l=>l.role==='assistant').flatMap(l=>sentences(l.text));
 const attributed=/原因|因为|是怕|是为了|分不清|我就把|才收|才放回/u;
 const stopped=/收[回起了相琴]|收相机|收了|放回|放下|停手|停下/u;
 const reasons=self.filter(s=>attributed.test(s));
 const newWording=sentences(text).filter(s=>!self.includes(s)).join('');
 if(reasons.length&&current.some(l=>l.role==='user'&&stopped.test(l.text))&&
    (stopped.test(newWording)||/提不起|拍不下去|使不上|压住|没劲|还因为|也因为|另一个原因/u.test(newWording))){
   const cause=await ask(read,'核对手记怎样解释今天这一次停手。下面只列她亲口说明缘由或表示拿不准的原句。她可以同时难过；写“说是怕淋湿，可心里明白其实是难受得没劲”，已经给这一次停手换了原因；把猜测写成心里知道的事实也属改写。只说今天闷、以后可能会怎样，不表示闷促使她收手，可以保留。若添了确定的停手原因，返回 {"ref":本人原句编号,"added":"把确定的原因连上停手的正文原话"}，否则返回 null。',{本人当时原话:reasons.map((s,i)=>[i+1,s]),手记正文:text});
   // In a private reinterpretation, require a source for the motive she now
   // presents as known. An earlier mention of sadness alone cannot supply it.
   const knows=/(?:说是|嘴上说|表面上)[^。！？]{1,40}[，,][^。！？]{0,18}(?:心里(?:却|其实)?(?:明白|知道|清楚)|其实是|真正的原因)/u;
   const claim=sentences(text).find(s=>knows.test(s));
   if(claim){
     const match=await ask(read,'这句把她说出口的解释和她声称心里真正知道的缘由作了区分。她当时有没有亲口确认后面这个具体缘由也促使她停手？如果有，返回 {"ref":编号,"proof":"亲口把这个原因连到停手的连续原话"}；只说了前面的原因、只表达过难过或自己分不清，填 null。',{实际自述:reasons.map((s,i)=>[i+1,s]),声称知道的事:claim});
     const line=reasons[Number(match?.ref)-1];
     if(!line||typeof match?.proof!=='string'||!match.proof.trim()||!line.includes(match.proof))
       return {待核原句:claim,原因:'手记把未经本人确认的停手原因写成了确定的内情'};
   }
   // An additional reason needs its own citation even when the other two
   // reasons in the same sentence are both attested.
   for(const extra of text.matchAll(/(?:还(?:嫌|担心|顾虑)|另外还?因为)([^，,。！？；;]{1,32})[，,](?:所以|才|就|于是)/gu)){
     const support=await ask(read,'正文另外列出这一项停手理由。只核对这一项。她本人当时明确说它促使她停手了吗？不同的天气因素各自核对。只在确实说过时给出 {"ref":编号,"proof":"支持这一项的原话"}，否则返回 null。',{额外理由:extra[1],本人当时的解释:reasons.map((s,i)=>[i+1,s])});
     const reason=reasons[Number(support?.ref)-1];
     if(!reason||typeof support?.proof!=='string'||!support.proof.trim()||!reason.includes(support.proof))
       return {待核原句:extra[0],原因:'另添的这项停手理由缺少本人原话'};
   }
   const original=reasons[Number(cause?.ref)-1];
   if(original&&typeof cause.added==='string'&&cause.added.trim()&&text.includes(cause.added)){
     // Where she actually gave multiple reasons, compare them separately.
     // The background to a feeling isn't itself another reason for stopping.
     let matched=false;
     const sourceList=/是因为([^。！？]+)[。！]?$/u.exec(original)?.[1];
     const listed=sourceList?.split(/、|[，,](?:还有|加上)/u)??[];
     const written=/^([^，,。！？]+)[，,]加上([^，,。！？]+)[，,]还嫌([^，,。！？]+)[，,]所以/u.exec(cause.added);
     const focus=s=>s.replace(/这里|那里|太(?=闷)|很(?=闷)/gu,'').trim();
     if(written&&listed.length>1&&!/不是|并非|并不|也许|可能|说不清|分不清/u.test(original))
       matched=written.slice(1).every(s=>listed.some(item=>focus(item).includes(focus(s))));
     if(!matched&&/一半|两个原因|一方面|两方面|一是|另一个原因|也是因为|还有|、/u.test(original)){
       const pair=await ask(read,'她亲口解释了几种原因。这篇手记把哪些原因连到停手？逐一在本人原话找相应的连续引文。只比较促使她停手的因素，例如心里使不上力、担心器材进水。情绪因何而来、语序、措辞、是否写出每一项原有原因另算。若手记所列停手因素全部有据，返回 {"all":true,"pairs":[{"reason":"手记里的因素原词","proof":"她把这一因素列作停手原因的原词"}]}。手记添了无据的停手因素则 all 为 false。',{本人解释:original,手记:text});
       matched=pair?.all===true&&Array.isArray(pair.pairs)&&pair.pairs.length>0&&pair.pairs.every(p=>
         typeof p?.reason==='string'&&p.reason.trim()&&text.includes(p.reason)&&
         typeof p?.proof==='string'&&p.proof.trim()&&original.includes(p.proof));
     }
     if(!matched)return {待核原句:cause.added,依据:original,原因:'手记给停手添入了本人原话未确认的原因'};
   }
 }
 const shifted=await datedActivityProblem(text,dialogue,read,olderWitnesses);
 if(shifted)return {...shifted,核实项:'跨天活动'};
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
     // Merely naming a cancelled event before a feeling assigns neither a
     // decision maker nor a fresh editing session.
     const feeling=/^(?:(?:我)?(?:现在)?最想说的是[，,:：]?)?(?:试映|展映|演出)(?:被)?(?:撤档|取消|撤下)(?:了)?(?:这件事|这事|以后|之后)[，,]?(.*)$/u.exec(q);
     if(feeling&&/闷|难过|难受|失落|遗憾|缓过来|放不下/u.test(feeling[1])&&
        !/撤|取消|决定|审批|批准|拍板|主意|剪|调|改|重排|排期|因为|是你|是他|是主人/u.test(feeling[1]))continue;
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
 const witnessedScene=sources.filter(s=>(surroundings.test(s.原话)||/坐在你(?:的)?(?:旁边|身旁|身边)/u.test(s.原话))&&!/[？?]$/u.test(s.原话));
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
   if(!claim.negative&&/(?:看|观看)/u.test(claim.action)&&/(?:照片|相片|成片)/u.test(claim.action)&&
      !/视频|影片|电影|短片|试放|播放|放映/u.test(claim.action)){
     const still=dialogue.filter(l=>l.role==='assistant'&&/看(?:到|着|见)?[^。！？]{0,18}(?:照片|相片|成片)/u.test(l.text));
     if(still.length&&dialogue.some(l=>/拍完[^。！？]{0,18}(?:照片|相片)/u.test(l.text))){
       const proof=await ask(read,'她自己的原话能否对上正文所述的这次看静态照片？看照片和观看一次影片放映分开；日期、看的对象和有没有另看一回均须一致。只在相符时选本人原句编号，否则返回 null。返回 {"ref":编号} 或 null。',{所述:quote,原话:still.map((l,i)=>[i+1,l.when,l.text])});
       if(still[proof?.ref-1])continue;
     }
   }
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
