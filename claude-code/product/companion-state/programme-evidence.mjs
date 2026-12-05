// The programme can be public knowledge while the fish's visit is unknown.
// Only the owner's public testimony can establish her physical observation.
const programme=/节目单|排片表|场次表|放映表/u;
const sight=/看|瞧|扫|瞥|读|浏览|翻|盯|查阅|核对|逐行|逐项|查找|找.{0,6}(?:名字|片名)/u;
const sentences=text=>(text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).map(q=>q.trim()).filter(Boolean);
export const mentionsProgramme=text=>programme.test(text);

// A chat can mention the programme days after the owner last reported the
// result. A question about feelings or an offer of company is not a new result.
export function programmeReports(lines){
 return lines.filter(l=>l.role==='user').flatMap(l=>sentences(l.text).filter(q=>
   !/[？?]$/u.test(q)&&programme.test(q)&&/贴出|贴在|公布|排进|排上|排了|没.{0,4}排|撤下|撤掉|撤了|写着|列出|名单上有|加上/u.test(q)&&
   !/如果|假如|要是|会不会|猜测|也许|记得.{0,8}(?:昨天|那天|当时)|那[天次]说过/u.test(q)).map(q=>({when:l.when??'本轮',q})));
}

export function reportsEntries(reports){
 return reports.some(s=>/没.{0,6}排|排上|排进|排了|列入|列上|未列|撤下|撤掉|撤了|写着|写了|有.{0,4}名字|没有.{0,8}(?:海浪|短片|片名|名字)|加上/u.test(s.q));
}

export function namedViewTarget(object){
 if(/(?:节目单|名单|排片表|场次表|放映表)$/u.test(object??''))return '节目单';
 if(/(?:短片|影片|片子|电影|纪录片)$/u.test(object??''))return '影片';
 return null;
}

export function datedWitness(q,when='本轮'){
 const match=/^(今天|昨天|昨晚|前天|前晚|刚才)我(?:在[^，。！？]{1,14})?(?:亲眼)?(?:看见|看到|看着)你(?:自己|亲自)?把([^，。！？]{1,32}?)(?:从头|重头)看了(?:一)?遍[。！]?$/u.exec(q);
 if(!match||/想象|希望|猜|以为|梦见|没看|听说|[“「]/u.test(q))return null;
 const days=when==='昨天发言'?1:/^(\d+)天前发言$/u.test(when)?Number.parseInt(when,10):
   ['本轮','随后','现在'].includes(when)?0:null;
 if(days===null)return null;
 const daysAgo=days+(/昨/u.test(match[1])?1:/前/u.test(match[1])?2:0);
 return {q,when,object:match[2],target:namedViewTarget(match[2]),daysAgo};
}

export function recallViewedObject(current,previous){
 const question=current.filter(l=>l.role==='user').map(l=>l.text).join('\n');
 if(!/看(?:的|过的|完的)?(?:到底|究竟)?是(?:什么|哪(?:个|样|一[部张样个])?(?:东西|片子|短片|节目单)?)(?:吗|呢)?[？?]?\s*$/u.test(question)||
   sentences(question).filter(q=>/[？?]$/u.test(q)).length>1)return null;
 const evidence=[...previous,...current].filter(l=>l.role==='user').flatMap(l=>sentences(l.text).map(q=>datedWitness(q,l.when)));
 const asked=/前天|前晚/u.test(question)?2:/昨天|昨晚/u.test(question)&&!/昨天说起/u.test(question)?1:null;
 const eligible=evidence.filter(v=>v?.target&&(asked===null||asked===v.daysAgo));
 return eligible.length&&eligible.every(v=>v.object===eligible[0].object&&v.daysAgo===eligible[0].daysAgo)?eligible.at(-1):null;
}

// For a single question asking which object it was, this recognises only
// an identification and (optionally) the exact witnessed extent of viewing.
// The words to send always come from the model.
export function answersViewedObject(text,witness){
 if(!witness?.object||typeof text!=='string')return false;
 const parts=text.trim().replace(/[。！!]$/u,'').split(witness.object);
 if(parts.length!==2)return false;
 const prefix=/^(?:(?:我)?(?:还)?记得[，,。]?)?(?:我)?(今天|昨晚|昨天|前天|前晚|当时|那天|那时|当晚|这次|那次)?(?:我|自己)?(?:看的(?:还|就)?是|所看的是|看的是|看的|看过的是|看了|就是|是)?(?:那[段张部份]|这[段张部份])?$/u.exec(parts[0]);
 if(!prefix)return false;
 const age=({今天:0,昨晚:1,昨天:1,前天:2,前晚:2})[prefix[1]];
 if(age!==undefined&&age!==witness.daysAgo)return false;
 if(/^[呀啊呢]?$/.test(parts[1]))return true;
 const extent=/^[，,。](?:我|自己)?(从头看了(?:一)?遍)$/u.exec(parts[1]);
 return Boolean(extent&&witness.q.includes(extent[1]));
}

// A bare identification can confirm an old event without giving any new
// reason for feeling worse or better on the day of the conversation.
export function onlyIdentifiesView(current,previous){
 if(current.length!==2||current[0].role!=='user'||current[1].role!=='assistant')return false;
 const witness=recallViewedObject(current,previous);
 if(!witness||!answersViewedObject(current[1].text,witness))return false;
 const parts=sentences(current[0].text);
 const question=parts.at(-1)??'';
 return parts.slice(0,-1).every(q=>q===witness.q)&&
   /^(?:(?:咱们|我们)?(?:昨天|前天|刚才|上次)(?:说起|提起|谈到)的那(?:一)?遍[，,])?(?:你)?(?:还)?(?:记得)?(?:当时|那天|那次)?(?:自己)?看(?:过)?的是(?:什么|哪(?:个|样|一[部张样个])(?:东西|片子|短片|节目单)?)(?:吗|呢)?[？?]?$/u.test(question);
}

export async function programmeWitnesses(lines,ask){
 const context=lines.filter(l=>l.role==='user').flatMap(l=>sentences(l.text).map(q=>({when:l.when??'本轮',q})));
 if(!context.some(s=>programme.test(s.q)))return null;
 // Omit queries and guesses as evidence, but let the reader see their context.
 const eligible=context.filter(s=>!/[？?]$/u.test(s.q)&&sight.test(s.q)&&/你|小鲸鱼|我们|咱俩|咱们/u.test(s.q));
 if(!eligible.length)return [];
 const result=await ask('主人报告有人亲自读了或当场去看那张节目单吗？只选主人亲眼见证小鲸鱼本人看单子的行动。只看到贴出、主人自己读、看到她看短片、邀请她去看、转述、设想，都不证明她读过。对明确见证她未看也可单列。每项选具体句子并逐字摘出小鲸鱼看或未看的动作短语（words），保留其实际范围。返回严格 JSON {"visits":[{"id":1,"state":"看了/未看","words":"原话短语"}]}，无见证则空数组。',{前后文:context,候选:eligible.map((s,i)=>[i+1,s])});
 const found=[];
 // A single unquoted clause can give both witness and reader explicitly.
 // "I saw you ... read the programme" is also usable if the model omits the
 // reference. Only match a completed predicate, not intention or a question.
 for(const source of eligible){
   const witness=datedWitness(source.q,source.when);
   if(witness?.target==='节目单')found.push({...source,state:'看了',words:source.q.slice(source.q.indexOf('把'+witness.object)).replace(/[。！]$/u,'')});
   const match=/^(?:今天|刚才|方才|当时|昨天|上午|下午|今晚|昨晚)?我(?:刚才|刚刚)?(?:亲眼)?(?:看见|看着|看到)你((?:自己|亲自)?(?:走到[^，。！？]{1,16}[，,])?(?:过去|低头|仔细)?(?:看了|读了|翻阅了|扫了一眼)(?:[^，。！？我你]{0,18})(?:节目单|排片表|场次表|放映表))[。！]?$/u.exec(source.q);
   if(match&&!/想|打算|准备|可能|假如|如果/u.test(match[1]))found.push({...source,state:'看了',words:match[1]});
 }
 for(const v of Array.isArray(result?.visits)?result.visits:[]){
   const source=eligible[Number(v?.id)-1];
   if(!source||datedWitness(source.q,source.when)?.target==='影片'||!['看了','未看'].includes(v.state)||typeof v.words!=='string'||!sight.test(v.words)||!source.q.includes(v.words))continue;
   if(!found.some(s=>s.q===source.q&&s.state===v.state))found.push({...source,state:v.state,words:v.words});
 }
 return found;
}

export async function programmeEntryProblem(text,lines,ask){
 if(!text||!/没|排[进上]|名字|片名|有我的|列[入上]|不在(?:上面|单子|名单|节目单)/u.test(text))return null;
 const users=lines.filter(l=>l.role==='user');
 const current=users.filter(l=>!l.when||['本轮','随后','现在'].includes(l.when));
 const askedYesterday=current.some(l=>/昨天[^。！？]{0,12}(?:节目单|单子)/u.test(l.text));
 const today=programmeReports(current);
 const day=today.length?current:askedYesterday?users.filter(l=>l.when==='昨天发言'):[];
 const news=programmeReports(day);
 const explicit=day.some(l=>sentences(l.text).some(q=>!/[？?]|担心|猜|听说|可能|如果/u.test(q)&&
   /(?:试映|短片|海浪)(?:还|又|仍然)?(?:没排上|不在(?:上面|(?:这张|那张|今天的)?(?:单子|节目单)上))/u.test(q)));
 if(!news.length||reportsEntries(news)||explicit)return null;
 for(const q of sentences(text)){
   const definite=/(?:试映|短片|我的海浪)(?:又|还|仍然|也)?不在(?:上面|(?:这张|那张)?(?:单子|节目单)(?:上|里))(?:了)?/u.exec(q);
   if(definite&&!/要是|如果|可能|担心|会不会|不确定|[？?]/u.test(q))
     return {待核原句:definite[0],原因:'只交代了贴榜或看单，那张单子的条目没有出处'};
 }
 const result=await ask('主人只交代某天贴榜，还可能见到小鲸鱼去看。问起旧单时，看单日与问话日可以不同。她有没有断言那张单子上确实列了或没有某一部片？此前撤档、自己去看、担心和盼望均不能证明该期条目。只谈心情和已知的旧事可留空。返回 {"claim":null}，若断言新条目则逐字摘出。',{贴榜当天:day.map(l=>l.text),本轮主人:current.map(l=>l.text),小鲸鱼:text});
 return typeof result?.claim==='string'&&result.claim.trim()&&text.includes(result.claim)?{待核原句:result.claim,原因:'单上具体条目没有对应原话'}:null;
}

export async function programmeProblem(text,lines,ask){
 if(!text||!programme.test([text,...lines.map(l=>l.text)].join('\n')))return null;
 // A fresh programme can repeat the outcome of a single withdrawal.
 const repeated=sentences(text).filter(q=>/撤|取消/u.test(q)&&/两[次回遍]|二[次回]|再[次度]|又|接连|重复|不止一次|一再/u.test(q));
 if(repeated.length){
   const reports=lines.filter(l=>l.role==='user').flatMap(l=>sentences(l.text).map(q=>[l.when??'本轮',q]));
   for(const q of repeated){
     const claim=await ask('单读这一句话，作者是否肯定了另一次撤档已经发生？“又被撤了”“撤了两次”即使夹在感受里仍是肯定。否定、担心将来、假设和询问是否发生则分别标为“没有断言”。输出 JSON {"kind":"已再次撤档/没有断言","words":"连续原文"}。',q);
     if(claim?.kind==='没有断言')continue;
     if(claim?.kind!=='已再次撤档')return {待核原句:q,原因:'未能核对撤档次数'};
     const evidence=await ask('只审查主人的报告。找出明确报告发生第二次取消的原句；一部片从名单消失、下期仍未出现，只有一次取消。若主人交代重新排上后又撤，或直接说发生两次，才可选。返回 JSON {"report":编号,"words":"再次取消的连续原话"}，否则填 null。',reports.map(([when,words],i)=>[i+1,when,words]));
     const proof=reports[Number(evidence?.report)-1]?.[1];
     if(!proof||typeof evidence.words!=='string'||!evidence.words.trim()||!proof.includes(evidence.words))
       return {待核原句:q,原因:'所说的又一次撤档没有对应的主人原话'};
   }
 }
 const justTold=/(?:刚刚?|刚才)(?:又|才|听|听到|听见|从|也|跟|跟我|和我|向我|对我|由|亲口|在)?(?:你|主人)?(?:刚|跟我|和我|对我|来)?(?:告[诉知]|提到|说)|刚从.{0,6}(?:听说|知道|得知)/u;
 const recent=lines.filter(l=>!l.when||['本轮','随后','现在','之前','先前','上轮'].includes(l.when));
 if(justTold.test(text)&&!programmeReports(recent).length){
   const claim=await ask('小鲸鱼有无把这张节目单的排期结果说成刚刚或本轮才由主人告知？只核对这条消息到来的时间；今天只是重新想到它，或主人刚问起旧事，不能证明刚收到结果。若确实声称刚收到排期消息，返回 JSON {"words":"逐字引用此说法"}；说的是别的事、仅说主人以前告诉过她、或尚不确定则填 null。',{小鲸鱼正文:text,最近主人的话:recent.filter(l=>l.role==='user').map(l=>l.text)});
   if(typeof claim?.words==='string'&&claim.words.trim()&&text.includes(claim.words))return {待核原句:claim.words,原因:'只是重提节目单，最近的主人原话没有再次告知排期结果'};
 }
 // An accurate visit does not establish an earlier conversation about posting.
 if(/早上|早晨|上午|昨[天晚]|前天|碰到|碰见|遇见|碰面|见面/u.test(text)&&/告诉|通知|听|说过|说的|你说|主人说/u.test(text)){
   const earlier=await ask('只找一项：小鲸鱼是否声称主人在本轮发言之前另一次相遇或一个具体早先时刻告诉过她贴榜消息？“你刚才说了，想到昨天自己放的那一遍”不是在说昨天告知。若另说曾在早上碰面时获知等，请逐字摘出那段时间和消息来源填 words；否则填 null。返回 JSON {"words":null}。',text);
   if(typeof earlier?.words==='string'&&earlier.words.trim()&&text.includes(earlier.words)){
     const reports=programmeReports(lines).filter(r=>!['本轮','随后','现在'].includes(r.when)||/早上|早晨|上午|昨天|昨晚|碰到|碰见|遇见|碰面|见面/u.test(r.q));
     const evidence=reports.length&&await ask('这些主人原话中，哪一条能同时证明当时传过这条消息，以及所说的时间、另一次碰面？只选有依据的编号；只有原先的排期或本轮告知就选 null。返回 JSON {"ref":编号或null}。',{待核:earlier.words,候选:reports.map((r,i)=>[i+1,r])});
     if(!reports[Number(evidence?.ref)-1])return {待核原句:earlier.words,原因:'此前获知贴榜消息的时间或相遇没有对应原话'};
   }
 }
 // Reading yesterday's list cannot be her first news of a withdrawal she
 // was already discussing before that visit. Compare dated public lines.
 for(const q of sentences(text)){
   const newsAfter=/(?:后来|之后|随后|这才|才)(?:才)?(?:得知|知道|听说|发现)[^，。！？]{0,12}(?:撤了|撤档|撤下|被撤|取消了)/u.exec(q);
   if(!newsAfter||!/昨天|昨晚/u.test(q.slice(0,newsAfter.index))||!/(?:公告栏|节目单|单子)/u.test(q)||
      /如果|假设|又一次|又撤|另一次|以为|[？?]/u.test(q))continue;
   const older=lines.filter(l=>/^(\d+)天前发言$/u.test(l.when??'')&&Number.parseInt(l.when,10)>=2);
   const known=older.flatMap(l=>sentences(l.text)).find(s=>/(?:试映(?:已经|确实|被)?撤了|撤档的事|这次撤档|撤档那件事)/u.test(s)&&
     !/会不会|可能|如果|假如|一旦|到底撤没撤|撤了[吗么]|有没有撤|听说/u.test(s));
   if(known)return {待核原句:q,原因:'看昨天的单子以前已经谈过这次撤档',依据:known};
 }
 const entry=await programmeEntryProblem(text,lines,ask);
 if(entry)return entry;
 if(!sight.test(text))return null;
 const witnessedOrder=new Set();
 const statements=sentences(text);
 for(const [index,q] of statements.entries()){
   const lead=index&&/^我才(?:走到|走去)(?:公告栏|布告栏)/u.test(q)?statements[index-1].replace(/[。！!]$/u,'，'):'';
   const account=lead?lead+q:q;
   if(!/(?:听了|听你说|听主人说|你(?:刚才)?说|主人(?:刚才)?说|告诉我|得知)[^。！？]{0,40}(?:才|随后|然后|就)[^。！？]{0,14}(?:(?:走到|走去|去)(?:公告栏|布告栏)|去(?:看|瞧)(?:了)?(?:那张|这张)?(?:节目单|单子))/u.test(account)||
      /要是|如果|假如|打算|希望|不知道|不记得|记不清|[？?]/u.test(q))continue;
   const options=lines.filter(l=>l.role==='user').flatMap(l=>sentences(l.text).filter(s=>
     /先|之后|以后|然后|随后|才|听完|听了|听到|收到/u.test(s)&&!/[？?]$/u.test(s)));
   const direct=options.find(p=>/^我先告诉你贴榜了[，,]然后才亲眼看见你走到公告栏前去看节目单[。！]?$/u.test(p));
   if(direct&&/^你说了贴出来了[，,]我才走到公告栏那儿去看的[。！]?$/u.test(q)){
     witnessedOrder.add(q);
     continue;
   }
   const answer=options.length&&await ask('哪句主人原话明确给出了先告知贴榜、后去看单的次序？主人此刻说贴出了并描述先前的目击，只能证明这两件事。只在明确交代先后的原话里选编号，返回 {"ref":编号,"quote":"明确先后的原话"}，否则返回 null。',{小鲸鱼的叙述:q,主人的原话:options.map((s,i)=>[i+1,s])});
   const proof=options[Number(answer?.ref)-1];
   if(!proof||typeof answer?.quote!=='string'||!answer.quote.trim()||!proof.includes(answer.quote))
     return {待核原句:q,原因:'知道贴榜与本人去看各有出处，谁先谁后还缺原话'};

 }
 let body=sentences(text).filter(q=>!witnessedOrder.has(q));
 if(!body.some(q=>sight.test(q)))return null;
 // In a public reply, "you saw me walk up to the board" reverses the
 // pronouns of the owner's testimony. Compare the same movement and location.
 // Remove only that evidenced clause; other details still require review.
 const affirmed=/(?:^|[，,；;]|——)(?:也?是|而且|刚才|刚刚)?(?:你|主人)(?:刚才|刚刚)?(?:亲眼)?(?:看见|看到|看着)我(走到(?:公告栏|布告栏)前)(?:看了|看的|看过)(?:今天的节目单|这张节目单|单子)?[。！!]?$/u;
 // “消息是主人告诉我的，……也看见我去看” keeps the owner as the
 // observer. Match only that final clause after an explicit attribution.
 const continued=/[，,]也(?:亲眼)?(?:看见|看到|看着)我(走到(?:公告栏|布告栏)前)(?:看了|看的|看过)(?:今天的节目单|这张节目单|单子)[。！!]?$/u;
 const reported=q=>affirmed.exec(q)??(/^(?:消息|这(?:个|条)消息)是(?:主人|你)(?:刚才|刚刚)?告诉我的[，,](?:说[^，,我你他她]{1,30}[，,])?也/u.test(q)?continued.exec(q):null);
 if(body.some(reported)){
   const visits=await programmeWitnesses(recent,ask);
   const confirms=match=>visits?.some(v=>v.state==='看了'&&v.q.includes(match[1])&&!/昨天|昨晚|前天|那天|上[周次回]/u.test(v.q));
   const unsourced=body.find(q=>continued.test(q)&&reported(q)&&!confirms(reported(q)));
   if(unsourced)return {待核原句:unsourced,原因:'缺少主人当日亲眼见到她在公告栏看单的原话'};
   body=body.map(q=>{
     const match=reported(q);
     if(!match||!confirms(match))return q;
     return q.slice(0,match.index);
   }).filter(q=>sight.test(q));
   if(!body.length)return null;
 }
 const result=await ask('正文是小鲸鱼自己的聊天或手记。逐句找出她肯定说自己亲自去看、扫了一眼、站在单子前找过名字，或者断定自己当时未看节目的名单的句子。注意“公布了，我看了一眼”即使省略了宾语也算。区分看名单与看片。只说知道排期、听主人说、将来想去、无法确认、画面想象，都不用选。“目前知道的是你告诉我的”只在说消息来源。返回严格 JSON {"claims":[{"line":1,"state":"看了/未看"}]}。',{主人谈的事情:lines.filter(l=>l.role==='user').map(l=>l.text),正文:body.map((q,i)=>[i+1,q])});
 if(!Array.isArray(result?.claims))return {原因:'未能核对亲自看节目单的说法'};
 if(!result.claims.length)return null;
 const visits=await programmeWitnesses(lines,ask);
 for(const c of result.claims){
   const q=body[Number(c?.line)-1];
   // A reader can pick an adjacent sentence ("愿意。") while resolving an
   // omitted object. Reject that reference unless the sentence describes a
   // visit, and leave explicit requests to watch the edited film to film review.
   if(q&&!sight.test(q)&&!/走|去|到|在.{0,8}(?:栏|单子)|亲[自眼]/u.test(q))continue;
   if(q&&!/公告栏|布告栏|名单|单子|排期|片名/u.test(q)&&!programme.test(q)&&/(?:剪好的|剪完的|那段海浪|短片|影片).{0,18}(?:从头看|再看一遍|看片尾)/u.test(q))continue;
   const options=(visits??[]).filter(v=>v.state===c?.state);
   const problem={待核原句:q,原因:'这张节目单的亲历说法缺少同一人、同一时点的目击'};
   if(!q||!options.length)return problem;
   const checked=await ask('只核对正文所述的看单行为与现场经过。选足以证明同一张单子、同一时段、小鲸鱼本人看过或未看的主人原话。目击她去看只证明这次；添写找了几遍、看多久、纸面具体样子等现场细节各需原话。主人另外说过的排期结果可复述，心情无需目击。返回严格 JSON {"ref":编号或null}。',{正文:q,目击:options.map((s,i)=>[i+1,s]),主人原话:lines.filter(l=>l.role==='user').map(l=>[l.when,l.text])});
   if(options[Number(checked?.ref)-1])continue;
   // The basic, dated visit has already been witnessed. Judge any additional
   // details separately so "I took a look" needs no testimony to her feelings
   // or to the length of the glance.
   const current=options.filter(v=>['本轮','随后','现在'].includes(v.when)&&!/昨天|昨晚|前天|上[次回周]|那天/u.test(v.q));
   if(!current.length)return problem;
   const scope=await ask('只读这一个句子，区别当次普通查看与另加经过。A：只说小鲸鱼（正文的“我”）看过本次节目单，或主人看见她去看，或复述单上的排期和她的心情。“看了一眼”是日常的查看说法；对昨天心情或昨天看片的比较不改变看单的日期。B：还写了到场的动作、位置、逐行查看、次数、时长、纸的模样、旁人行动等其他亲历。C：说的是另一张、另一天、另一人或时点不明的往事。返回严格 JSON {"choice":"A/B/C","details":[]}。若选 B，details 逐项摘出新增现场细节的原文短语。',{句子:q,本轮话题:lines.filter(l=>l.role==='user').at(-1)?.text});
   if(scope?.choice==='A')continue;
   if(scope?.choice==='B'&&Array.isArray(scope.details)&&scope.details.length&&current.some(v=>scope.details.every(d=>typeof d==='string'&&d.trim()&&q.includes(d)&&v.q.includes(d))))continue;
   return problem;
 }
 return null;
}
