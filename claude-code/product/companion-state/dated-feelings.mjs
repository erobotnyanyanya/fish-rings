import {askJournal,relativeDays} from './journal-dialogue.mjs';
export {feelingRecallDays} from './journal-dialogue.mjs';

export function datedFeelingSources(ages,lines){
  return ages.map(age=>{
    const when=age===1?'昨天发言':age+'天前发言';
    const selected=lines.filter(l=>l.when===when&&['user','assistant'].includes(l.role)&&typeof l.text==='string'&&l.text.length<=900);
    return {天前:age,当日公开发言:selected.slice(-8).map(l=>({谁:l.role==='user'?'主人':'小鲸鱼',原话:l.text}))};
  });
}

export const datedFeelingGuide='主人问几个指定日子的心情。逐日看当时谁说了什么，感受用自己那天的自述，动作另看见证。发言中的“今天”指发言当日。哪一天没有对应发言，那天可以只说想不起来或暂时不想聊。连拍没拍、有没有聊过都可能不知道；避免用“拍船那会儿”给空白日补出一次经历。用平常说话的口吻回答。';

// Only standalone statements about remembering or choosing to talk.
export function plainUncertainty(text){
  const subject='(?:(?:那|这)(?:两|几)天(?:的|具体)?(?:是什么心情|什么感受|心情|感受)?[，, ]*)?';
  const expression='(?:我)?(?:现在|一时|真的|还真|有点|确实|也|暂时|实在|不太|都)*(?:想不(?:太)?起来|记不(?:太)?清|记不起来|记不得|没有印象|没印象|不记得|想不真切|记不真切|不知道|不太记得|说不太清|说不准|说不清|不想(?:说|谈|聊))(?:楚|了)?(?:那天|当时)?(?:的心情|是什么心情|的感受|什么感受)?(?:了)?';
  return new RegExp('^'+subject+expression+'[。！!?？]*$','u').test(text.trim());
}

// Last retry. The model may quote something she really said on that date,
// answer that she cannot remember, or leave the reply unsent.
export async function chooseDatedWords(days,question,call,corrections=[]){
  const options=days.map(day=>{
    const quotes=day.当日公开发言.filter(l=>l.谁==='小鲸鱼').flatMap(l=>l.原话.match(/[^。！？!?\n]+[。！？!?]?/gu)??[])
      .map(q=>q.trim()).filter(q=>q.length<=160&&!/[“”「」？?]/u.test(q));
    const choices=quotes.map(words=>({kind:'当日原话',words}));
    for(const {draft} of corrections){
      const hits=relativeDays(draft);
      for(const [i,hit] of hits.entries()){
        if(hit.age!==day.天前)continue;
        const parts=draft.slice(hit.end,hits[i+1]?.start).split(/[，,；;。！？!?…\n]/u).map(q=>q.trim());
        const words=parts.find(plainUncertainty);
        if(words&&!choices.some(c=>c.words===words))choices.push({kind:'本轮记不清或不想谈',words});
      }
    }
    return {age:day.天前,choices:choices.map((c,i)=>({...c,ref:i+1}))};
  });
  const prompt='按每一个指定日期选择小鲸鱼愿意表达的内容。各日的 ref 单独从 1 开始。只选能说明她当时心情的本人原话，或本轮表示不记得、不想谈的短句。选已有字句时只需给该日 age 和 ref。没有合适选项时 ref 填 null，words 用自己的一句简短话表达记不清或暂时不想谈，不解释原因。如果不想回应可以返回 null。输出 JSON {"days":[{"age":天前数字,"ref":编号或null,"words":文字或null}]}。';
  const picked=await askJournal(async wire=>(await call('low',wire)).text,prompt,{主人提问:question,可以选择的原句:options});
  if(!Array.isArray(picked?.days)||picked.days.length!==days.length)return null;
  const parts=[];
  for(const {age,choices} of options){
    const part=picked.days.find(r=>r?.age===age),choice=Number.isInteger(part?.ref)?choices[part.ref-1]:null;
    const date=['今天','昨天','前天','大前天'][age]??age+'天前';
    if(choice?.kind==='当日原话')parts.push(date+'我说过：“'+choice.words+'”');
    else{
      const words=choice?.words??part?.words;
      if(typeof words!=='string'||!plainUncertainty(words))return null;
      parts.push(date+'，'+words.trim().replace(/[。！？!?]+$/u,'')+'。');
    }
  }
  return parts.join('');
}

// A missing record supports uncertainty. A specific recollection needs a
// source for that day, even if a neighbouring day describes the same hobby.
export async function checkDatedFeelings(text,days,read,needAnswer=false){
  if(!text||!days.length)return null;
  // A plain refusal or failure to remember makes no historical claim.
  if(plainUncertainty(text))return null;
  const hits=relativeDays(text);
  // A short dated answer can repeat the speaker's original words exactly.
  // Check the entire answer so an extra claim cannot ride along on a quote.
  const literal=s=>s.replace(/^[，,：:\s]*/u,'').replace(/[，,。！？!?；;\s]+$/u,'');
  if(hits.length===days.length&&hits[0]?.start===0&&days.every(d=>hits.some(h=>h.age===d.天前))&&
    hits.every((h,i)=>{
      const words=literal(text.slice(h.end,hits[i+1]?.start));
      const day=days.find(d=>d.天前===h.age);
      return plainUncertainty(words.replace(/^的(?=我)/u,''))||day.当日公开发言.some(l=>l.谁==='小鲸鱼'&&
        l.原话.split(/[。！？!?\n]/u).some(sentence=>/^(?:今天|今日)我(?:心里|心情|挺|真|有点|很|感觉|觉得)/u.test(sentence)&&
          !/听说|听你说|当时|那天|那会|也许|可能|希望|假如|如果/u.test(sentence)&&relativeDays(sentence).length===1&&
          literal(sentence.replace(/^(?:今天|今日)/u,''))===words));
    }))return null;
  const missing=days.filter(day=>!day.当日公开发言.length);
  if(missing.length){
    if(/(?:没(?:有|啥)?|没有找到|找不到|缺少)[^。！？；;]{0,14}(?:发言|公开原话|记录可查)|(?:没有|没)[^。！？；;]{0,4}留下[^。！？；;]{0,8}(?:记录|什么话)/u.test(text))
      return '只知道自己能否想起那天，不能据缺少材料断言当时有没有说过';
    // Check what the sentence presupposes as well as what she remembers.
    // A final “记不清” does not retract an earlier “我记得没拍”.
    for(const [i,hit] of hits.entries()){
      if(!missing.some(day=>day.天前===hit.age))continue;
      const part=text.slice(hit.end,hits[i+1]?.start).split(/[。！？!?；;\n]/u)[0];
      const asserted=/(?<!有|拍)没(?:有)?(?:再)?(?:拍|聊|说过)|(?:拍|聊)[^，。；！？]{0,16}(?:的时候|那会儿?|时又|时的|时自己)|(?:拍完|拍到|拍下|放下|举起)(?:了)?(?:相机|一张|那|这)|(?:心里发沉|提不起兴趣|找回了[^，。；！？]{0,12}乐趣)/u.test(part);
      if(asserted&&!/是不是|有没有|拍没拍|聊没聊/u.test(part))return hit.age+'天前缺少这次行动或心情的原话';
    }
    const detail=await askJournal(read,
      '找出正文把什么经历安在空白日上。只核对这些日子，忽略另外有发言的日子。把“那天做某事时的感受记不清”和“那天的感受记不清”分开，前者已经暗指当日做了。明确说做过或没做、说过或从没说、当时肯定怎样，即使紧跟一句拿不准，也要摘出这个断言。只说自己现在记不得、没把握或不想谈则填 null。输出 {"claim":"正文里的连续原词或 null"}。',
      {空白日距今天数:missing.map(d=>d.天前),各天公开发言:days,正文:text});
    if(!detail||!Object.hasOwn(detail,'claim')||
      (typeof detail.claim==='string'&&detail.claim.trim()&&detail.claim!=='null'&&text.includes(detail.claim)))return '空白日只能确定记不记得，无法据此确认做过或没做';
  }
  const review=await askJournal(read,'核对正文里对旧日子的叙述。按提问的日期逐日对照，区分发言日和话里发生的日子。对每一天，若正文断言那时的心情或动作，分别核对心情和行动。心情只摘小鲸鱼自己表达这份感受的当日原话，行动只摘主人当日目击那次动作的原话。主人猜她高兴、看她拿着工具和询问心情不能充当她本人感受。若缺原话、说反了、混入别天的对象或动作，标为错。若只说记不清、不想谈、不肯定或没提该日，标为留白。仅问起、推测不是经历。不得把“记不清”接着说出的猜测作确知。今天新表达的感受另看。若提问要作答，只解释今天怎样、没有回应该回想的任何一天，answered 为 false；承认记不清或不愿谈也算回答。返回 {"answered":true或false,"days":[{"age":数字,"kind":"有据/错/留白","feeling":本人心情原词或null,"action":主人目击原词或null}]}，每个提问日恰好一项。',{按距今天数排列的公开发言:days,正文:text});
  if(!Array.isArray(review?.days)||review.days.length!==days.length||(needAnswer&&review.answered!==true))return '逐日回忆还没核清';
  for(const day of days){
    const part=review.days.find(r=>r?.age===day.天前);
    if(part?.kind==='留白')continue;
    const matches=(quote,speaker)=>typeof quote==='string'&&quote.trim()&&
      day.当日公开发言.some(l=>l.谁===speaker&&l.原话.includes(quote));
    if(part?.kind!=='有据'||(!part.feeling&&!part.action)||
      (part.feeling&&!matches(part.feeling,'小鲸鱼'))||(part.action&&!matches(part.action,'主人')))
      return day.天前+'天前的回忆与当日发言未能对上';
  }
  return null;
}
