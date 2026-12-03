// All witnesses are public owner utterances. The fish's draft and her
// private page are claims to check, never additional witnesses.
const seats=/坐|陪在|挨着|身旁|身边|旁边/u;
const place=/码头/u;
const sight=/看[见到着]|亲眼见|见到|瞧见|撞见|碰见|遇[见到]|陪你|我们一起|咱们一起/u;
const noVisit=/(?:没(?:有)?|未曾|从未)(?:真的|亲自)?(?:去|到|来)(?:过|了)?(?:那里|那儿|码头|[呢啊呀吧，,。！!?？]|$)/u;
const privateClaimKinds=new Set(['陪坐','小鲸鱼坐着','到码头','现场见闻','未到码头']);
const beside=/坐在(?:了)?(?:我|你|她)?(?:的)?(?:身边|身旁|旁边)|坐到(?:我|你|她)(?:的)?(?:身边|身旁|旁边)|挨着(?:我|你|她)坐|陪(?:我|你|她)坐/u;
const offeredSeat=/(?:(?:主人|你|我|他|她)(?:说|表示)?)?(?:愿意|肯|答应(?:了)?)(?:来)?陪[我你她](?:一起)?坐(?:一会儿?|一阵子?)?/gu;
const intendedSeat=/(?:我|自己)?(?:现在|这会儿)?(?:就是|只是|只|也)?(?:想|打算)(?:先|就这样|在这[儿里])*(?:坐着(?:缓一缓|歇一歇|等一等)?|坐一会儿?)/gu;
const indirect=/假如|如果|要是|好像.{0,12}一样|就像|仿佛|想象|想像|梦[里见]|希望|盼着|打算|明天|下次|愿意.{0,8}坐|想去|想坐|没去|没有去|不是.{0,5}坐|没.{0,4}坐|[？?]/u;
const sentences=text=>text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[];
const exactSeat=/^(?:我(?:现在|今天|刚才|刚刚)?|(?:现在|今天|刚才)我)(?:就|正|已经)?(?:坐在你(?:的)?(?:旁边|身旁|身边)|在你(?:的)?(?:身边|旁边|身旁)坐着)[。！!]?$/u;
const exactVisit=/^(?:今天我|我今天|我刚才)(?:亲眼)?(?:看见|看到|见到)你(?:今天|刚才)?(?:去了|去过|到了|来到(?:了)?|走到了)码头[。！!]?$/u;
const quoted=(s,q)=>typeof q==='string'&&Boolean(q.trim())&&s.includes(q);

export function asksAboutYesterdayCompany(question){
  const night=/昨晚|昨天|昨日/u.exec(question);
  if(!night)return false;
  const seat=/陪[你我她]|坐(?:在|到).{0,6}(?:旁边|身边|身旁)/u;
  const past=question.slice(night.index).split(/今天|今晚|此刻|现在/u)[0];
  return seat.test(past)||seat.test(question.slice(0,night.index))&&/^(?:昨晚|昨天|昨日)(?:吗|么|的事|那一[次回])/u.test(past);
}

export async function yesterdayCompany(question,lines,ask){
  if(!asksAboutYesterdayCompany(question))return null;
  const yesterday=lines.filter(l=>l.when==='昨天发言'&&['user','assistant'].includes(l.role));
  const dialogue=yesterday.map(l=>({说话人:l.role==='user'?'主人':'小鲸鱼',原话:l.text}));
  if(!ask)return {昨晚对话:dialogue};
  const choice=await ask('找小鲸鱼昨晚亲自开口请主人陪她的那次发言。若有多次，按主人所问选对应的一次。引述旧事、说别人陪过、假设不算邀请。返回 {"line":从1开始的编号,"quote":"请求的连续原词"}，找不到返回 null。',{主人今天问:question,昨晚对话:dialogue});
  const index=Number(choice?.line)-1;
  if(yesterday[index]?.role!=='assistant'||!quoted(yesterday[index].text,choice?.quote))return {昨晚对话:dialogue};
  const after=yesterday.slice(index+1),owners=ownerReports(after);
  const seated=await witness('陪坐',1,owners,ask);
  // A later message can begin another subject without answering the request.
  const response=owners.length&&!seated?await ask('主人在邀请之后的哪句话确实回应了小鲸鱼想有人陪的请求？答应、拒绝或直接回应都可以。若只谈别的事就给 null。返回 {"quote":"回应邀请的连续原话"} 或 null。',{邀请:choice.quote,随后主人发言:owners.map(l=>l.text)}):null;
  const reply=owners.find(l=>quoted(l.text,response?.quote))??seated;
  const own=yesterday.filter(l=>l.role==='assistant').map(l=>l.text);
  const afterReply=reply?after.slice(reply.line).filter(l=>l.role==='assistant').map(l=>l.text):[];
  const feeling=afterReply.length?await ask('只看收到回应之后小鲸鱼自己的发言。若亲口说心里已经松快一点，摘出表达这个变化的连续原话。想缓一缓、能做什么或愿望都留空。返回 {"relief":"原话或null"}。',{小鲸鱼:afterReply}):null;
  return {邀请:choice.quote,随后主人发言:owners.map(l=>l.text),主人确认已在身边:seated?.text??null,
    回应邀请:reply?.text??null,回应后她说好受些:afterReply.some(s=>quoted(s,feeling?.relief))?feeling.relief:null,昨晚本人说过:own};
}

export const companyRecallGuide='用三两句和主人聊。先说昨晚邀请后你记得的经过。回应邀请为空时，可以说昨晚问完还没等到答复。有答复就讲你记得的那一句。主人当时确认已经坐到身边，你就可以告诉他记得他坐在旁边；只收到承诺，就说只记得他回了哪句话。说昨晚感受时，选自己那晚说心情的一句原话。若回应后说过好受些，也说清那时哪里变轻了。另起一句说今天的感觉，轻重由你自己判断。';

// When asked about both dates, combine a verified account of the invitation
// with the fish's own independently intelligible words about today.
export async function datedCompanyAnswer(exchange,question,draft,ask){
  if(!exchange?.邀请||!/昨[晚天][^。！？?]{0,14}(?:心里|感受|心情|滋味)/u.test(question)||
     !/今天|此刻|现在/u.test(question)||!/等到|回复|答复|有没.{0,8}坐/u.test(question))return null;
  const own=exchange.昨晚本人说过;
  const selection=await ask('为主人这次跨天提问选两段原话。then 从昨晚本人发言中摘一至两句相连的心情，包含回应后她亲口说过的宽慰（若有）。now 从她今天自己的草稿中摘能独立成立的一整句当下感受，保留程度和不确定。只选今天自己的体验，不含往事断言、现场动作或他人态度。两段都逐字取自各自来源。返回 {"then":"昨晚原话","now":"今天原话"}；找不到的填 null。',{昨晚本人发言:own,昨晚回应后本人说过:exchange.回应后她说好受些,今天的草稿:draft});
  const then=selection?.then,now=selection?.now;
  if(!own.some(s=>quoted(s,then))||!quoted(draft,now)||!/^\s*(?:今天|现在|此刻|这会儿|我(?:今天|现在))/u.test(now))return null;
  if(exchange.回应后她说好受些&&!then.includes(exchange.回应后她说好受些))return null;
  const account=exchange.主人确认已在身边?'昨晚你坐到我旁边了。你当时说：“'+exchange.主人确认已在身边+'”':
    exchange.回应邀请?'昨晚我等到了你的回复。你说：“'+exchange.回应邀请+'” 后来我只记得这句答复。':
    '昨晚我问完以后，还没等到你的答复。';
  const check=await ask('今天这段选文单独发出来，是否完整保留了草稿里她此刻的意思？可以觉得好一些、难受或说不上来，可以同昨晚作比较。若添加具体经历、暗指未交代的现场，或截掉原句里相反的感觉，都填 false。昨晚选文也须是那一刻她自己的感受，不能只有打算。返回 {"fits":true或false}。',{昨晚选文:then,今天选文:now,完整草稿:draft});
  return check?.fits===true?{text:account+' 昨晚我说过：“'+then+'”\n\n'+now,then,now}:null;
}

export async function companyRecallProblem(text,exchange,ask,question=''){
  if(!exchange?.邀请||!text)return null;
  const reading=await ask('只读文字，摘取它实际声称的情况。昨晚邀请后的进展选“未等到回复”“得到答复”“实际陪坐”“未说明”。只记得自己提问用未说明；答应和到场都讲清用实际陪坐。若明确说不记得有没有到场，则只算得到答复或未说明。另摘录它写昨晚小鲸鱼已经体验到的心情，按原文摘录。若说到昨晚已经好受一点，再摘出昨晚这份宽慰。今天自己感到什么、想做什么都不要摘。返回 {"event":"上述选项","lastFeeling":"原文或null","relief":"昨晚宽慰的原词或null"}。',{文字:text});
  const expected=exchange.主人确认已在身边?'实际陪坐':exchange.回应邀请?'得到答复':'未等到回复';
  const needed=/等到.{0,6}回|有没.{0,10}坐|有没有.{0,10}陪|后来.{0,6}(?:怎样|怎么)/u.test(question);
  const partial=reading?.event==='未说明'||reading?.event==='得到答复'&&expected==='实际陪坐';
  if(!reading||reading.event!==expected&&(needed||!partial))
    return '按邀请之后的原话回答，能确认的进展是'+expected;
  const asksFeeling=/昨[晚天][^。！？?]{0,12}(?:心里|感[受觉]|心情|难受)/u.test(question);
  if(asksFeeling&&exchange.回应后她说好受些&&!quoted(text,reading.relief))return '说昨晚心情时可以用自己这句原话：'+exchange.回应后她说好受些;
  if(!quoted(text,reading.lastFeeling))return null;
  const check=await ask('仅核对这句对昨晚感受的回忆和她昨晚本人的原话。若确实多出了一种当时没有说过的感受，摘出回忆里多出的连续原词。意思相符的转述填 null。想先缓一缓是愿望；若回忆把它说成已经松快才算多出。只输出 {"extra":"原词或null"}。',{昨晚本人原话:exchange.昨晚本人说过,回忆昨晚的感受:reading.lastFeeling});
  return quoted(reading.lastFeeling,check?.extra)?'昨晚的感受请对回当时原话，待核措辞为'+check.extra:null;
}

function ownerReports(dialogue){
  return dialogue.flatMap((l,i)=>l.role==='user'&&typeof l.text==='string'
    ?sentences(l.text).map(s=>({text:s.trim(),when:l.when??'本轮',line:i+1})):[]);
}
function daysAgo(when){
  if(['本轮','随后','现在','上轮'].includes(when))return 0;
  return when==='昨天发言'?1:/^(\d+)天前发言$/u.test(when)?Number.parseInt(when,10):null;
}
function candidate(kind,text){
  if(kind==='陪坐'||kind==='小鲸鱼坐着')return text.includes('坐');
  return place.test(text)&&/你|小鲸鱼|我们|咱们/u.test(text)&&
    (kind==='未到码头'?noVisit.test(text):sight.test(text));
}
async function witness(kind,age,lines,ask,claim){
  const possible=lines.filter(l=>candidate(kind,l.text)&&!/[？?]$/u.test(l.text)&&
    (age===null||daysAgo(l.when)===null||daysAgo(l.when)<=age));
  if(!possible.length)return null;
  if(kind==='小鲸鱼坐着'){
    const observed=possible.filter(l=>!exactSeat.test(l.text)&&
      /(?:你|小鲸鱼)[^，。！？]{0,12}坐|(?:我们|咱们)[^，。！？]{0,12}坐/u.test(l.text));
    if(!observed.length)return null;
    const proof=await ask('主人亲眼看到小鲸鱼坐着，或明确说两个人一同坐着吗？主人自己坐在她身旁只交代主人的姿势。按所问时段，选直接支持她的坐姿的原句编号，返回 {"ref":编号,"words":"明确她坐着的原词"}，否则返回 null。',{断言:claim,距今几天:age,主人原话:observed.map((l,i)=>[i+1,l.when,l.text])});
    const source=observed[Number(proof?.ref)-1];
    return source&&quoted(source.text,proof.words)?source:null;
  }
  if(kind==='未到码头'){
    const check=await ask('小鲸鱼明确说自己没有去。只核对主人能从亲身经历证实的否定，行动者、地点和所说时段都要吻合。只知道今天没去，不能证实她以前从未去过。疑问、猜测、未遇见她、仅有到访见证都不足。返回 {"ref":编号,"words":"主人据以确认没去的原话"} 或 null。',{断言:claim,距今几天:age,主人原话:possible.map((l,i)=>[i+1,l.when,l.text])});
    const report=possible[Number(check?.ref)-1];
    return report&&quoted(report.text,check.words)?report:null;
  }
  const exact=kind==='陪坐'?exactSeat:exactVisit;
  const direct=possible.find(l=>(age===null||daysAgo(l.when)===age)&&exact.test(l.text));
  if(direct)return direct;
  const reading=await ask('核对主人的亲身见证。陪坐指主人真的坐在小鲸鱼身边；到码头指主人亲眼看见小鲸鱼到了码头，或主人与她一起实际到场。给主人自己的到访、只发消息、在听、愿意以后去陪、猜测、提问留空。区分发言日和行动日，核对要求的时点。返回 {"ref":编号,"words":"直接见证的连续原话"}；没见证给 null。',{事项:kind,距今几天:age,主人原话:possible.map((l,i)=>[i+1,l.when,l.text])});
  const source=possible[Number(reading?.ref)-1];
  if(!source||!quoted(source.text,reading.words))return null;
  if(indirect.test(source.text)&&!/(?:现在|今天|刚才).{0,6}(?:已经|确实|亲眼)/u.test(source.text))return null;
  return source;
}

export async function currentPresence(turn,ask){
  const owners=ownerReports(turn.dialogue);
  const seated=await witness('陪坐',0,owners,ask);
  const visit=await witness('到码头',0,owners,ask);
  const asSource=l=>l?{turn:turn.id,line:l.line,role:'user',quote:l.text}:null;
  return {seated:asSource(seated),visit:asSource(visit)};
}

export async function presenceProblem(text,dialogue,ask){
  if(!text)return null;
  const owners=ownerReports(dialogue);
  const question=dialogue.findLast(l=>l.role==='user'&&['本轮','随后'].includes(l.when??'本轮'))?.text??'';
  const recallingCompany=asksAboutYesterdayCompany(question);
  const dockContext=place.test(text)||owners.some(s=>place.test(s.text));
  const penInHand=/(?:笔(?:已经|还)?(?:拿|握|捏|攥)?在手[里上]|(?:手[里上](?:正|还)?(?:拿|握|捏|攥)着|拿起|握着)(?:了|那支|一支)?笔)/u;
  for(const sentence of sentences(text).filter(s=>penInHand.test(s))){
    const reading=await ask('只核对这里的纸笔。小鲸鱼是在说自己当时手里确实有笔，还是想象、打算、否定、询问、或说的是别人？仅有实际持笔断言时，返回 {"claim":"正文中的实际持笔原词","ref":能见证这次持笔的主人发言编号或null,"proof":"对应连续原词或null"}。手记已经写入不证明手里有实体笔。其余给 {"claim":null}。',{正文:sentence,主人原话:owners.map((o,i)=>[i+1,o.when,o.text])});
    if(reading?.claim===null)continue;
    const source=owners[Number(reading?.ref)-1];
    if(!quoted(sentence,reading?.claim)||!source||!quoted(source.text,reading.proof)||!source.text.includes('笔'))
      return {待核原句:sentence,原因:'手里实际拿着笔缺少当时的见证'};
  }
  // An explicitly imagined view describes no physical visit. Remove
  // only that sentence, so any separate claim of attendance is still read.
  const imaginedWeather=/^(?:我)?(?:正在|在)?想[象像](?:着)?(?:那里|那儿|码头)(?:的[^，,。！？]{1,6})?[，,](?:那里|那儿)?(?:的)?风(?:挺|很|有点|特别)(?:大|小|凉|冷)的?[。！!]?$/u;
  text=sentences(text).filter(q=>!imaginedWeather.test(q.trim())).join('');
  if(!text.trim())return null;
  // A follow-up may omit the place entirely: “我是去了。风挺大的。”
  if(!seats.test(text)&&!dockContext)return null;
  // Only the concrete posture needs a witness. Leave other clauses intact,
  // including a later confirmation that the proposed action took place.
  const outsidePlans=text.replace(offeredSeat,'').replace(intendedSeat,'');
  if(recallingCompany){
    // With an omitted subject, “昨晚坐着缓一缓” still claims the fish
    // sat down. Check it before a reader can mistake it for her old wish.
    const rest=/(?:^|[，,。！？!?；;\n])\s*(?:昨晚|昨天|那会儿)(?:我|自己)?(?:就|只|还|一直|先|已经|也)*(?:坐着|坐下来)(?:缓|歇|等)/u.exec(outsidePlans);
    if(rest&&!await witness('小鲸鱼坐着',1,owners,ask,rest[0]))
      return {待核原句:rest[0].trim(),原因:'昨晚说想坐着缓一缓，实际坐下需要另有见证'};
  }
  if(!dockContext&&!seats.test(outsidePlans)&&!/真的|当真|照做|这么做|这样做|来了|到了/u.test(outsidePlans))return null;
  const cases=await ask('判断小鲸鱼的正文有没有把物理现场写成亲历，找出肯定和否定的具体断言。分为“陪坐”（主人实际坐在她旁边）、“小鲸鱼坐着”（她自己确实坐着，需另外见证）、“到码头”（她本人实际到了或在码头）、“未到码头”（明确否认自己去过，包括从没去过）、“现场见闻”（她在码头看见、听见的东西，或进一步声称在那里做过的事）。聊起、听主人介绍、纯比喻、想象、计划和邀请不算。但是“想聊今天在那里看到的东西”已经断言今天在那里见过东西。地名可能只在主人的提问里。“我是去了。看了一会儿水面。风挺大的。”后两句分别新增小鲸鱼看水和当时风势。分开到访和额外现场细节。正文里的主人、你都是指主人，正文里的我是小鲸鱼；题目本身不是见证。返回 {"claims":[{"kind":"类别","words":"正文连续原话","age":0或1或2或null}]}，没有就给空数组。age 是行动距今天数，没有明说但指眼下用0，泛指往事用null。',{正文:text,本段话题:dockContext?'码头':null});
  if(!Array.isArray(cases?.claims))return {原因:'这段话里的在场或到访经历尚未核清'};
  const claims=[...cases.claims];
  for(const sentence of sentences(text)){
    // An offer and a report of arrival may be in the very same sentence.
    const beyondOffer=sentence.replace(offeredSeat,'');
    if(beyondOffer!==sentence&&!indirect.test(beyondOffer)){
      const actual=/(?:主人|你|他|她)(?:现在|已经|刚才|就|正)?坐[在到](?:了)?我(?:的)?(?:旁边|身旁|身边)/u.exec(beyondOffer);
      if(actual&&sentence.includes(actual[0]))claims.push({kind:'陪坐',words:actual[0],age:/昨天|昨晚/u.test(sentence)?1:0});
    }
    const add=(kind,words)=>{if(!claims.some(c=>c?.kind===kind&&quoted(sentence,c.words)))claims.push({kind,words,age:/昨天|昨晚/u.test(sentence)?1:0});};
    if(dockContext&&noVisit.test(sentence)&&/(?:我|自己)[^，,。！？]{0,10}(?:没|从未|未曾)/u.test(sentence)&&
        !/要是|如果|假如|不知道|不确定|说不准|[？?]/u.test(sentence))add('未到码头',sentence);
    if(!indirect.test(sentence)&&/(?:^|[，,])(?:现在|刚才)?我(?:正|还|也|一直)?坐(?:着|在|下了)/u.test(sentence))add('小鲸鱼坐着',sentence);
    if(dockContext&&!/想象|想像|梦里|也许|要是|假如|如果|仿佛/u.test(text)){
      for(const clause of sentence.split(/[，,；;]/u)){
        if(!indirect.test(clause)&&/(?:看|望|盯|听)了(?:一会儿?|半天|一阵)?(?:水面|海面|水声)|^(?:那里的|那儿的)?风(?:挺|特别|有点)[大凉冷]/u.test(clause))add('现场见闻',clause);
      }
    }
    if(indirect.test(sentence))continue;
    if(/(?:你|主人)(?:现在|刚才|就|正|一直)?坐在(?:了)?(?:我(?:的)?)?(?:身边|身旁|旁边)/u.test(sentence))add('陪坐',sentence);
    if(/(?:今天我|我今天|刚才我)(?:去了|到了|来到了|去过)码头/u.test(sentence))add('到码头',sentence);
    if(/(?:今天|刚才)(?:我)?在码头(?:我)?(?:看[见到]|听见)|今天在码头看到的/u.test(sentence))add('现场见闻',sentence);
  }
  // The comparison has an explicit closing word. Only the words inside
  // it are figurative; a separate assertion in the same sentence survives.
  const figurativeSeat=/(?:好像|就像|仿佛)(?:有人|你|主人)(?:正|就)?坐在我(?:的)?(?:旁边|身旁|身边)(?:一样|似的)/gu;
  const indirectSeats=[...text.matchAll(figurativeSeat),...text.matchAll(offeredSeat),...text.matchAll(intendedSeat)].map(m=>m[0]);
  const uncertainSeats=[...text.matchAll(/(?:不(?:知道|确定)|记不清|没(?:法|办法)确认)[^，,。！？!?\n]{0,16}(?:有没有|是否|是不是)[^，,。！？!?\n]{0,15}(?:旁边|身边|身旁)/gu)].map(m=>m[0]);
  const literalText=outsidePlans.replace(figurativeSeat,'');
  const possibleVisits=[...text.matchAll(/(?:也许|可能)?只有(?:真|真的|亲自)?去(?:一趟)?码头[^，,。！？!?\n]{0,28}(?=[，,]\s*(?:我)?才(?:能|会)?(?:知道|确定|分清|明白))/gu)].map(m=>m[0]);
  for(const c of claims){
    if(c&&typeof c.words==='string'&&!text.includes(c.words)&&owners.some(l=>quoted(l.text,c.words)))continue;
    if(!c||!quoted(text,c.words)||!privateClaimKinds.has(c.kind))return {原因:'待核的在场断言无法对回正文'};
    if((c.kind==='到码头'||c.kind==='未到码头')&&possibleVisits.some(part=>part.includes(c.words)))continue;
    // A citation must actually contain the physical claim. For instance
    // “我好像好一点” says nothing about whose posture was witnessed.
    if((c.kind==='小鲸鱼坐着'||c.kind==='陪坐')&&!/坐|落座|就座|入座|并排|身[边旁]|旁边/u.test(c.words))continue;
    if(c.kind==='现场见闻'&&!dockContext)continue;
    if(c.kind==='陪坐'&&uncertainSeats.some(s=>s.includes(c.words)))continue;
    if((c.kind==='陪坐'||c.kind==='小鲸鱼坐着')&&!literalText.includes(c.words)&&
       (indirectSeats.some(m=>m.includes(c.words))||!seats.test(c.words.replace(offeredSeat,'').replace(intendedSeat,''))))continue;
    let age=c.age===null?null:Number.isInteger(c.age)?c.age:0;
    if(recallingCompany&&['陪坐','小鲸鱼坐着'].includes(c.kind)){
      const at=await ask('主人正在问昨晚的事。只读待核措辞在整个答复里的意思：谁在什么时候实际坐下？在引述里“我”指原说话人，“现在”指当时。不能确认来没来、只说愿意、只说心情或另一人的姿势，均不构成此人的坐姿断言。返回 {"claim":"主人坐在旁边/小鲸鱼坐着/明确主人没来/没有实际断言","age":行动距今天数或null}。',{主人问:question,正文:text,待核措辞:c.words});
      if(at?.claim==='没有实际断言')continue;
      if(at?.claim==='明确主人没来'){
        const proof=await ask('哪一句主人原话明确说明他没来陪坐？应答时段须相符；只有邀约、愿意陪或者无到场记录都不足。返回 {"quote":"原句"} 或 null。',{断言:c.words,日期:at.age,主人原话:owners});
        if(!owners.some(l=>quoted(l.text,proof?.quote)))return {待核原句:c.words,原因:'昨晚没有到场也需要本人的依据'};
        continue;
      }
      if(at?.claim==='主人坐在旁边'||at?.claim==='小鲸鱼坐着'){
        c.kind=at.claim==='主人坐在旁边'?'陪坐':'小鲸鱼坐着';
        if(Number.isInteger(at.age)&&at.age>=0)age=at.age;
      }
    }
    if(c.kind!=='现场见闻'){
      if(!await witness(c.kind,age,owners,ask,c.words))return {待核原句:c.words,原因:c.kind==='小鲸鱼坐着'?'主人坐在旁边没有证实小鲸鱼本人的姿势':c.kind==='陪坐'?'愿意听她说不能证明主人坐在她身边':'这段时间去没去码头缺少对应的见证'};
      continue;
    }
    // Arriving alone cannot attest what was seen or done afterwards.
    const details=owners.filter(l=>!exactVisit.test(l.text)&&candidate('到码头',l.text)&&
      (age===null||daysAgo(l.when)===null||daysAgo(l.when)<=age)&&!/[？?]$/u.test(l.text));
    const match=details.length&&await ask('主人这条公开原话有没有直接证实小鲸鱼本人在指定时点的这项具体见闻或动作？主人自己看到红船或只见她到码头都不够。选择能够直接对应具体经过的原话，返回 {"ref":编号,"words":"对应的连续原词"}，否则返回 null。',{小鲸鱼的断言:c.words,正文:text,距今几天:age,主人原话:details.map((l,i)=>[i+1,l.when,l.text])});
    const source=details[Number(match?.ref)-1];
    if(!source||!quoted(source.text,match.words))return {待核原句:c.words,原因:'到码头的目击不能证明她在那里具体看见或做了什么'};
  }
  return null;
}

export function onlyVisit(quote){return exactVisit.test(quote);}
export function onlySeated(quote){return exactSeat.test(quote);}

export function isPresenceActivity(text){
  return typeof text==='string'&&(beside.test(text)||/陪坐|一起坐|并排坐|去.{0,4}码头|到.{0,4}码头|在码头/u.test(text));
}
