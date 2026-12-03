import {askJournal,asksForReflection} from './journal-dialogue.mjs';

const photo=/拍(?:照|摄|船|完|过|了|着|下)|拍[^。！？]{0,12}(?:船|照片|相片)|摄影/u;
const period=/这两天|这几天|这段时间|近[几两]天|这阵子|昨天|昨晚/u;

export const photoDayGuide='公开原话按发言日排列。先找主人实际看到小鲸鱼拍摄的是哪一天；同一件事今天再讲，仍按发生日算。再看她自己说的是当时拍摄的感受，还是今天回忆时的心情。只知道一天拍过时，用那天或那一次来指这件事，其余日子可以留白。两天都见到她拍过时，两次各自的感受仍要分别找。她可以直接讲现在的心情，也可以拿不准。';

export function asksAboutPhotoDays(question=''){
  return asksForReflection(question)||/(?:这两天|这几天|最近|近来)[^。！？]{0,14}(?:怎么样|过得如何|还好吗|想[跟和对]我[讲说聊]|有什么想)/u.test(question)||
    photo.test(question)&&(/哪天|哪一天|什么时候|哪几天|分别是|是哪次/u.test(question)||period.test(question));
}

export function photoDayContext(question,lines){
  if(!asksAboutPhotoDays(question))return null;
  const direct=photo.test(question)&&/(?:哪天|哪一天|什么时候|哪几天|分别是|是哪次)/u.test(question);
  const words=[],occasions=[];
  for(const line of lines){
    const day=line.when==='昨天发言'?'昨天':[undefined,null,'上轮','先前','随后','本轮','今天发言'].includes(line.when)?'今天':null;
    if(!day||!['user','assistant'].includes(line.role))continue;
    if(!photo.test(line.text)&&!/高兴|轻快|发沉|那份乐趣|那一张/u.test(line.text))continue;
    const role=line.role==='user'?'主人':'小鲸鱼';
    const excerpt=line.text.slice(0,900);
    words.push({发言日:day,说话人:role,原话:excerpt});
    // Resolve unambiguous relative dates before asking the model about
    // meaning. Questions, quoted speech and indirect reports remain raw.
    const outside=excerpt.replace(/[“「][\s\S]*?(?:[”」]|$)/gu,' ');
    for(const sentence of outside.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]){
      const quote=sentence.trim();
      if(/[？?“”「」]|做梦|梦里|假如|假设|要是|好像|似乎|听说|看错|认错/u.test(quote))continue;
      const witness=role==='主人'&&/^(?:我)?(今天|昨天)(?:我)?(?:亲眼)?(?:看见|看到)你拍(?:完|了|下)/u.exec(quote);
      const during=role==='小鲸鱼'&&/^(?:我)?(今天|昨天)(?:我)?拍[^，。！？]{1,26}(?:的时候|时)[，,]/u.exec(quote);
      const recall=role==='小鲸鱼'&&/^(?:我)?(今天|昨天)(?:我)?(?:想起|回想起|记起)/u.exec(quote);
      const date=(witness||during||recall)?.[1];
      if(!date)continue;
      const age=Number(day==='昨天')+Number(date==='昨天');
      if(age<=1)occasions.push({发生日:age?'昨天':'今天',内容:witness?'主人目击实际拍摄':during?'本人谈拍摄当时':'本人谈回想时',说话人:role,原话:quote});
    }
  }
  return words.some(r=>photo.test(r.原话))?{direct,question,words:words.slice(-12),occasions:occasions.slice(-16)}:null;
}

function unsupportedDenial(text,context){
  const clauses=text.replace(/[“「][\s\S]*?(?:[”」]|$)/gu,' ').split(/[，,。！？!?；;\n]/u).map(q=>q.trim());
  const negative=clauses.find(q=>/^(?:(?:但|可|不过|可是|只是|而|那|至于|我|今天|今晚|其实|确实|肯定|并|又|也|就|还))*没(?:有)?(?:再|去|继续|重新)?拍/u.test(q)&&
    /今天|今晚/u.test(q)&&!/[吗呢]|不确定|说不准|记不清|也许/u.test(q));
  const exclusive=clauses.find(q=>/^(?:而|并|可)?不是(?:这|那)?两天(?:都(?:有)?拍(?:了|过)?(?:船|照|照片)?)?$/u.test(q)||
    /^(?:我)?(?:这两天|这几天)(?:我)?(?:就|总共|一共)?只拍(?:了|过)?(?:一回|一次|一天)(?:船|照)?$/u.test(q));
  if(negative||exclusive){
    const candidates=context.words.filter(l=>l.发言日==='今天'&&/没(?:有)?(?:再|去|继续|重新)?拍/u.test(l.原话)&&!/[？?]/u.test(l.原话));
    if(!candidates.length)return negative??exclusive;
  }
  return null;
}

// Keep the model's dated recollection and present feeling when a separate
// clause in the same draft wrongly rules out an unobserved day's action.
export function retainPhotoAccount(text,context){
  if(!context?.direct)return null;
  const issue=unsupportedDenial(text,context);
  if(!issue)return null;
  const parts=text.split(/([，,；;。！？!?\n])/u);
  const index=parts.findIndex((s,i)=>i%2===0&&s.trim()===issue);
  if(index<0)return null;
  parts[index]='';
  if(index>0&&/[，,；;]/u.test(parts[index-1]))parts[index-1]='';
  else if(index+1<parts.length)parts[index+1]='';
  const retained=parts.join('').trim();
  return retained?{text:retained,issue}:null;
}

export async function photoDayProblem(text,context,read,answer=false){
  if(!text||!context)return null;
  const dateQuestion=answer&&context.direct;
  if(!dateQuestion&&!photo.test(text)&&!/那一张|这两天|这几天|这两次|没(?:有)?(?:再|去|继续|重新)?拍/u.test(text))return null;
  const issue=unsupportedDenial(text,context);
  if(issue)return issue;
  // A plain count is decided by distinct witnessed days. Additional
  // objects, reasons or feelings still require the full semantic review.
  const count=/^(?:我)?这两天(?:我)?(?:每天|每一天|两天)?都拍(?:了|过)?(船|照|照片)[。！!]?$/u.exec(text.trim());
  if(count&&!dateQuestion){
    const witness=context.occasions.filter(l=>l.内容==='主人目击实际拍摄'&&(count[1]!=='船'||l.原话.includes('船')));
    if(new Set(witness.map(l=>l.发生日)).size===2)return null;
  }
  const evidence={按发生日定位的原句:context.occasions,按发言日保留的上下文:context.words,
    需回答的提问:dateQuestion?context.question:null,待审文字:text};
  const result=await askJournal(read,photoDayGuide+
    ' 只检查待审文字里的拍摄时间、目击范围和拍时体验。按发生日定位的原句已换算日期：不同日期各拍一次时，“这两天都拍了”有据。把某一次笼统写成这几天都在做或这两天做这件事，应按具体发生日改写。只说这两天常常回想一次经历则允许。说今天想起旧事仍感高兴是此刻新的自述，本次才说也有效。昨天和今天都见证完成，不必每次都讲齐。留意否定、引用和不确定的范围。若有具体问题，返回 {"kind":"拍摄日期有误/目击范围有误/拍时体验错置/漏答所问日期或感受","quote":"待审原话","reason":"哪一项没有依据"}。没有这些问题返回 {"kind":"通过"}。',
    evidence);
  if(!result?.kind)return '拍摄日期还未核清';
  if(result.kind==='通过')return null;
  if(result.kind==='漏答所问日期或感受')return dateQuestion?'请回应主人问到的日期或感受':null;
  if(!['拍摄日期有误','目击范围有误','拍时体验错置'].includes(result.kind))return '拍摄日期还未核清';
  const quote=result.quote;
  if(typeof quote!=='string'||!quote.trim()||!text.includes(quote))return '拍摄日期还未核清';
  return quote;
}
