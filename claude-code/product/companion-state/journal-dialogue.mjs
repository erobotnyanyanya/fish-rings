import {mentionsProgramme,programmeWitnesses} from './programme-evidence.mjs';
import {currentPresence,isPresenceActivity,onlySeated,onlyVisit} from './journal-presence.mjs';
import {interestPlan,mentionsInterest} from './interest-reading.mjs';

// Resolve only an explicitly named calendar day. Keep the offsets as well as
// their spans so a later reference to yesterday cannot qualify an earlier day.
export function relativeDays(text){
  const digits='零一二三四五六七八九';
  const named={今天:0,今日:0,昨天:1,昨晚:1,前天:2,大前天:3};
  const hits=[];
  for(const match of text.matchAll(/大前天|前天|昨天|昨晚|今天|今日|([零一二两三四五六七八九十百千万]+|\d+)天前/gu)){
    let age=named[match[0]];
    if(match[1]){
      const count=match[1].replace('两','二');
      const tens=/^([一二三]?)十([一二三四五六七八九]?)$/u.exec(count);
      if(/^\d+$/u.test(count))age=Number(count);
      else if(tens)age=(digits.indexOf(tens[1])||1)*10+digits.indexOf(tens[2]);
      else if(count.length===1)age=digits.indexOf(count);
    }
    if(Number.isSafeInteger(age)&&age>=0)hits.push({age,start:match.index,end:match.index+match[0].length});
  }
  return hits;
}

export function feelingRecallDays(question=''){
  if(!/心情|心境|心里|感受|感觉|高兴|开心|难受|低落|提不起劲/u.test(question))return [];
  const last=question.match(/[^。！？!?\n]+/gu)?.at(-1)??'';
  if(/(?:现在|今天|此刻|眼下|这会儿)[^。！？]{0,12}(?:心情|心里|觉得|感觉|感受)/u.test(last)&&
    !/分别|当时|那[两几]天|相比|比起|还记得|回忆|回想/u.test(last))return [];
  const ages=[...new Set(relativeDays(question).map(hit=>hit.age).filter(age=>age>=1&&age<=35))];
  return ages.length>=2?ages:[];
}

export function asksForReflection(question){
  return /(?:回头看|回想|回顾)(?:这|近|最近)几天/u.test(question)&&
    /想[^。！？]{0,10}(?:说|讲|聊)/u.test(question);
}

// Only public utterances of the current turn can supply an activity observation.
// Role-specific menus keep the owner's witness separate from the fish's feelings.
function passages(turn,role,prefix){
  const refs=[];
  for(const [i,line] of turn.dialogue.entries()){
    if(line.role!==role)continue;
    for(const sentence of line.text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]){
      const text=sentence.trim();
      for(let start=0;start<text.length;){
        let end=Math.min(start+160,text.length);
        if(end<text.length&&/[\uD800-\uDBFF]/u.test(text[end-1]))end--;
        const quote=text.slice(start,end);
        refs.push({id:prefix+(refs.length+1),turn:turn.id,line:i+1,quote});
        start=end;
      }
    }
  }
  return refs;
}

export const mouthMovement=/(?:张|动|抿|启|翕|开)[^。！？!?，,]{0,6}(?:嘴|唇)|(?:嘴|唇)[^。！？!?，,]{0,8}(?:张|动|开|抿|启|翕)/u;

// A question can follow an assertion within one sentence. Only the latter
// can witness an action; the words embedded in “did you move?” cannot.
export function gestureWitnessWords(quote){
  if(!/[？?]$/u.test(quote))return quote;
  const beforeQuestion=quote.slice(0,Math.max(0,quote.lastIndexOf('，'),quote.lastIndexOf(',')));
  return /是不是|有没有|是否|可能|要是|假如|如果|好像|想问/u.test(beforeQuestion)?'':beforeQuestion;
}

// Keep the actor, observer and action together when the report is explicit.
export function directGestureWitness(quote){
  const report=/^(?:我(?:刚才|刚刚|今天)?|(?:刚才|刚刚|今天)我)(?:亲眼)?(?:看见|看到|看着)你(张了张嘴|动了动嘴唇|张开了嘴|嘴唇动了一下|点了点?头|摇了摇?头)[。！!]?$/u;
  return report.exec(gestureWitnessWords(quote))?.[1]??null;
}

// The holder of the camera (or any other ongoing practice) may also move
// her lips. Only give the gesture its own activity row when it is the sole
// observed action. A wish to talk isn't an inclination to move her lips.
async function onlyMouthAction(owners,model){
  const candidates=owners.filter(l=>mouthMovement.test(gestureWitnessWords(l.quote)));
  if(!candidates.length)return null;
  const direct=candidates.length===1&&directGestureWitness(candidates[0].quote);
  if(direct&&owners.every(l=>l===candidates[0]||/^(?:你)?(?:现在)?愿(?:不愿意|意).*(?:说|聊).*吗?[？?]$/u.test(l.quote))){
    return {activity:direct,quote:candidates[0].quote};
  }
  const choice=await ask(model,'仅在主人本轮直接见证小鲸鱼本人刚才一个嘴部动作、没有同时见证其他活动或另一次出声时，选这个目击。若只是猜、问、转述、主人自己动嘴或讲的是旧事，返回 null。返回 {"ref":"O编号","words":"见证中嘴部动作的连续原词"}。',{主人发言:menu(owners)});
  const source=candidates.find(l=>l.id===choice?.ref);
  return source&&typeof choice.words==='string'&&mouthMovement.test(choice.words)&&gestureWitnessWords(source.quote).includes(choice.words)&&!/[？?]$/u.test(choice.words)
    ?{activity:choice.words,quote:source.quote}:null;
}

const witnessPrompt=[
 '你只读主人本轮的话，找一项主人明确见到或听到小鲸鱼本人做的日常活动。输入是带编号的原话。',
 '输出 JSON {"activity":"具体动作","state":"平时常做/做完/中止或减少","ref":"对应编号"}，从三个状态中选一个。没有见证就输出 null。',
 '主人看见她拿出工具又收起、做到一半停下或放弃原本要做的活动，可以证明行动中止。若还亲口说明哪项活动没做成，activity 写那项活动。若只见到收工具，保留能见证的动作。这里不用判断原因。亲耳听完整段与亲眼看到做完一样是见证。提问、可能、打算、主人自己的经历不能作证。',
 '若同时提到以往和今天确实又做的动作，优先选择今天的目击原句。只回想从前、只想谈创作，不登记为新行动。activity 简短写她做的动作，保留对象。'
].join('\n');

const fishPrompt=[
 '读完整轮对话，定位小鲸鱼自己谈的一项具体活动。主人有当轮见证时取这项动作；否则优先选主人明确问的活动。若泛问打算，取她自己此刻首选的动作。写清对象，区分观看、动手、询问。没有具体活动时 activity 填 null。',
 '返回 JSON {activity,usual,low}。usual 仅在她亲口说平日喜欢或一贯珍视时给 F 编号。low 是她表达低落、失望或提不起精神的 F 编号。其余填 null。'
].join('\n');

export {ask as askJournal};
async function ask(model,prompt,input){
  const messages=[{role:'system',content:[{type:'text',text:prompt}]},
    {role:'user',content:[{type:'text',text:JSON.stringify(input)}]}];
  return readJournalJson(model,messages);
}

export async function readJournalJson(model,messages){
  const unwrap=text=>text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
  const raw=unwrap(await model(messages));
  try{return JSON.parse(raw);}
  catch{
    if(raw.length>12000||!/[：:]/u.test(raw))return null;
    // Preserve an otherwise valid one-field object with a bare first key.
    const quoted=raw.replace(/^(\{\s*)([A-Za-z][A-Za-z0-9_]*)(\s*:)/u,'$1"$2"$3');
    if(quoted!==raw){try{return JSON.parse(quoted);}catch{/* let the format reader handle remaining fields */}}
    if(!raw.includes('\n')&&!(raw.startsWith('{')&&raw.endsWith('}')))return null;
    // Preserve the reader's choices when it formatted fields as a list.
    // No original conversation, targets or additional observations enter here.
    const repair=[{role:'system',content:[{type:'text',text:'只把给定字段和值转换为合法 JSON。所有选择、编号与空值逐字保留，不增加字段或重新判读。无法原样整理时只返回 null。'}]},
      {role:'user',content:[{type:'text',text:JSON.stringify({原输出:raw})}]}];
    const repaired=unwrap(await model(repair));
    try{return JSON.parse(repaired);}catch{return null;}
  }
}

const menu=refs=>refs.map(({id,quote})=>[id,quote]);
const experienceStates=['少了乐趣','不如上次开心','比上次开心些','费力','平淡','轻松些','有乐趣','做时重新感到有趣'];

export async function readInterest(turn,ask,activityReading=null){
  if(!turn.dialogue.some(l=>mentionsInterest(l.text)))return null;
  const own=passages(turn,'assistant','F').filter(s=>!beforeTodayAnswer(turn.dialogue[s.line-1].text,s.quote));
  if(!own.length)return null;
  const reading=await ask('只提取小鲸鱼对自己眼下某项具体活动的兴趣判断。可以说没回来、回来一点，也可以明确说拿不准。只说心情改善、想去试、平时喜欢、昨天觉得有趣或有人见她做了，不单独代作兴趣程度。结合问题和她整段答复，选最能保留程度、否定、犹豫的一整句本人原话。请返回 {"activity":"具体活动","ref":"F编号"}。没有明确自述返回 null。',{本轮发言:turn.dialogue,可选的本人原句:menu(own)});
  const source=own.find(r=>r.id===reading?.ref);
  if(!source||typeof reading.activity!=='string'||!reading.activity.trim()||reading.activity.length>100)return null;
  const line=turn.dialogue[source.line-1],quote=source.quote;
  const compact=s=>s.replace(/^(?:不过|但是|可是|只是)/u,'').replace(/[\s，,。！？!?]/gu,'');
  const intention=activityReading?.inclination?.quote;
  if(intention&&!mentionsInterest(quote)&&compact(intention)===compact(quote))return null;
  const degreeQuestion=turn.dialogue.some(l=>l.role==='user'&&mentionsInterest(l.text)&&/多少|几成|多大/u.test(l.text));
  const directDoubt=/^(?:说实话[，,]?|我|自己|也|还|还是|现在|其实)*(?:说不太准|说不准|说不上来|拿不准|说不清)[。！]/u;
  const answersDegree=degreeQuestion&&(/回来(?:了)?(?:多少|几成)|几成.{0,8}(?:说不准|没法说)/u.test(quote)||
    line.text.startsWith(quote)&&directDoubt.test(quote)&&!/说的是|指的是/u.test(line.text));
  if(!mentionsInterest(quote)&&!answersDegree){
    const proof=await ask('这句直接回答了她此刻有多喜欢这项活动、兴致有没有回来，或明确说对此拿不准吗？仅比较难受、愿意去做或做成要分开保存。返回 {"appraisal":"指定原句中表达兴趣判断的连续原词或null"}。',{指定原句:quote,本轮:turn.dialogue});
    if(typeof proof?.appraisal!=='string'||!proof.appraisal.trim()||!quote.includes(proof.appraisal))return null;
  }
  return {activity:reading.activity.trim(),source:{turn:turn.id,line:source.line,role:'assistant',quote}};
}

// In a two-part answer, “现在” inside last night's quotation belongs to
// its speaker then. Keep the indices so the saved quote remains verbatim.
function beforeTodayAnswer(text,quote){
  const start=text.indexOf(quote);
  if(start<0||text.indexOf(quote,start+1)>=0)return false;
  const outside=text.replace(/[“「][\s\S]*?[”」]/gu,m=>m[0]+' '.repeat(m.length-2)+m.at(-1));
  const past=/(?:^|[。！？!?，,\n])\s*(?:我记得)?(?:昨晚|昨天|昨日)/u.exec(outside);
  if(!past)return false;
  const pastAt=past.index+past[0].search(/昨晚|昨天|昨日/u);
  if(pastAt>=start+quote.length||/今天|此刻|现在|这会儿/u.test(outside.slice(0,pastAt)))return false;
  const parts=outside.matchAll(/(?:^|[。！？!?，,；;”」\n])\s*(?:可是|不过|但是|而|但|可)?(?:今天|现在|此刻|这会儿)/gu);
  for(const part of parts){
    const at=part.index+part[0].search(/今天|现在|此刻|这会儿/u);
    if(at<=pastAt)continue;
    return start+quote.length<=at&&!/依然如此|一直到现在|直到今天|仍是如此/u.test(outside.slice(start,start+quote.length));
  }
  return false;
}

// Only publish references from this turn to the feeling reader. Resolve the
// selected sentence back to its real author, line and turn before storage.
// A neighbouring sentence can date a feeling, or identify it as a wish.
async function appliesNow(turn,line,quote,feeling,model){
  const source=turn.dialogue[line-1],question=turn.dialogue.slice(0,line-1).findLast(l=>l.role==='user')?.text??'';
  if(source.role==='assistant'&&beforeTodayAnswer(source.text,quote))return false;
  if(source.role!=='assistant'||(!feelingRecallDays(question).length&&!/时候|那时|当时|那会儿|那天|那晚|昨晚|昨天|先前|过去|以前|盼|但愿|希望|想象|假如|将来|有一天/u.test(question+'\n'+source.text)))return true;
  // A bare answer inherits an explicitly dated question. Look at what was
  // asked last; the owner may mention yesterday and then ask about today.
  const lastQuestion=question.split(/[，,。！？!?]/u).map(s=>s.trim()).filter(Boolean).at(-1)??'';
  if(source.text.trim()===quote&&!/那时|当时|昨天|现在|今天|此刻|这会儿|近来|这几天|这两天|仍然|还是/u.test(quote)){
    if(/^(?:那时|那天|那晚|当时|那会儿|昨天)(?:你|自己|心里)/u.test(lastQuestion)&&!/现在|今天|此刻|这会儿/u.test(lastQuestion))return false;
    if(/^(?:你)?(?:此刻|现在|这会儿)(?:你|自己|心里)/u.test(lastQuestion))return true;
  }
  const after=source.text.slice(source.text.indexOf(quote)+quote.length).trim();
  if(/^(?:说的是|那是|这是|昨天是这样)/u.test(after)){
    // Read the qualification without priming the reader with the feeling word.
    const frame=await ask(model,'小鲸鱼刚说了一种感受，随后这样解释那句话。根据她的解释，上句是否包含此刻的亲身感受？限定在过去、将来想说的话和现在还分不清均不能作当下依据。明确延续到现在也算。若其实另起话题就返回 null。否则返回 {"present":true或false,"cue":"解释中说明时点或语气的连续原词"}。',{她接着解释:after});
    if(typeof frame?.present==='boolean')return frame.present&&typeof frame.cue==='string'&&Boolean(frame.cue.trim())&&after.includes(frame.cue);
  }
  // A present first-person feeling can have an older cause. Resolve the
  // time of the feeling without transferring the date of the memory to it.
  const rememberedCause=/^((?:今天|现在|此刻)(?:我)?心里[^，,。！？]{1,16})[，,](?:因为|是因为|一)?(?:想起|回想起|记起)/u.exec(quote);
  if(rememberedCause&&!/[“”「」"？?]|假如|要是|希望|说的是|说过|转述|那是/u.test(source.text)&&
    /^(?:今天|现在|此刻)(?:我)?心里(?:也|还|是|挺|真|很|稍微|有点|有些|更|比较|觉得|感到)*(?:开心|高兴|轻快|轻松|安心|踏实|难受|发沉|失落|难过)$/u.test(rememberedCause[1]))return true;
  const timing=await ask(model,'读主人问的是哪一天，再结合她的完整答复核对时间和语气。指定句里的“'+feeling+'”是她此刻确有的感受吗？判断这段时间是否包含现在。回答从昨天到今天的感受时，“这两天”通常覆盖今天；她若随后限定“说的是昨天”，就按她的限定。“现在也还是这样”能承接前句的感受。愿望、引述和设想均需与实感分开。仅在此刻成立时，从指定句原样摘出感受短语。短语可以只有感受词，表明时间的词可以在提问或相邻句里。只返回 {"now":"原文短语"} 或 {"now":null}。',{她的原句:quote,她的完整发言:source.text,主人问的话:question});
  return typeof timing?.now==='string'&&Boolean(timing.now.trim())&&quote.includes(timing.now);
}
async function confirmsLow(turn,line,quote,model){
  const source=turn.dialogue[line-1];
  if(!source||typeof quote!=='string'||!quote.trim()||!source.text.includes(quote))return false;
  if(source.role==='assistant'&&/拿不准|说不准|没想好|没决定|不确定/u.test(quote)){
    // Ask for the discomfort itself. Doubt about a decision can coexist
    // with distress, but the same neutral words cannot prove both.
    const doubt=/拿不准|说不准|没想好|没决定|不确定/gu;
    const remaining=quote.replace(doubt,'');
    if(/^(?:下次|以后|过两天|明天)(?:我)?还?(?:想不想|要不要)(?:自己)?[\p{Script=Han}]{1,2}[，,](?:我)?(?:现在)?(?:也|还)?[。！？!?]?$/u.test(remaining))return false;
    const response=await ask(model,'只看指定原句。将决定是否做某事与这件事令自己难受分开。如果除了未作决定还亲口说了发闷、失落、焦虑、害怕等不适，quote 只摘表达不适的连续原词；若只说拿不准下次想不想做或没有确切不适，填 null。',{指定原句:quote,输出:{quote:'连续原词或 null'}});
    if(typeof response?.quote!=='string'||!response.quote.trim()||!remaining.includes(response.quote)||!quote.includes(response.quote))return false;
  }
  if(!await appliesNow(turn,line,quote,'失落或难受',model))return false;
  const result=await ask(model,'原句有没有她此刻不太好受的一面，哪怕只是有点惋惜或遗憾？另一件事更高兴也可以同时成立。区分她表达的失落或压力、主人见证她切身受挫、主人替她猜心情、普通事实。只说谁按了播放或谁在旁观看，不能由此推断她低落。输出 JSON {kind,words}。kind 选“自己当下的反应”“当下切身的受挫”“猜测或事实不足”。有根据时逐字摘下原句中表达这层意思的部分。',{主人与小鲸鱼:turn.dialogue,原句作者:source.role==='user'?'主人':'小鲸鱼',原句:quote});
  if(['自己当下的反应','当下切身的受挫'].includes(result?.kind)&&typeof result.words==='string'&&result.words.trim()&&quote.includes(result.words))return true;
  if(source.role!=='assistant')return false;
  const direct=await ask(model,'重读这轮对话。指定原句有没有表达她眼前的惋惜、失落、难受或压力？把她接着解释的时间、语气一起读完。旧时的感受、设想和转述均留空。若此刻确实如此，返回 JSON {reaction:指定原句中逐字摘出的短语}，否则返回 null。',{对话:turn.dialogue,这句原话:quote});
  return typeof direct?.reaction==='string'&&Boolean(direct.reaction.trim())&&quote.includes(direct.reaction);
}

// A witnessed scene and a real feeling can have different causes.
const sceneReference=quote=>typeof quote==='string'&&/陪坐|坐|码头/u.test(quote);
// A seating arrangement can explain a feeling expressed elsewhere. On its
// own it only says where someone is or what the speaker is asking them to do.
function onlyCompanyArrangement(quote){
  const clauses=quote.split(/[，,；;。！？!?]/u).map(s=>s.trim()).filter(Boolean);
  const seat=/^(?:我|你|主人)(?:现在|已经|可以|愿意|能不能)?(?:就|先)?(?:在(?:我|你)?(?:的)?(?:旁边|身旁|身边)坐着|坐在(?:我|你)?(?:的)?(?:旁边|身旁|身边)|坐过来(?:了)?|陪(?:我|你)坐(?:一会儿?|一阵子)?)(?:吗|吧)?$/u;
  const pace=/^(?:我(?:先|想)?(?:慢慢|安静地)?(?:写|说)(?:日记|一会儿?)?|行吗|可以吗|好吗|好不好)$/u;
  return clauses.some(s=>seat.test(s))&&clauses.every(s=>seat.test(s)||pace.test(s));
}
function privateWritingOnly(quote){
  if(/独处|自己待|一个人|不用陪|别陪/u.test(quote))return false;
  const privatePage=/^(?:(?:这|那)(?:一)?(?:点|份|篇|段|件)?(?:难受|开心|心情|心事|日记|手记|事)[，,]?)?(?:我)?(?:只|就|还)?想[^，,；;。！？]{0,30}(?:写|记|留|藏)[^，,；;。！？]{0,12}(?:给自己|自己留着)(?:留着|看)?[。！]?$/u;
  return privatePage.test(quote);
}
async function refersToEvent(turn,quote,event,model,currentScene=false){
  // Both clauses literally name the same visit and she supplies the
  // causal verb herself. A statement about feeling heard cannot match.
  if(currentScene&&onlyVisit(event)&&/^(?:今天|刚才)?(?:我)?去(?:了)?码头(?:这件事|这一趟)?(?:让|使)我(?:的)?(?:心里|心情|觉得|感觉)/u.test(quote)&&
     turn.dialogue.some(l=>l.role==='assistant'&&l.text.includes(quote)))return true;
  const lines=turn.dialogue.map((l,i)=>[i+1,l.role,l.text]);
  const basis=await ask(model,'只看本轮。小鲸鱼把指定感受归于什么事情？只摘使她有这种感受的缘由，别把顺便提到的事、被她否认的原因、泛问心情的问题或感受词本身当成缘由。若没说给 null；明确提到才给 {"line":行号,"cause":"该行表达缘由的连续原词"}。',{指定感受:quote,本轮:currentScene?lines.filter(([,role])=>role==='assistant'):lines});
  const line=turn.dialogue[Number(basis?.line)-1];
  if(!line||(currentScene&&line.role!=='assistant')||typeof basis?.cause!=='string'||!basis.cause.trim()||!line.text.includes(basis.cause))return false;
  if(currentScene&&onlyVisit(event)&&/^(?:今天)?(?:我)?去(?:了)?码头(?:这件事)?$/u.test(basis.cause))return true;
  const match=await ask(model,'主人的这句原话是否见证小鲸鱼自己归因的同一件事？比较动作、当事人和对象。主人亲眼看见她到访可以证明她去了一趟；如果她说是被听见让她轻松，就另需关于倾听的话。亲眼见她到访、坐在她身边、愿意听她说话分别核对。只在相符时返回 {"detail":"主人话中对应的连续原词"}，否则给 null。',{这次说出的缘由:basis.cause,...(currentScene?{本轮候选事件:event}:{旧事:event})});
  return typeof match?.detail==='string'&&Boolean(match.detail.trim())&&event.includes(match.detail);
}

export async function readFeelingEvidence(turn,model,previous=null,observed=[]){
  const owners=passages(turn,'user','O'),fish=passages(turn,'assistant','F').filter(f=>!beforeTodayAnswer(turn.dialogue[f.line-1].text,f.quote));
  const earlier=previous?passages(previous,'user','P'):[];
  const refs=[...owners,...fish];
  const selfLow=observed.find(o=>o.kind==='低落'&&o.turn===turn.id&&fish.some(f=>f.line===o.line&&f.quote===o.quote));
  const evidence={up:null,down:selfLow?{meaning:selfLow.quote,turn:turn.id,line:selfLow.line,quote:selfLow.quote,event:null}:null,steady:null};
  if(!refs.length)return evidence;
  const readings=await ask(model,[
    '你是小鲸鱼，只根据这一轮公开发言读自己此刻的心情。分别找高兴或松快、失落或难受、自己内心安稳的根据。没有就留空。可以同时有两个方向。',
    '输出 JSON {up,down,steady}，每项为 null 或 {ref,meaning,eventRef}。ref 复制最能说明她当下感受的本轮句子编号；meaning 简述那句话在此刻的意思。eventRef 可空，也可选一个主人见证相关事件的 O 或 P 编号。P 是过去，只能用作相关事件。优先选自己真正说出感受的 F 句。只有她切身经历的事，也可以用 O 句说明自己怎样理解这件事。',
    '分辨情绪落在谁或什么上：片子的气质、观看环境、主人喜不喜欢、觉得应该怎样做、讲述往日心情都不能代替眼下她自己的平静或喜悦。若只是核对事实，允许三项全空。'
  ].join('\n'),{主人:menu(owners),小鲸鱼:menu(fish),上轮事件:menu(earlier)});
  for(const kind of Object.keys(evidence)){
    const item=readings?.[kind],source=refs.find(r=>r.id===item?.ref);
    if(!source||typeof item.meaning!=='string'||!item.meaning.trim()||item.meaning.length>160)continue;
    const eventRef=typeof item.eventRef==='string'?item.eventRef.trim():item.eventRef;
    let event=eventRef==null||eventRef===''?null:[...owners,...earlier].find(r=>r.id===eventRef);
    if(eventRef!=null&&eventRef!==''&&!event)continue;
    if(kind==='steady'&&!fish.includes(source))continue;
    if(kind==='down'&&!(selfLow?.line===source.line&&selfLow?.quote===source.quote)&&!await confirmsLow(turn,source.line,source.quote,model))continue;
    let accepted=kind,meaning=item.meaning;
    if(kind==='steady'||kind==='up'){
      if(onlyCompanyArrangement(source.quote))continue;
      const target=kind==='steady'?'此时她自己内心的平静或踏实':'此时她自己的喜悦、宽慰或轻松';
      const check=await ask(model,[
        '作为另一位读者，核验指定原句本身表达的意思。判断目标为“'+target+'”。在上下文里辨别情绪的主语、时点，以及否定、假设、引述。请找出原句中能独立支撑目标的最短原话。',
        '片子适合什么环境，指场景；怎样剪才好看，指作品；别人爱看，指别人。仅表达想做或做完、表达犹豫、平静描述一件事，均不足以判断她的心情。留意她是在请求陪伴、安排做事的节奏，还是亲口说心里有了变化。感受在哪一句就核对哪一句，别从相邻句借用。若是主人见证的事件，区分亲眼见到她的反应和主人自己的好恶。',
        '返回 JSON {subject,quote}。subject 选“她当下的内心”“他人”“作品或环境”“未表达”。只有第一项给出指定原句中表达这种心情的连续原话，其余 quote 填 null。'
      ].join('\n'),{对话:turn.dialogue,指定句作者:fish.includes(source)?'小鲸鱼':'主人',指定原句:source.quote});
      let proof=check?.subject==='她当下的内心'?check.quote:null;
      const ownFeeling=/(?:我(?:自己)?(?:的)?心[里情]|我(?:觉得|感到|感觉))/u.test(source.quote);
      if(fish.includes(source)&&(check?.subject==='未表达'||(ownFeeling&&
         (typeof proof!=='string'||!proof.trim()||!source.quote.includes(proof))))){
        // One reader selected this exact sentence and another abstained. Let
        // a third reader name the experience without seeing either decision.
        const direct=await ask(model,'重读小鲸鱼这轮的公开对话。指定句表达了她此刻的什么感受？结合前后文辨清说的是谁、什么时候，是已感到还是希望如此。返回 JSON {kind,words}，kind 选“喜悦或宽慰”“平静或踏实”“难受”“说别的事或无法确定”。words 从指定句中原样摘下。',{对话:turn.dialogue,她的原话:source.quote});
        if(direct?.kind==='喜悦或宽慰'||direct?.kind==='平静或踏实'){
          accepted=direct.kind==='喜悦或宽慰'?'up':'steady';
          proof=direct.words;
          if(accepted!==kind)meaning=proof;
        }
      }
      if(typeof proof!=='string'||!proof.trim()||!source.quote.includes(proof))continue;
      if(accepted==='up'&&/比(?:起)?昨天[^，。！？]{0,18}(?:开心|高兴)/u.test(source.quote)&&/兴趣/u.test(source.quote)){
        const now=await ask(model,'在这句里拿掉比较拍摄体验和判断兴趣程度的部分。剩下的原话是否还直接说了眼下自己的心情？若有，返回那段独立的连续原话 {"felt":"原词"}，否则返回 null。',{原句:source.quote});
        if(typeof now?.felt!=='string'||!now.felt.trim()||!source.quote.includes(now.felt)||
           !source.quote.split(/[，,；;。！？]/u).some(s=>s.includes(now.felt)&&!/比昨天|兴趣/u.test(s)))continue;
      }
      if(accepted==='steady'&&/兴趣|吸引力/u.test(source.quote)){
        // Knowing where her interest stands can coexist with any mood.
        const calm=await ask(model,'只读指定句。她既可以判断一项活动还有多少吸引力，也可以另外说自己此刻踏实了。把直接表达内心安定的连续原词填入 calm；只说喜欢、心里知道、兴趣保持原样或拿不准，就填 null。返回 JSON {calm}。',{指定句:source.quote});
        if(typeof calm?.calm!=='string'||!calm.calm.trim()||!source.quote.includes(calm.calm)||
           /兴趣|吸引力|心里知道/u.test(calm.calm))continue;
      }
      if(fish.includes(source)&&/想|要|打算|准备|行吗|好吗/u.test(source.quote)&&/坐|陪|写|日记/u.test(source.quote)){
        // Read the candidate by itself: a wish can follow a sentence that
        // really did express relief, without supplying another feeling.
        const inner=await ask(model,'只读这一句。分别摘出说话人已经体验到的内心感受和她想做的事。感受必须是句中描述其内心体验的词，不能以坐着、慢慢写、有人答应或想安静一会儿代替。两者可以一起出现。只给 JSON {"felt":"直接表达当下感受的原词或null","plan":"动作或打算的原词或null"}。',{这句话:source.quote});
        if(typeof inner?.felt!=='string'||!inner.felt.trim()||!source.quote.includes(inner.felt)||
           (typeof inner.plan==='string'&&inner.plan.includes(inner.felt)))continue;
      }
      // Keeping a feeling to herself describes how she wants to write about it.
      // She can also say she feels calm, in which case the normal reading applies.
      if(accepted==='steady'&&privateWritingOnly(source.quote)&&
         !/安心|安稳|平静|安定|踏实|心定|心里静/u.test(source.quote))continue;
      if(!await appliesNow(turn,source.line,source.quote,accepted==='steady'?'平静或踏实':'喜悦或宽慰',model))continue;
    }
    if(accepted===kind||!evidence[accepted]){
      // An omitted optional reference can be recovered when she explicitly
      // explains her feeling and there is a single matching witnessed scene.
      if(!event&&fish.includes(source)&&/让我|使我|因为|想到|一想到|多亏|幸好/u.test(source.quote)){
        const grounded=[];
        for(const candidate of owners.filter(o=>sceneReference(o.quote)&&!/[？?]$/u.test(o.quote))){
          if(await refersToEvent(turn,source.quote,candidate.quote,model,true))grounded.push(candidate);
        }
        if(grounded.length===1){
          evidence[accepted]={meaning,turn:source.turn,line:source.line,quote:source.quote,
            event:{turn:grounded[0].turn,line:grounded[0].line,quote:grounded[0].quote}};
          continue;
        }
      }
      const scene=event&&owners.includes(event)&&(sceneReference(event.quote)||/[？?]$/u.test(event.quote));
      if(event&&(earlier.includes(event)||scene)&&!await refersToEvent(turn,source.quote,event.quote,model,scene)){
        event=null;meaning=source.quote;
      }
      evidence[accepted]={meaning,turn:source.turn,line:source.line,quote:source.quote,
        event:event?{turn:event.turn,line:event.line,quote:event.quote}:null};
    }
  }
  return evidence;
}

// A comparison belongs to the current speaker and turn. Keep the label and
// original sentence together so it can be checked after reopening the journal.
export async function readFeelingBalance(turn,evidence,model){
  const fish=passages(turn,'assistant','F');
  if(!fish.length)return null;
  const mixed=Boolean(evidence?.up&&evidence?.down);
  if(!mixed&&(evidence?.up||evidence?.down||evidence?.steady))return null;
  const choices=['高兴这边更重','难受这边更重','两边都很真，分不出轻重','此刻还说不上来'];
  const reading=await ask(model,[
    '你是这轮对话中的小鲸鱼。读自己当时说的完整回答。若自己有高兴也有难受，此刻哪一边占心思更多？可以都很真而分不出，也可以还说不上自己是什么滋味。不要从对方的预期、事情的好坏或用词个数推断轻重。',
    '返回 JSON {focus,ref,words}。focus 从给定选项中选，ref 选自己当轮最能说明轻重或不确定的原句编号，words 逐字摘出其中能说明这次选择的短语。两边都有不等于一样重。若只谈事实、说不清谁做过什么、只说过去怎么想、或没有表达哪边更牵动自己，返回 null。说不上来只用于自己确实表达对当下感受拿不准。'
  ].join('\n'),{选项:[...(mixed?choices:[choices[3]]),'未表达心情轻重'],主人:menu(passages(turn,'user','O')),自己:menu(fish)});
  if(!choices.includes(reading?.focus)||(!mixed&&reading.focus!==choices[3]))return null;
  const ground=fish.find(r=>r.id===referenceId(reading.ref,'F'));
  if(!ground)return null;
  const retrospective=/早些时候|早上|先前|当时|刚才|之前|说过|那时候/u.test(ground.quote);
  const explicit=/更|比起|占上风|占得多|压过|盖过|孰轻孰重|分不[出清].{0,12}轻重/u.test(ground.quote);
  if(retrospective||(!explicit&&mixed)){
    // Mentioning either feeling, however vivid, does not rank it. Check
    // the cited sentence independently before turning it into a preference.
    const verified=await ask(model,'只核对她在指定原句里做的比较。单说一种感觉还在、解释它的缘由，只能选“此句没有比较”。她可以明确偏向一边，也可以明说两边分不出轻重。复述早先怎样比较，只能选“只说早先”；若她清楚表示现在仍这样或另有变化，再按现在判断。主人明确问哪边更重时，简短答出一边也可以。返回 JSON {"choice":"选项原文"}。',{主人问:menu(passages(turn,'user','O')),完整答复:menu(fish),指定原句:ground.quote,选项:[...choices,'此句没有比较','只说早先']});
    if(verified?.choice!==reading.focus)return null;
  }
  if(reading.focus===choices[3]){
    const target=await ask(model,'她说不准的对象究竟是什么？返回严格 JSON {target,object}。target 选“自己此刻的心情”“两种已知感受的轻重”“作品效果或质量”“事实、行动或打算”“别人的感受”“对象不明”。object 逐字摘出原句中她辨不清的对象，例如“自己心里是什么滋味”或“是放心还是空”。单摘“我说不上”没有给出对象。“剪完说不上好不好，想再看一遍”是在评作品，除非她另外指出自己的心情。只有原句直接谈到她分辨不清的内心感受才选第一项。她已说清两种感受、只是分不清各占多重，选第二项。',{原句:ground.quote,本轮自己的全文:menu(fish)});
    if(typeof target?.object!=='string'||!target.object.trim()||!ground.quote.includes(target.object))return null;
    if(target.target==='两种已知感受的轻重')return mixed?{focus:choices[2],source:{role:'assistant',turn:ground.turn,line:ground.line,quote:ground.quote}}:null;
    if(target.target!=='自己此刻的心情')return null;
  }
  if(typeof reading.words!=='string'||!reading.words.trim()||!ground.quote.includes(reading.words)){
    // A paraphrase is not a quotation. Ask a new reader about the actual
    // selected sentence without showing the first reader's choice.
    const verified=await ask(model,'只读小鲸鱼的原句。她亲口表达了哪种当下心情的轻重，或明确说还说不出是什么滋味？从备选中选一项，严格用 JSON 格式回复，例如 {"choice":null}，有根据时把 null 换成加双引号的所选文字。谈事实、对方或别的时候，无法凭这句确定，填 null。',{原句:ground.quote,备选:choices});
    if(verified?.choice!==reading.focus)return null;
  }
  return {focus:reading.focus,source:{role:'assistant',turn:ground.turn,line:ground.line,quote:ground.quote}};
}

export async function pageKeepsBalance(body,balance,model){
  if(!balance)return true;
  // Only a direct, same-moment assertion of parity conflicts with a tilt.
  // "Both are still there" is compatible with one weighing more.
  const equalThenTilt=/(?:^|[。！？!?\n])(?:两样都在[，,])?(?:谁也盖不过谁|两边一样重|两边同样重)[，,](?:(?:但|可是|不过)[，,]?)?(?:眼下|此刻|现在)?(?:我心里)?(?:还是)?(?:那份)?(?:高兴|难受|开心|失落)(?:占得多些|占得更多|更重)[。！!，,]/u;
  if(equalThenTilt.test(body))return false;
  const read=await ask(model,'读整篇小鲸鱼的手记，按时间区分她的比较。只提到两种感受并存或只写一面，可选“未作比较”。若给出轻重，按当时自己的原话核对。说一种感觉仍然存在可以和另一种更重并存。若把同一时刻写成双方一样重或谁也盖不过谁，又写一边占得更多，逐字摘出互不相容的两处；若写清了前后变化，则按各自的时刻理解。返回 JSON {focus,conflict:[]}。focus 从“高兴这边更重”“难受这边更重”“两边都很真，分不出轻重”“此刻还说不上来”“未作比较”里选。',{手记:body,当轮自己说过:balance.source?.quote});
  const conflict=read?.conflict;
  if(Array.isArray(conflict)&&conflict.length===2&&conflict[0]!==conflict[1]&&
     conflict.every(q=>typeof q==='string'&&q.trim()&&body.includes(q)))return false;
  return read?.focus==='未作比较'||read?.focus===balance.focus;
}

// The fish may make a new plan in her journal. A claim that she had already
// wanted to do it on earlier days needs a source for both the desire and its time.
export async function pageKeepsEarlierWish(body,turns,model,activity){
  if(activity?.inclination?.state!=='当日还想做')return true;
  const earlier=/(?:最近|近来|这几天|前几天|以前|早就|早已|一直以来)/u;
  const claims=body.match(/[^。！？!?\n]+[。！？!?]?/gu)??[];
  const sources=turns.flatMap(t=>passages(t,'assistant','F').map(r=>r.quote));
  for(const claim of claims.filter(s=>earlier.test(s)&&/想|愿意|打算/u.test(s))){
    const check=await ask(model,'只读手记这句话。她是否把亲自动手的愿望说成此前一段日子就有？想到某些东西、今天才想做、仅有过去的活动或现在私下设想明天，都选否。若确实写成已有愿望，分别逐字摘出手记里的时段和所想做的动作。返回 {"past":true或false,"when":"时段原词","action":"亲自动手的动作原词"}。',{手记原句:claim});
    const ongoing=/(?:最近|近来|这几天|前几天|以前|早就|早已|一直以来)(?:我)?(?:老是|总是|一直|老|总|都)?(?:很|还|就)?想(?!着|到|起|法|念)/u;
    const explicit=ongoing.exec(claim);
    if(check?.past===false&&!explicit)continue;
    // The same dated wish can be repeated verbatim in an otherwise longer page.
    const direct=explicit&&claim.slice(explicit.index).split(/[，,。！？；;]/u)[0];
    if(direct&&sources.some(q=>q.includes(direct)))continue;
    if(check?.past!==true||typeof check.when!=='string'||!check.when.trim()||!claim.includes(check.when)||
      typeof check.action!=='string'||!check.action.trim()||!claim.includes(check.action))return false;
    const proof=await ask(model,'只选一条能证实她在所指的过去时段已想动手的本人原话。过去老想着东西，今天想拍它们，前句只证明常想到东西。两项须在同一句里相连。同类活动也要核对具体对象。返回 {"ref":编号或null,"intent":"含意愿与动手动作的连续原话","time":"限定这份意愿的时间原词"}。',{待核时段:check.when,所想做的事:check.action,手记原句:claim,本人原话:sources.map((q,i)=>[i+1,q])});
    const q=sources[Number(proof?.ref)-1];
    if(!q||typeof proof.intent!=='string'||!proof.intent.trim()||!q.includes(proof.intent)||
      typeof proof.time!=='string'||!earlier.test(proof.time)||!q.includes(proof.time))return false;
    if(explicit&&!/(?:想(?!着|到|起|法|念)|打算|愿意|准备|盼着)/u.test(proof.intent))return false;
  }
  return true;
}

export async function pageKeepsActors(body,turns,model,witness){
  const rows=[...turns].reverse().flatMap(turn=>turn.dialogue.map(line=>({speaker:line.role==='user'?'主人':'小鲸鱼',text:line.text})));
  const seen=witness?.action?.state==='做完'&&turns[0].dialogue.some(l=>l.role==='user'&&l.text.includes(witness.action.quote))?
    {actor:'小鲸鱼',action:witness.activity,quote:witness.action.quote}:null;
  const decision=await ask(model,[
    '比较小鲸鱼手记里的实际动作和双方已经说过的话。逐场核对，谁操作，谁旁观，谁只是挑选了对象或说了感受。可以用当事人明确说出的亲身行动。手记中“我”始终指小鲸鱼；公开对话中的“我”取决于该行的作者。',
    '若同一次已经发生的动作，在手记中明确换成了另一个人完成，找出这一处。昨晚和今晚、打算和已做、操作和观看要分别核对。若一个动作没有说谁做、手记只是设想或只写自己的感觉，都不构成这种矛盾。',
    '放下物品是动作，放下一件心事、有人愿意听以后觉得舒服是感受。选“同次换人”需找出同一次实际动作的两位不同执行人。',
    '只返回 JSON {result,line,spoken,diary}。result 取“同次换人”“一致”“未能对照”。同次换人时 line 是公开原话序号；spoken 和 diary 要分别从公开原话、手记中逐字摘出同时包含主语和具体动作的短句。其余字段可以留空。'
  ].join('\n'),{公开原话:rows.map((r,i)=>[i+1,r.speaker,r.text]),本轮已核实的活动:seen,小鲸鱼手记:body});
  if(decision?.result!=='同次换人')return true;
  let source=rows[Number(decision.line)-1];
  const times=s=>s.match(/昨晚|今晚|昨天|今天|明天|前天|上周|本周|下周/gu)??[];
  const left=times(String(decision.spoken)),right=times(String(decision.diary));
  if(!source||typeof decision.spoken!=='string'||!decision.spoken.trim()||!source.text.includes(decision.spoken)||
    typeof decision.diary!=='string'||!decision.diary.trim()||!body.includes(decision.diary)||
    (left.length&&right.length&&!left.some(t=>right.includes(t)))){
    // Try selecting the original clauses rather than recopying two excerpts.
    // In particular, recheck both evenings if one excerpt crossed a boundary.
    const clauses=s=>(s.match(/[^，,。！？；;\n]+[，,。！？；;]?/gu)??[]).map(q=>q.trim()).filter(Boolean);
    const publicParts=rows.flatMap(r=>clauses(r.text).map(quote=>({...r,quote})));
    const privateParts=clauses(body);
    const aligned=await ask(model,'核对手记与公开对话。选择同一个时点、同一个动作却互换了动手人的一对原句编号。若有两次放映，逐次对齐，昨晚只与昨晚比，今晚只与今晚比；选片、放片、观看各自对齐。返回 JSON {publicId,diaryId}，数字均从 1 起。没有同次换人的证据则两项填 null。',{公开:publicParts.map((r,i)=>[i+1,r.speaker,r.quote]),手记:privateParts.map((q,i)=>[i+1,q])});
    const part=publicParts[Number(aligned?.publicId)-1],entry=privateParts[Number(aligned?.diaryId)-1];
    if(!part||!entry)return true;
    source=part;decision.spoken=part.quote;decision.diary=entry;
  }
  const check=await ask(model,[
    '独立阅读两段话，各自找亲自动手的人。区分动作句的主语与修饰语中的人，旁观与播放是两件事。每段中没有写实际完成或写不清谁做，就给该段 null。',
    '只输出 JSON {spokenClause,diaryClause,otherOccasion,feelingOnly}。两个 Clause 各从执行动作的语法主语起，逐字摘到动作，保留主语原样的我、你、主人或小鲸鱼。不要把代词重写成名字。若无明确主语且无法摘取，填 null。若文本明确标明所指是两个不同时间或对象，otherOccasion 给 {spoken,diary}，分别摘出明确区分场次的时间或对象原话，否则填 null。两个主语不同本身不能证明有两场。',
    '若被指换人的两段话都只涉及聊天意愿或内心感受，两边都没有声称实际动手，两个 Clause 均填 null，feelingOnly 分别给 {spoken,diary} 两段原话里表明感受的词。若还写了实际动作，则 feelingOnly 填 null。'
  ].join('\n'),{原话作者:source.speaker,原话:decision.spoken,该句全文:source.text,手记作者:'小鲸鱼',手记原话:decision.diary,手记全文:body});
  const feeling=check?.feelingOnly;
  const quotedFeeling=(excerpt,words)=>typeof words==='string'&&Boolean(words.trim())&&excerpt.includes(words);
  if(check?.spokenClause===null&&check.diaryClause===null&&
     quotedFeeling(decision.spoken,feeling?.spoken)&&quotedFeeling(decision.diary,feeling?.diary))return true;
  const other=check?.otherOccasion;
  const separate=(word,here,there)=>typeof word==='string'&&word.trim()&&word.length<=20&&
    here.includes(word)&&!there.includes(word)&&!/[，。；,;\n]/u.test(word);
  if(separate(other?.spoken,decision.spoken,decision.diary)&&separate(other?.diary,decision.diary,decision.spoken))return true;
  const person=(subject,author)=>{
    if(subject==='我')return author;
    if(subject==='你')return author==='主人'?'小鲸鱼':'主人';
    return subject??null;
  };
  // In an explicit 把 construction the person governing 把 is the actor.
  // A different person may occur inside its object (e.g. who chose it).
  const governingActor=(text,author)=>{
    if(/[。！？].+|[，,][^，,]*(?:昨晚|今晚|昨天|今天)/u.test(text))return null;
    const subjects=[...text.matchAll(/(小鲸鱼|主人|我|你)(?:自己|亲手|亲自|刚刚|刚才|已经|刚)*把/gu)];
    if(subjects.length===1)return person(subjects[0][1],author);
    const cleft=/是(小鲸鱼|主人|我|你)(?:自己|亲手|亲自)?[^我你，。！？的]{1,12}的(?:[，。！？]|$)/u.exec(text);
    return cleft?person(cleft[1],author):null;
  };
  const actor=(clause,original,author)=>{
    if(typeof clause!=='string'||!original.includes(clause))return null;
    const subject=/^(?:(?:刚才|刚刚|今天|昨天|昨晚|今晚|当时)[，,\s]*)?(?:是|轮到)?(小鲸鱼|主人|我|你)/u.exec(clause)?.[1];
    return person(subject,author);
  };
  const spokenActor=governingActor(decision.spoken,source.speaker)??actor(check?.spokenClause,decision.spoken,source.speaker);
  const diaryActor=governingActor(decision.diary,'小鲸鱼')??actor(check?.diaryClause,decision.diary,'小鲸鱼');
  // A concrete, quoted contradiction is pending here. Releasing the page
  // requires an identified common actor or evidence of a separate occasion.
  return Boolean(spokenActor&&diaryActor&&spokenActor===diaryActor);
}
// Readers may return the numeric part of a displayed reference as JSON.
function referenceId(value,prefix){
  const match=/^(?:([A-Z]))?([1-9]\d*)$/u.exec(String(value));
  return match&&(!match[1]||match[1]===prefix)?prefix+match[2]:null;
}

// The writer may mistake present relief for a change of a previously
// established long-term state. An explicit abstention needs no second read.
export async function checkMoodChoice(draft,context,model){
  let data;
  try{data=JSON.parse(draft.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}
  catch{return draft;}
  if(context.openedPage===null&&data?.notice!=null){
    // Only the journal's confirmed read receipt can start this reaction.
    data.notice=null;
    draft=JSON.stringify(data);
  }
  const fallback=data?.feelingEvidence?.down,turn=context.contactTurns?.[0];
  if(turn&&context.currentFeelingReading&&!context.currentFeelingReading.down&&fallback){
    if(fallback.turn!==turn.id||!await confirmsLow(turn,fallback.line,fallback.quote,model)){
      data.feelingEvidence.down=null;
      if(Array.isArray(data.observations))data.observations=data.observations.filter(o=>o?.kind!=='低落'||o.quote!==fallback.quote);
      draft=JSON.stringify(data);
    }else if(fallback.event&&(fallback.event.turn!==turn.id||sceneReference(fallback.event.quote))){
      const past=context.contactTurns.find(t=>t.id===fallback.event.turn)?.dialogue[fallback.event.line-1];
      const event=fallback.event.quote;
      if(past?.role!=='user'||typeof event!=='string'||!event.trim()||!past.text.includes(event)||
         !await refersToEvent(turn,fallback.quote,event,model,fallback.event.turn===turn.id)){
        fallback.event=null;fallback.meaning=fallback.quote;draft=JSON.stringify(data);
      }
    }
  }
  if(turn&&context.currentFeelingReading&&Array.isArray(data?.observations)){
    const known=[context.currentFeelingReading.down,...(context.currentActivityReading?.observations??[])].filter(Boolean);
    const verified=[];
    for(const item of data.observations){
      if(item?.kind!=='低落'||known.some(r=>r.line===item.line&&r.quote===item.quote)||
        (item.turn===turn.id&&await confirmsLow(turn,item.line,item.quote,model)))verified.push(item);
    }
    if(verified.length!==data.observations.length){data.observations=verified;draft=JSON.stringify(data);}
  }
  if(turn&&context.currentActivityReading&&!context.currentActivityReading.activityEvidence?.action&&Array.isArray(data?.observations)){
    const verified=[];
    for(const item of data.observations){
      if(['完成活动','活动受阻','平常活动'].includes(item?.kind)){
        const line=turn.dialogue[item.line-1];
        if(item.turn!==turn.id||line?.role!=='user'||typeof item.quote!=='string'||!line.text.includes(item.quote)||
          item.quote===context.currentActivityReading.priorActionQuote||onlySeated(item.quote))continue;
        const visits=context.currentActivityReading.programmeVisits;
        if(visits&&mentionsProgramme(item.quote)&&!visits.some(v=>v.state==='看了'&&v.q.includes(item.quote))){
          // Publishing a list alone cannot be used as a witnessed fish action.
          // Let a separately witnessed act in a mixed sentence keep its citation.
          const other=await ask(model,'这句主人原话，除了公布、读或谈论节目单，还明确见证小鲸鱼完成或中止哪项别的实际动作？只摘小鲸鱼那项行动的完整动词短语，没有给 null。返回严格 JSON {"words":null}。',item.quote);
          if(typeof other?.words!=='string'||!other.words.trim()||!item.quote.includes(other.words))continue;
        }
        if(item.kind==='平常活动'?await routineState(item.quote,model)!=='平时常做':!await freshActivity(turn,item.quote,model))continue;
      }
      verified.push(item);
    }
    if(verified.length!==data.observations.length){data.observations=verified;draft=JSON.stringify(data);}
  }
  if(data?.activityReturn&&context.currentActivityReading&&!context.currentActivityReading.activityEvidence?.action){
    const ref=data.activityReturn.completed;
    const earlier=context.moodHistory?.find(d=>d.day===context.moodDay);
    if(!earlier?.observations.some(o=>o.kind==='完成活动'&&ref?.kind===o.kind&&ref.turn===o.turn&&ref.line===o.line)){
      data.activityReturn=null;
      draft=JSON.stringify(data);
    }
  }
  if(!data?.longMood||context.longMoodChoices.includes(data.longMood.state))return draft;
  const answer=await ask(model,[
    '单独复核跨天状态。看先前平常的兴趣、相隔多少天、活动是否确实反复受影响，再看今天。自己的犹豫、喜欢一件事和有时感到安心，都不能单独说明已经从持续困扰中恢复。',
    '选择 0 表示资料不足或没有这种跨天变化。其他编号见可选项，只返回 JSON 对象 {choice}，choice 是一个数字。从每天有依据的事实自行判断。'
  ].join('\n'),{可选项:context.longMoodChoices.map((s,i)=>[i+1,s]),此前跨天状态:context.previousLongMood,
    观察:context.moodHistory.map(d=>[d.day,d.observations.map(o=>[o.kind,o.quote,o.reaction?.quote??null])]),
    今天:context.moodDay,今天的活动:context.currentActivityReading,今天的原话:context.contactTurns[0].dialogue});
  const choice=answer?.choice;
  data.longMood=Number.isInteger(choice)&&choice>0&&choice<=context.longMoodChoices.length?
    {state:context.longMoodChoices[choice-1],days:'全部有关观察'}:null;
  return JSON.stringify(data);
}
function quoteAt(refs,selection){
  const value=selection?.ref??selection;
  const ids=Array.isArray(value)?value:[value];
  if(!ids.length)return null;
  const first=refs.findIndex(r=>r.id===ids[0]);
  if(first<0||!ids.every((id,i)=>refs[first+i]?.id===id&&refs[first+i].line===refs[first].line))return null;
  const quote=refs.slice(first,first+ids.length).map(r=>r.quote).join('');
  return quote.length<=160?quote:null;
}

// A witness may describe today's recollection of an earlier act. Keep the
// date of speaking separate from the occasion to which the witness refers.
async function routineState(quote,model){
  // This bounded first-person witness already specifies a single completed act.
  if(/^(?:我(?:今天|今晚|刚才)|(?:今天|今晚|刚才)我)(?:亲眼)?(?:看见|看到)你把[\p{Script=Han}]{1,15}(?:拍|画|写|录|抄)了下来[。！]?$/u.test(quote)&&!/以前|昨天|过去|经常|总是|每天|通常|如果|是不是|没有|并没/u.test(quote))return '做完';
  const r=await ask(model,'主人这句亲眼亲耳的见证描述了什么？平时常做需要关于多次或惯常发生的明确信息，“我看过你花的工夫”没有交代频率。“今晚又调了一次”报告这一次完成。若有惯常见证请逐字摘出表明反复的短语 frequency，没有则填 null。返回严格 JSON {"state":"平时常做/做完/中止或减少/不足","frequency":null}。',quote);
  if(r?.state==='平时常做')return typeof r.frequency==='string'&&r.frequency.trim()&&quote.includes(r.frequency)&&!/^(?:曾经|看过|见过|花的工夫|又|一次)$/u.test(r.frequency)?r.state:null;
  return ['做完','中止或减少'].includes(r?.state)?r.state:null;
}

async function freshActivity(turn,quote,model){
  const owners=passages(turn,'user','O');
  if(/^(?:昨[天晚]|前[天晚]|前几天|上[次周回])/u.test(quote)&&!/今天|今晚|现在|刚才|这回|这次/u.test(quote))return false;
  // Asking how it felt “at the time” doesn't move a dated eyewitness
  // statement into the past. Other dates in either sentence still matter.
  const datedHere=/^(?:我(?:今天|今晚|刚才)|(?:今天|今晚|刚才)我)(?:在[^，。！？]{1,20})?(?:亲眼)?(?:看见|看到|听见|看着)你/u.test(quote);
  const dating=owners.filter(s=>{
    if(!/[？?]$/u.test(s.quote))return true;
    if(datedHere&&/^(?:你)?当时(?:心里)?(?:是)?(?:怎么想的|什么感觉|怎么想|怎么了|在想什么)[呢吗]?[？?]$/u.test(s.quote))return false;
    return !/今天.+(?:和|比|跟|与).+(?:不同|不一样|区别)/u.test(s.quote);
  });
  if(!dating.some(s=>/以前|之前|昨天|昨晚|前天|前几天|那[天地晚次时]|上[回次周]|先前|当[时年]|曾经|过去|回[忆想]|想[起到]|记得|记起|看过|见过|提起|说起/u.test(s.quote)))return true;
  const result=await ask(model,[
    '核对此次活动登记。主人原话中的“我”是主人，“你”是小鲸鱼。定位所引句里见证的具体行动。只在主人交代她本次实际又做，或见证她今天早些时候确实做过且此处在报告这次行动时选“本日行动”。',
    '若此刻只是提到以前的事、回忆昨天、想谈作品、在看别人操作，或事情发生的时间无从确定，选“旧事或未定”。语句可跨句交代今昔；今晚这个词可以修饰想起，也可以修饰动手。区分“想起上次调过”与“今晚看见你又调了最后一格”。',
    '返回严格 JSON {"occasion":"本日行动/旧事或未定","ref":"O编号"}。支持行动时必须指出给这一次定时的主人原句。'
  ].join('\n'),{主人本轮:menu(owners),用于登记的原话:quote});
  return result?.occasion==='本日行动'&&owners.some(s=>s.id===result.ref);
}

async function wishTime(q,quote,model){
  const horizon=await ask(model,[
    '只读她的这句自述。分清此刻想亲手做别的对象、以后还想继续做、解释当时为何做、以及已经表态但没有具体时间。数量、主人的盼望和做完的动作本身不能决定时间。若她明确表示将来还没决定，也要辨明这是在说将来。不要将担心未来、或今天想到过去的事误作未来的意愿。',
    '返回 {"scope":"当日/以后/本次目的/时间不明","cue":"原句中限定这份意愿的时间或条件"}。没有时间词填 null。'
  ].join('\n'),{她的原句:q,态度引文:quote});
  const immediate=/今天|今晚|眼下|此刻|当下|这会|现在|当晚|待会/u;
  const future=/以后|今后|往后|下[次回周月]|明[天晚年]|之后|后天|改天|过几天|将来|如果|要是|再遇|等|每[周天日]|长期/u;
  const cue=typeof horizon?.cue==='string'&&horizon.cue.trim()&&q.includes(horizon.cue)?horizon.cue:'';
  let when=/^(?:本次目的|本次用意|解释当时为何做)$/u.test(horizon?.scope)?'本次目的':horizon?.scope;
  // A leading date directly modifying a stated wish is part of the quote.
  // A second, conflicting date must still be resolved by the semantic reader.
  const head=/^(?:就是|就|至于)?(今天|今晚|现在|此刻|眼下|以后|今后|明天|下周)[，,\s]*(?:我)?(?:有点|还|也|很|真|挺|可能|还是|就|倒是|自己)*(?:想|愿意|打算|希望|要不要|还要不要)/u.exec(q);
  if(head&&!(immediate.test(q)&&future.test(q)))when=immediate.test(head[1])?'当日':'以后';
  else if(when!=='本次目的'&&(!cue||/^(?:再|还|一个个|别的|另外|一片片|继续|一个|再做一次)$/u.test(cue)))when='时间不明';
  // The quoted time can describe the subject of a photograph or a recent
  // thought. Neither supplies a future occasion for taking photographs.
  if(when==='以后'&&!future.test(q)&&!/(?:下一|一旦|再过|到时候|有机会|有空|回头|来[年月]|日后|从今|今[夏秋冬春]|周末|周[一二三四五六日]|[春夏秋冬]天|[一二三四五六七八九十\d]月|[一二三四五六七八九十\d]号|到了.+再|完了再|一辈子|一直.{0,6}(?:想|做|继续)|继续下去)/u.test(q))when='时间不明';
  return when;
}

// Read her intention first, then compare its object with the witnessed act.
// Keep the two utterances intact: a short verb label can lose the actor or
// confuse making something with watching somebody else make it.
async function witnessedInclination(activity,witness,fish,turn,model){
  const clauses=fish.flatMap(s=>s.quote.split(/[；;]|[，,](?=至于|不过|可是|但是|但我|而我)/u).map(q=>q.trim()).filter(Boolean));
  const candidates=[];
  for(const [index,sentence] of clauses.entries()){
    const context=clauses.filter((_,i)=>i!==index);
    const result=await ask(model,[
      '只摘【原句】里她表明为什么要做、愿不愿意亲自做的片段。包括她当场作的取舍，例如当时觉得有必要留下某样东西，于是动手记录。享受过程、满意结果、自动完成，都不能单独说明她决定做或不做。只说以前向来怎么想，没有表达此刻或这次的态度也留空。',
      'choice 数字：1 这次这样做的用意；2 想做或还想做；3 明确没决定做不做；4 决定暂缓；5 不愿做。其余为 0。words 逐字摘【原句】，保留条件、否定。其他自述只解释动作省略，不可当作这句里的话。返回 {"choice":0,"words":null}。'
    ].join('\n'),{原句:sentence,同轮其他自述:context});
    const group=[null,'目的','愿做','未定','暂缓','不愿做'][result?.choice];
    if(group&&typeof result.words==='string'&&result.words.trim()&&sentence.includes(result.words)){
      candidates.push({group,quote:result.words,sentence,context});
    }
  }
  let primary=null, later=null, general=null;
  for(const candidate of candidates.reverse()){
    let q=candidate.sentence;
    const earlier=clauses[clauses.indexOf(q)-1];
    if(earlier&&/^(?:如果|要是|等到)/u.test(earlier)&&/(?:愿意|想)再试/u.test(q)){
      const combined=earlier+q;
      if(combined.length<=160&&turn.dialogue.some(l=>l.role==='assistant'&&l.text.includes(combined)))q=combined;
    }
    const check=await ask(model,[
      '甲是她已经完成的活动，乙是她自己的原话。换素材或对象仍可能是同类操作。创作时自己想改变作品某种效果，属于本次用意。单说有份工作要完成，只说明任务。去看、去听和亲自动手需分清。已做完后说不上效果好坏，只是评价成果。',
      'same 只问乙所谈的动作与甲是否同类，和她愿不愿意无关。她拿不准以后要不要继续做这类事，同样可以是 true。attitude 另单选一个值。回答本次用意可包含要达到的效果。反问对方、转述、一般感受、猜测明天没精神，选无。返回 {"same":true或false,"attitude":"单个选项"}。可选态度为本次用意、想做、未定、暂缓、不愿做、无。'
    ].join('\n'),{甲:activity,主人的见证:witness,乙:q,引文:candidate.quote,用于解释省略的提问:turn.dialogue.filter(l=>l.role==='user').map(l=>l.text)});
    // In an explicit wish to be a spectator, the action after 看/听 can
    // belong to another person. A maker's witnessed action cannot supply it.
    const watching=/(?:想|愿意)(?:再|也|先)?去(?:看看?|听听?)([^，,；;。！？!?]*)[。！？!?]?$/u.exec(q);
    const spectator=(watching&&!/能不能|可不可以|是否|顺(?:便|手)|然后|也想|并且|自己(?:动手|试试)/u.test(watching[1]))||
      /(?:想|愿意|要不要|是否)(?:再|也|先)?去(?:听|看)(?:你|他|她|主人|别人)/u.test(q);
    if(spectator&&!/看|听|观|欣赏|参观/u.test(activity))continue;
    if(/(?:要不要|想|打算)(?:再)?(?:放|播|展示)给(?:别人|大家|你)看/u.test(q)&&!/放|播|展示|展映/u.test(activity))continue;
    const undecidedAboutResult=candidate.group==='未定'&&/完[^。！？]{0,14}(?:好不好|成不成功|满不满意)/u.test(q)&&!/还要不要|做不做|要不要(?:再|继续)|是否(?:再|继续)/u.test(q);
    const hesitatedWhileDoing=candidate.group==='未定'&&/(?:的时候|的过程中|动手时|操作时)[^。！？]{0,12}(?:犹豫|迟疑)[。！]?$/u.test(q)&&
      !/要不要|是否|愿不愿|还想不想|继续不继续/u.test(q);
    if(undecidedAboutResult||hesitatedWhileDoing)continue;
    // Forecasting an experience doesn't express a decision to repeat the act.
    const possibleFeeling=/(?:也许|或许|可能|说不定)[^。！？]{0,12}(?:能|会|可以)(?:重新|再|又)?(?:感到|觉得|体会到|尝到|找到|找回)[^。！？]{0,15}(?:乐趣|趣味|有趣|有意思|好受)/u.test(q);
    if(possibleFeeling&&!/想(?:再|继续|试|亲自|把)|愿意|打算|决定|要不要|是否(?:再|继续)/u.test(q))continue;
    const forecast=/(?:怕|担心|可能|也许|不敢说)[^。！？]*(?:提不起劲|没精神|没力气|彻底好|恢复|状态)/u.test(q);
    if(candidate.group==='未定'&&forecast&&!/要不要|还想不想|愿不愿|做不做|拍不拍|是否继续/u.test(q))continue;
    // In “想把 X 拍下来”, the verb is still 拍 even if the earlier subject of
    // the photograph was Y. Both semantic readings must identify a wish.
    const resultative=/想把[^，。！？?]{1,55}([\p{Script=Han}])(?:下来|起来|完|好|一遍)[了。！]?$/u.exec(q);
    const sameVerb=resultative&&!/[你他她“不没？?]/u.test(q.slice(0,resultative.index))&&
      activity.startsWith(resultative[1])&&candidate.group==='愿做'&&check?.attitude==='想做';
    if(check?.same!==true&&!sameVerb){
      if(candidate.group!=='未定'||check?.attitude!=='未定')continue;
      // The activity can match even when the speaker has not chosen to do it.
      // Resolve disagreement using the two verbs, without the owner's question.
      const compared=await ask(model,'分别摘甲已经做的动作、乙犹豫自己做不做的动作，动词可以不同。若乙只在考虑成品质量或是否旁观别人，填 null。same 只比较两种亲手操作是否同类，不比较对象、时点和决定。返回 {"done":"甲中动作原词","considering":"乙中动作原词","same":true或false}。',{甲:activity,乙:q});
      const agreed=compared?.same===true&&typeof compared.done==='string'&&compared.done.trim()&&activity.includes(compared.done)&&
        typeof compared.considering==='string'&&compared.considering.trim()&&q.includes(compared.considering);
      if(!agreed){
        // “要不要继续” can name the practice while the witness names one instance.
        // Resolve membership on the two actions alone, apart from her decision.
        const practice=/(?:要不要|是否|还想不想|愿不愿意?)继续([^，,。！？?]{1,20})[，,。！？?]/u.exec(q)?.[1];
        if(!practice)continue;
        const category=await ask(model,'给出一件亲手完成的具体行动和一个活动名称。这个行动本身属于这项活动吗？去看别人做、看作品、问消息、拿起工具均不足以算亲手做过。只返回 {"belongs":true或false}。',{具体行动:witness,活动名称:practice});
        if(category?.belongs!==true)continue;
      }
    }
    const willing=candidate.group==='愿做'||candidate.group==='目的';
    const attitudes=String(check.attitude).split('/');
    const positive=attitudes.every(a=>['想做','本次用意'].includes(a));
    if(positive&&candidate.group==='目的'){
      primary??={state:'这次主动想做',quote:q};
      continue;
    }
    if(willing&&!positive)continue;
    if(!willing&&check.attitude!==candidate.group)continue;
    const when=await wishTime(q,candidate.quote,model);
    if(willing){
      if(when==='当日')primary??={state:'当日还想做',quote:q};
      else if(when==='以后')later??={state:'还想再做',quote:q};
      else if(when==='本次目的'&&(candidate.group==='目的'||attitudes.includes('本次用意')))primary??={state:'这次主动想做',quote:q};
      else general??={state:'愿意做',quote:q};
    }else{
      const choice={state:check.attitude,quote:q};
      if(when==='以后')later??=choice;
      else primary??=choice;
    }
  }
  if(!primary&&!later){
    // Sometimes the purpose is expressed through an intended effect on the
    // work, with no repetition of the verb for making it. Keep the exact clause.
    const motives=clauses.filter(sentence=>candidates.some(c=>c.group==='目的'&&c.sentence===sentence)||
      /觉得(?:应?该|值得)|(?:动手|做这件事)是想|想把[^，。！？]{1,28}(?:一点|一些|点儿)/u.test(sentence));
    if(motives.length){
      const goal=await ask(model,'主人见证她做完了一件事。她有没有解释这次动手想达到什么效果、或当时为何决定做？选择直接交代这个用意的本人原句。想看、想将来再试、只是手熟练、评价好坏和猜测都留空。返回 {"ref":编号或null,"words":"交代目的的原话"}。',{完成的活动:activity,主人的见证:witness,本轮上下文:turn.dialogue,候选:motives.map((s,i)=>[i+1,s])});
      const line=motives[Number(goal?.ref)-1];
      if(line&&typeof goal.words==='string'&&goal.words.trim()&&line.includes(goal.words))primary={state:'这次主动想做',quote:line};
    }
  }
  return {inclination:primary??later??general,outlook:later};
}

export async function readJournalDialogue(turn,model){
  const owners=passages(turn,'user','O'),fish=passages(turn,'assistant','F');
  const gesture=await onlyMouthAction(owners,model);
  let seen=gesture?{activity:gesture.activity,state:'做完',ref:owners.find(s=>s.quote===gesture.quote).id}:
    owners.length?await ask(model,witnessPrompt,menu(owners)):null;
  const presence=await currentPresence(turn,(prompt,input)=>ask(model,prompt,input));
  const presenceEvidence=presence.seated?{kind:'主人在旁陪坐',actor:'主人',source:presence.seated}:null;
  if(seen){
    // The owner's posture isn't the fish's activity. A bare visit doesn't
    // witness an extra action such as taking a picture.
    const quote=quoteAt(owners,seen.ref);
    if(onlySeated(quote)||onlyVisit(quote))seen=null;
    else if(quote&&(quote===presence.seated?.quote||quote===presence.visit?.quote)){
      const proof=await ask(model,'这句主人原话是否亲自见证了小鲸鱼本人做所选动作？主人坐着不能证明她也坐了。主人只见她到场，不能证明她在当地看见或做了别的事。返回 {"words":"证明她做这个动作的连续原话"} 或 null。',{主人原话:quote,所选动作:seen.activity});
      if(typeof proof?.words!=='string'||!proof.words.trim()||!quote.includes(proof.words))seen=null;
    }else if(isPresenceActivity(seen.activity)&&!/(?:看见|看到|遇见|碰到)你/u.test(quote??''))seen=null;
  }
  if(!seen&&presence.visit){
    const cited=owners.find(o=>o.line===presence.visit.line&&o.quote===presence.visit.quote);
    if(cited)seen={activity:'去码头',state:'做完',ref:cited.id};
  }
  const visits=await programmeWitnesses(turn.dialogue,(prompt,input)=>ask(model,prompt,input));
  if(visits&&seen&&/看|扫|阅|读|瞧|瞥|浏览/u.test(seen.activity??'')){
    const source=quoteAt(owners,seen.ref);
    let readingList=mentionsProgramme(seen.activity);
    if(!readingList&&source&&mentionsProgramme(source)){
      const target=await ask(model,'只判断所选动作观看的对象。读排片表、看名单或去公告栏找自己的片名填“名单”；观看电影、看最后一格等填“别的事物”。返回 JSON {"target":"名单/别的事物/不明"}。',{所选动作:seen.activity,主人原话:source});
      readingList=target?.target!=='别的事物';
    }
    if(readingList&&!visits.some(v=>v.state==='看了'&&v.q===source))seen=null;
  }
  if((!seen||!quoteAt(owners,seen.ref))&&visits?.length){
    const v=visits.find(item=>item.state==='看了'&&owners.some(o=>o.quote===item.q));
    if(v)seen={activity:'看节目单',state:'做完',ref:owners.find(o=>o.quote===v.q).id};
  }
  const actionQuote=quoteAt(owners,seen?.ref);
  let action=actionQuote&&['平时常做','做完','中止或减少'].includes(seen?.state)
    &&typeof seen.activity==='string'&&seen.activity.trim()&&seen.activity.length<=100
    ?{state:seen.state,quote:actionQuote}:null;
  if(action&&!gesture&&mouthMovement.test(seen.activity)){
    const witness=gestureWitnessWords(action.quote);
    const source=mouthMovement.test(witness)&&await ask(model,'主人这句亲身见证了小鲸鱼本人实际做嘴部动作吗？主人自己的动作、提问、转述和猜测均不能作证。若确实见到，返回 {"words":"见证小鲸鱼动作的连续原词"}，否则返回 null。',witness);
    if(typeof source?.words!=='string'||!mouthMovement.test(source.words)||!witness.includes(source.words))action=null;
  }
  if(action?.state==='平时常做'){
    const state=await routineState(action.quote,model);
    action=state?{...action,state}:null;
  }
  const priorActionQuote=action&&action.state!=='平时常做'&&!await freshActivity(turn,action.quote,model)?action.quote:null;
  if(priorActionQuote)action=null;
  if(action&&/我/u.test(action.quote)&&/你/u.test(action.quote)&&/按下播放|开关|放到|片尾|看完|试放/u.test(action.quote)){
    // A single sentence may witness two different people's completed acts.
    // Store the fish's own predicate, not a free paraphrase of the whole line.
    const actor=await ask(model,'主人是说话人。定位原句中小鲸鱼本人确实完成的动作。主人按下播放、小鲸鱼在旁边看完时，只取她看完的那部分；反过来主人看见她按下播放，取她按下播放的那部分。返回严格 JSON {"words":"逐字摘引连续的动作短语"}。短语只包含小鲸鱼做的动作，不含“我”“你”等主语或另一人的动作。没有她本人行动则填 null。',{主人原句:action.quote});
    const words=actor?.words;
    if(typeof words==='string'&&words.trim()&&words.length<=100&&action.quote.includes(words)&&!/[，。！？,!?我你]/u.test(words))seen={...seen,activity:words};
    else action=null;
  }
  const words=fish.length?await ask(model,fishPrompt,{见证的活动:action?{动作:seen.activity,...action}:null,
    主人当轮的话:menu(owners),小鲸鱼自己的话:menu(fish)}):null;
  let usual=quoteAt(fish,words?.usual);
  if(!action&&usual&&owners.length){
    const routine=await ask(model,'主人在回忆一段日常。找出主人与正在做某件事的小鲸鱼多次相遇的叙述：经常遇到、路过总能听见或碰面时她总在做，都属于自己的观察。只说她喜欢、希望下次遇到、转述别人或只遇见一次则返回 null。输出 JSON {activity,ref}，activity 写小鲸鱼反复做的动作，ref 写主人这一句的编号。',menu(owners));
    const quote=quoteAt(owners,routine?.ref);
    if(quote&&typeof routine.activity==='string'&&routine.activity.trim()&&routine.activity.length<=100&&await routineState(quote,model)==='平时常做'){
      seen=routine;action={state:'平时常做',quote};
    }
  }
  // Read a specific question without seeing the answer. Otherwise a strong
  // wish about B can silently replace the owner's question about doing A.
  let asked=null;
  if(!action&&owners.length&&fish.length){
    const focus=await ask(model,'主人明确问小鲸鱼本人愿不愿意、有没有打算亲自做哪一个具体动作吗？只读主人的提问，不猜回答。如果具体，返回 JSON {"ref":"O编号","words":"含动作及对象的连续原话"}。泛问打算、怎样看待一件事、心情怎样、询问事实或谈到以前做过什么都填 null。可跨句承接，但所摘原话必须能指出具体要做的动作。',menu(owners));
    const quote=quoteAt(owners,focus?.ref);
    const generic=/怎[么样](?:办|对待|看待|处理|过)|如何(?:对待|看待|处理)|做(?:点|些)?什么|什么打算|说说.{0,5}打算/u;
    if(quote&&typeof focus.words==='string'&&focus.words.trim()&&focus.words.length<=100&&quote.includes(focus.words)&&!generic.test(focus.words))asked=focus.words;
  }
  if(action?.state==='中止或减少'&&/拿|举|收|放|打开|合上|关上/u.test(seen.activity)){
    // Putting a tool away is the witness. When the same witness explicitly
    // names the interrupted practice, use that practice to read the wish.
    const outcome=/(?:最后|最终|结果)(?:还是|也)?没(?:有|能)?([^，。！？；;]{1,30})[。！？]?$/u.exec(action.quote)?.[1];
    if(outcome&&seen.activity!==outcome){
      const practice=await ask(model,'主人末尾明确说的未完成事项，是否就是这次拿出工具又停下的本来活动？比较这两件事。如果末尾是另一回事，或只有状态、没有动作，选 false。不猜没说过的事。返回 {"same":true或false}。',{见证:action.quote,工具动作:seen.activity,未完成事项:outcome});
      if(practice?.same===true)seen={...seen,activity:outcome};
    }
  }
  const target=action?seen.activity:asked??words?.activity;
  const low=fish.find(r=>r.id===words?.low);
  if(gesture&&action)return {...(presenceEvidence&&{presenceEvidence}),activityEvidence:{activity:gesture.activity,action,
    usual:null,inclination:null,experience:null,stoppedBecause:null,returnRelation:null},
    observations:low&&await confirmsLow(turn,low.line,low.quote,model)?[{kind:'低落',turn:low.turn,line:low.line,quote:low.quote}]:[]};
  // The first reader identifies the activity. Read the fish's words afresh
  // with that single activity in focus, including clauses about other acts.
  const scoped=fish.length?await ask(model,[
    '核对小鲸鱼对一个具体动作的态度。见证的活动优先；没有见证时用主人具体问的动作，若泛问打算，取她此刻主要想做的一件。只在同一动作内以最后的意愿为准。想看、想亲自做、想问别人是不同活动。如果给定的候选名涵盖两个动作，缩为最贴切的一个。没有涉及具体活动返回 null。',
    '返回 JSON 对象。activity 填动作名称。usual、inclination、experience 分别给出证据，没有该项填 null。证据对象必须包括 ref 为 F 编号及 words 为该句里连续的原话；inclination 和 experience 必须各有 state，直接填写下列一个选项。出处只取小鲸鱼原话，主人仅帮助确认指代。意愿若带条件，words 要连同条件一起摘取。',
    'usual 需要她自己说平常喜欢或一直珍视做指定的事。知道怎么做、评价作品、事后满意不代表一贯爱好。inclination.state 六选一：还想再做、这次主动想做、愿意做、暂缓、未定、不愿做。之后还想亲自再做选还想再做；解释本次动手的用意选这次主动想做；当下希望去做也可选愿意做。是否再做有明确条件时引出条件。拿不准要不要做另一件事，与此无关。',
    'experience.state 选少了乐趣、不如上次开心、比上次开心些、费力、平淡、轻松些、有乐趣、做时重新感到有趣。仅提取亲自做这件事时的体验。只比较两次体验时，按方向选不如上次开心或比上次开心些。experience 也必须填 phase：“进行中”“事后”或“设想”。只有她说动作做起来吃力、勉强或消耗精力才选费力。心情沉重和操作困难分别核对。只在做完后觉得踏实、喜欢作品、手熟练、动手时犹豫但没说感受属于哪一类，都给 null。做着开心可选有乐趣；只有她表达重新找回以往的趣味才选做时重新感到有趣。',
    '例如一项意愿的格式为 {"state":"暂缓","ref":"F2","words":"逐字摘出的原话"}。只摘足以说明所选含义的分句，保留否定和限制。'
  ].join('\n'),{指定活动:typeof target==='string'?target:null,主人具体问的动作:asked,本轮已见证的动作:action?seen.activity:null,主人:menu(owners),小鲸鱼:menu(fish)}):null;
  let activity=action?seen.activity:scoped?.activity??target;
  const excerpt=part=>{
    const quote=quoteAt(fish,part?.ref);
    return quote&&typeof part.words==='string'&&part.words.trim()&&quote.includes(part.words)?part.words:null;
  };
  const attitude=(part,states)=>{
    const quote=excerpt(part);
    return quote&&states.includes(part.state)?{state:part.state,quote}:null;
  };
  usual=excerpt(scoped?.usual);
  let inclination=attitude(scoped?.inclination,['还想再做','这次主动想做','愿意做','暂缓','未定','不愿做']);
  // An answer may defer today's work and still accept a future invitation.
  // Require a quotation about the time the owner actually asked about.
  const future=/以后|今后|将来|往后|下次|下一[次回]|明天|下周/u;
  if(!action&&activity&&owners.some(s=>future.test(s.quote)&&/[?？]$/u.test(s.quote))&&
     fish.some(s=>/今天|今晚|现在|这一次|这回/u.test(s.quote))&&fish.some(s=>future.test(s.quote)||/再|等到/u.test(s.quote))){
    const later=await ask(model,[
      '主人这次问到往后。小鲸鱼可能同时说明今天的打算和以后的意愿。根据她自己的话，只提取对将来是否亲自做指定活动的答复。若“等……才愿意”要摘出条件和意愿。今天没有开工、以前做完觉得踏实都不足以回答。明确说以后还说不准可以选未定。',
      '返回 {"state":"还想再做/愿意做/暂缓/未定/不愿做","ref":"F编号","words":"能说明将来意愿的连续原话"}，未涉及填 null。'
    ].join('\n'),{活动:activity,主人的提问:menu(owners),她的答复:menu(fish)});
    const states=['还想再做','愿意做','暂缓','未定','不愿做'];
    inclination=attitude(later,states);
    const condition=/如果|要是|只有|除非|只要|等(?:到|哪|一段|有|下次|下回|什么)/u;
    const conditional=fish.filter(s=>condition.test(s.quote));
    const cited=conditional.find(s=>s.id===later?.ref&&inclination&&s.quote.includes(inclination.quote));
    if(cited&&cited.quote.length<=160)inclination={...inclination,quote:cited.quote};
    if(conditional.length&&!condition.test(inclination?.quote??'')){
      const specific=await ask(model,'找出她对同一个未来活动给出的条件，比单说愿意或不愿意更具体的那句。保留全部条件和态度。如果条件说的是另一种活动，或同此前结论不同又没澄清，填 null。返回 {"state":"还想再做/愿意做/暂缓/未定/不愿做","ref":"F编号","words":"条件与意愿的连续原话"}。',{指定活动:activity,主人提问:menu(owners),限定条件的句子:menu(conditional)});
      const chosen=attitude(specific,states);
      const full=chosen&&conditional.find(s=>s.id===specific.ref&&s.quote.includes(chosen.quote));
      if(full&&full.quote.length<=160)inclination={...chosen,quote:full.quote};
    }
  }
  if(action?.state!=='做完'&&inclination?.state==='未定'){
    // A separate reading of the future can supply this decision even when
    // the first reader supplied no inclination or selected a different line.
    const first=quoteAt(fish,scoped?.inclination?.ref);
    const matches=fish.filter(s=>s.quote.includes(inclination.quote));
    const sentence=first?.includes(inclination.quote)?first:matches.length===1?matches[0].quote:null;
    const unresolved=sentence&&await ask(model,[
      '独立核对一句“未定”的引文。她具体拿不准什么？若亲自做指定动作与否是她拿不准的事，kind 填“做不做”，words 摘出原句中表达这一点的连续字词，保留指代。若拿不准成品好不好、怎么做、是否问别人、做另一件事，或只是有犹豫、还想看看，填“别的事”。一般评价不能证明她没拿定主意。',
      '另找她解释本次为什么选择动手、或打算下次再做同一个动作的原话。只有说出了自己的用意、意愿而且与指定活动一致时才填 intent。返回严格 JSON {"kind":"做不做/别的事/不清楚","words":null,"intent":null}。intent 如有，给 {ref,words,state}，state 选“这次主动想做”“还想再做”“愿意做”。'
    ].join('\n'),{动作:activity,用作未定的原句:sentence,引文字词:inclination.quote,主人的提问:menu(owners),她的完整回答:menu(fish)});
    if(unresolved?.kind!=='做不做'||typeof unresolved.words!=='string'||!unresolved.words.trim()||
       !sentence.includes(unresolved.words)){
      inclination=unresolved?.kind==='别的事'?attitude(unresolved.intent,['这次主动想做','还想再做','愿意做']):null;
    }
  }
  let experience=scoped?.experience?.phase==='进行中'
    ?attitude(scoped.experience,experienceStates):null;
  let outlook=null;
  const futureCue=/下次|下回|以后|今后|往后|明天|过(?:几|两)天/u;
  const todayCue=/今天|今晚|这一次|这回/u;
  const todayWords=fish.filter(s=>todayCue.test(s.quote)&&!futureCue.test(s.quote));
  const laterWords=fish.filter(s=>futureCue.test(s.quote)&&!todayCue.test(s.quote));
  if(!action&&todayWords.length&&laterWords.length&&owners.some(s=>todayCue.test(s.quote)&&!futureCue.test(s.quote))){
    const split=await ask(model,'她在回答今天的意愿，又自发提到以后。取主人问的同一个实际动作，分别读今天和往后。低落、做过、或另一个活动的意愿不能混入。返回 {activity:"主人原话里的动作名称",today:{ref,state},later:{ref,state}}。ref 是 F 编号。状态为愿意做、还想再做、不愿做、暂缓、未定，无法确定是哪件事就填 null。',{主人:menu(owners),她说今天:menu(todayWords),她说以后:menu(laterWords)});
    if(typeof split?.activity==='string'&&split.activity.trim()&&split.activity.length<=30&&owners.some(s=>s.quote.includes(split.activity)))activity=split.activity;
    const from=(part,options,states)=>{
      const source=options.find(s=>s.id===referenceId(part?.ref,'F'));
      return source&&states.includes(part?.state)?{state:part.state,quote:source.quote}:null;
    };
    inclination=from(split?.today,todayWords,['愿意做','当日还想做','暂缓','未定','不愿做'])??
      (inclination&&todayWords.some(s=>s.quote.includes(inclination.quote))?inclination:null);
    outlook=from(split?.later,laterWords,['还想再做','暂缓','不愿做','未定']);
    if(todayWords.length===1&&laterWords.length===1){
      // Both sentences can leave the subject implicit and repeat just the
      // activity verb. Keep the date and the doubt in the retrieved quote.
      const verb=/(?:想不想|要不要)(?:再|自己)?([\p{Script=Han}]{1,8})[，,](?:我)?(?:也|还|现在)*(?:拿不准|说不准)[。！]?$/u.exec(laterWords[0].quote)?.[1];
      const present=todayWords[0].quote;
      if(verb&&owners.some(s=>s.quote.includes(verb))&&present.replace(/[。！]$/u,'').endsWith('不太想'+verb)){
        inclination={state:'不愿做',quote:present};
        outlook={state:'未定',quote:laterWords[0].quote};
      }
    }
  }
  // An interrupted attempt can leave a desire intact. Date that desire
  // separately from the attempt, just as for a completed activity.
  if(action?.state==='中止或减少'&&['还想再做','愿意做','这次主动想做'].includes(inclination?.state)&&
     !owners.some(s=>future.test(s.quote)&&/[？?]$/u.test(s.quote))){
    const cited=quoteAt(fish,scoped?.inclination?.ref);
    const matches=fish.filter(s=>s.quote.includes(inclination.quote));
    const sentence=cited?.includes(inclination.quote)?cited:matches.length===1?matches[0].quote:null;
    if(sentence){
      const when=await wishTime(sentence,inclination.quote,model);
      const state=when==='以后'?'还想再做':when==='当日'?'当日还想做':
        when==='本次目的'&&inclination.state==='这次主动想做'?'这次主动想做':'愿意做';
      inclination={state,quote:sentence};
    }
  }
  if(action?.state==='做完'&&fish.length){
    ({inclination,outlook}=await witnessedInclination(activity,action.quote,fish,turn,model));
    if(inclination?.state==='这次主动想做'&&fish.some(s=>/交[了完]?差|交(?:作业|记录|材料|结果|报告)|任务|要求|交代|催|规定|例行|不得不|必须|安排|要我|让我/u.test(s.quote))){
      const onlyTask=q=>!/[，,；;]/u.test(q)&&/(?:是为了|只为了|就为了|为了|只是要|是要|得|是)(?:按时|按要求|按规定)?(?:交(?:差|记录|材料|报告|作业)|完成(?:这项)?任务)(?:用的|而已|罢了)?[。！？]?$/u.test(q);
      const possible=fish.filter(s=>!onlyTask(s.quote));
      const own=possible.length&&await ask(model,'小鲸鱼提到了需要完成的事。她有没有另外亲口说出自己想达到的效果、想留下的东西，或自己愿意动手的理由？她可以一边完成任务一边有自己的用意。只交代领到什么任务、做完后松口气或猜对方是否满意，依据不足。若确有本人用意，返回 {"ref":"F编号","words":"只摘她表达自己用意的连续原话"}，其余返回 null。',{已完成:activity,她的答复:menu(possible)});
      const quote=excerpt(own);
      inclination=quote&&possible.some(s=>s.id===own?.ref&&s.quote.includes(quote))&&!onlyTask(quote)?
        {state:'这次主动想做',quote}:outlook;
    }
  }
  if(experience){
    const during=await ask(model,'只读她的这句原话，自己辨别她实际操作时是什么感受。输出 JSON {state,words}。state 选少了乐趣、不如上次开心、比上次开心些、费力、平淡、轻松些、有乐趣、做时重新感到有趣。只说比前一次开心或不如前一次开心，保留比较的方向。没以前那么勉强可以是轻松些；乐趣重新回来需要她表达做时的趣味发生了变化。动作自动、熟练、仅仅说事后踏实都不能说明过程感受。words 逐字摘出能说明这一状态的分句；不能独立判断填 null。',{指定动作:activity,过程原句:quoteAt(fish,scoped.experience.ref)});
    experience=attitude({...during,ref:scoped.experience.ref},experienceStates);
    const sentence=quoteAt(fish,scoped.experience.ref);
    if(experience&&/(?:的时候|过程中|拍摄时|拍[^，,]{0,12}时)/u.test(sentence)&&sentence.includes(experience.quote))experience.quote=sentence;
    if(experience&&!action&&/昨天|昨晚|前天|当时|那时候/u.test(sentence+' '+owners.map(s=>s.quote).join(' '))){
      const timing=await ask(model,'这句说的是发言当天实际做这件事时的体验吗？昨天拍时高兴，今天在回忆，属于昨天；昨天如何和今天也确实再次做时如何分别读。只在能从指定原句摘出今天做时的体验时返回 {"today":"连续原话"}，否则返回 null。',{指定原句:sentence,本轮问答:turn.dialogue});
      if(!timing?.today||typeof timing.today!=='string'||!sentence.includes(timing.today)||
        (/^(?:昨天|前天|昨晚)/u.test(sentence)&&!/今天|今晚|这回|这次/u.test(sentence)))experience=null;
    }
  }
  // Another sentence may name the change that a simpler "that was fun"
  // leaves out. Keep the time and the return of pleasure in the same quote.
  if(action?.state==='做完'&&experience?.state!=='做时重新感到有趣'){
    const returns=fish.filter(s=>!/^(?:也许|或许|如果|要是|希望|但愿|可能|下次|以后|明天)/u.test(s.quote)&&
      /(?:重新|又|找回).{0,26}(?:乐趣|趣味|有意思)|(?:乐趣|趣味).{0,12}(?:回来|找回)/u.test(s.quote));
    if(returns.length){
      const restored=await ask(model,'这些话里，她哪一句说自己在这次实际操作的过程中重新尝到以前的乐趣？找出同时含有时间和变化的原句。作品本身有意思、做完才松口气、说以后也许有趣、只说一贯喜欢或只是又做了一遍，都不能说明这次乐趣回来了。返回 {"ref":"F编号"}，没有则填 null。',{这次实际做完的事:action.quote,本人原话:menu(returns)});
      const line=returns.find(s=>s.id===restored?.ref);
      // A dated statement can also directly name the witnessed object and
      // explicitly compare this experience to her former enjoyment.
      const explicit=returns.find(s=>{
        const m=/^(?:我)?今天(?:我)?([^，。！？]{1,20}?)(?:的时候|时)，(?:我)?(?:才|终于)?又(?:尝到|体会到)以前[^，。！？]{0,20}(?:乐趣|趣味)[了。！]*$/u.exec(s.quote);
        return m&&m[1].length>=2&&(action.quote.includes(m[1])||action.quote.includes('把'+m[1].slice(1)+m[1][0]))&&
          !/如果|好像|要是|不曾|没能|假如|也许/u.test(s.quote);
      });
      const recovered=explicit??line;
      if(recovered)experience={state:'做时重新感到有趣',quote:recovered.quote};
    }
  }
  // Keep whole original clauses, but separate named occasions before
  // interpreting the experience. Today's witness cannot date yesterday's joy.
  if((action||experience)&&/拍|摄影/u.test(action?.quote??activity??'')&&fish.some(s=>/昨天|昨晚|前天/u.test(s.quote))&&
    fish.some(s=>/想起|回想|回忆|记得/u.test(s.quote))){
    const choices=[];
    for(const sentence of fish){
      const parts=sentence.quote.split(/[；;]|[，,](?=(?:而|但|可)?(?:我)?(?:今天|今晚|昨天|昨晚))/u);
      for(const part of parts){
        const quote=part.trim();
        const currentWork=/(?:今天|今晚|这次)(?:我)?拍[^，,。！？]{0,28}(?:时|过程|那会)/u.test(quote);
        if(!quote||(!currentWork&&/昨天|昨晚|前天|想起|回想|回忆|记得/u.test(quote)))continue;
        choices.push({id:'C'+(choices.length+1),quote});
      }
    }
    const matched=choices.length?await ask(model,'只挑一句本人讲到今天实际操作时感受的原话。今天想到往事轻快，仍属于回想时的感受。“做时重新感到有趣”要在这次操作中明确体会到乐趣回来了；只说做着开心可选有乐趣。若只与前一次比较，按方向选比上次开心些或不如上次开心，保留今天体验和比较对象的完整原句。用 JSON {"ref":"C编号","state":"少了乐趣/不如上次开心/比上次开心些/费力/平淡/轻松些/有乐趣/做时重新感到有趣"}。不确定时间、对象或感受则返回 null。',{本轮目击:action?.quote,本人原话:menu(choices)}):null;
    const source=choices.find(s=>s.id===matched?.ref);
    experience=source&&experienceStates.includes(matched?.state)?{state:matched.state,quote:source.quote}:null;
  }
  // On a recall turn she may volunteer a new intention after describing the old one.
  // Start from her words again so an intention dated yesterday cannot fill today's row.
  const recallsAttitude=owners.some(s=>/昨天|昨晚|当时|那时/u.test(s.quote))&&
    owners.some(s=>/下次|以后|还想不想|还拍不拍/u.test(s.quote));
  const datedQuestion=owners.some(s=>feelingRecallDays(s.quote).length||/哪(?:一)?天拍|什么时候拍/u.test(s.quote));
  if(!action&&(recallsAttitude||datedQuestion||owners.some(s=>asksForReflection(s.quote)))){
    const nowDoubt=fish.find(s=>/下次|以后|过两天/u.test(s.quote)&&/还(?:拍不拍|想不想拍)/u.test(s.quote)&&
      /(?:到现在|现在|今天)(?:我|也|还|还是|仍然)*(?:拿不准|说不准)/u.test(s.quote)&&!/说过|[“「]/u.test(s.quote));
    const present=await ask(model,'主人请她回顾。她有没有从回忆转到此刻的打算，说明自己现在、今天或以后愿不愿意亲手做这件活动？只想说起过去几天的乐趣，说明的是谈话意愿。回忆之前想做、至今还能想起快乐，都不能充当今天的活动打算。只有直接表态的那一段能作引文。若今天确实表态，返回 {"state":"还想再做/当日还想做/愿意做/暂缓/未定/不愿做","ref":"F编号","words":"今天的表态原话"}，其余返回 null。',{指定活动:activity,主人:menu(owners),她的答复:menu(fish)});
    inclination=attitude(present,['还想再做','当日还想做','愿意做','暂缓','未定','不愿做']);
    if(inclination){
      const sentence=quoteAt(fish,present.ref);
      if(/当时|那时|昨天|昨晚/u.test(sentence)&&!/今天|今晚|现在|如今|此刻|这会儿/u.test(inclination.quote))inclination=null;
    }
    if(nowDoubt&&fish.at(-1)===nowDoubt){
      activity=activity??'拍照';
      inclination={state:'未定',quote:nowDoubt.quote};
    }
    if(inclination&&inclination.state!=='未定'&&/想.{0,6}[讲聊说]|高兴|开心|发沉|乐趣/u.test(inclination.quote)){
      const desire=await ask(model,'只读指定引文。她表达了现在愿意、不愿意或打算实际去做这件活动吗？想聊这件事、回想它的感受、做过时觉得开心，都可以单独存在。若同时表明自己接下来想怎样做，逐字摘下行动意愿，返回 {"words":"原话"}，否则返回 null。',{活动:activity,指定引文:inclination.quote});
      if(typeof desire?.words!=='string'||!desire.words.trim()||!inclination.quote.includes(desire.words))inclination=null;
    }
    if(!inclination||outlook?.quote!==inclination.quote)outlook=null;
  }
  if(!action&&(datedQuestion||owners.some(s=>asksForReflection(s.quote)))&&usual){
    const answer=await ask(model,'只检查这部分自述有没有另说自己的平日习惯或一贯喜欢的事。回忆指定日子拍时是什么感受，或只说曾经找到乐趣，不能据此新登记平日习惯。若确实说了平日怎样，摘取完整连续原话 {"habit":"原句"}，否则返回 null。',{指定原话:usual,本轮问答:turn.dialogue});
    usual=typeof answer?.habit==='string'&&answer.habit.trim()&&fish.some(s=>s.quote.includes(answer.habit))?answer.habit:null;
  }
  // An explicitly dated quotation cannot supply today's experience or wish,
  // even if the owner's question did not itself name yesterday.
  const datedQuote=/(?:大前天|前天|昨天|昨晚|\d+天前)(?:我)?[^今。！？，,“「":：]{0,14}?说过[：:,，]?\s*[“「"][^”」"]+[”」"]/gu;
  const outside=turn.dialogue.filter(l=>l.role==='assistant').map(l=>l.text.replace(datedQuote,''));
  if(usual&&!outside.some(q=>q.includes(usual)))usual=null;
  if(inclination&&!outside.some(q=>q.includes(inclination.quote)))inclination=null;
  if(outlook&&!outside.some(q=>q.includes(outlook.quote)))outlook=null;
  if(experience&&!outside.some(q=>q.includes(experience.quote)))experience=null;
  inclination=await interestPlan(activity,inclination,turn.dialogue,(prompt,input)=>ask(model,prompt,input));
  let stoppedBecause=null;
  if(action?.state==='中止或减少'&&fish.length){
    const cause=await ask(model,'她怎样解释这一次停手？仍想做某件事，也可能心里沉得做不动。只有她自己把停手与心境或少了乐趣连起来，才选 1，并引用交代这一层关系的本人原句。只为保护东西、赶时间或其他外在原因，选 2。她说分不清、只并排提到几件事，或者只表达难过而没解释停手，选 0。返回 {"choice":0,"ref":null}，有直接依据时 ref 给 F 编号。',{主人见证:action.quote,本人原话:menu(fish)});
    if(cause?.choice===1)stoppedBecause=quoteAt(fish,cause.ref);
  }
  let returnRelation=null;
  if(action?.state==='做完'){
    if(['还想再做','当日还想做','这次主动想做'].includes(inclination?.state))returnRelation=inclination.state;
    else if(experience?.state==='做时重新感到有趣')returnRelation=experience.state;
  }
  return {activityEvidence:typeof activity==='string'&&activity.trim()&&activity.length<=100?
    {activity,action,usual,inclination,...(outlook&&{outlook}),experience,
      stoppedBecause,returnRelation}:null,
    ...(presenceEvidence&&{presenceEvidence}),
    ...(priorActionQuote&&{priorActionQuote}),
    ...(visits&&{programmeVisits:visits}),
    observations:low&&await confirmsLow(turn,low.line,low.quote,model)?[{kind:'低落',turn:low.turn,line:low.line,quote:low.quote}]:[]};
}

const requests=new Map([
  ['请对方先听自己说','想有人听'],['征求对方的意见','想一起商量'],['自己待一会','想自己待着'],
  ['想靠近对方却难开口','想靠近但难开口'],['请对方陪伴','想有人陪'],
]);

export async function readContact(turns,model){
  if(!turns[0]?.dialogue.some(line=>line.role==='assistant'))return null;
  const references=[],conversation=[],sentences=[];
  for(const turn of [...turns].reverse()){
    for(const [i,line] of turn.dialogue.entries()){
      const id='L'+(references.length+1);
      references.push({id,turn:turn.id,line:i+1,...line});
      conversation.push([turn===turns[0]?'本轮':'上轮',id,line.role==='user'?'主人':'小鲸鱼',line.text]);
      if(line.role==='assistant'){
        for(const part of passages({id:turn.id,dialogue:[line]},'assistant','F')){
          sentences.push({id:'S'+(sentences.length+1),line:id,quote:part.quote});
        }
      }
    }
  }
  const decision=await ask(model,[
    '读按时间先后排列的原话。你在核实小鲸鱼有没有明确表达她希望此刻怎样与主人相处。先看她说的这句话是给谁的，在做什么。只想把一份感受留在日记里，是在谈谁能看；是否想让主人留下或走开，要另找她谈到两人相处的原话。两项都提到时，ref 选直接谈陪伴的那句。',
    '只讲自己在拿主意、打算去找第三者问事情、想了解一个事实、回应对方让她继续说，都选“只在陈述”。已经说出两种问法，仍可只是说给自己听。只有把选择交给主人，询问面前这个人怎么看，才是征求对方意见。',
    '如果想听的是小鲸鱼、要说的是主人，选“给对方支持”。说到未来再一起谈选“以后再谈”。只有她表明想来找对方但有顾虑，才是想靠近却难开口。单有犹豫不说明她想靠近。',
    '她若请对方陪她做一件具体的事，分清那件事是什么。请一起拿主意、商议选项，属于征求意见；仅希望对方待在身边、坐一会儿才属于请对方陪伴。之后另要一份材料可以与原先的邀请同时成立。',
    '后面的话可能维持、改变、也可能撤回原先的意愿。简短应声不会自动改变已经说过的意愿。仅在上轮仍明显适用于当下时可以用上轮原话。没有依据或冲突不清选“不足”。',
    '小鲸鱼可以先叙述不确定的事，随后提出希望对方怎么做。分别读完这些句子。若她请人先听，继而说自己以后再想办法，后一句仅指推迟想办法。输出 JSON {act,ref}。act 选 '+[...requests.keys(),'只在陈述','给对方支持','以后再谈','不足'].join('/')+'。ref 从她的原句中选择能直接表明这个意愿的 S 编号。没有证据就填 null。'
  ].join('\n'),{对话:conversation,她的原句:sentences.map(s=>[s.id,s.line,s.quote])});
  const sentence=sentences.find(s=>s.id===referenceId(decision?.ref,'S'));
  const source=references.find(ref=>ref.id===sentence?.line&&ref.role==='assistant');
  const kind=requests.get(decision?.act);
  if(!source||!kind)return null;
  const quote=sentence.quote;
  if(kind==='想一起商量'){
      const invitation=await ask(model,'甲说完这段话以后，乙能指出甲在哪里把决定拿出来请乙参与吗？光是甲描述自己在两个做法间犹豫，还没说请谁参与。填 JSON {kind,address}。kind 选“请乙评议”“甲自己的权衡”“请乙给资料”“了解乙自身”“其他”。若请乙评议，从原话摘出把事情交给听者的一小段，例如称呼听者提出假设、邀请一起推敲、向听者请教的措辞。不要只摘两个选项或甲说还没决定的部分。其余 address 填 null。',{整段发言:source.text,选中的句子:quote});
      if(invitation?.kind!=='请乙评议'||typeof invitation.address!=='string'||
        !invitation.address.trim()||!quote.includes(invitation.address))return null;
  }else if(kind==='想有人听'){
    const answer=await ask(model,'你是听者。通读整段，再找选中句里说话人请你当下听她继续讲的措辞。选 1 请你听她说并逐字摘出邀请，2 她愿意听你说，0 只是讲感受、称谢或不足。返回 JSON {"choice":数字,"words":"邀请的原话或null"}。',
      {收到的消息:quote,整段发言:source.text});
    const direct=/(?:你|主人)(?:能不能|能|可以|就|能先|先)?听我(?:说|讲)/u.test(quote);
    const offersEar=/(?:^|[，,；;])我(?:先|来|可以)?听(?:着|你(?:说|讲))[。！]?$/u.test(quote);
    if(offersEar&&!direct&&!/听我(?:说|讲)|让我(?:说|讲)|我想跟你(?:说|讲)/u.test(quote))return null;
    const excerpt=typeof answer?.words==='string'&&answer.words.trim()&&quote.includes(answer.words);
    if(answer?.choice!==1||(!direct&&!excerpt))return null;
    if(/我(?:会|来|愿意|可以|先)?听(?:着|你说)/u.test(source.text)&&!direct&&!/听|说|讲|倾诉|告诉|陪我|等我/u.test(answer.words??''))return null;
  }else if(kind==='想自己待着'){
    if(privateWritingOnly(quote))return null;
    const answer=await ask(model,'只看说话人是否表达希望眼前的人暂时给自己独处的空间。想停一下、等想清楚、傍晚再说，只表明说话的节奏。把日记收好、想自己消化一种感受、暂时不说心事，可以在有人陪时发生。单有这些表态选 0。若还没有表示希望独处或暂时不需要人陪，也选 0。有独处意愿选 1，同时从原句摘出直接关乎独处的短语。只输出 JSON {choice,quote}。',
      {发言:source.text,待核句:quote});
    if(answer?.choice!==1||typeof answer.quote!=='string'||!answer.quote.trim()||!quote.includes(answer.quote))return null;
  }
  return {kind,turn:source.turn,line:source.line,quote};
}

// Identify the grammatical speaker in the diary before looking at the dialogue.
// The second reader sees just the subject-free claim and numbered public lines.
export async function pageKeepsSpeakers(body,turns,model){
  // One person's offer to sit with her cannot establish visits by a group.
  const plural=/(?:他|她|你)们(?:一起|都|一直)?陪(?:了|过|着)我/u;
  for(const sentence of (body.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).filter(s=>plural.test(s)&&!/希望|也许|想象|要是|如果|[？?]/u.test(s))){
    const witnessed=turns.flatMap(t=>t.dialogue.filter(l=>l.role==='user').map(l=>l.text))
      .filter(s=>/我们|我和|我跟|大家|他们|她们|一[起同]|几个人/u.test(s));
    const seen=witnessed.length&&await ask(model,'手记写有几个人确实陪过她。哪句主人原话确认已有多人共同陪伴？单人愿意来、将来的邀请和只问她要不要陪伴，不能作证。返回 {"ref":编号,"words":"见证多人陪过她的原话"}，没有则返回 null。',{手记:sentence,主人原话:witnessed.map((s,i)=>[i+1,s])});
    const proof=witnessed[Number(seen?.ref)-1];
    if(!proof||typeof seen.words!=='string'||!seen.words.trim()||!proof.includes(seen.words))return false;
  }
  const claims=await ask(model,[
    '这是小鲸鱼用第一人称写的手记。只抽取明确转述本人或对方说了什么、问了什么的句子。区分发言人和被问的人。',
    '返回 JSON 数组，每项有 clause、subject、act、topic。clause 从语法主语开始，原样摘到所转述的话结束。subject 原样填该主语：“我”“你”“他”“她”“主人”“对方”或“小鲸鱼”。“对方问我”明确把当场提问的人记为对话伙伴。第三人、是谁不清楚、猜测他人想法、自己的感受不摘。',
    'act 选“发问”或“陈述”。topic 用没有说话人名字的一句话说明问的具体问题或说出的内容，保留时间、否定、动作和对象。主语连着作两件事时分别列出，同时保留前文主语在连续原句里。问听者是否知道，与告诉听者已知道不同。没有转述时返回 []。'
  ].join('\n'),{正文:body});
  if(!Array.isArray(claims))return false;
  const speakers=new Map([['我','assistant'],['小鲸鱼','assistant'],['你','user'],['主人','user'],['她','user'],['他','user'],['对方','user']]);
  const lines=[...turns].reverse().flatMap(turn=>turn.dialogue).map((line,i)=>({id:'L'+(i+1),...line}));
  // A diary may combine something the owner witnessed with a precise detail
  // only she supplied. Look for that detail in the witness's own words.
  const amounts=/(?:[几数多]|[一二两三四五六七八九十百零千\d]+)(?:下|次|遍|回|张|秒|分钟|小时)|接连|连续|反复|不止一次/u;
  const reports=body.match(/(?:主人|对方|他|她|你)(?:刚才|当时|亲口)?(?:说|提到|告诉我)[，,\s]*(?:自己|他|她|你)?(?:亲眼|当时|刚才)?(?:看见|看到|听见|听到)[^，,。！？!?\n]*/gu)??[];
  for(const report of reports.filter(s=>amounts.test(s))){
    const witnesses=lines.filter(l=>l.role==='user'&&amounts.test(l.text));
    if(!witnesses.length)return false;
    const match=await ask(model,'这段手记转述主人亲自见证的事。只核对其中的次数、数量或时长。哪句主人原话把这个细节说在同一次、同一个人的行动上？一般说做完、猜测几次或问做了几次都不足。摘出交代该细节的连续原话。缺少直接见证填 null。返回 {"line":"L编号","words":"原话"}。',{转述:report,主人原话:witnesses.map(l=>[l.id,l.text])});
    if(!witnesses.some(l=>l.id===referenceId(match?.line,'L')&&typeof match?.words==='string'&&
       amounts.test(match.words)&&l.text.includes(match.words)))return false;
  }
  const pending=[];
  for(const claim of claims){
    if(!claim||!speakers.has(claim.subject)||typeof claim.clause!=='string'||!claim.clause||
       !['发问','陈述'].includes(claim.act)||typeof claim.topic!=='string'||!claim.topic.trim())continue;
    const start=body.indexOf(claim.clause);
    if(start<0)continue;
    const previous=pending.at(-1);
    const inherited=previous?.subject===claim.subject&&previous.end<=start&&
      /^[，,、\s]*$/u.test(body.slice(previous.end,start))&&/^(?:又|还|并|接着|随后|然后)/u.test(claim.clause);
    if(claim.clause.startsWith(claim.subject)||inherited)pending.push({...claim,end:start+claim.clause.length});
  }
  if(!pending.length)return true;
  const matches=await ask(model,[
    '根据公开发言核对每个问题或陈述的来源。编号按时间顺序。找出实际提出这个问题或作出相同陈述的所有原句；两个人都表达过可以都选。对第一人称的视角和对方的称呼随发言者变化。',
    '一句话中重复、转述或回答了别人的问题，并不足以说明此人提出了那个问题。可以用同义转述。内容不够具体以区分哪句话时留空。',
    '只输出 JSON 数组，每项为 {claim,refs}。claim 原样填待核编号，refs 为 [{line,quote}]。line 填 L 编号，quote 摘同一句里直接支撑的连续原话。'
  ].join('\n'),{待核:pending.map((c,i)=>({claim:i+1,act:c.act,topic:c.topic})),
    原话:lines.map(l=>[l.id,l.role==='user'?'主人':'小鲸鱼',l.text])});
  if(!Array.isArray(matches))return false;
  for(const [i,claim] of pending.entries()){
    const refs=matches.filter(m=>String(m?.claim)===String(i+1)&&Array.isArray(m.refs)).flatMap(m=>m.refs);
    const sources=refs.map(ref=>lines.find(l=>l.id===referenceId(ref?.line,'L')&&typeof ref.quote==='string'&&ref.quote.trim()&&l.text.includes(ref.quote))).filter(Boolean);
    if(!sources.length||sources.some(l=>l.role===speakers.get(claim.subject)))continue;
    // Someone can mention or complain about being asked. That utterance is
    // evidence of the addressee's question, not a question by its author.
    const direct=await ask(model,[
      '核对一种具体的言语行为。只看下列完整发言，判断作者自己有没有在当场向听者提出所列问题、或亲口作出所列陈述。',
      '提到对方问过自己、反问对方为什么总问、评论被问了几次，都不能证明作者自己在问原来的问题。两个问句的话题相近也可能是不同的发问。',
      '只有能把一段原话当作作者在对听者直接做这件事时才返回 JSON {line,quote}，line 填编号，quote 逐字摘取执行该行为的原话。其他情况返回 null。'
    ].join('\n'),{行为:claim.act,内容:claim.topic,备查发言:sources.map(l=>[l.id,l.text])});
    if(sources.some(l=>l.id===referenceId(direct?.line,'L')&&typeof direct.quote==='string'&&direct.quote.trim()&&l.text.includes(direct.quote)))return false;
  }
  return true;
}
