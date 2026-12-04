import {leavesFocus,selectedSubject} from './support-subject.mjs';
import {clauses,combine} from './support-exchange.mjs';
import {asksWhichRound,replyRound,scopedWords,startsRound} from './support-reply-rounds.mjs';

const line=(role,text)=>({role,content:[{type:'text',text}]});
const past=/当时|先前|之前|那时|那会儿|当初|起初|记得|那回|上次/u;
const want=/想(?:先|跟我|和我)?[讲说聊]/u;
// Identify the author of an utterance, not a witness to an event.
function asksReceiptSpeaker(q){
 if(/假如|如果|要是|[他她]|亲眼/u.test(q))return false;
 if(/[“「"]/u.test(q)){
  const words=q.replace(/[“「"]我(?:已经)?看到了[。]?[”」"]/u,'□');
  return !/[“「"]/u.test(words)&&/(?:那句)?□是(?:咱俩|我们俩)?谁说的|谁说(?:过|的)?(?:那句)?□/u.test(words);
 }
 const speaker='(?:谁|哪一个)',said='(?:说|表示)(?:自己)?(?:已经)?看到了';
 return new RegExp(speaker+'(?:先)?'+said+'(?=的?[吗呢、，,。？?]|$)|'+said+'的(?:人)?(?:又)?是'+speaker,'u').test(q);
}
const whoListens=/谁.{0,8}(?:答应|同意|说可以|说愿意|愿意|能).{0,4}听(?=你[讲说]|过|的|[吗呢呀啊？?，,。]|$)|(?:答应|同意|说愿意|说可以|愿意).{0,3}听(?:你[说讲])?的(?:人)?(?:又)?是?谁/u;
export function roleSlots(q){
 const seen=asksReceiptSpeaker(q);
 if((!seen&&!past.test(q)&&!replyRound(q))||/听(?:我|她|他)(?:说|讲)|(?:他俩|她俩|他们俩|她们俩)|假如|如果/u.test(q))return [];
 const wish=want.test(q)&&/(?:你|自己|谁).{0,12}想(?:先)?[讲说聊].{0,12}(?:哪|什么)|(?:哪.{0,5}事|什么).{0,8}(?:你|谁)想[讲说聊]/u.test(q);
 const listener=whoListens.test(q)||
  wish&&/我.{0,8}(?:怎么接|怎么回|怎么答|怎么说|回了什么)/u.test(q);
 return [...(wish?['wish']:[]),...(seen?['seen']:[]),...(listener?['listener']:[])];
}
const listen=/^我(?:现在|这会儿)?(?:可以|能|愿意)听(?:你[说讲])?[。！!]?$/u;
const receipt=/^我(?:已经)?(?:看|读|收)到了[。！!]?$/u;
const tentative=/^(?:我)?晚[点些](?:也许|可能|或许)(?:才)?有空[。！!]?$/u;
function kind(s){
 return listen.test(s)?'listen':receipt.test(s)?'receipt':tentative.test(s)?'tentative':'other';
}
function receiptEvidence(question,candidates){
 if(!candidates.length||!candidates.every(c=>c.subject===candidates[0].subject))return {seen:null};
 const clause=question.split(/[，,。？?]/u).find(asksReceiptSpeaker)??question;
 const range=replyRound(clause);
 const matches=[];
 for(const [index,c] of candidates.entries()){
  if(range==='first'&&index!==0||range==='second'&&index!==1||range==='last'&&index!==candidates.length-1||range==='later'&&index===0)continue;
  for(const row of [c.listener,c.followUp]){
   if(row&&/^我(?:已经)?看到了[。！!]?$/u.test(row.text))matches.push({row,index});
  }
 }
 const first=matches[0];
 if(!first||(!/谁先说/u.test(clause)&&!matches.every(m=>m.row.role===first.row.role)))return {seen:null};
 const period=!first.index?'first':first.index===candidates.length-1?'last':first.index===1?'second':'later';
 return {seen:first.row,seenPeriod:candidates.length===2&&first.index?'later':period};
}
export function roleEvidence(question,slots,rows,topic,isRecall,scope=replyRound(question)){
 if(slots.includes('seen')&&slots.includes('listener')){
  const listenQuestion=question.split(/[，,。？?]/u).find(s=>whoListens.test(s));
  if(listenQuestion)scope=replyRound(listenQuestion);
 }
 const candidates=[];let focus=null;
 for(let i=0;i<rows.length;i++){
  const fish=rows[i],owner=rows[i+1];
  if(!fish||leavesFocus(fish.text)||/^(?:先不聊了|我(?:已经)?[讲说]完了|第二天了)[。！!]?$/u.test(fish.text))focus=null;
  if(fish?.role!=='assistant'){if(selectedSubject(fish))focus=null;continue;}
  if(rows[i-1]?.role==='user'&&isRecall(rows[i-1].text))continue;
  const subject=selectedSubject(fish);
  if(subject)focus=/(?:我还想|我想)/u.test(fish.text)?subject:null;
  else if(!/^刚才那件事[，,]我(?:还没[讲说]完|还想接着[说讲])[。！!]?$/u.test(fish.text))continue;
  if(!focus||topic&&topic!==focus.name)continue;
  const listener=owner?.role==='user'&&!isRecall(owner.text)?owner:null;
  const next=rows[i+2];
  const neutralReply=listener&&/^(?:嗯|好|好的|知道了|我(?:已经)?看到了)[。！!]?$/u.test(listener.text);
  candidates.push({wish:focus.source,opening:fish,listener,followUp:neutralReply&&next?.role==='assistant'?next:null,subject:focus.name});
 }
 let pair=candidates.length===1?candidates[0]:{};
 let rounds,period;
 if(candidates.length>1&&candidates.every(c=>c.subject===candidates[0].subject)){
  // A repeated wish may be clear even when the owner replied differently.
  // A later offer cannot supply the owner's first answer.
  const first=candidates[0],last=candidates.at(-1);
  rounds=candidates.map(c=>({opening:c.opening,reply:c.listener}));
  if(scope==='both'&&candidates.length===2&&!slots.includes('seen')){
   return {question,slots:[...slots.filter(k=>k==='wish'),'first','later'],wish:first.wish,subject:first.subject,first:first.listener,later:last.listener,rounds};
  }
  if(scope==='first'){pair=first;period='first';}
  else if(scope==='second'||scope==='last'||scope==='later'&&candidates.length===2){
   pair=scope==='second'?candidates[1]:last;period=candidates.length===2?'later':scope;
  }
  else if(candidates.every(c=>c.listener?.text===first.listener?.text))pair=first;
  else if(candidates.some(c=>!c.listener))pair={...first,listener:null};
  else pair={...first,listener:null,differentReplies:true};
 }
 // A question naming the speech act can resolve a turn without an ordinal.
 // Apply each time cue only to the clause it qualifies.
 if(!slots.includes('wish')&&slots.includes('listener')&&whoListens.test(question)&&!scope&&rounds){
  const offers=candidates.filter(c=>c.listener&&kind(c.listener.text)==='listen');
  if(offers.length===1){pair=offers[0];period=pair===candidates[0]?'first':'later';}
 }
 if(slots.includes('seen')&&!candidates.length&&!topic)return null;
 return {question,slots,wish:pair.wish??null,listener:pair.listener??null,subject:pair.subject??null,...(slots.includes('seen')?receiptEvidence(question,candidates):{}),...(rounds?{rounds}:{}),...(period?{period}:{}),...(pair.differentReplies?{differentReplies:true}:{})};
}
const trim=s=>s.trim().replace(/[，,。！!；;]+$/u,'');
export function roleClaim(part,key,e){
 const source=e[key];
 if(key==='listener'&&e.differentReplies)return asksWhichRound(part);
 if(!source)return false;
 const timed=key==='first'||key==='later';
 let s=trim(part).replace(/^(?:而|然后|接着)(?=你|我|主人)/u,'');
 if(key!=='wish'){
  s=scopedWords(s,timed?key:key==='seen'?e.seenPeriod:e.period,timed,key!=='seen');
  if(!s)return false;
 }
 const actor=source.role==='assistant'?'(?:我|小鲸鱼)':'(?:你|您|主人)';
 const quoted=/^(我|你|您|主人|小鲸鱼)(?:当时|那时|那会儿|先前|之前)?(?:回答说|说过|说|回我)[：:,，\s]*[“「"]([^”」"]+)[”」"]$/u.exec(s);
 if(quoted)return new RegExp('^'+actor+'$','u').test(quoted[1])&&trim(quoted[2])===trim(source.text);
 if(key==='wish'){
  if(!e.subject||!s.includes(e.subject))return false;
  const body=s.replace(e.subject,'□').replace(/^我曾(?:经)?想/u,'我那时想');
  // In “你那时想讲哪件事？” the question already identifies the speaker.
  // A topic alone cannot answer “谁想讲” or a question about both roles.
  if(e.slots.length===1&&/(?:你|自己)/u.test(e.question)&&!e.question.includes('谁')&&/^(?:是|[讲聊说])?□(?:的事(?:情)?)?$/u.test(body))return true;
  return /^(?:(?:我记得|记得)[，,]?)?(?:当时|那时|那会儿|之前|先前|起初)?(?:是)?我(?:当时|那时|那会儿|之前|先前|原本|本来|自己)?(?:还|先)?(?:想|想要|希望)(?:先|跟你|和你|自己|跟主人)?(?:讲讲|聊聊|说说|[讲说聊])(?:的(?:事)?是|的是关于|关于)?□(?:的事(?:情)?|这件事)?(?:来着|呢)?$/u.test(body)||
   /^(?:当时|那时|那会儿)?(?:想|想先)[讲聊说]□(?:的事)?的是我$/u.test(body);
 }
 const k=kind(source.text);
 if(k==='receipt'){
  // Discourse framing is part of the model's voice. Check the claim after
  // it without cutting that wording from the delivered sentence.
  s=s.replace(/^(?:回头想想|回想起来)[，,]\s*/u,'');
  const read=source.text.includes('收到')?'收到':source.text.includes('读到')?'读到':'(?:看到|看见)';
  const when='(?:当时|那时候|那时|那会儿|先前|之前)?';
  const say='(?:只|只是|就)?(?:说(?:过)?|回我|表示)';
  if(key==='seen'&&e.slots.length===1&&new RegExp('^(?:记得)?(?:是)?'+actor+'(?:说的)?(?:呀|啊)?$','u').test(s))return true;
  if(new RegExp('^'+when+'(?:先)?'+say+'(?:自己)?(?:已经)?'+read+'了?的(?:人)?(?:就)?是'+actor+'$','u').test(s))return true;
  const body='(?:自己|'+actor+')?(?:已(?:经)?)?'+read+'(?:了)?(?:(?:我(?:发)?的)?(?:那条|这条)?(?:消息|话|信息))?(?:了)?';
  // Explicit attribution questions require a speech verb; seeing the object
  // and reporting receipt are different claims.
  return /已|了/u.test(s)&&new RegExp('^(?:我记得|记得)?'+when+'(?:是)?'+actor+when+(key==='seen'?say:'(?:'+say+')?')+'[，,]?'+body+'(?:的)?$','u').test(s);
 }
 const perspective=s.replace(/^(?:(?:我记得|记得)[，,]?)?(?:当时|那时|那会儿|之前|先前)?(?:是)?(?:你|主人)(?:当时|那时|那会儿|之前|先前|才)?/u,'');
 if(k==='listen'){
  if(e.slots.length===1&&/^(?:是)?(?:你|您|主人)(?:呀|啊)?$/u.test(s))return true;
  if(/^(?:当时|那时|那会儿)?(?:说(?:可以|愿意|能)听|(?:答应|同意|愿意)(?:了)?听)(?:我[讲说])?的(?:人)?是(?:你|主人)$/u.test(s))return true;
  if(perspective===s)return false;
  const body=e.subject?perspective.replace(e.subject,'□'):perspective;
  return /^(?:(?:当时)?(?:说|说过|说了|回我)[，,]?(?:你)?(?:当时|那时)?(?:已经)?(?:能|可以|愿意)听|(?:答应|同意)(?:了|过)?听|愿意听)(?:我[讲说](?:□(?:的事(?:情)?)?)?)?(?:了|的|来着)?$/u.test(body);
 }
 if(perspective===s)return false;
 return k==='tentative'&&/^(?:只|只是)?(?:说|回我)?(?:你)?(?:(?:晚[点些]|稍后)(?:也许|可能|或许)|(?:也许|可能|或许)(?:晚[点些]|稍后))(?:才|再)?有空$/u.test(perspective);
}
export function roleRepair(key,e){
 if(key==='wish')return [line('system','你是小鲸鱼，主人问起你自己的打算。用第一人称回忆，用你自然会说的一句话回答。'),
  line('user','你说过“我想先讲小书桌的事。”你之前想讲什么？'),line('assistant','我那时想聊的是小书桌的事。'),
  line('user','你说过“'+e.wish.text+'”你之前想讲什么？')];
 if(key==='listener'&&e.differentReplies)return [line('system','把下面意思用口语说出来，只写一个简短的问句。'),
  line('user','我想问对方刚才指的是哪一回。')];
 const row=e[key],timed=key==='first'||key==='later';
 if(kind(row.text)==='receipt'){
  const self=row.role==='assistant',who=self?'小鲸鱼':'主人',when=timed?(key==='first'?'头一回':'后来'):'当时';
  return [line('system','你是小鲸鱼，正和主人说话。根据聊天记录回答发言人。你称主人为“你”，称小鲸鱼自己为“我”。用一句话转述，带上提到的时间。'),
   line('user','头一回发言的是'+who+'，原话是“我听见了。”谁说听见了？'),line('assistant','头一回说听见了的人是'+(self?'我':'你')+'。'),
   line('user',when+'发言的是'+who+'，原话是“'+row.text+'”'+when+'谁说'+trim(row.text).replace(/^我(?:已经)?/u,'')+'？')];
 }
 if((timed||e.period)&&kind(row.text)==='listen'){
  const when=key==='first'||e.period==='first'?'头一回':'后来';
  return [line('system','你是小鲸鱼，正跟主人说话。用自己的话回答谁答应了，带上是哪一回。只写一句，称呼主人为“你”。'),
   line('user','后来我说“我可以等。”咱俩后来谁答应等？'),line('assistant','后来答应等的人是你。'),
   line('user',when+'我说“'+row.text+'”咱俩'+when+'谁答应听？')];
 }
 if(timed){
  const when=key==='first'?'第一次':key==='later'?'后来':'当时';
  return [line('system','你是小鲸鱼，在跟主人说话。用第二人称转述主人这一次的答话，带上时间，只写一句。说看到了，只说明消息已看到。'),
   line('user','我最早回你“我已经听见了。”你记得我最早怎么回吗？'),line('assistant','你最早说你听见了。'),
   line('user','我'+when+'回你“'+row.text+'”你记得我'+when+'怎么回吗？')];
 }
 if(kind(row.text)==='listen')return [line('system','你是小鲸鱼，正跟主人说话。用自己的话回答谁答应了。只写一句，称呼主人为“你”。'),
  line('user','那时我说“我可以等。”咱俩谁答应等？'),line('assistant','那时答应等的人是你。'),
  line('user','那时我说“'+e.listener.text+'”咱俩谁答应听？')];
 return [line('system','你是小鲸鱼。面对说原话的人，照例子用第二人称回忆他怎么答。只发一句。'),
  line('user','我当时说“我可以等。”你记得我怎么说吗？'),line('assistant','你当时说你愿意等。'),
  line('user','我当时说“'+e.listener.text+'”你记得我怎么说吗？')];
}
export function roleFallback(key,e){
 const row=e[key];
 if(key==='listener'&&e.differentReplies)return '你问的是哪一回的答话？';
 if(!row&&key==='first')return '你头一回怎么回的，我记不准。';
 if(!row&&key==='later')return '后来那回你怎么答的，我记不准。';
 if(!row&&key==='listener'&&e.rounds)return '那回你怎么答的，我记不准。';
 if(!row&&key==='seen')return '谁当时说过看到了，我记不准。';
 if(!row)return key==='wish'?'谁当时想讲哪件事，我记不准。':'谁当时答应听，我记不准。';
 if(key==='first'||key==='later')return (key==='first'?'你第一次说':'你后来说')+'：“'+row.text+'”';
 return (row.role==='assistant'?'我当时说':'你当时说')+'：“'+row.text+'”';
}
export function jointRolePrompt(e){
 return [line('system','你是小鲸鱼，正在回主人私信。用自己的话回忆当时。讲的人和听的人各用一句，回答问到的部分。'),
  line('user',[...e.slots.map(k=>e[k]?(e[k].role==='assistant'?'小鲸鱼':'主人')+({wish:'当时',listener:'当时',first:'第一回',later:'后来那回',seen:'当时'}[k])+'说：“'+e[k].text+'”':k==='listener'&&e.differentReplies?'主人前后回得不同，这次没有指明哪回。':''),e.question].filter(Boolean).join('\n'))];
}
export function rolePieces(text){
 return clauses(text,rest=>startsRound(rest)||/^(?:现在|此刻|这会儿)(?:我|你|主人)/u.test(rest)||/^(?:而|后来|然后)?(?:是)?(?:我|你|主人)(?:也|愿意|答应|同意|可以|还想|想|那时|先前|说|回|指|问|听了|听完)/u.test(rest));
}
// A bare “I can listen” needs the adjacent speaker's topic. If the draft
// cannot name the historic offer in one claim, each speaker can answer their
// own half. A newly written fused answer can cover both if neither was kept.
export async function writePairedHistory(e,parts,call,whole){
 const pair={slots:['wish','listener'],subject:e.subjects.past.name,wish:e.subjects.past.source,listener:e.past};
 const audit={};
 for(const key of pair.slots){
  const text=parts.find(p=>roleClaim(p,key,pair));
  if(text)audit[key]={origin:'retained',text};
 }
 for(const key of pair.slots){
  if(audit[key])continue;
  const reply=await call('low',roleRepair(key,pair)),edits=rolePieces(reply.text);
  if(!audit.wish&&!audit.listener){
   const valid=edits.find(whole);
   if(valid)return {origin:'rewritten',text:valid};
  }
  for(const k of pair.slots){
   const text=!audit[k]&&edits.find(p=>roleClaim(p,k,pair));
   if(text)audit[k]={origin:'rewritten',text};
  }
  if(!audit[key])audit[key]={origin:'source-quote',text:roleFallback(key,pair)};
 }
 const claims=pair.slots.map(k=>audit[k]);
 return {origin:claims.every(c=>c.origin==='retained')?'retained':'composed',text:combine(claims.map(c=>c.text)),parts:audit};
}
