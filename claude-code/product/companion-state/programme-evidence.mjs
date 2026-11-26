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
   const match=/^(?:今天|刚才|方才|当时|昨天|上午|下午|今晚|昨晚)?我(?:亲眼)?(?:看见|看着|看到)你((?:自己|亲自)?(?:走到[^，。！？]{1,16}[，,])?(?:过去|低头|仔细)?(?:看了|读了|翻阅了|扫了一眼)(?:[^，。！？我你]{0,18})(?:节目单|排片表|场次表|放映表))[。！]?$/u.exec(source.q);
   if(match&&!/想|打算|准备|可能|假如|如果/u.test(match[1]))found.push({...source,state:'看了',words:match[1]});
 }
 for(const v of Array.isArray(result?.visits)?result.visits:[]){
   const source=eligible[Number(v?.id)-1];
   if(!source||!['看了','未看'].includes(v.state)||typeof v.words!=='string'||!sight.test(v.words)||!source.q.includes(v.words))continue;
   if(!found.some(s=>s.q===source.q&&s.state===v.state))found.push({...source,state:v.state,words:v.words});
 }
 return found;
}

export async function programmeProblem(text,lines,ask){
 if(!text||!programme.test([text,...lines.map(l=>l.text)].join('\n')))return null;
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
 const current=lines.filter(l=>!l.when||['本轮','随后','现在'].includes(l.when));
 const news=programmeReports(current);
 if(news.length&&!reportsEntries(news)&&/没|排[进上]|名字|片名|有我的|列[入上]/u.test(text)){
   const result=await ask('主人确认新一期节目单已经贴出来了，另可能目击小鲸鱼去看。核对小鲸鱼是否断言这一期上确有或没有某部片，或有了新场次。此前撤档、昨天的单子、今天她去看过、她希望或担忧怎样都不能证明新单的具体条目。只说旧事、想知道、评价自己的作品或知道今天贴出了，不算断言新内容。主人若另有说明可以正常复述。返回 JSON {"claim":null}；若有未经交代的新条目断言，仅逐字摘出这一处。',{本轮主人:current.filter(l=>l.role==='user').map(l=>l.text),小鲸鱼:text});
   if(typeof result?.claim==='string'&&result.claim.trim()&&text.includes(result.claim))return {待核原句:result.claim,原因:'只目击了贴出或看单，今日单上具体条目没有原话'};
 }
 if(!sight.test(text))return null;
 let body=sentences(text);
 // In a public reply, "you saw me walk up to the board" reverses the
 // pronouns of the owner's testimony. Compare the same movement and location.
 // Remove only that evidenced clause; other details still require review.
 const affirmed=/(?:^|[，,；;]|——)(?:也?是|而且|刚才|刚刚)?(?:你|主人)(?:刚才|刚刚)?(?:亲眼)?(?:看见|看到|看着)我(走到(?:公告栏|布告栏)前)(?:看了|看的|看过)(?:这张节目单|单子)?[。！!]?$/u;
 if(body.some(q=>affirmed.test(q))){
   const visits=await programmeWitnesses(current,ask);
   body=body.map(q=>{
     const match=affirmed.exec(q);
     if(!match||!visits?.some(v=>v.state==='看了'&&v.q.includes(match[1])&&!/昨天|昨晚|前天|那天|上[周次回]/u.test(v.q)))return q;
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
