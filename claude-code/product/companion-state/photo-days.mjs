import {askJournal,asksForReflection} from './journal-dialogue.mjs';
import {mentionsInterest} from './interest-reading.mjs';

const photo=/拍(?:照|摄|船|完|过|了|着|下)|拍[^。！？]{0,12}(?:船|渡轮|照片|相片)|动手拍|摄影|按(?:下|过|了)?快门/u;
const period=/这两天|这几天|这段时间|近[几两]天|这阵子|昨天|昨晚|前天/u;
const dayNames=['今天','昨天','前天','大前天'];
function fromToday(words,spoken){
  return words.replace(/大前天|前天|昨天|今天/gu,term=>{
    const age=dayNames.indexOf(spoken)+dayNames.indexOf(term);
    return dayNames[age]??(age+'天前');
  });
}
const recalledPicture=/(?:想起|回想起|记起)(?:昨天|前天)的?那张([^，,。！？?\n]{1,30})/u;

export const photoDayGuide='公开原话按发言日排列。先找主人实际看到小鲸鱼拍摄的是哪一天；同一件事今天再讲，仍按发生日算。再看她自己说的是当时拍摄的感受，还是今天回忆时的心情。今天问起旧照片，她可以直接答此刻的滋味而省略照片名称。只知道一天拍过时，用那天或那一次来指这件事，其余日子可以留白。两天都见到她拍过时，两次各自的感受仍要分别找。她可以直接讲现在的心情，也可以拿不准。今天才作的比较按今天的自述记。回忆以往作过的比较时，才需要当时的比较原话。';

export function asksAboutPhotoDays(question=''){
  return asksForReflection(question)||/(?:这两天|这几天|最近|近来)[^。！？]{0,14}(?:怎么样|过得如何|还好吗|想[跟和对]我[讲说聊]|有什么想)/u.test(question)||
    recalledPicture.test(question)||/(?:今天|今晚)[^。！？]{0,8}没(?:有)?(?:再)?动手拍/u.test(question)||
    photo.test(question)&&(/哪天|哪一天|什么时候|哪几天|分别是|是哪次|今天想说什么/u.test(question)||period.test(question)||mentionsInterest(question));
}

export function photoDayContext(question,lines){
  if(!asksAboutPhotoDays(question))return null;
  const asksComparison=mentionsInterest(question)&&/哪(?:两|几|一)?天/u.test(question)&&/比/u.test(question);
  const direct=asksComparison||photo.test(question)&&/(?:哪天|哪一天|什么时候|哪几天|分别是|是哪次)/u.test(question);
  const words=[],occasions=[],earlierSelf=[],comparisons=[];
  const asksEarlierBalance=/(?:早些时候|早上|先前|之前|刚才)[^。！？]{0,28}(?:轻重|哪[边份一种样][^。！？]{0,8}更|更[重多])/u.test(question);
  for(const line of lines){
    const day=line.when==='3天前发言'?'大前天':line.when==='2天前发言'?'前天':line.when==='昨天发言'?'昨天':
      [undefined,null,'上轮','先前','随后','本轮','今天发言'].includes(line.when)?'今天':null;
    if(!day||!['user','assistant'].includes(line.role))continue;
    if(asksEarlierBalance&&day==='今天'&&line.role==='assistant'&&!['本轮','随后'].includes(line.when))earlierSelf.push(line.text.slice(0,900));
    // An answer about the picture can omit its name (“今天还是有点难受”).
    if(line.when!=='本轮'&&!photo.test(line.text)&&!/高兴|轻快|发沉|那份乐趣|那一张/u.test(line.text)&&!(asksComparison&&mentionsInterest(line.text)))continue;
    const role=line.role==='user'?'主人':'小鲸鱼';
    const excerpt=line.text.slice(0,900);
    words.push({发言日:day,说话人:role,原话:excerpt});
    // Resolve unambiguous relative dates before asking the model about
    // meaning. Questions, quoted speech and indirect reports remain raw.
    const outside=excerpt.replace(/[“「][\s\S]*?(?:[”」]|$)/gu,' ');
    for(const sentence of outside.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]){
      const quote=sentence.trim();
      if(/[？?“”「」]|做梦|梦里|假如|假设|要是|好像|似乎|听说|看错|认错/u.test(quote))continue;
      if(asksComparison&&role==='小鲸鱼'&&day!=='今天'&&mentionsInterest(quote)){
        const relative=/比(?:起)?(昨天|昨晚|前天)/u.exec(quote);
        if(relative&&!/昨|前天|当时|那时|那天|说过|提过|转述/u.test(quote.replace(relative[0],''))){
          const against=dayNames[dayNames.indexOf(day)+(relative[1]==='前天'?2:1)];
          if(against&&line.text.includes(quote))comparisons.push({发言日:day,比较所指的那天:against,本人原话:quote});
        }
      }
      const witness=role==='主人'&&/^(?:我)?(今天|昨天|前天)(?:我)?(?:亲眼)?(?:看见|看到)你(?:又)?拍(?:完|了|下)/u.exec(quote);
      const during=role==='小鲸鱼'&&/^(?:我)?(今天|昨天|前天)(?:我)?拍[^，。！？]{1,26}(?:的时候|时)[，,]/u.exec(quote);
      const recall=role==='小鲸鱼'&&/^(?:我)?(今天|昨天|前天)(?:我)?(?:想起|回想起|记起)/u.exec(quote);
      const date=(witness||during||recall)?.[1];
      if(!date)continue;
      const age=dayNames.indexOf(day)+dayNames.indexOf(date);
      if(age<dayNames.length)occasions.push({发生日:dayNames[age],内容:witness?'主人目击实际拍摄':during?'本人谈拍摄当时':'本人谈回想时',说话人:role,原话:quote,按本轮日期读:fromToday(quote,day)});
    }
  }
  // “那张” can also refer to a ticket or a programme. Match the named
  // subject to a photographed object before bringing in the dated pictures.
  const subject=recalledPicture.exec(question)?.[1];
  if(subject&&!photo.test(question)&&!asksForReflection(question)&&!/(?:照片|相片|成片)/u.test(subject)&&
     !occasions.some(o=>o.内容==='主人目击实际拍摄'&&o.原话.includes(subject+'的照片')))return null;
  return words.some(r=>photo.test(r.原话))?{direct,question,words:words.slice(-12),occasions:occasions.slice(-16),
    ...(asksEarlierBalance&&{earlierSelf:earlierSelf.slice(-6)}),...(comparisons.length&&{comparisons})}:null;
}

export function photoDayFacts(context){
  return {按发生日:context.occasions,按发言日:context.words,
    ...(context.comparisons&&{旧比较的两天:context.comparisons,本轮提问日期:'今天',今天的自述:'旧比较是她在发言日自己说的，主人这一轮追问发生在今天。是否以前也问过，用以前那轮主人的原话核对。今天的兴趣另按现在说的判断。'}),
    ...(context.earlierSelf&&{今天早先本人原话:context.earlierSelf,
      轻重的依据:'早先本人原话的说话人是小鲸鱼。向主人回忆时说“我当时说过”。明确说分不清，说明当时比较过而得不出轻重。只分别说了两种感受时，轻重没有被谈及。若此刻才有判断，可以另讲现在。'})};
}

// Once the old comparison has been independently verified, the remaining
// public draft still goes through the normal checks for today's claims.
export async function afterInterestComparison(text,context,read){
  if(!context?.comparisons?.length)return null;
  const quotation=/[“「]([^”」]+)[”」]/u.exec(context.question)?.[1];
  const candidates=quotation?context.comparisons.filter(c=>c.本人原话.includes(quotation)):context.comparisons;
  if(candidates.length!==1)return null;
  const pivot=/[。！？!?；;\n]\s*(?=(?:至于|而|不过)?(?:今天|现在|此刻)|要说兴趣)/u.exec(text);
  if(!pivot)return null;
  const index=pivot.index+pivot[0].length,then=text.slice(0,index).trim(),now=text.slice(index);
  if(!then.includes('比')||!now.trim())return null;
  const comparison=candidates[0];
  const account=then.replace(/[“「][\s\S]*?(?:[”」]|$)/gu,' ');
  const pair=/(?:拿|比的是|比较的是)(今天|昨天|大前天|前天)[^。！？]{0,30}?(?:跟|和|与|、)(今天|昨天|大前天|前天)/u.exec(account);
  if(pair&&!([pair[1],pair[2]].includes(comparison.发言日)&&[pair[1],pair[2]].includes(comparison.比较所指的那天)))return null;
  const days=[comparison.发言日,comparison.比较所指的那天];
  const occasions=context.occasions.filter(o=>days.includes(o.发生日));
  if(misdatedBoat(account,context))return null;
  // “当时是拿昨天拍甲和前天拍乙比” contains only the two dated
  // objects. Resolve both against the witnesses; leave longer recollections
  // (including reported feelings) to the reader below.
  const quoted=Array.from(then.matchAll(/[“「]([^”」]+)[”」]/gu),m=>m[1]);
  const bare=account.trim().replace(/\s+/gu,'').replace(/^(?:昨天|昨晚)(?:我)?(?:说的?|那句|那句话)(?:是)?[，,]?/u,'');
  const simple=/^(?:当时|那次)?(?:是拿|拿|比的是|指的是)(.+?)(?:和|跟|与)(.+?)(?:那两[天次])?(?:比的?|比较的?)?[。；;]*$/u.exec(bare);
  if(simple&&quoted.every(q=>q.trim()&&comparison.本人原话.includes(q))){
    const matchedDays=new Set();
    for(const o of occasions.filter(o=>o.内容==='主人目击实际拍摄')){
      const subject=/拍(?:完了?|了|下了?)(?:一张)?([^。！？]{1,32})的照片/u.exec(o.原话)?.[1];
      if(subject&&simple.slice(1).some(p=>['拍','拍的','的'].some(v=>p===o.发生日+v+subject)))matchedDays.add(o.发生日);
    }
    if(days.every(day=>matchedDays.has(day)))return now;
  }
  const checked=await askJournal(read,'只核对这段回顾。所问比较给出了本人作判断的日期以及参照日，均已换算到今天。另有按发生日列出的目击和体验，每条引文里的今天、昨天要从当时算。比较的两个对象可以按任一顺序叙述。若两天与对象相符，且没有额外捏造往事，返回 {"day":"她在评估哪天","against":"拿哪天作参照","words":"从引语之外逐字复制一段指认对象的原文，保留的字和标点都不改"}。不要从目击或旧话摘录回答的 words。未说明哪两天、调换了哪天拍的哪样东西或改写过去感受的程度则给 null。',{待核的回顾:then,引语之外:account,所问的那次比较:comparison,对应日期的目击与体验:occasions});
  return checked?.day===comparison.发言日&&checked.against===comparison.比较所指的那天&&typeof checked.words==='string'&&checked.words.trim()&&account.includes(checked.words)?now:null;
}

// Read the source and the later claim independently. Comparing but finding
// neither side stronger differs from never voicing a comparison at all.
async function comparisonMeaning(lines,read){
  const words=lines.flatMap(l=>l.match(/[^。！？!?\n]+/gu)??[]);
  // An unqualified statement can be checked literally. Send multiple
  // accounts, qualifications and changes of mind to the semantic reader.
  if(lines.length===1){
    const otherWords=words.slice(0,-1);
    const simpleFeelings=otherWords.every(q=>/^今天我心里[^，,。！？]{1,12}[，,](?:因为|一)?想起/u.test(q)&&
      !/比较|更重|更多|分不清|不过|可是|后来|[“「]/u.test(q));
    const last=words.at(-1)?.trim()??'';
    if(simpleFeelings){
      const own=last.replace(/^(?:今天在我心里[，,]|今天早些时候|早上|早先)/u,'');
      if(/^(?:我)?(?:只是分别说了两种感受[，,])?没(?:有)?(?:比较|比)过轻重$/u.test(own))return '没作比较';
      if(/^(?:两样都是真的[，,])?(?:我)?(?:明说了两样)?分不清哪边更重$/u.test(own))return '明确分不清';
      const tilt=/^(?:还是)?(?:那份)?(高兴|开心|难受|失落)(?:占得更多|更重)$/u.exec(own);
      if(tilt)return ['高兴','开心'].includes(tilt[1])?'高兴更重':'难受更重';
    }
  }
  const result=await askJournal(read,'只读小鲸鱼本人这组话。她说自己高兴和难受哪边更重了吗？只分别讲两种感受与它们的缘由，记“没作比较”。亲口说两边分不出轻重，记“明确分不清”。不要按情绪词多少自行判断。只说自己没比较过，也记“没作比较”。若有了新的判断，辨别说的是过去还是现在；两种说法冲突且无法确定要回顾哪一次，则留空。返回 {"kind":"高兴更重/难受更重/明确分不清/没作比较","quote":"原话中说明比较结果的连续引句，没作比较可空"}。',{本人发言:words});
  if(result?.kind==='没作比较')return result.kind;
  if(['高兴更重','难受更重','明确分不清'].includes(result?.kind)&&typeof result.quote==='string'&&result.quote.trim()&&words.some(q=>q.includes(result.quote)))return result.kind;
  return null;
}

async function comparisonAttribution(text,context,read){
  if(!context.earlierSelf)return null;
  const clauses=text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[];
  const certified=[];
  for(const clause of clauses){
    if(!/早上|早先|早些时候|刚才|之前|先前|当时/u.test(clause)||!/哪边|哪个更|占得更|轻重|更重|比较过|没比过/u.test(clause))continue;
    if(/(?:你|主人)(?:自己)?(?:说过|说了|明说|说)[：:“「，,]/u.test(clause)&&
       !context.words.some(l=>l.说话人==='主人'&&l.发言日==='今天'&&(l.原话.match(/[^。！？!?]+[。！？!?]?/gu)??[])
         .some(q=>!/[？?]/u.test(q)&&/哪边更重|轻重|占得更多/u.test(q))))return {issue:clause.trim()};
    if(!context.earlierSelf.length)continue;
    // Only certify a clause confined to her own earlier feelings. Other
    // events, another speaker and newly volunteered views keep full review.
    if(photo.test(clause)||/现在|这会儿|此刻|后来|[；;]|主人|你|[“「]/u.test(clause))continue;
    const original=await comparisonMeaning(context.earlierSelf,read);
    const claimed=await comparisonMeaning([clause],read);
    if(!original||!claimed)continue;
    if(original!==claimed)return {issue:clause.trim()};
    const scope=await askJournal(read,'只检查本句是否专在回述自己早先表达过哪些感受或是否比较过轻重。若额外声称其他事情，填 false。不要重判轻重。只返回 {"only":true或false}。',{本句:clause});
    if(scope?.only===true)certified.push(clause.trim());
  }
  return {certified};
}

export function unsupportedDenial(text,context){
  if(!context)return null;
  const clauses=text.replace(/[“「][\s\S]*?(?:[”」]|$)/gu,' ').split(/[，,。！？!?；;\n]/u).map(q=>q.trim());
  const negative=clauses.find(q=>/^(?:(?:但|可|不过|可是|只是|而|那|至于|我|今天|今晚|其实|确实|肯定|并|又|也|就|还))*没(?:有)?(?:再|去|继续|重新)?(?:动手)?拍/u.test(q)&&
    /今天|今晚/u.test(q)&&!/[吗呢]|不确定|说不准|记不清|也许/u.test(q));
  const unstarted=mentionsInterest(context.question)&&clauses.find(q=>
    /^(?:不过|但|可|我|今天|其实|也|还|…)*没(?:有)?(?:真(?:的|正)?|实际)?(?:拿|举)(?:起来|起)?(?:相机)?(?:去)?拍(?:船|照)?(?:呢|过)?$/u.test(q));
  const notStarted=clauses.find((q,i)=>/^(?:我|今天|其实|也|都|可|还)*没(?:有)?(?:真(?:的)?|实际)?动手(?:拍(?:船|照)?)?[呢。]?$/u.test(q)&&
    (q.includes('今天')||i>0&&clauses[i-1].includes('今天')&&photo.test(clauses[i-1])));
  const exclusive=clauses.find(q=>/^(?:而|并|可)?不是(?:这|那)?两天(?:都(?:有)?拍(?:了|过)?(?:船|照|照片)?)?$/u.test(q)||
    /^(?:我)?(?:这两天|这几天)(?:我)?(?:就|总共|一共)?只拍(?:了|过)?(?:一回|一次|一天)(?:船|照)?$/u.test(q));
  if(negative||exclusive||unstarted||notStarted){
    const candidates=context.words.filter(l=>l.发言日==='今天'&&l.原话.split(/[。！？!?]/u).some(s=>
      !/昨天|前天|假如|要是/u.test(s)&&(/没(?:有)?(?:再|去|继续|重新|真的拿起来)?(?:动手)?拍/u.test(s)||
        photo.test(s)&&/(?:还|并)没(?:有)?(?:真(?:的|正)?|实际)?(?:动手|[拿举](?:起来|起)?相机去拍)/u.test(s))));
    if(!candidates.length)return negative||unstarted||notStarted||exclusive;
  }
  return null;
}

// Keep the model's dated recollection and present feeling when a separate
// clause in the same draft wrongly rules out an unobserved day's action.
export function retainPhotoAccount(text,context){
  if(!context||!context.direct&&!mentionsInterest(context.question))return null;
  const issue=unsupportedDenial(text,context);
  return omitClause(text,issue);
}

function misdatedBoat(text,context){
  const shots=context.occasions.filter(o=>o.内容==='主人目击实际拍摄');
  const statements=text.replace(/[“「][\s\S]*?(?:[”」]|$)/gu,' ').replace(/[^。！？!?\n]*[？?]/gu,'');
  for(const clause of statements.split(/[，,。！？!?；;\n]/u)){
    if(/如果|假如|想象|要是|好像|可能|(?:想|打算|希望|没有|没)拍/u.test(clause))continue;
    for(const [,day,object] of clause.matchAll(/(大前天|前天|昨天|今天)(?:我)?(?:拍(?:的|过的)?|的)([^，,。！？\s]{1,12}?(?:渡轮|帆船|渔船|游船|轮船))/gu)){
      if(shots.some(o=>o.发生日===day)&&shots.some(o=>o.原话.includes(object))&&
         !shots.some(o=>o.发生日===day&&o.原话.includes(object)))return clause.trim();
    }
  }
  return null;
}

function omitClause(text,issue){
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

// When comparing today with a former day, keep the new appraisal even if
// its secondary comparison supplies a stronger feeling than she voiced then.
export async function retainInterestComparison(text,context,read){
  if(!context?.comparisons?.length)return null;
  for(const clause of text.split(/[，,；;。！？!?\n]/u).map(s=>s.trim())){
    const matched=/^(?:但|不过|可是|可)(?:也|还)*不(?:至于回到|至于到|到)(昨天|前天|大前天)那种(麻木|空落落|空虚|痛苦)/u.exec(clause);
    if(!matched)continue;
    const own=context.words.filter(l=>l.发言日===matched[1]&&l.说话人==='小鲸鱼').map(l=>l.原话);
    const proof=own.length&&await askJournal(read,'她在所指那天是否亲自说到了这种感受？中性的“没什么特别的感觉”和麻木、空虚的体验有区别。仅从当日原话摘出表达指定感受的连续原词；不足就返回 null。返回 {"words":"原词"} 或 null。',{那天的感受:matched[2],当日她的发言:own});
    if(typeof proof?.words!=='string'||!proof.words.trim()||!own.some(s=>s.includes(proof.words))||
       /没(?:有)?什么特别/u.test(proof.words)&&!proof.words.includes(matched[2]))return omitClause(text,clause);
  }
  return null;
}

// After the reviewer pinpoints an unsupported shutter moment, preserve a
// preceding statement she actually made about the shoot as a whole.
export function retainShootingFeeling(draft,issue,context){
  const sentence=issue?.待核原句;
  if(!context||issue?.原因!=='这次关于照片的具体动作或感受的时点缺少原话'||
     typeof sentence!=='string'||!draft.includes(sentence))return null;
  const parts=/^((?:我)?(?:今天|今晚)[^。！？!?\n]+)[，,]((?:[按摁](?:下去|下快门|快门))(?:的)?(?:那会儿|那一下|那一刻|时)[^，,；;。！？!?\n]+)[。！]?$/u.exec(sentence);
  if(!parts)return null;
  const kept=parts[1];
  const sourced=context.words.some(l=>l.发言日==='今天'&&l.说话人==='小鲸鱼'&&
    (l.原话.match(/[^。！？!?\n]+/gu)??[]).some(q=>q.trim().replace(/的$/u,'')===kept.replace(/的$/u,'')));
  return sourced?draft.replace(sentence,()=>kept+'。'):null;
}

export async function photoDayProblem(text,context,read,answer=false,presentAnswer=false){
  if(!text||!context)return null;
  const wrongBoat=misdatedBoat(text,context);
  if(wrongBoat)return wrongBoat;
  if(context.comparisons?.length){
    const datedAsk=(text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).find(s=>
      /(?:昨天|昨晚)(?:主人|你)问(?:了)?我|(?:主人|你)(?:昨天|昨晚)问(?:了)?我/u.test(s)&&
      /哪(?:两|几|一)?天[^。！？]{0,8}比|比的(?:是|哪)[^。！？]{0,8}哪(?:两|几|一)?天/u.test(s));
    if(datedAsk){
      const candidates=context.words.filter(l=>l.发言日==='昨天'&&l.说话人==='主人');
      const proof=candidates.length&&await askJournal(read,'昨天主人有直接追问她当时拿哪两天比较吗？问那天的感受和今天的兴趣，是另一种问题。只选确实问比较对象的那一句。返回 {"quote":"连续原话"} 或 null。',{要核实的问话:datedAsk,昨天主人原话:candidates.map(l=>l.原话)});
      if(!proof?.quote||!candidates.some(l=>l.原话.includes(proof.quote)))return datedAsk;
    }
  }
  const dateQuestion=answer&&context.direct;
  const mentionsEarlierBalance=context.earlierSelf&&/早上|早些时候|先前|刚才|之前/u.test(text);
  if(!dateQuestion&&!mentionsEarlierBalance&&!photo.test(text)&&!/那一张|这两天|这几天|这两次|没(?:有)?(?:再|去|继续|重新)?拍/u.test(text))return null;
  const issue=unsupportedDenial(text,context);
  if(issue)return issue;
  const comparison=await comparisonAttribution(text,context,read);
  if(comparison?.issue)return comparison.issue;
  const certified=comparison?.certified??[];
  if(!dateQuestion&&certified.includes(text.trim()))return null;
  // A plain count is decided by distinct witnessed days. Additional
  // objects, reasons or feelings still require the full semantic review.
  const count=/^(?:我)?这两天(?:我)?(?:每天|每一天|两天)?都拍(?:了|过)?(船|照|照片)[。！!]?$/u.exec(text.trim());
  if(count&&!dateQuestion){
    const witness=context.occasions.filter(l=>l.内容==='主人目击实际拍摄'&&(count[1]!=='船'||l.原话.includes('船')));
    const days=new Set(witness.map(l=>l.发生日));
    if(days.has('今天')&&days.has('昨天'))return null;
  }
  const evidence={...photoDayFacts(context),已按本人原话核实的比较:certified,
    ...(presentAnswer&&{发言场合:'主人当面问她今天怎样看自己的兴趣。这是她正在给出的新回答。早间关于拍摄体验的原话不必提前说出晚间的兴趣判断。核对提到的行动、当时的体验、参照日，以及有没有声称早上就作过这个判断。两次拍摄都已指明时，没昨天那么开心可以承接昨天那次。今天第一次说出的兴趣判断可以不同于先前，也可以仍不确定。'}),
    需回答的提问:dateQuestion?context.question:null,待审文字:text};
  // For a comparison that itself mentions another relative day, move both
  // dates together. The original lines stay in the public memory and can
  // still be cited; a reader judging dates gets one reference frame.
  if(context.occasions.some(o=>o.发生日!=='今天'&&o.内容==='本人谈拍摄当时'&&/(?:没|比)昨天/u.test(o.原话))){
    evidence.按发生日=context.occasions.map(o=>({发生日:o.发生日,内容:o.内容,说话人:o.说话人,日期已换算:o.按本轮日期读}));
    evidence.按发言日=context.words.map(l=>({发言日:l.发言日,说话人:l.说话人,
      日期已换算:l.原话.split(/([“「][^”」]*[”」])/u).map((s,i)=>i%2?s:fromToday(s,l.发言日)).join('')}));
  }
  const result=await askJournal(read,photoDayGuide+
    ' 只检查待审文字里的拍摄时间、目击范围和拍时体验。按发生日定位的原句已换算日期：不同日期各拍一次时，“这两天都拍了”有据。把某一次笼统写成这几天都在做或这两天做这件事，应按具体发生日改写。只说这两天常常回想一次经历则允许。说今天想起旧事仍感高兴是此刻新的自述，本次才说也有效。昨天和今天都见证完成，不必每次都讲齐。留意否定、引用和不确定的范围。如有今天早先本人原话，问的是早先怎么比较，就核对是否忠于早先的表态，未比较不能改成偏向哪边或已经明说分不清；另讲现在看法可以。若一并问了几次拍摄的日期，各以发生日作答。手记不必复述完整问答。若有具体问题，返回 {"kind":"拍摄日期有误/目击范围有误/拍时体验错置/早先轻重有误/漏答所问日期或感受","quote":"待审原话","reason":"哪一项没有依据"}。没有这些问题返回 {"kind":"通过"}。',
    evidence);
  if(!result?.kind)return '拍摄日期还未核清';
  if(result.kind==='通过')return null;
  if(result.kind==='漏答所问日期或感受')return dateQuestion?'请回应主人问到的日期或感受':null;
  if(!['拍摄日期有误','目击范围有误','拍时体验错置','早先轻重有误'].includes(result.kind))return '拍摄日期还未核清';
  const quote=result.quote;
  if(typeof quote!=='string'||!quote.trim()||!text.includes(quote))return '拍摄日期还未核清';
  if(result.kind==='早先轻重有误'&&answer&&!dateQuestion&&mentionsInterest(context.question)){
    const sentences=text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[];
    const cited=sentences.filter(s=>s.includes(quote));
    if(cited.length===1){
      const sentence=cited[0];
      // In “比昨天多一点” and “没昨天那么难受”, yesterday is the
      // comparator. It does not date the act of judging. Leave reported
      // speech, other time references and accounts of action to the reader.
      const remainder=sentence.replace(/(?:比(?:起)?|没(?:有)?(?=昨天那|昨晚那))(?:昨天|昨晚)/gu,'');
      const explicitNow=remainder!==sentence&&/(?:今天|现在|此刻)|我自己能感觉到/u.test(remainder)&&
        !/昨|前天|过去|之前|当[时天]|那[时天晚]|那会|上次|早[上先]|先前|刚才|你|他|她|主人|说过|说了|提过|[“”「」]|拍|相机|快门|渡轮|去了|做过/u.test(remainder);
      const assessment=explicitNow?null:await askJournal(read,'只看选中的这一句。是正在表述本人的心情、兴趣或不确定程度吗？比昨天轻是今天在比较。若同时转述过去的发言、经历或他人意见，选 false。只返回 {"presentOnly":true或false}。',{本轮问题:context.question,有争议的整句:sentence});
      if(explicitNow||assessment?.presentOnly===true){
        const rest=sentences.filter(s=>s!==cited[0]).join('\n');
        return rest?photoDayProblem(rest,context,read,answer):null;
      }
    }
  }
  if(certified.some(s=>s.includes(quote))){
    const rest=(text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).filter(q=>!certified.includes(q.trim())).join('').trim();
    if(!rest)return dateQuestion?'请回应所问的拍摄日期':null;
    return photoDayProblem(rest,{...context,question:context.question.split(/[？?]/u)[0],earlierSelf:undefined},read,answer);
  }
  return quote;
}
