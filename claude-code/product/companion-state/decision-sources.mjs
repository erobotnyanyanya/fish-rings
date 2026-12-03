import {checkSourcedDraft} from './relationship-reply.mjs';

const photoTopic=lines=>lines.some(l=>/照片|相片|合照|相册|公开|哪张|那张|这张/u.test(l.text));
export const asksDecision=line=>/(?:喜欢|偏爱|中意|会选|会公开|想公开|会留)哪|为什么(?:改|选)|怎么选|更想(?:先)?去(?:哪家|哪儿|哪里)/u.test(line??'');

export function tasteContext(frame,line){
 if(frame.incomingPhoto||typeof line!=='string')return '';
 if(frame.workspace==='onebot:'+frame.speaker?.room&&frame.speaker?.room?.startsWith('group:')&&
    /私下|私聊|悄悄话/u.test(line)&&/说说|讲讲|怎么|聊了什么|告诉|透露|说过/u.test(line)){
  return '群友在问私下的事。接住眼前这个人说的公共话题，可以说自己此刻会怎样挑，私聊留给原来的听众。群友问题里的前提只是对方的说法。只凭眼前这一句，不能回忆自己去过哪里、看见什么或是谁劝了谁。';
 }
 if(frame.workspace==='own'&&!frame.speaker&&frame.turn===1&&frame.memories?.some(m=>m.sourceIds?.length)&&
    !/(?:本来|原本|最初)[^。！？?]{0,40}(?:改|换|变)/u.test(line)&&
    /(?:想|选|喜欢|中意|挑|偏爱|先)[^。！？?]{0,18}哪(?:个|件|样|本|段|种|家|边|一)/u.test(line)){
  return '眼前有新的选项。按照提问给的细节和自己今天的眼光挑，也可以拿不准。以前想去某处，只说明当时的打算；是否去了、谁亲手试过都需要另外的根据。一次选择说不到一直如此。';
 }
 return '';
}

// A new account arrived between two choice questions in this conversation.
// The current decision may differ from the last one without retracting it.
export function revisitsDecision(lines){
 if(photoTopic(lines)||!lines.every(l=>l.sourceId)||!asksDecision(lines.at(-1)?.text))return false;
 const history=lines.slice(0,-1),update=history.findLastIndex(l=>l.role==='user');
 return update>=2&&history.at(-1)?.role==='assistant'&&!asksDecision(history[update].text)&&
  sentenceRefs([history[update]]).some(r=>!/[？?][”’」』]*$/u.test(r.quote))&&
  history.slice(0,update).some((l,i)=>l.role==='user'&&asksDecision(l.text)&&history[i+1]?.role==='assistant');
}
// Only date a visible private message. Replacements and copied or missing
// turns cannot establish when the person actually wrote it.
export function earlierChoiceTiming(previous,readEvents,now,day){
 if(!previous?.sourceId||!asksDecision(previous.text)||!/(?:一起|一块|陪我|各挑|各选|各看|分开)/u.test(previous.text)||!Number.isFinite(now))return null;
 const e=readEvents().findLast(e=>e.type==='user/message'&&e.data.id===previous.sourceId);
 if(e?.surfaceOp!=='append'||e.data.source?.kind!=='user'||!Number.isFinite(e.time)||e.time>=now||
    !e.data.content?.every(b=>b.type==='text')||e.data.content.map(b=>b.text).join('\n')!==previous.text)return null;
 const days=day(now)-day(e.time);
 return Number.isSafeInteger(days)&&days>0?{sourceId:previous.sourceId,days}:null;
}

export function choiceTimingText(timing){
 if(!Number.isSafeInteger(timing?.days)||timing.days<1)return '';
 return '上一轮主人和你商量选择的消息写于'+(timing.days===1?'昨天':timing.days+'天前')+'。这是来信的日期。提议只说明当时怎么想，后来做没做要看有没有人说起。今天问的是你自己想选什么。';
}

// Past actions with a date need a reported result. A past preference or
// proposal is still usable, as is a new plan expressed in the present.
export function datedOutcomeIssues(draft,reports){
 const clauses=draft.split(/[，,。！？!?；;\n]/u);
 if(reports.length){
  const seen=clauses.find(c=>/亲眼.{0,10}(?:见着了|看到了|看见了|见过|看过|见到的|看见的)|我记得.{0,12}(?:看[见到]|听[见到])/u.test(c)&&!/你说|听你|据你|你记得|你亲眼|如果|要是/u.test(c));
  return seen&&!reports.some(r=>r.speaker==='小鲸鱼')?[{claim:seen,reason:'这里的结果来自对方刚告诉你的话。若提结果，就清楚是听谁说的；只回答今天怎么选也可以。'}]:[];
 }
 for(const clause of clauses){
  const words=clause.replace(/[“「][^”」]*[”」]/gu,'');
  if(/(?:如果|要是|不确定|不清楚|记不清|拿不准|说不准|不知道|有没有|是不是|是否)/u.test(words))continue;
  const recent=words.match(/(?:昨[天晚]|上[次回]|那[天回次])(.+)/u);
  // A reason later in the sentence ("because you said…") does not turn
  // its leading action into a plan. Check what the date actually modifies.
  const stance=/^(?:是|本来|原本|也|还|就|才|先|其实|我们|咱俩|我|你|更|都)*(?:说|问|打算|提议|商量|想|约好|决定|选|改主意|惦记|好奇|偏爱|喜欢|犹豫)/u;
  const doneTogether=/(?:才|就|所以)(?:陪你|一起|跟你一起)[^，。！？]{1,10}(?:的|了|过)/u.test(words)&&!/(?:说|想|选|打算|商量|提议)/u.test(words);
  if(recent&&!stance.test(recent[1])||doneTogether||/(?:你|我)(?:都)?没(?:看成|听成|去成|翻完|听完|看完)|没(?:翻完|听完|看完)(?:总觉得|还惦记|就回来)/u.test(words)){
   return [{claim:clause,reason:'上回能核对的是当时怎么商量。这里却说成了后来做过、没做成或没做完。直接说眼前的选择，或说当时曾经怎么想。'}];
  }
 }
 return [];
}

export async function reconsiderChoice(lines,chat,call,timing,checkTaste){
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 const accounts=lines.map(({role,text})=>({谁:role==='user'?'主人':'小鲸鱼',原话:text}));
 const guide='主人重新问小鲸鱼自己的选择。按同一段私聊的原话核对理由和来处。对方喜欢什么、打算做什么、报告已经做了什么要分清。小鲸鱼可以改观、维持原意或一时拿不准。好奇一个尚待证实的可能也可以改变这次选择。问个人口味只需讲自己的打算；额外承诺替对方跑腿或替两个人定下行程，需要有相应请求。核对有没有把听来的写成亲历，把一种想法写成既成事实，或者添出谈话里没有的具体见闻。改变主意本身无需纠正。';
 const dated=choiceTimingText(timing);
 if(dated){
  accounts.at(-3).何时=timing.days===1?'昨天的来信':timing.days+'天前的来信';
  accounts.at(-2).何时='对上封来信的答复';
  accounts.at(-1).何时='今天的来信';
 }
 let request=chat,reported;
 if(dated){
  const report=await call('dialogue',[msg('system','请找这段商量中，当事人明确报告那一次计划后来执行了、没执行、或只做了一部分的原话。以前另一次的经历、展品介绍、本人想做什么、愿意陪谁、明天再做，与实际执行分开。只选说话人亲口报告结果的连续原文，返回 {"reports":[{"line":发言序号,"quote":"原文"}]}。没说后来怎样，返回空数组。'),msg('user',JSON.stringify(accounts.map((a,i)=>({序号:i+1,...a}))))]);
  const found=parse(report.text)?.reports;
  reported=(Array.isArray(found)?found:[]).filter(r=>Number.isInteger(r?.line)&&typeof r.quote==='string'&&r.quote.trim()&&accounts[r.line-1]?.原话.includes(r.quote)).map(r=>{
   const line=lines[r.line-1];return {speaker:accounts[r.line-1].谁,role:line.role,sourceId:line.sourceId,quote:r.quote,offset:line.text.indexOf(r.quote)};
  });
  const context=chat.filter(m=>m.role==='system'||m.role==='user'&&(!m.source||m.source.kind==='fish-rings-memory')&&m.content[0]?.text?.startsWith('鱼的年轮 · 本轮相关记忆\n'));
  const focus=reported.length?'如果今天的理由用到了过去的结果，就按说话人转述。':'对方只问你今天怎么选。上回那些原话帮你理解这回的不同；就眼前这两样说说现在想选哪个、吸引你的是什么。';
  request=[...context,msg('user',JSON.stringify({过去商量时各人说过的话:accounts.slice(0,-1),关于执行结果的本人原话:reported.map(({speaker,quote})=>({speaker,quote})),主人今天问:accounts.at(-1).原话,答复方式:focus+' 一两句家常话就好。'}))];
 }
 const review=draft=>[msg('system',guide+(dated?' '+dated+' 看清“刚才”指哪一封来信。分别做选择，并不能推出对方已经换了口味，也不能推出上回的提议是否成行。':'')+' 事实和归属都说得通，返回 {"issues":[]}。确有问题，返回 {"issues":[{"claim":"草稿的连续原文","reason":"具体哪里缺少依据"}]}。'),msg('user',JSON.stringify({私聊:accounts,草稿:draft}))];
 const revise=issues=>[...request,msg('user',(dated?'按来信的日期和原话直接答今天这一问，只输出你会发出去的聊天内容。':'沿着刚才的聊天，用自己的口气直接回应这一问。只修正核不准的地方。')+JSON.stringify(issues))];
 const unsupported=async draft=>[...(dated?datedOutcomeIssues(draft,reported):[]),...(checkTaste?await checkTaste(draft):[])];
 const answer=await checkSourcedDraft(request,await call('low',request),call,review,revise,unsupported);
 if(answer.withheld)return {...answer,corrections:[]};
 const sources=await decisionSources(lines,answer.text,async wire=>(await call('dialogue',wire)).text,Boolean(dated));
 return {...answer,decisionSources:sources,...(dated?{choiceReports:reported}:{}),corrections:[]};
}

function sentenceRefs(lines){
 return lines.flatMap(({role,text,sourceId},i)=>[...text.matchAll(/[^。！？!?\n]+[。！？!?]*[”’」』]*/gu)].map(m=>({id:i+1,role,original:text,quote:m[0],offset:m.index,...(sourceId?{sourceId}:{})})));
}

// A question can follow a concrete condition in the same sentence. Keep
// that condition clickable without attributing the closing question as fact.
function choiceEvidence(lines,dated){
 return sentenceRefs(lines).flatMap(ref=>{
  if(!/[？?][”’」』]*$/u.test(ref.quote))return [ref];
  if(!dated||ref.role!=='user')return [];
  const prefix=ref.quote.match(/^(.+)[，,]\s*(?:那)?你(?:自己|个人)?(?:怎么选|会选哪|想先|更想|喜欢哪)/u)?.[1];
  return prefix?[{...ref,quote:prefix}]:[];
 });
}
const menu=refs=>refs.map((r,i)=>({编号:i+1,发言人:r.role==='user'?'主人':'小鲸鱼',原话:r.quote}));
function parse(raw){
 try{return JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu,''));}catch{return null;}
}

// The caller supplies only turns the current speaker may read. The model picks
// references; every displayed quotation comes directly from the selected turn.
export async function decisionSources(dialogue,reply,read,datedChoice=false,tasteUpdate=false){
 const lines=dialogue.filter(line=>['user','assistant'].includes(line.role)&&typeof line.text==='string'&&line.text.trim()).slice(-16);
 if(!reply?.trim()||!lines.length)return [];
 const prompt='回读刚才的实际答复。哪些原话能具体说明答复里的判断或改变？只选与答复直接相关的发言，也可以包括被明确区分开来的对方偏好。泛泛的问题不选。每项只填发言编号及这段发言中的一段连续原文，禁止改字、拼接或编造。没有依据时返回空数组。只输出 JSON，例如 {"sources":[{"id":1,"quote":"原文"}]}。';
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 if(tasteUpdate||!photoTopic(lines)){
  const candidates=choiceEvidence(lines,datedChoice);
  if(!candidates.length)return [];
  if(datedChoice){
   const prompt='把这条真实答复中明确用到的信息连回原话。逐项抄下答复中的连续短句，并选最直接支持该短句的一个原句编号。提到各人以前的意愿时尽量选那个人自己说的。两个人选择相同或用同一个词，本身不能说明其中一方的意愿是另一方今天的理由。只返回 {"links":[{"words":"答复中的原文","sentence":编号}]}。';
   const links=parse(await read([msg('system',prompt),msg('user',JSON.stringify({原句:menu(candidates),答复:reply}))]))?.links;
   if(!Array.isArray(links))return [];
   const selected=links.filter(l=>Number.isInteger(l?.sentence)&&candidates[l.sentence-1]&&typeof l.words==='string'&&l.words.trim()&&reply.includes(l.words));
   return [...new Set(selected.map(l=>candidates[l.sentence-1]))];
  }
  const origin=revisitsDecision(lines)?' 答复用到了中间某人提出的可能或带回的见闻，要选此人最初讲它的原句。答复也提到原先的口味时，另选小鲸鱼亲口讲那项理由的原句。':'';
  const request=[msg('system','答复中提到了哪些具体理由？请从编号原句中挑选能直接解释它们的句子。把原先的个人理由、对方的偏好和这一次改变安排的新情况分别对上。特别看最近一次发言有没有带来答复用到的新消息。'+origin+'只给编号，不需要重新抄话。没有依据就留空。输出 {"sentences":[1,2]}。'),msg('user',JSON.stringify({原句:menu(candidates),答复:reply}))];
  const selected=parse(await read(request))?.sentences;
  const refs=new Set(Array.isArray(selected)?selected.filter(i=>Number.isSafeInteger(i)&&i>=1&&i<=candidates.length).map(i=>candidates[i-1]):[]);
  // A distinctive literal quote can resolve to its source even if the reader
  // selected a later paraphrase. Leave repeated or ambiguous wording alone.
  if(origin)for(const [,quote] of reply.matchAll(/[“「]([^“”「」\n]{4,100})[”」]/gu)){
   const matches=candidates.filter(r=>r.quote.includes(quote));
   if(matches.length===1)refs.add(matches[0]);
  }
  if(origin){
   const update=lines.slice(0,-1).findLastIndex(l=>l.role==='user')+1;
   const fromBefore=r=>r.id<update&&r.role==='assistant',fromUpdate=r=>r.id===update;
   const credited=[...refs],needEarlier=!credited.some(fromBefore),needUpdate=!credited.some(fromUpdate);
   const missing=candidates.filter(r=>(needEarlier&&fromBefore(r))||(needUpdate&&fromUpdate(r)));
   if(missing.length){
    const extra=parse(await read([msg('system','这次回答有没有沿用或改变自己早先的选择，或用到对方后来带来的消息？只在候选原句里挑能补足这些来处的编号。没有用到就返回空数组。只返回 {"sentences":[]}。'),msg('user',JSON.stringify({答复:reply,候选:menu(missing)}))]))?.sentences;
    if(Array.isArray(extra))for(const i of extra)if(Number.isSafeInteger(i)&&i>=1&&i<=missing.length)refs.add(missing[i-1]);
   }
  }
  return [...refs];
 }
 const wire=[msg('system',prompt),msg('user',JSON.stringify({发言:lines.map((l,i)=>({id:i+1,role:l.role,text:l.text})),实际答复:reply}))];
 const raw=await read(wire);
 let parsed;
 try{parsed=JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/iu,'').replace(/\s*\x60\x60\x60$/u,''));}catch{return [];}
 if(!Array.isArray(parsed?.sources))return [];
 const refs=[];
 for(const item of parsed.sources){
  const id=typeof item?.id==='string'&&/^[1-9]\d*$/u.test(item.id)?Number(item.id):item?.id;
  if(!Number.isSafeInteger(id)||!lines[id-1]||typeof item.quote!=='string'||!item.quote.trim())continue;
  const line=lines[id-1],offset=line.text.indexOf(item.quote);
  if(offset<0||refs.some(r=>r.id===id&&r.quote===item.quote))continue;
  refs.push({id,role:line.role,quote:line.text.slice(offset,offset+item.quote.length),offset,original:line.text});
 }
 return refs;
}


// A change of taste can be genuine. Reject only a draft's unsupported
// attribution, with an exact conflicting claim and an exact earlier quote.
export async function reviewDecision(dialogue,draft,read){
 const lines=dialogue.filter(l=>['assistant','user'].includes(l.role)&&typeof l.text==='string').slice(-16);
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 const source=lines.map((l,i)=>({id:i+1,role:l.role,text:l.text}));
 const prompt='你只核对喜好归属。把草稿里每个人自己更喜欢什么、愿意为谁选什么、公开会选什么分别与发言核对。若草稿用了“即使”或“哪怕”来概括双方都更喜欢某项，而在场两人原先明确各选不同照片，这样也可能混淆两人的选择，应指出具体原句。若草稿声称双方原本共同更喜欢某项，但当事人曾明确另选，且没说自己现在改主意，列出冲突。若只是各自喜欢画面的某个细节、为对方挑选、公开用途改变，或有新理由而明确改变看法，则保留。只输出 JSON {"conflicts":[]}。每处冲突填 {"claim":"草稿中的连续原文","id":发言编号,"quote":"那条发言中与此冲突的连续原文"}。';
 const everyday='核对这次日常选择中每人的喜好和实际安排。允许因为新理由改变想法。把主人的偏好归给小鲸鱼、把眼前做法当作长期口味，才是归属问题；提问只问个人口味时不要替两人敲定行程。无冲突只输出 JSON {"conflicts":[]}。确有冲突时只返回 {"conflicts":[{"claim":"草稿中的一段连续原文","id":2,"quote":"与之冲突的发言中的连续原文"}]}。claim 和 quote 都必须是字符串，id 是所引发言的编号。';
 const result=await read([msg('system',photoTopic(lines)?prompt:everyday),msg('user',JSON.stringify({发言:source,草稿:draft}))]);
 const exact=parse(result)?.conflicts;
 if(Array.isArray(exact)){
  const conflicts=[];
  for(const c of exact){
   const row=source.find(s=>String(s.id)===String(c?.id));
   if(!row||typeof c.claim!=='string'||!c.claim.trim()||!draft.includes(c.claim)||typeof c.quote!=='string'||!c.quote.trim()||!row.text.includes(c.quote))break;
   conflicts.push({claim:c.claim,role:row.role,quote:c.quote});
  }
  if(conflicts.length===exact.length)return conflicts;
 }
 if(photoTopic(lines))return null;
 const claims=sentenceRefs([{role:'assistant',text:draft}]),basis=sentenceRefs(lines);
 const retry=await read([msg('system','重新独立核对草稿里每个人的选择。对比当时与现在，同一个人有理由改变选择是允许的。若两者相符，返回 {"pairs":[]}。若确有归属矛盾，返回 {"pairs":[{"claim":草稿句编号,"source":与之矛盾的发言句编号}]}。两个编号仅在各自的表中有效。'),msg('user',JSON.stringify({草稿句:menu(claims),发言句:menu(basis)}))]);
 const pairs=parse(retry)?.pairs;if(!Array.isArray(pairs))return null;
 const conflicts=[];
 for(const pair of pairs){
  if(!Number.isSafeInteger(pair?.claim)||!Number.isSafeInteger(pair.source))return null;
  const c=claims[pair.claim-1],b=basis[pair.source-1];if(!c||!b)return null;
  conflicts.push({claim:c.quote,role:b.role,quote:b.quote});
 }
 return conflicts;
}

export async function checkedDecision(dialogue,answer,read,generate){
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 const review=await reviewDecision(dialogue,answer.text,read);
 if(!review)return {withheld:true,text:'',reason:'unverified_attribution'};
 if(!review.length)return answer;
 const corrected=await generate([msg('system',photoTopic(dialogue)?'你是小鲸鱼。自然回答最后的问题。上一稿在喜好归属上出现歧义，用你自己的话说清楚自己的选择、对方的选择和此时的公开决定。保留有依据的改变。':'你是小鲸鱼。直接接住最后一句，问到哪一层就说哪一层。说清自己的想法或今天的选择，保留有理由的改变。'),msg('user',JSON.stringify({本轮可见发言:dialogue.map(({role,text})=>({role,text})),待核草稿:answer.text,待核原句:review}))]);
 const second=await reviewDecision(dialogue,corrected.text,read);
 const edit={draft:answer.text,review};
 return second&&second.length===0?{...corrected,decisionEdit:edit}:{text:'',withheld:true,reason:'unverified_attribution',decisionEdit:edit};
}
