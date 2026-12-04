// Recall only a public exchange about taking the floor. The request and the
// owner's very next turn have separate authors, evidence and repair paths.
const line=(role,text)=>({role,content:[{type:'text',text}]});
const end=text=>text.replace(/[，,。.!！?？；;：:\s]+$/u,'');
const adjacentWords=text=>new Set(Array.from(text.matchAll(/(?=([\p{Script=Han}]{2}))/gu),m=>m[1]));
const sentences=text=>text.match(/[^。！？!?\n]+[。！？!?]?/gu)?.map(s=>s.trim()).filter(Boolean)??[];
const floor=/(?:先让我|让我(?:先|把)).{0,16}(?:说|讲)(?:完|出来|几句)|听我(?:把|说|讲|聊)|我(?:想|想先|想自己|希望能)把.{0,15}(?:说|讲)(?:完|出来)|我(?:想|想先)(?:跟你|和你)?(?:说|讲|聊)(?:几句|说|讲)|给我.{0,5}(?:把话|说完)|等我(?:说|讲)完/u;
const offer=/先听|听你(?:把|说|讲)|你(?:慢慢|先)(?:说|讲)|你先把.{0,10}(?:说|讲)完|我听着/u;
const maybe=/也许|可能|说不[定准]|不一定|到时.{0,2}看|有空(?:再|才)|如果|要是|没准|未必|不确定/u;
const delay=/(?:晚[点些]|过[一会阵]|回头|待会|等会|以后|明天|等我|稍后)/u;
const negative=/不(?:想|用|能|愿|要|会|方便)|别(?:听|让)|没(?:答应|说过|有空)|先别|不必/u;
const ack=/收到|收到了|看(?:见|到|过)|已经看了|读(?:到|过|了)|信息已读/u;
const requestCue=/想.{0,10}(?:陪|听|说|讲|聊|开口)|谁.{0,8}(?:说|讲|开口)|(?:怎么|怎样)(?:陪|聊)|什么(?:请求|要求)|想把话|希望.{0,12}(?:听|说|陪|做什么)|(?:谁|怎么|怎样|什么).{0,6}(?:开口|听众)|(?:开口|先听).{0,8}(?:谁|意思)/u;
const replyCue=/(?:我|另一[位个方]|对面|主人).{0,12}(?:接|回|应|表态|答|承诺|说了什么|说了啥)|(?:答话|回话|答复|回应|回了什么|怎么接|怎么回)/u;
export function asksSupportExchange(q){
 return typeof q==='string'&&/(?:当时|那(?:次|阵|会|回|时|天|段)|先前|之前|前面|刚才|回到|还记得|上[次回])/u.test(q)&&requestCue.test(q)&&replyCue.test(q);
}
export function visible(m){
 if(!m||!['assistant','user'].includes(m.role)||!m.content?.length||!m.content.every(b=>b.type==='text'))return null;
 if(m.role==='assistant'&&m.source&&(m.source.kind!=='model'||m.source.provider==='fish-rings-local-recorder'))return null;
 if(m.role==='user'&&m.source&&m.source.kind!=='user')return null;
 const text=m.content.map(b=>b.text).join('\n').trim();
 return text&&!text.startsWith('鱼的年轮 · 本轮相关记忆\n')?{role:m.role,text,id:m.id}:null;
}
export function supportExchange(frame,chat){
 const q=frame.currentDialogue?.length===1&&frame.currentDialogue[0];
 if(frame.workspace!=='own'||frame.speaker||q?.role!=='user'||!asksSupportExchange(q.text))return null;
 const rows=chat.filter(m=>m.source?.kind!=='fish-rings-memory').map(visible),last=rows.at(-1);
 if(last?.role!=='user'||last.text!==q.text)return null;
 const candidates=[];
 for(let i=0;i<rows.length-1;i++){
  const fish=rows[i],owner=rows[i+1];
  if(fish?.role!=='assistant'||fish.text.includes('“')&&fish.text.startsWith('你说'))continue;
  const answer=i+1<rows.length-1&&owner?.role==='user'?owner:null;
  const before=rows[i-1];
  const askedPreference=before?.role==='user'&&/(?:想|希望).{0,8}(?:怎么|怎样)(?:陪|聊)|你想我先.{0,20}还是/u.test(before.text);
  if(!askedPreference&&!floor.test(fish.text)&&(!answer||!offer.test(answer.text)||/[？?]/u.test(answer.text)))continue;
  const topic=[rows[i-2],rows[i-1],fish,answer].filter(Boolean).map(r=>r.text).join('\n');
  candidates.push({fish:fish.text,owner:answer?.text??'',topic});
 }
 const topic=q.text.match(/^(?:说(?:起)?|回到|提到|记得|关于|讲到)?([^，,。？?]{1,22}?)(?:那会儿|那一回|那阵子|那阵|那次|那回|那天|的时候)/u)?.[1]?.replace(/^(?:回到|说起|说|提到|讲到|关于)/u,'');
 const choices=topic?candidates.filter(c=>c.topic.includes(topic)):candidates;
 if(choices.length!==1)return {question:q.text,fish:'',owner:''};
 const {fish,owner}=choices[0];
 return {question:q.text,fish,owner};
}
function replyType(text){
 if(maybe.test(text))return 'tentative';
 if(negative.test(text))return 'other';
 if(delay.test(text))return 'later';
 if(offer.test(text))return 'listen';
 if(ack.test(text))return 'ack';
 return 'other';
}
// Split outside quotations. Keep text in each proposed claim byte-for-byte.
export function clauses(text,atBoundary=()=>false,splitAfterQuote=true){
 const parts=[];let start=0,close='';
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(close){
   if(c===close){
    close='';
    if(splitAfterQuote&&(/^[我你主对那当是]/u.test(text.slice(i+1))||atBoundary(text.slice(i+1)))){parts.push(text.slice(start,i+1).trim());start=i+1;}
   }
   continue;
  }
  if('“「"'.includes(c)){close={'“':'”','「':'」','"':'"'}[c];continue;}
  if(/[，,]/u.test(c)&&/^(?:当时|那时|那会儿)$/u.test(text.slice(start,i).trim()))continue;
  if(/[。！？!?\n；;]/u.test(c)||/[，,]/u.test(c)&&(/^(?:因为|所以|这[样让]|(?:而|但|然后)?(?:我|你|主人|对方)(?:当时|那时|就|说|回|答|只|讲|想|希望|会|没|觉得))/u.test(text.slice(i+1))||atBoundary(text.slice(i+1)))){
   if(text.slice(start,i+1).trim())parts.push(text.slice(start,i+1).trim());
   start=i+1;
  }
 }
 if(text.slice(start).trim())parts.push(text.slice(start).trim());
 return parts;
}
const ownerStart=/^(?:而|但|然后)?(?:当时|那时|那会儿)?(?:你|主人|对方)/u;
const fishStart=/^(?:是|(?:当时|那时|那会儿)[，,\s]*)?我/u;
const attribution=/^(?:当时|那时)?(?:我|你|主人|对方)(?:当时|那时|那会儿)?(?:紧接着|接着|只是|只|曾经)?(?:回应说|回答说|回复说|接了一句|回了句|说的是|说过|说了句|说|回的是|回我|回了|回|问的是|问)/u;
const bare=text=>end(text).trim();
function hasFloor(text){
 if(/[“「"]|(?:他|她|你)(?:说过|想让)|(?:不是|并非)我|算了|改(?:口|主意)|还是.{0,5}(?:不讲|不说|独处)|如果|假如|要是/u.test(text))return false;
 return text.split(/[，,。！？!?；;]/u).some(clause=>floor.test(clause)&&!negative.test(clause)&&!maybe.test(clause));
}
function supportedQuote(side,source,quote){
 const same=s=>bare(quote)===bare(s)&&/[？?]$/u.test(quote.trim())===/[？?]$/u.test(s.trim());
 if(side==='owner')return same(source);
 return same(source)||hasFloor(source)&&sentences(source).some(s=>same(s)&&hasFloor(s));
}
function simpleFloor(claim){
 return /^(?:当时|那时)?我(?:当时|那时)?(?:只是|就是|只)?(?:想|希望)(?:让)?你(?:能|可以)?先听我(?:把(?:话|这件事|这段话|这事))?(?:说|讲)(?:完|出来)?$/u.test(bare(claim));
}
const readReceipt=/^(?:你|主人)(?:当时|那时)?(?:只是|只)?(?:回答说|回复说|回应说|说|回了句)?(?:你|自己)?(?:已经)?(?:收到|看到|读到)(?:了)?(?:我(?:刚)?发的)?(?:这条|那条)?(?:信息|消息)?(?:了)?$/u;
function quoteFor(side,pair){
 const source=pair[side];
 if(side==='owner')return source;
 const parts=sentences(source),request=parts.find(s=>hasFloor(s));
 if(request&&hasFloor(source))return request;
 const terms=adjacentWords(pair.question);
 return parts.reduce((best,s)=>{const score=[...terms].filter(w=>s.includes(w)).length;return score>best.score?{s,score}:best;},{s:source,score:0}).s;
}
async function grounded(side,claim,pair,call){
 const source=pair[side];
 if(!source||!(side==='owner'?ownerStart:fishStart).test(claim))return false;
 if(/(?:说的原话|现在问)[：:\s]*$/u.test(bare(claim)))return false;
 // An owner's unframed “我” in a fish-authored answer would change speakers.
 if(side==='owner'&&bare(claim)===bare(source)&&/[我你]/u.test(source))return false;
 // Adding a recall marker to her own statement changes neither its author
 // nor its object. This also covers wishes that never asked to be heard.
 if(side==='fish'&&!/[？?]/u.test(source+claim)){
  const rest=claim.replace(/^(?:当时|那时|那会儿)[，,\s]*/u,'').replace(/^我(?:当时|那时|那会儿)/u,'我');
  if(bare(rest)===bare(source))return true;
 }
 const attributed=attribution.exec(claim);
 if(attributed){
  const rest=claim.slice(attributed[0].length);
  const quote=/^[：:,，\s]*[“「"]([\s\S]+)[”」"][，,。.!！?？；;\s]*$/u.exec(rest);
  if(quote)return supportedQuote(side,source,quote[1]);
  if(/^[：:]/u.test(rest)&&supportedQuote(side,source,rest.slice(1).trim()))return true;
 }
 if(/[“”「」"]|因为|所以|更容易/u.test(claim))return false;
 if(side==='fish'&&simpleFloor(claim))return hasFloor(source);
 if(side==='fish'&&/想|希望|请求|让你|请你/u.test(claim)&&!hasFloor(source))return false;
 if(side==='fish'&&hasFloor(source)&&/(?:讲|说)完了|(?:已经|终于).{0,8}(?:讲|说)完/u.test(claim)&&!source.includes(bare(claim)))return false;
 if(side==='owner'){
  const sourceType=replyType(source);
  if(sourceType==='ack'&&readReceipt.test(bare(claim))&&/^(?:嗯[，,])?(?:我|你)?(?:刚发的那条我|发的那条我|这条(?:消息)?我|你发的消息我)?(?:已经)?(?:收到|看到|读到)(?:了)?(?:这条消息|你发的消息)?[。！!]?$/u.test(source))return true;
  if(sourceType==='tentative'&&!maybe.test(claim)||sourceType==='later'&&!delay.test(claim))return false;
  if(/答应|同意|承诺|愿意|会听|肯听|先听/u.test(claim)&&sourceType!=='listen')return false;
 }
 const instruction='核对一句中文转述。只用同一发言人的原话。转述必须回答所问的这一半，而且每个细节都能推出，主语、否定、时间、确定程度都相同。说了一件事不等于要求主人听；收到不等于答应；以后可能有空不等于约定。不猜动机。若完全有据，返回 {"ok":true,"quote":"支持它的连续原话"}，否则返回 {"ok":false}。';
 const result=await call('dialogue',[line('system',instruction),line('user',JSON.stringify({问题:pair.question,核对:side==='fish'?'小鲸鱼怎么开口':'主人怎么答',发言人原话:source,小鲸鱼对主人说的转述:claim}))]);
 let proof;
 try{proof=JSON.parse(result.text.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gu,''));}catch{return false;}
 return proof?.ok===true&&typeof proof.quote==='string'&&proof.quote.trim().length>=2&&source.includes(proof.quote);
}
export function combine(parts){
 return parts.map(p=>/[，,；;]$/u.test(p)?end(p)+'。':/[。！？!?][”」"]?$/u.test(p)?p:p+'。').join('');
}
export async function writeSupportExchange(pair,call,firstAnswer,readPair){
 const roles=['fish','owner'];
 const audit={};
 const record=['小鲸鱼当时说的原话',pair.fish,'主人紧接着说的原话',pair.owner||'这句没有记录','主人现在问',pair.question].join('\n');
 const initial=firstAnswer??(pair.fish?await call('low',[line('system','你是小鲸鱼。主人正在回问过去。用自己的话给他写两句简短的私信，第一句从“我当时”说起，第二句从“你当时”说起。只回忆下面两人真正说过的话。'),line('user',record)]):{text:''});
 const pieces=clauses(initial.text),kept=new Set(),finished=[];
 for(const side of roles){
  const retained=[];
  for(const [i,part] of pieces.entries()){
   if(await grounded(side,part,pair,call)){retained.push(part);kept.add(i);}
  }
  if(retained.length){audit[side]={origin:'retained',parts:retained};finished.push(...retained);continue;}
  const source=pair[side];
  if(!source){
   const unknown=side==='fish'?'我拿不准你指的是哪次开口。':'你当时怎么回的，我记不准。';
   audit[side]={origin:'uncertain',parts:[unknown]};finished.push(unknown);continue;
  }
  const who=side==='fish'?'自己过去怎么开口，从“我当时”说起':'主人过去怎么答话，从“你当时”说起';
  const repair=await call('low',[line('system','你是小鲸鱼，主人想知道那时说了些什么。只补一句，讲'+who+'。可以用自己的话，也可以加引号照引。'),line('user',JSON.stringify({发言人原话:source}))]);
  const corrected=clauses(repair.text);
  if(corrected.length===1&&await grounded(side,corrected[0],pair,call)){
   audit[side]={origin:'rewritten',parts:corrected};finished.push(...corrected);continue;
  }
  const excerpt=quoteFor(side,pair);
  const fallback=(side==='fish'?'我当时说':'你当时说')+'：“'+excerpt+'”';
  audit[side]={origin:'source-quote',parts:[fallback]};finished.push(fallback);
 }
 // Check again after the asynchronous write/review and before returning it.
 if(JSON.stringify(readPair())!==JSON.stringify(pair))return {text:'',withheld:true,corrections:[],supportExchange:{stale:true}};
 const unchanged=kept.size===pieces.length&&roles.every(s=>audit[s].origin==='retained');
 return {text:unchanged?initial.text:combine(finished),corrections:[],supportExchange:{draft:initial.text,...audit}};
}
