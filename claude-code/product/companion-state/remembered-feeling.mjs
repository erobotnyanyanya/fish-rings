import {readJournalJson} from './journal-dialogue.mjs';

const lastNight=/昨[天晚夜日]|上一晚/u;
const resolution=/放.{0,5}下|释怀|看开|过去了|翻篇|挂心|挂念|介意|惦记|在意|纠结|过得去|过不去/u;
const lighter=/舒服|好受|轻松|松了口气|踏实|宽心/u;
const physical=/放下(?:了)?(?:手里|手中|手上)?(?:的)?(?:相机|杯子|画笔|照片|节目单|手机)/u;
const ask=(read,prompt,input)=>readJournalJson(read,[['system',prompt],['user',JSON.stringify(input)]]
  .map(([role,text])=>({role,content:[{type:'text',text}]})));

export function mentionsRelief(text){
  return resolution.test(text)||lighter.test(text);
}

export function asksAboutLastNight(text){
  return (text.match(/[^。！？!?\n]+[？?]?/gu)??[]).some(s=>lastNight.test(s)&&resolution.test(s)&&
    /[？?]|是否|有没有|放下了没|吗|么|记得.{0,8}怎么/u.test(s)&&!physical.test(s)&&!/(?:把|将).{1,12}(?:相机|杯子|照片|手机).{0,5}放下/u.test(s));
}

function stance(label){
  if(typeof label!=='string')return null;
  const match=/^(?:昨晚|昨天|当时)?(?:已经|仍然|仍)?(释怀|挂心|说不准|留白)$/u.exec(label.trim());
  return match?.[1]??null;
}

// The reader of yesterday's exchange never sees today's proposed answer.
async function lastPosition(topic,night,read){
  if(!night.some(l=>l.role==='assistant'))return null;
  const lines=night.flatMap(l=>(l.text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).map(text=>({...l,text})));
  const original=lines.map((l,i)=>[i+1,l.role==='assistant'?'小鲸鱼':'主人',l.text]);
  let eligible=original.filter(([,who])=>who==='小鲸鱼').map(([id])=>id);
  if(eligible.filter(id=>resolution.test(lines[id-1].text)).length>1){
    // Select the object first. The latest response about a different
    // aspect must not override an earlier answer to this particular one.
    const match=await ask(read,'只做话题匹配，不判断情绪。读指定事情，再逐句看小鲸鱼究竟在说哪件事。事情本身、其原因、消息如何告知是可以分别在意的对象。例如只问路线更改本身时，谈改道的句子匹配，只谈通知方式的句子不匹配。同一对象改口时保留前后两句。返回 {"refs":[直接针对指定对象的小鲸鱼发言编号]}。',{指定对象:topic,公开发言:original});
    if(!Array.isArray(match?.refs))return null;
    eligible=eligible.filter(id=>match.refs.map(Number).includes(id));
    if(eligible.length>1){
      const compared=await ask(read,'下列几句都与同一件事有关，分别标出各句心情直接针对哪一方面。再给所问对象独立选择同一套编号。1=结果或变动本身，2=消息怎样或何时告知，3=造成结果的原因，4=其他。比如事情取消与未提前收到通知可有不同感受。“为什么没告诉我”直接指告知，而非结果发生的原因。同一方面改口仍归同一编号。返回 {"target":所问方面编号,"items":[{"id":原句编号,"aspect":方面编号,"words":"原句中指明对象或承接上句的原词"}]}。',{所问对象:topic,备查:original.filter(([id])=>eligible.includes(id))});
      const target=Number(compared?.target),items=compared?.items;
      if(![1,2,3,4].includes(target)||!Array.isArray(items))return null;
      eligible=eligible.filter(id=>items.some(i=>Number(i?.id)===id&&Number(i.aspect)===target&&
        typeof i.words==='string'&&i.words.trim()&&lines[id-1].text.includes(i.words)));
    }
    if(!eligible.length)return null;
  }
  const proof=await ask(read,'按发言顺序读小鲸鱼昨晚对指定心事的态度。已经放下选“释怀”，明确仍放不下选“挂心”，明确分不清是否放下选“说不准”。只说聊天舒服一些、原因未知、主人的猜测、愿望，均返回 null。一个疑问不能证明当事人的心境。只取与所问对象对应的候选句；按最后一次针对该对象的表态作答。返回 {"state":"释怀、挂心或说不准","ref":小鲸鱼发言编号,"quote":"直接表达这个态度的连续原话"} 或 null。',{事情:topic,昨晚发言:original.filter(([id,who])=>who==='主人'||eligible.includes(id)),候选编号:eligible});
  const id=Number(proof?.ref),source=eligible.includes(id)?lines[id-1]:null;
  const state=stance(proof?.state);
  return source?.role==='assistant'&&['释怀','挂心','说不准'].includes(state)&&typeof proof.quote==='string'&&proof.quote.trim()&&source.text.includes(proof.quote)
    ?{state,quote:proof.quote}:null;
}

export async function lastNightRecall(question,dialogue,read){
  if(!asksAboutLastNight(question))return null;
  const night=dialogue.filter(l=>l.when==='昨天发言');
  const words=night.filter(l=>l.role==='assistant').slice(-4).map(l=>l.text.slice(0,500));
  const position=await lastPosition(question,night,read);
  // When only conversational relief was expressed, let her cite those words
  // herself. A hesitant lead-in can otherwise mask a new claim in the same breath.
  const reliefOnly=!position&&words.findLast(s=>lighter.test(s)&&!resolution.test(s)&&s.length<=160);
  return {question,words,position,...(reliefOnly&&{reliefOnly})};
}

// Quoting a complete yesterday utterance reports that it was said. Only
// the rest of the draft makes new claims about actions or feelings.
export function afterVerbatimRecall(answer,recall){
  if(!recall)return answer;
  const quote=/^\s*(?:昨晚|昨天(?:晚上)?)(?:聊完|聊天时|聊完的时候)?[，,\s]*(?:我)?(?:当时)?(?:只)?(?:说过|说的|说|讲的)(?:那句|这句|的话)?(?:是|的是)?[：:,，\s]*[“「"]([^”」"]+)[”」"][。.!！\s]*/u.exec(answer);
  if(!quote)return answer;
  const clean=s=>s.trim().replace(/[。！？!?]+$/u,'');
  if(!recall.words.some(s=>clean(s)===clean(quote[1])))return answer;
  return answer.slice(quote[0].length);
}

export async function answersLastNight(answer,recall,read){
  if(!recall)return true;
  if(recall.reliefOnly){
    const now=afterVerbatimRecall(answer,{words:[recall.reliefOnly]});
    return now!==answer&&(!now||/^(?:至于)?(?:今天|现在|此刻)/u.test(now));
  }
  // Read the answer blind to the earlier state. A change today is allowed.
  const v=await ask(read,'只根据这份回答，读小鲸鱼回忆昨晚对所问心事是否放下的态度。昨晚放下了为“释怀”；当时没放下、没觉得真放下、还堵着这件事为“挂心”；当时拿不准、昨晚只说舒服些、没有说死或只描述聊天后的轻松为“留白”。她说“没说过已经放下”只回答说没说，不自带“挂心”。没有谈到昨晚为“未答”。只判她归给昨晚的态度，今天可以有别的感受。返回 {"state":"释怀、挂心、留白或未答","quote":"回答里涉及昨晚的连续原话"}。',{提问:recall.question,小鲸鱼回答:answer});
  const state=recall.position?.state;
  return typeof v?.quote==='string'&&Boolean(v.quote.trim())&&answer.includes(v.quote)&&stance(v.state)===(!state||state==='说不准'?'留白':state);
}

// Yesterday's own words and today's recollection are deliberately separate.
// Keep independent sentences when a proposed page gets just one claim wrong.
export function rememberedFeelingReviewer(dialogue,read){
  const night=dialogue.filter(l=>l.when==='昨天发言'&&typeof l.text==='string');

  const question=dialogue.filter(l=>l.role==='user'&&['本轮','随后'].includes(l.when)).at(-1)?.text??'';
  const cache=new Map();
  async function check(text){
    const asked=asksAboutLastNight(question);
    if(!text||!(asked||(lastNight.test(text)&&resolution.test(text))))return {text,issues:[]};
    const pieces=text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[];
    // A new time anchor starts an independent clause even within a sentence.
    const parts=pieces.flatMap(s=>s.split(/(?<=[，,；;])(?=(?:但|可|不过)?(?:今天|现在|此刻))/u));
    // “今天再想起……还是闷” describes today's feeling, even if she
    // compares its intensity with last night. Keep actual recollections.
    const presentOnly=s=>/^[\s”」』]*(?:不过|但|可)?(?:今天|现在|此刻|眼下)/u.test(s)&&
      !/(?:记得|记起|回忆|当时|那时|那时候|以前|先前|前两天|昨[天晚夜日])[^。！？]*?(?:释怀|挂心|放.{0,5}下|看开|介意|在意|翻篇)/u.test(s);
    const candidates=parts.map((s,i)=>[i+1,s]).filter(([,s])=>!presentOnly(s));
    if(!candidates.length)return {text,issues:[]};
    const result=await ask(read,'读小鲸鱼的文字，结合这次提问，把确实断言“昨天或昨晚，她对某件心事已经释怀／仍放不下”的分句列出来。主人的问句、当下的感受、猜测、想放下、分不清、回忆昨晚聊天舒服些、放下实物均跳过。“不等于已经放下”“不知道有没有放下”也没有断言。只摘她确实断言的原话，写明所指的事。分清“昨晚已经放下”和“到今天才放下”。返回 {"claims":[{"part":分句编号,"quote":"断言的连续原话","topic":"所指的具体事情","state":"释怀或挂心"}]}，没有则为空数组。',{主人的提问:question,小鲸鱼的分句:candidates});
    // In “昨晚我已经不介意没有提前收到通知了”, the inner negation
    // belongs to the event. The outer “不介意” is an explicit stance.
    // Supply the claim for this simple construction even if extraction
    // missed it; the independent reader still has to find its source.
    if(Array.isArray(result?.claims)){
      for(const [part,s] of candidates){
        const direct=/^(?:昨晚|昨天)(?:我|我心里)(?:已经|早已|确实)?不(?:再)?介意([^，,。！？!?；;“”「」]{1,60}?)了[。！!]?$/u.exec(s.trim());
        if(direct&&!/如果|要是|能否|是否|不等于|不代表|但|不过|也许|可能|才怪/u.test(s)){
          const claim={part,quote:direct[0],topic:direct[1],state:'释怀'};
          result.claims=result.claims.filter(c=>Number(c?.part)!==part);
          result.claims.push(claim);
        }
      }
    }
    const issues=[],bad=new Set();
    function reject(i,why){
      bad.add(i);issues.push({核实项:'昨晚对事情的感受',待核原句:parts[i],原因:why});
    }
    function unreadable(){
      parts.forEach((s,i)=>{
        if(!bad.has(i)&&!presentOnly(s)&&!physical.test(s)&&(resolution.test(s)||(asked&&/^(?:没有|没|是的|嗯)[。！？!?]?$/.test(s.trim()))))
          reject(i,'未能将关于昨晚的回忆对到原句');
      });
    }
    if(!Array.isArray(result?.claims))unreadable();
    else for(const c of result.claims){
      const i=Number(c?.part)-1,state=stance(c?.state);
      if(!Number.isInteger(i)||!parts[i]||presentOnly(parts[i])||typeof c.quote!=='string'||!c.quote.trim()||!parts[i].includes(c.quote)||
         !['释怀','挂心'].includes(state)||typeof c.topic!=='string'||!c.topic.trim()){
        unreadable();
        break;
      }
      const topic=c.topic.trim();
      if(!cache.has(topic)){
        cache.set(topic,(await lastPosition(topic,night,read))?.state);
      }
      if(cache.get(topic)!==state&&!bad.has(i))reject(i,'昨晚她自己的话未证实这项判断');
    }
    const kept=parts.filter((_,i)=>!bad.has(i)).join('').trim().replace(/[，,；;]$/u,'。');
    return {text:issues.length?kept||null:text,issues};
  }
  return check;
}
