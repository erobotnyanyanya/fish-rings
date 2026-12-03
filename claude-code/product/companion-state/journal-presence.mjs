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
  const literalText=outsidePlans.replace(figurativeSeat,'');
  for(const c of claims){
    if(c&&typeof c.words==='string'&&!text.includes(c.words)&&owners.some(l=>quoted(l.text,c.words)))continue;
    if(!c||!quoted(text,c.words)||!privateClaimKinds.has(c.kind))return {原因:'待核的在场断言无法对回正文'};
    // A citation must actually contain the physical claim. For instance
    // “我好像好一点” says nothing about whose posture was witnessed.
    if((c.kind==='小鲸鱼坐着'||c.kind==='陪坐')&&!/坐|落座|就座|入座|并排|身[边旁]|旁边/u.test(c.words))continue;
    if(c.kind==='现场见闻'&&!dockContext)continue;
    if((c.kind==='陪坐'||c.kind==='小鲸鱼坐着')&&!literalText.includes(c.words)&&
       (indirectSeats.some(m=>m.includes(c.words))||!seats.test(c.words.replace(offeredSeat,'').replace(intendedSeat,''))))continue;
    const age=c.age===null?null:Number.isInteger(c.age)?c.age:0;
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
