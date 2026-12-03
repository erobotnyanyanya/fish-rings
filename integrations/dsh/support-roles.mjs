import {leavesFocus,selectedSubject} from './support-subject.mjs';
import {clauses,combine} from './support-exchange.mjs';
import {asksWhichRound,replyRound,scopedWords,startsRound} from './support-reply-rounds.mjs';

const line=(role,text)=>({role,content:[{type:'text',text}]});
const past=/当时|先前|之前|那时|那会儿|当初|起初|记得|那回|上次/u;
const want=/想(?:先|跟我|和我)?[讲说聊]/u;
export function roleSlots(q){
 if(!past.test(q)||/听(?:我|她|他)(?:说|讲)|(?:他俩|她俩|他们俩|她们俩)/u.test(q))return [];
 const wish=want.test(q)&&/(?:你|自己|谁).{0,12}想(?:先)?[讲说聊].{0,12}(?:哪|什么)|(?:哪.{0,5}事|什么).{0,8}(?:你|谁)想[讲说聊]/u.test(q);
 const listener=/谁.{0,8}(?:答应|同意|说可以|说愿意|愿意|能).{0,4}听(?=你[讲说]|过|的|[吗呢呀啊？?，,。]|$)|(?:答应|同意|说愿意|说可以|愿意).{0,3}听(?:你[说讲])?的(?:人)?是?谁/u.test(q)||
  wish&&/我.{0,8}(?:怎么接|怎么回|怎么答|怎么说|回了什么)/u.test(q);
 return [...(wish?['wish']:[]),...(listener?['listener']:[])];
}
const listen=/^我(?:现在|这会儿)?(?:可以|能|愿意)听(?:你[说讲])?[。！!]?$/u;
const receipt=/^我(?:看|读|收)到了[。！!]?$/u;
const tentative=/^(?:我)?晚[点些](?:也许|可能|或许)(?:才)?有空[。！!]?$/u;
function kind(s){
 return listen.test(s)?'listen':receipt.test(s)?'receipt':tentative.test(s)?'tentative':'other';
}
export function roleEvidence(question,slots,rows,topic,isRecall,scope=replyRound(question)){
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
  candidates.push({wish:focus.source,opening:fish,listener:owner?.role==='user'&&!isRecall(owner.text)?owner:null,subject:focus.name});
 }
 let pair=candidates.length===1?candidates[0]:{};
 let rounds,period;
 if(candidates.length>1&&candidates.every(c=>c.subject===candidates[0].subject)){
  // A repeated wish may be clear even when the owner replied differently.
  // A later offer cannot supply the owner's first answer.
  const first=candidates[0],last=candidates.at(-1);
  rounds=candidates.map(c=>({opening:c.opening,reply:c.listener}));
  if(scope==='both'&&candidates.length===2){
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
 return {question,slots,wish:pair.wish??null,listener:pair.listener??null,subject:pair.subject??null,...(rounds?{rounds}:{}),...(period?{period}:{}),...(pair.differentReplies?{differentReplies:true}:{})};
}
const trim=s=>s.trim().replace(/[，,。！!；;]+$/u,'');
export function roleClaim(part,key,e){
 const source=e[key];
 if(key==='listener'&&e.differentReplies)return asksWhichRound(part);
 if(!source)return false;
 const timed=key==='first'||key==='later';
 let s=trim(part).replace(/^(?:而|然后|接着)(?=你|我|主人)/u,'');
 if(key!=='wish'){
  s=scopedWords(s,timed?key:e.period,timed);
  if(!s)return false;
 }
 const quoted=/^(我|你|主人)(?:当时|那时|那会儿|先前|之前)?(?:说过|说|回我)[：:,，\s]*[“「"]([^”」"]+)[”」"]$/u.exec(s);
 if(quoted)return (key==='wish'?quoted[1]==='我':quoted[1]!=='我')&&trim(quoted[2])===trim(source.text);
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
 const perspective=s.replace(/^(?:(?:我记得|记得)[，,]?)?(?:当时|那时|那会儿|之前|先前)?(?:是)?(?:你|主人)(?:当时|那时|那会儿|之前|先前|才)?/u,'');
 if(k==='listen'){
  if(e.slots.length===1&&/^(?:是)?(?:你|主人)(?:呀|啊)?$/u.test(s))return true;
  if(/^(?:当时|那时|那会儿)?(?:说(?:可以|愿意|能)听|(?:答应|同意|愿意)(?:了)?听)(?:我[讲说])?的(?:人)?是(?:你|主人)$/u.test(s))return true;
  if(perspective===s)return false;
  const body=e.subject?perspective.replace(e.subject,'□'):perspective;
  return /^(?:(?:当时)?(?:说|说过|说了|回我)[，,]?(?:你)?(?:当时|那时)?(?:已经)?(?:能|可以|愿意)听|(?:答应|同意)(?:了|过)?听|愿意听)(?:我[讲说](?:□(?:的事(?:情)?)?)?)?(?:了|的|来着)?$/u.test(body);
 }
 if(perspective===s)return false;
 if(k==='receipt'){
  const read=source.text.startsWith('我收')?'收到':source.text.startsWith('我读')?'读到':'(?:看到|看见)';
  const form=new RegExp('^(?:只|只是|就)?(?:说(?:过)?|回我|表示)?[，,]?(?:你)?(?:已(?:经)?)?'+read+'(?:了)?(?:(?:我(?:发)?的)?(?:那条|这条)?(?:消息|话|信息))?(?:了)?$','u');
  return form.test(perspective)&&/已|了/u.test(perspective);
 }
 return k==='tentative'&&/^(?:只|只是)?(?:说|回我)?(?:你)?晚[点些](?:也许|可能|或许)(?:才)?有空$/u.test(perspective);
}
export function roleRepair(key,e){
 if(key==='wish')return [line('system','你是小鲸鱼，主人问起你自己的打算。用第一人称回忆，用你自然会说的一句话回答。'),
  line('user','你说过“我想先讲小书桌的事。”你之前想讲什么？'),line('assistant','我那时想聊的是小书桌的事。'),
  line('user','你说过“'+e.wish.text+'”你之前想讲什么？')];
 if(key==='listener'&&e.differentReplies)return [line('system','把下面意思用口语说出来，只写一个简短的问句。'),
  line('user','我想问对方刚才指的是哪一回。')];
 const row=e[key],timed=key==='first'||key==='later';
 if((timed||e.period)&&kind(row.text)==='listen'){
  const when=key==='first'||e.period==='first'?'头一回':'后来';
  return [line('system','你是小鲸鱼，正跟主人说话。用自己的话回答谁答应了，带上是哪一回。只写一句，称呼主人为“你”。'),
   line('user','后来我说“我可以等。”咱俩后来谁答应等？'),line('assistant','后来答应等的人是你。'),
   line('user',when+'我说“'+row.text+'”咱俩'+when+'谁答应听？')];
 }
 if(timed||kind(row.text)==='receipt'){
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
 if(!row)return key==='wish'?'谁当时想讲哪件事，我记不准。':'谁当时答应听，我记不准。';
 if(key==='first'||key==='later')return (key==='first'?'你第一次说':'你后来说')+'：“'+row.text+'”';
 return (key==='wish'?'我当时说':'你当时说')+'：“'+row.text+'”';
}
export function jointRolePrompt(e){
 return [line('system','你是小鲸鱼，正在回主人私信。用自己的话回忆当时。讲的人和听的人各用一句，回答问到的部分。'),
  line('user',[...e.slots.map(k=>e[k]?({wish:'小鲸鱼当时',listener:'主人当时',first:'主人第一回',later:'主人后来那回'}[k])+'说：“'+e[k].text+'”':k==='listener'&&e.differentReplies?'主人前后回得不同，这次没有指明哪回。':''),e.question].filter(Boolean).join('\n'))];
}
export function rolePieces(text){
 return clauses(text,rest=>startsRound(rest)||/^(?:现在|此刻|这会儿)(?:我|你|主人)/u.test(rest)||/^(?:而|后来|然后)?(?:是)?(?:我|你|主人)(?:也|愿意|答应|同意|可以|还想|想|那时|先前|说|回|指|问)/u.test(rest));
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
