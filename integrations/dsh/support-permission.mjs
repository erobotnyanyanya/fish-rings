import {asksSubject,leavesFocus,selectedSubject,subjectClaim,subjectFallback,subjectRecord} from './support-subject.mjs';
// A past offer and the present turn have different witnesses. Keep the
// original offer even after the owner closes or reopens the conversation.
const pastCue=/当时|当初|先前|之前|那时|那会儿|曾经|记得/u;
const pastAct=/答应过|(?:答应|同意).{0,6}听|说(?:过)?.{0,6}(?:愿意|能|可以|肯)听/u;
const nowCue=/现在|此刻|这会儿|眼下/u;
const goOn=/(?:接着|继续|往下|再往下)(?:[讲说聊]|把话)|还可以讲|还能讲/u;
export function permissionSlots(q){
 q=q.replace(/^[^，,。？?]{1,32}(?:那会儿|那阵子|那回|那次|那天)[，,]\s*/u,'');
 const past=pastCue.test(q)&&pastAct.test(q)&&/(?:我|主人)/u.test(q)&&!/(?:你|小鲸鱼)(?:当时|先前|之前)?(?:答应|同意)听我/u.test(q);
 const now=nowCue.test(q)&&goOn.test(q)&&/能|可不可以|可以|要不要|适合/u.test(q);
 return [...(past?['past']:[]),...(now?['now']:[])];
}
const clean=s=>s.trim().replace(/[。！!，,；;]+$/u,'');
const stop=/^(?:(?:好|嗯|那)[，,])?(?:我们|咱们)?(?:现在|今天|这会儿)?(?:先不[说聊讲](?:了)?|先别(?:接着|继续)?[聊讲说](?:了)?|先停(?:一下|在这儿|在这里)?|先(?:说|聊)到这[里儿]?)(?:吧|了)?$/u;
const start=/^(?:(?:好|行|嗯)[，,])?(?:我(?:现在|这会儿)?(?:可以|愿意|能)听(?:你(?:说|讲)(?:了)?)?|(?:你|我们)?(?:现在|可以)?(?:接着|继续|往下)(?:说|讲|聊)(?:吧|好了)?|我听着[，,]你(?:接着|继续)(?:说|讲))$/u;
const indirect=/[？?“”「」『』"]|(?:她|他|别人|你)(?:说|问|觉得)|如果|假如|要是|是不是|没说|不是说|可能|也许|说不定/u;
const laterDay=/^(?:隔天了|过了一夜|第二天了|今天是新的一天)[。！]?$/u;
function act(text,topic){
 if(indirect.test(text))return null;
 const units=clean(text).split(/[，,。；;]/u),last=clean(units.at(-1));
 // A topic-preface may name the same matter. Conditions and unrelated
 // prefaces cannot turn a quoted or limited offer into a general one.
 let part=clean(text);
 if(stop.test(last)&&units.length===2&&/^(?:我(?:现在|今天)?(?:有点|太)?累了|有点累|好|嗯|那|这件事|刚才那件事)$/u.test(units[0]))return 'paused';
 if(topic&&units.length===2&&units[0].includes(topic)&&
    [/^(?:说回|回到|至于)/u,/^我想再听/u].some(re=>re.test(units[0])))part=last;
 if(stop.test(part))return 'paused';
 return start.test(part)?'open':null;
}
function returnsTo(s,topic,context){
 if(!s||indirect.test(s)||!/(?:还想|接着|继续|说回|刚才那件事)/u.test(s))return false;
 if(topic&&s.includes(topic)||/刚才那件事/u.test(s))return true;
 const name=s.match(/^(?:刚才的|说回)?([^，,。]{2,20}?)(?:的事|那件事|[，,])/u)?.[1];
 return !!name&&context.includes(name);
}
export function permissionEvidence(question,slots,rows,selected,topic,starts){
 const subjectSlots=question.split(/[，,。？?；;]/u).filter(asksSubject).flatMap(permissionSlots);
 const out={question,slots,topic:topic??null,past:null,now:null,state:'unknown',subjectSlots,subjects:{}};
 if(!selected)return out;
 const {i,context}=selected;let linked=false,otherSubject=false,ever=null,latest=null,state='unknown',pastEnded=false;
 let focus=selectedSubject(rows[i]),pastSubject=null,currentSubject=null,boundary=null,afterPause=false,paired=false;
 for(let j=i+1;j<rows.length;j++){
  const r=rows[j],prev=rows[j-1];
  if(!r||laterDay.test(r.text)||starts.has(j)){
   linked=false;otherSubject=true;state='unknown';latest=null;focus=null;currentSubject=null;boundary=null;pastEnded=true;afterPause=false;continue;
  }
  const selection=selectedSubject(r);
  if(leavesFocus(r.text)||focus&&selection&&focus.name!==selection.name)pastEnded=true;
  if(leavesFocus(r.text)||selection&&state==='open'&&selection.name!==currentSubject?.name){
   linked=false;otherSubject=true;focus=null;currentSubject=null;boundary=r;
   if(state!=='paused'){state='unknown';latest=null;}
  }
  if(selection){focus=selection;boundary=null;}
  if(r.role==='assistant'&&linked&&/^我(?:已经)?(?:说|讲)完了[。！!]?$/u.test(r.text)){
   linked=false;pastEnded=true;state='unknown';latest=null;focus=null;currentSubject=null;boundary=null;afterPause=false;continue;
  }
  if(r.role!=='user')continue;
  const named=!!topic&&r.text.includes(topic);
  const action=selection?.directOffer?'open':act(r.text,topic??selection?.name);
  if(!action)continue;
  const same=j===i+1||named||linked||!!focus||afterPause&&!topic||!otherSubject&&action==='paused'||prev?.role==='assistant'&&returnsTo(prev.text,topic,context);
  if(!same)continue;
  // An explicit pause can follow a read receipt even without any offer.
  if(!ever&&!pastEnded&&action==='open'){
   ever=r;pastSubject=focus;
   paired=prev?.role==='assistant'&&focus?.source===prev&&/我(?:还)?想/u.test(prev.text)&&/^我(?:现在|这会儿)?(?:可以|愿意|能)听[。！!]?$/u.test(r.text);
  }
  if(action==='paused'){pastEnded=true;afterPause=true;focus=null;boundary=null;}
  currentSubject=action==='open'?focus:null;
  linked=true;otherSubject=false;latest=r;state=action;
 }
 if(slots.includes('past')){out.past=ever;out.subjects.past=pastSubject;if(paired)out.pairedPast=true;}
 if(slots.includes('now')){
  if(topic&&state==='open'&&pastEnded&&currentSubject?.name!==topic)return out;
  out.now=latest;out.state=state;out.subjects.now=currentSubject;
  if(state==='open'&&!currentSubject&&boundary)out.unresolvedFocus=boundary;
 }
 return out;
}
const historyTime=/当时|当初|先前|之前|那时|那会儿|曾经|后来|答应过|同意过|说过/u;
export function permissionClaim(part,key,e){
 if(e.subjectSlots?.includes(key)){
  const ok=subjectClaim(part,key,e);
  if(ok!==null)return ok;
 }
 let s=clean(part);
 if(key==='past'){
  if(!e.past||!historyTime.test(s))return false;
  const spoken=s.match(/^(?:(?:我记得|记得)[，,]?)?(?:(?:当时|那时|那会儿|先前|之前|后来))?(?:你|主人)(?:当时|先前|之前|后来|那会儿|那时)?(?:说过|说|回我)[：:,，\s]*[“「"](.+)[”」"]$/u);
  if(spoken)return clean(spoken[1])===clean(e.past.text);
  return /^(?:(?:是的|是|记得|我记得)[，,]?)?(?:当时|那时|之前|后来|先前)?(?:你|主人)?(?:当时|那时|那会儿|之前|后来|确实|是)?(?:有)?(?:答应|同意)(?:过|了)?(?:先?听我(?:讲|说)(?:下去)?)?(?:了|的)?$/u.test(s)||
    /^(?:我记得[，,]?)?(?:你|主人)(?:当时|那时|那会儿|先前|之前|后来)(?:说过|说)?(?:你)?(?:那时|当时|现在)?(?:愿意|可以|能|肯)听(?:我(?:说|讲)(?:下去)?)?(?:了|的)?$/u.test(s);
 }
 if(e.state==='unknown')return false;
 if(e.topic){
  for(const verb of ['讲','说','聊']){
   s=s.replace(verb+e.topic+'那回的内容',verb+'这件事').replace(verb+e.topic,verb+'这件事');
  }
 }
 if(e.state==='paused')return /^(?:(?:好|嗯|不了|不行|不能|好吧)[，,])?(?:(?:那|现在|这会儿|眼下|那就|所以)[，,]?)?(?:我们|咱们|我)?(?:现在|这会儿|眼下)?(?:就|还是)?(?:先|暂时)?(?:不(?:能|用|再)?(?:接着|继续|往下)?[说讲聊](?:这件事)?|停(?:在这[儿里]|一下)|到这里|不行|不能)(?:了|吧|啦)?$/u.test(s);
 return /^(?:(?:好的|好|嗯|行)[，,])?(?:那|现在|这会儿|眼下)?(?:我们|我)?(?:现在|这会儿)?(?:还)?(?:当然)?(?:可以|能)(?:(?:接着|继续|往下)(?:讲|说|聊)(?:这件事)?|说下去)?(?:了|的)?$/u.test(s)||
   /^(?:(?:好的|好|嗯|行)[，,])?我(?:就|将|会)(?:接着|继续)(?:说|讲)(?:这件事)?$/u.test(s);
}
export function permissionFallback(key,e){
 if(e.subjectSlots?.includes(key)){
  const answer=subjectFallback(key,e);
  if(answer)return answer;
  if(key==='past'&&e.past)return '你当时答应听了，具体是哪件事我记不准。';
 }
 if(key==='past')return e.past?'你当时说过：“'+e.past.text+'”':'你那时有没有答应听，我记不准。';
 return {paused:'那我先不往下讲了。',open:'我现在可以接着讲。',unknown:'我拿不准现在还能不能接着讲。'}[e.state];
}
export function permissionRepair(key,e){
 const line=(role,text)=>({role,content:[{type:'text',text}]});
 const past=key==='past';
 if(e.subjectSlots?.includes(key)&&(past||e.state!=='paused')){
  if(past){
   const anchor=e.subjects.past?.source;
   const prior=anchor&&anchor!==e.past?(anchor.role==='assistant'?'你先说':'我先说')+'：“'+anchor.text+'”\n':'';
   return [line('system','你是小鲸鱼，正跟主人说话。你讲，他听。用“你当时”开头，回忆他答应了什么，只写一句。'),
    line('user','我当时说：“我愿意听你讲衣柜的事。”把我的意思转述给我听。'),line('assistant','你那时说，你愿意听我讲衣柜的事。'),
    line('user',prior+'我当时说：“'+e.past.text+'”把我的意思转述给我听，提到我想听的事情。')];
  }
  if(!e.subjects.now){
   return [line('system','把下面意思用口语说出来，只写一个简短的问句。'),line('user','我想问对方刚才指的是哪一件。')];
  }
  return [line('system','你是小鲸鱼，正在回主人私信。你自己是讲的人。用“我现在”开头，告诉主人你可以继续讲哪一件。用自己的一句话直接回答。'),
   line('user','刚说回邮筒，我说你可以往下说。你能继续讲什么？'),line('assistant','我现在能继续说邮筒的事。'),
   line('user',subjectRecord(key,e)+'\n眼下你能继续讲什么？')];
 }
 return [line('system',past?'你是小鲸鱼，正面对说原话的人。照例子把主人的意思换成第二人称，用你当时开头，只写一句。':'你是小鲸鱼。只回答自己眼下能不能继续说，不展开故事。用自然的第一人称回答。'),
  line('user',past?'我当时说“我可以等。”你记得我怎么说吗？':'我刚说“先别翻书了”。你现在还能继续翻吗？'),
  line('assistant',past?'你当时说你愿意等。':'那我先不翻了。'),
  line('user',past?'我当时说“'+e.past.text+'”你记得我当时怎么说吗？':'我最后说的是“'+e.now.text+'”你现在还能接着讲吗？')];
}
