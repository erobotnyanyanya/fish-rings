import {readJournalJson} from './journal-dialogue.mjs';
import {presentSpeakingChoice} from './speaking-pace.mjs';

const split=text=>text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[];
const again=/(?:又(?:来|一次)?|再次|再度|第二次|重新)问|问(?:了)?(?:我)?(?:第二次|不止一次)/u;
const mood=/心情|心里|感觉|感受|好受|心绪|心头|难受|闷不闷|过得怎|状态|滋味|还好吗|缓[不过得]|好些了/u;
const counsel=/(?:给(?:我|你|她|他|小鲸鱼|主人)?|出个?|提个?)主意|建议|支招|办法|对策|解决方案|怎么解决|指导/u;
const listen=/倾听|先听|愿意听|肯听|听[我你她](?:慢慢|把话)?[说讲](?!的)|听[我你她]把话/u;
const companyOffer=/(?:你|主人)(?:也|刚才|已经|自己)?(?:愿意|肯|答应|同意|说可以|说愿意)[^。！？!?]{0,12}陪(?:陪)?我/u;
const meta=/问过|有没有问|是不是问|还记得|是谁|谁先|哪一个人|问没问/u;
const current=s=>['本轮','随后','现在'].includes(s.when);
const ask=(read,prompt,data)=>readJournalJson(read,[['system',prompt],['user',JSON.stringify(data)]]
  .map(([role,text])=>({role,content:[{type:'text',text}]})));

export function relevantSpeech(role,text){
  return counsel.test(text)||listen.test(text)||/陪(?:陪)?[我你]/u.test(text)||(role==='user'&&mood.test(text));
}

export function speechSources(dialogue){
  return dialogue.flatMap((l,i)=>['user','assistant'].includes(l.role)&&typeof l.text==='string'
    ?split(l.text).map(text=>({line:i+1,role:l.role,when:l.when??'本轮',text:text.trim()})):[]);
}
function refOK(row,words){
  return row&&typeof words==='string'&&Boolean(words.trim())&&row.text.includes(words);
}
function directMoodQuestion(q){
  return /^(?:(?:那|那么|小鲸鱼)[，,])?(?:你(?:现在|今天|此刻)?|(?:今天|现在|此刻)你)(?:心里(?:是)?什么(?:感觉|滋味)|心情(?:怎么样|怎样|如何)|感觉(?:怎么样|怎样|如何))[呢啊吗]?[？?。]?$/u.test(q);
}
export async function moodQuestions(rows,read){
  const found=[],pending=[];
  for(const row of rows.filter(r=>r.role==='user'&&!meta.test(r.text)&&(mood.test(r.text)||/[？?]$/u.test(r.text)))){
    if(directMoodQuestion(row.text))found.push(row);
    else pending.push(row);
  }
  if(pending.length){
    const v=await ask(read,'从主人的各句中只选正在询问小鲸鱼心情的直接问话。提到自己曾问、询问是否问过、猜感受、问撤档原因或问她愿不愿开口都不是这次问心情。返回 {"questions":[{"ref":编号,"words":"直接问候心情的连续原话"}]}。',pending.map((r,i)=>[i+1,r.text]));
    if(!Array.isArray(v?.questions))return found.length?found:null;
    for(const item of v.questions){
      const r=pending[Number(item?.ref)-1];
      if(refOK(r,item.words)&&!meta.test(item.words)&&!found.includes(r))found.push(r);
    }
  }
  return found;
}

// In a direct offer the speaker will listen or hold back advice. In a
// direct request the addressee will do so. Resolve 我 and 你 from the
// original public line before comparing it with a first-person fish diary.
function directActor(row,part){
  if(/[“”「」？?]|如果|假如|转述|说过|你说|他说|她说|想象/u.test(row.text.replace(/听[你他她]说/gu,'听对方讲')))return null;
  const speaker=row.role==='user'?'主人':'小鲸鱼',other=row.role==='user'?'小鲸鱼':'主人';
  for(const clause of row.text.split(/[，,；;]/u)){
    if(part==='先听'){
      const m=/^(?:我|请你|你)?(?:会|愿意|可以|先|想先|愿意先)?听([我你])(?:慢慢|随便)?(?:说说?|讲讲?)[。！!]?$/u.exec(clause);
      if(m)return m[1]==='你'?speaker:other;
    }else{
      const m=/^(?:我|你)?(?:不急着|不用急着|先别|先不|别急着|暂时不)给([我你])(?:出主意|提建议|建议)[。！!]?$/u.exec(clause);
      if(m)return m[1]==='你'?speaker:other;
    }
  }
  return null;
}

function reportedActor(words,part){
  if(part==='先听'){
    if(/听(?:我|小鲸鱼)(?:慢慢|随便|把话)?[说讲]/u.test(words))return '主人';
    if(/听(?:他|她|主人|你)(?:慢慢|随便)?[说讲]/u.test(words))return '小鲸鱼';
  }else{
    if(/给我(?:出主意|提建议|建议)/u.test(words))return '主人';
    if(/给(?:他|她|主人|你)(?:出主意|提建议|建议)/u.test(words))return '小鲸鱼';
  }
  return null;
}

// Review one private sentence or public draft sentence at a time. Evidence is
// always drawn from attributed public turns, never from a previous diary.
async function checkSentence(sentence,rows,read){
  // “我是听你说的” identifies the source of news. A separate offer to
  // listen or to give advice in the same sentence still needs a speaker.
  sentence=sentence.replace(/(?:^|(?<=[，,；;]))(?:我是|我是刚才|(?:这件事|这个消息|消息)是)听(?:你|主人)(?:刚才)?说的(?=[，,；;。！!]|$)/gu,'');
  // Repeating her own dated words (“你肯听我说”) is evidence that
  // she said them, without making her the person who offered to listen.
  const pastQuote=/^(?:昨天|昨晚)我(?:说的是|说过|说)[：:,，\s]*[“「"]([^”」"]+)[”」"]?[。！!]?$/u.exec(sentence.trim());
  if(pastQuote&&rows.some(r=>r.role==='assistant'&&r.when==='昨天发言'&&r.text===pastQuote[1]))return null;
  if(companyOffer.test(sentence)){
    const offer=await ask(read,'小鲸鱼这句话是否在叙述主人已表示愿意陪她？愿望、假设、征询或只记自己发出的邀请填 {"reported":false}。若确实归给了主人，填 {"reported":true,"ref":编号,"words":"主人亲口表示愿意陪她的连续原话"}。按说话人、时点和来回顺序核对。允许主人直接提议，也允许他回应先前邀请；若找不到对应的主人发言，ref 和 words 填 null。',{待核原句:sentence,公开对话:rows.map((r,i)=>[i+1,r.when,r.role==='user'?'主人':'小鲸鱼',r.text])});
    const source=rows[Number(offer?.ref)-1];
    if(offer?.reported!==false&&!(offer?.reported===true&&source?.role==='user'&&refOK(source,offer.words)))
      return {reason:'主人表示愿意陪伴的原话尚未对上'};
  }
  const datedAsk=/^(?:昨晚|昨天)(?:主人|你|对方)(?:又)?(?:问起|问我|问了|询问)([^，,。！？；;]+)/u.exec(sentence);
  if(datedAsk&&!/[？?]|假如|要是/u.test(datedAsk[0])){
    const last=rows.filter(r=>r.when==='昨天发言'&&r.role==='user');
    const proof=last.length&&await ask(read,'只在昨天主人的这些发言里找本人确实在问所述事项的原话。说起一件事或主动表示我愿意听，均不能证明问过。今天回顾昨天的问句不能作昨天的来源。允许同义问法。返回 {"ref":编号,"quote":"主人实际发问的连续原句"}，没有则返回 null。',{回忆中的问话:datedAsk[0],主人昨天的发言:last.map((r,i)=>[i+1,r.text])});
    if(!refOK(last[Number(proof?.ref)-1],proof?.quote))return {reason:'昨晚主人实际发问的原句未能对上'};
  }
  const repeatedQuestion=again.exec(sentence);
  const attributed=repeatedQuestion?sentence.slice(0,repeatedQuestion.index).split(/[，,；;]/u).at(-1):'';
  const questionTopic=repeatedQuestion?sentence.slice(repeatedQuestion.index+repeatedQuestion[0].length).split(/[，,；;]/u)[0]:'';
  const hypothetical=/怕|担心|也许|会不会|要是|万一|如果|假如|想象|希望|不确定|别再|没(?:有)?(?:再)?$/u.test(attributed);
  if(repeatedQuestion&&!hypothetical&&!/我(?:自己)?(?:今天|刚刚|刚才|也)?$/u.test(attributed)&&mood.test(questionTopic)&&!/[？?]$/u.test(sentence)){
    const all=await moodQuestions(rows,read);
    if(!all)return {reason:'尚未核清两次问候各自的出处'};
    const aboutYesterday=/(?:昨天|昨晚)[^，,。！？]{0,8}$/u.test(attributed);
    const now=all.filter(s=>aboutYesterday?s.when==='昨天发言':current(s));
    const before=all.filter(s=>aboutYesterday?/^[2-9]\d*天前发言$/u.test(s.when)
      :!current(s)&&(!/昨天|昨晚/u.test(sentence)||s.when==='昨天发言'));
    if(!now.length||(!before.length&&new Set(now.map(s=>s.line)).size<2)){
      const simple=now.length&&!/昨天|昨晚|以前|上次|第二次|不止一次/u.test(sentence);
      return {reason:'两次询问心情需要各自的主人发言',replacement:simple?sentence.replace(again,'问'):''};
    }
  }
  const todayQuestion=rows.filter(r=>current(r)&&r.role==='user').map(r=>r.text).join('');
  const askedAboutYesterday=/昨天[^。！？]{0,9}问过/u.test(todayQuestion)&&mood.test(todayQuestion);
  const retrospective=/(?:昨天|昨晚)(?:你|主人)?(?:也|还|就|确实|已经)?(没(?:有)?|未曾)?问(?:过|了)?(?:我)?([^，,。！？]*)/u.exec(sentence);
  if(retrospective&&(mood.test(retrospective[2])||(askedAboutYesterday&&/^(?:这个(?:问题)?|的|呢)?$/u.test(retrospective[2])))&&
     !/[？?]|说不清|说不准|不确定|不记得|记不清|如果|好像|可能|是否|有没有/u.test(sentence)){
    const yesterday=rows.filter(r=>r.role==='user'&&r.when==='昨天发言');
    const evidence=await moodQuestions(yesterday,read);
    if(!yesterday.length||!evidence||Boolean(evidence.length)===Boolean(retrospective[1]))return {reason:'昨天实际问候的原话与这句回忆不符'};
  }
  const recalling=/昨天|昨晚/u.test(todayQuestion)&&/(?:谁|你|我)先(?:提|说)/u.test(todayQuestion);
  const namesInitiator=recalling&&/(?:我|你|主人)(?:自己)?先(?:提|说)|先(?:提|说)[^。！？]{0,10}是(?:我|你|主人)/u.test(sentence);
  if(!counsel.test(sentence)&&!listen.test(sentence)&&!namesInitiator)return null;
  const clauses=sentence.split(/[，,；;]/u).map(s=>s.trim()).filter(Boolean);
  const claims=[];
  // In “我请主人先听” the subject makes the request and 主人 is
  // its recipient. An immediately following “不用急着出主意” shares
  // that speaker. A new subject starts a separate attribution.
  const known=new Map();
  let speaker=null;
  for(const [i,clause] of clauses.entries()){
    const subject=/^(?:昨天|昨晚|刚才|今天)?(?:是)?(我|小鲸鱼|主人|你|他|她)(?:自己)?(?:请(?:主人|你|他|她|我)|让(?:主人|你|他|她|我)|请求(?:主人|你|他|她|我)|愿意(?=听)|说(?:了)?|表示|答应|提出)/u.exec(clause);
    // “有人愿意听” names no initiator. An actual offer by the other
    // participant at that time suffices; a request by the fish does not.
    const unnamed=/^(昨天|昨晚|刚才|今天)?有人(?:愿意|肯)听(?:我(?:慢慢)?(?:说|讲)(?:话)?)?[。！!]?$/u.exec(clause);
    const offered=unnamed&&rows.some(r=>r.role==='user'&&
      (!unnamed[1]||(/昨/u.test(unnamed[1])?r.when==='昨天发言':current(r)))&&
      /(?:^|[，,])我(?:也)?(?:愿意|可以|会|先)听你/u.test(r.text)&&directActor(r,'先听')==='主人');
    if(offered){
      known.set(i+1,{words:clause,who:'主人',part:'先听',first:false});
      speaker=null;
    }else if(subject&&listen.test(clause)&&!/[？?]|没(?:有)?说|如果|会不会/u.test(clause)){
      speaker=['我','小鲸鱼'].includes(subject[1])?'小鲸鱼':'主人';
      known.set(i+1,{words:clause,who:speaker,part:'先听',first:false});
    }else if(speaker&&/^(?:不(?:用|急|必)|先(?:不|别)|别急)[^。！？]{0,14}(?:主意|建议|办法|支招)[。！!]?$/u.test(clause)){
      known.set(i+1,{words:clause,who:speaker,part:'暂缓建议',first:false});
    }else speaker=null;
  }
  for(const c of known.values())claims.push(c);
  if((counsel.test(sentence)||listen.test(sentence))&&known.size!==clauses.length){
    const extracted=await ask(read,'只读这句小鲸鱼的正文，找她转述谁曾提出或答应怎样聊。用分句编号定位。owner 为 1 表示主人，2 表示小鲸鱼。part 为 1 表示先听她说，2 表示暂缓给建议。每个声称都选对应分句，逗号后沿用前句主语。若把方向说反（主人要她听或给主人建议）也抽取，方便复核。first 仅在声称最先提出时填 true。“我希望你先听”“请先听我说”在直接表达愿望；和以前的话无关时留空。已经说过、提过或答应过才是转述。只返回 {"claims":[{"ref":分句编号,"owner":1或2,"part":1或2,"first":true或false}]}。',{分句:clauses.map((s,i)=>[i+1,s])});
    if(!Array.isArray(extracted?.claims))return {reason:'这句聊法的说话人尚未核清'};
    for(const item of extracted.claims){
      const id=Number(item?.ref);
      if(known.has(id))continue;
      const words=clauses[id-1],who=({1:'主人',2:'小鲸鱼'})[item?.owner],part=({1:'先听',2:'暂缓建议'})[item?.part];
      if(!words||!who||!part)return {reason:'转述的话无法对回正文'};
      if(/^我(?:也|只是|还是)?(?:希望|想请|想让)/u.test(words)&&!/昨天|昨晚|上次|提过|说过/u.test(words))continue;
      claims.push({words,who,part,first:item.first===true&&/(?:先|首先|最早|最初)(?:提|开口|说起|说的)/u.test(sentence)});
    }
  }
  const explicit=/^(?:昨天|昨晚|今天|刚才)?(?:是)?(主人|你|他|她)(?:自己)?(?:说|表示|答应)?(?:会|愿意|可以)?先听我|^(?:昨天|昨晚|刚才)我(?:请|请求)(?:主人|你|他|她)先听/u.exec(sentence);
  if(explicit&&!/[？?]|如果|假如/u.test(sentence)){
    const who=explicit[1]?'主人':'小鲸鱼';
    if(!claims.some(c=>c?.who===who&&c.part==='先听'))claims.push({who,part:'先听',words:explicit[0],time:/^(?:昨天|昨晚)/u.test(sentence)?'昨天':'不限'});
  }
  // A shared subject can span a comma even when the model only extracts
  // the first predicate. Check the independent advice promise as well.
  const ownerPromise=/(?:主人|你|他|她)(?:刚才|昨天|自己|也)?(?:说|答应|表示|提出|愿意|会)([^。！？]*?)(?:不(?:用|急|忙|必)|先(?:不|别)|暂时不|别急)[^。！？]{0,13}?(?:主意|建议|办法|支招)/u.exec(sentence);
  if(ownerPromise&&!/我(?:说|想|希望|请|提|问|才|也|要|觉得|告诉)|但我|我却|要是|如果|不知道|没说|没有说/u.test(ownerPromise[0])&&
     !/[？?]/u.test(sentence)&&!claims.some(c=>c?.who==='主人'&&c.part==='暂缓建议')){
    claims.push({who:'主人',part:'暂缓建议',words:ownerPromise[0]});
  }
  if(namesInitiator&&!/分不清|说不准|不记得|不确定|可能|[？?]/u.test(sentence)){
    const subject=/(?:^|[，,]|是)(我|你|主人)(?:自己)?先(?:提|说)/u.exec(sentence);
    if(subject&&!/不是(?:我|你|主人)(?:自己)?先/u.test(sentence)){
      const who=subject[1]==='我'?'小鲸鱼':'主人';
      const lastDay=rows.filter(r=>r.when==='昨天发言');
      const part=lastDay.some(r=>counsel.test(r.text))?'暂缓建议':'先听';
      if(!claims.some(c=>c.who===who&&c.part===part&&c.first))claims.push({who,part,first:true,time:'昨天',words:subject[0]});
    }
  }
  for(const c of claims){
    if(!c||!['主人','小鲸鱼'].includes(c.who)||!['先听','暂缓建议'].includes(c.part)||!refOK({text:sentence},c.words))return {reason:'转述的话无法对回正文'};
    const role=c.who==='主人'?'user':'assistant',topic=c.part==='先听'?listen:counsel;
    const options=rows.filter(r=>topic.test(r.text));
    // “我接着说” can recount yesterday in answer to today's question.
    // Date the act being reported, not the utterance reporting it.
    const yesterday=/昨天|昨晚/u.test(c.words)||(!/今天|现在|刚才/u.test(c.words)&&
      (/^(?:昨天|昨晚)/u.test(sentence)||recalling));
    const today=!yesterday&&/今天|刚才/u.test(c.words);
    const dated=options.filter(r=>(!yesterday||r.when==='昨天发言')&&(!today||current(r)));
    const eligible=dated.filter(r=>r.role===role);
    if(!eligible.length)return {reason:c.who+'缺少亲口提出“'+c.part+'”的原话'};
    const actor=reportedActor(c.words,c.part), menu=c.first===true?dated:eligible;
    const direct=menu.map(r=>({r,actor:directActor(r,c.part)}));
    if(direct.length&&direct.every(item=>item.actor)){
      const matches=direct.filter(item=>!actor||item.actor===actor);
      const supported=c.first===true?eligible.includes(matches[0]?.r):matches.some(item=>eligible.includes(item.r));
      if(supported)continue;
      return {reason:c.who+'与这项聊法的提出人或倾听方向不符'};
    }
    const result=await ask(read,'只按时间顺序读原话，选实际提出指定聊法的人和句子。主人说我愿意听与小鲸鱼请他先听，均按原话归到提出者；仅仅认同或复述对方的请求不能证明是自己先提。暂缓建议要求确实表达先不出主意，只说愿意听、慢慢来或询问是谁说过不够。若要求最先提出，选最早的直接发言。另核对谁听谁说、谁打算暂缓给谁建议。主人请她先听自己，与主人愿意听她说方向相反。待核片段不是证据。保留说话当时的我和你。返回 {"ref":编号,"words":"亲口提出或承诺该事项的连续原话"} 或 null。',{事项:c.part,转述的说话人:c.who,待核片段:c.words,小鲸鱼正文:sentence,要求最先:c.first===true,发言:menu.map((r,i)=>[i+1,r.when,r.role==='user'?'主人':'小鲸鱼',r.text])});
    const source=menu[Number(result?.ref)-1];
    if(!eligible.includes(source)||!refOK(source,result?.words)||!topic.test(result.words)||meta.test(result.words))return {reason:c.who+'与“'+c.part+'”的公开原话对不上'};
  }
  return null;
}

export function speechReviewer(dialogue,read,{addressed=false}={}){
 const rows=speechSources(dialogue),cache=new Map();
 async function inspect(sentence){
   if(presentSpeakingChoice(sentence,{addressed}))return null;
   if(!cache.has(sentence))cache.set(sentence,await checkSentence(sentence,rows,read));
   return cache.get(sentence);
 }
 return async function review(text){
  if(!text)return {text,issues:[]};
  const issues=[],kept=[];
  for(const s of split(text)){
    const issue=await inspect(s);
    if(!issue)kept.push(s);
    else{
      issues.push({核实项:'问候与聊法',待核原句:s,原因:issue.reason});
      let replacement=issue.replacement;
      if(!replacement&&/聊法|出主意|暂缓建议/u.test(issue.reason)){
        // Keep a separately supported offer to listen. Drop a dependent
        // causal tail along with the unverified promise about advice.
        const prefix=s.split(/[，,；;]/u)[0];
        if(prefix!==s&&listen.test(prefix)&&!counsel.test(prefix))replacement=prefix+'。';
      }
      if(replacement&&!await inspect(replacement))kept.push(replacement);
    }
  }
  return {text:issues.length?kept.join('').trim()||null:text,issues};
 };
}

export function reviewSpeech(text,dialogue,read){
  return speechReviewer(dialogue,read,{addressed:true})(text);
}
