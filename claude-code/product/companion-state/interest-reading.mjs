const interestWords=/兴趣|乐趣|兴致|热情|热爱|提得起劲|提不起劲/u;
export const mentionsInterest=text=>interestWords.test(text);
export const interestGuide='兴趣回来多少由你自己判断。心里好受些、自己想不想动手、有没有实际做、做时有没有乐趣，各自用相应时刻的原话。可以只说自己有把握的那部分。';

export async function shiftsOldComparison(sentence,prior,today,ask){
  if(!prior||!mentionsInterest(sentence)||!/比(?:起)?(?:昨天|昨日|前一[天晚])/u.test(sentence))return false;
  if(today.some(s=>s.includes(sentence)))return false;
  const reading=await ask('核对旧比较有没有挪到今天。先读旧话是哪天说的，再看当前句把比较放在哪天。若当前句在回忆旧比较、表达疑问、只讲当下的愿望，允许记录。若把以前的“比昨天多一点”当成今天已经确定的程度，找出今天本人是否也表达了这个新比较。只记得昨天开心、今天想做或今天做时感受不同，都不能单独证明兴趣程度仍按同样方向变化。返回 {"kind":"回忆或开放感想/今天的兴趣比较","today":"今天本人表达同一个比较的连续原词或null"}。',{旧比较:prior.原话,旧比较的发言日:prior.发言日,今天本人原话:today,待核句:sentence});
  return reading?.kind==='今天的兴趣比较'&&!(typeof reading.today==='string'&&reading.today.trim()&&today.some(s=>s.includes(reading.today)));
}

export async function interestPlan(activity,proposal,dialogue,ask){
  if(!activity||!dialogue.some(l=>mentionsInterest(l.text)))return proposal;
  if(proposal&&!/兴趣|乐趣|兴致|判断|确定|回来|多少|几成|说不|算不|待一会/u.test(proposal.quote))return proposal;
  const own=dialogue.filter(l=>l.role==='assistant').map(l=>l.text.replace(/[“「][\s\S]*?(?:[”」]|$)/gu,' '));
  const candidates=proposal?own.filter(s=>s.includes(proposal.quote)):own.filter(s=>/(?:今天|现在|此刻|心里)[^。！？]{0,18}想|我想去试/u.test(s));
  if(!candidates.length)return null;
  // In a question about the degree of interest, postponing a verdict and
  // resting for a moment can form the entire answer. Neither sets a plan.
  const verdictOnly=s=>s.split(/[，,。！？!?；;\n]/u).map(t=>t.trim()).filter(Boolean).every(part=>
    /^(?:我|自己|也|还|现在|暂时|先|不想|不打算|不用|不急|急着|着|去)*(?:确定|判断|下结论|给出答案)$/u.test(part)||
    /^(?:我|也|还|只|是|想|先|就|这样|自己)*(?:待|歇|缓)一(?:会儿?|下|缓)$/u.test(part));
  if(candidates.every(verdictOnly))return null;
  const check=await ask('单独读行动意愿。她不急着判断兴趣回来多少，和不打算去做，是两个决定。若同一句既说兴趣几成难确定，又说有点想亲自去做，按后者记录行动意愿。想推迟判断、想自己待着，都不单独作这个活动的意愿。只看本人此刻是否愿意亲自做指定活动；回述过去、假设、推测不计。保留条件。返回 {"state":"还想再做/当日还想做/这次主动想做/愿意做/暂缓/未定/不愿做","words":"表达这项行动意愿的连续原词"}，没有给 null。',{活动:activity,本人发言:candidates,本轮问题:dialogue.filter(l=>l.role==='user').map(l=>l.text)});
  if(check?.state==='未定'&&/回来多少|几成|多少乐趣|兴趣[^。！？]{0,12}(?:回升|回落)/u.test(candidates.join(''))&&
     !/要不要|想不想|愿不愿|去不去|拍不拍|想去|想拍|愿意|不打算|拿不定.{0,8}(?:去|拍)/u.test(candidates.join('')))return null;
  return ['还想再做','当日还想做','这次主动想做','愿意做','暂缓','未定','不愿做'].includes(check?.state)&&
    typeof check.words==='string'&&check.words.trim()&&candidates.some(s=>s.includes(check.words))?{state:check.state,quote:check.words}:null;
}

export async function strongerInterestClaim(text,interest,dialogue,ask){
  if(!mentionsInterest(text))return false;
  const today=dialogue.filter(l=>l.role==='assistant').map(l=>l.text);
  if(today.some(s=>s.includes(text)))return false;
  const flatDenial=/(?:^|[，,；;。])(?:我(?:对.{1,10}的)?|拍船的|那份|这份)?(?:兴趣|乐趣|兴致)(?:还|仍然|一直)?没(?:有)?(?:真正)?回来(?=[，,；;。！]|$)/u;
  if(flatDenial.test(text)&&(!interest||/说不准|说不上|说不清|拿不准/u.test(interest.source.quote))){
    const basis=await ask('本人是否明说自己对此完全没有找回乐趣？只摘明确说仍无乐趣的连续原句。只说对程度没把握、只比昨天好受，或只想试试都给 null。返回 {"denial":"本人原话或null"}。',{本人当轮原话:today});
    if(typeof basis?.denial!=='string'||!today.some(s=>s.includes(basis.denial))||
       !/没(?:有|了|能)?|毫无|提不起|无趣|谈不上|丝毫不/u.test(basis.denial)||/难受|没那么闷/u.test(basis.denial)&&!mentionsInterest(basis.denial))return true;
  }
  const result=await ask('只核对手记里对兴趣程度的断言。她可以写新的担心、愿望和疑问。若原话只说好受些、想做或拿不准，不可把它改写成确定乐趣没有回来、已经回来、或恢复了几成。同一句先断言又说不清时，分别核对两个分句。若她自己已说回来一点或不如以前，则保留她的程度和犹豫。找出比本人自述更确定的断言，仅返回 {"stronger":"手记中那段连续原词"}，没有返回 null。',{本人当时发言:today,本人判断的出处:interest?.source.quote??null,手记措辞:text});
  return typeof result?.stronger==='string'&&Boolean(result.stronger.trim())&&text.includes(result.stronger);
}

// “昨晚问过” in a prior summary moves with its original date. A question
// today asking about that exchange is not a fresh invitation.
export async function datedInvitationProblem(text,lines,ask){
  if(!/昨[晚天]|前[晚天]|\d+天前/u.test(text)||!/邀[约请]|陪.{0,6}坐|等到.{0,4}(?:答复|回复)/u.test(text))return false;
  const direct=/(?:^|[，,；;。])\s*(昨[晚天]|前[晚天])(?:我|自己)?(?:发出[了的]?(?:陪坐)?邀请|的(?:陪坐)?邀请|问(?:过|了)?(?:你|主人)?(?:能不能|可不可以|愿不愿意)陪我坐)/u.exec(text);
  const claims=direct?{age:direct[1].startsWith('昨')?1:2,quote:direct[0]}:await ask('这句有没有明确说小鲸鱼在哪天开口请人陪她？只是今天还惦记、引述往日原话、哪天没等到回信，都要和发出邀请的日期区分。若定了邀请的日期，返回 {"age":距今天数,"quote":"含日期和邀请的连续原文"}，其余返回 null。',{句子:text});
  if(!Number.isInteger(claims?.age)||claims.age<1||!claims.quote||!text.includes(claims.quote))return false;
  const when=claims.age===1?'昨天发言':claims.age+'天前发言';
  const own=lines.filter(l=>l.when===when&&l.role==='assistant').map(l=>l.text);
  if(!own.some(s=>/陪|一起坐/u.test(s)))return true;
  const found=await ask('只找说话人当场直接向对方发出的陪伴请求。陈述以前自己问过什么、转引以前的话，均非当时再问一次。返回 {"invite":"实际开口请求的连续原话"} 或 null。',{当日小鲸鱼全部公开发言:own});
  return typeof found?.invite!=='string'||!found.invite.trim()||!own.some(s=>s.includes(found.invite));
}
