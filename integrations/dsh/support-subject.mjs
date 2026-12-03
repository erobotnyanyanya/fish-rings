// Record the actual selection utterance alongside the owner's invitation.
// Mentioning a noun in an event or in a later question is not a selection.
const ownerFocus=/^(?:(?:我们|咱们)?(?:还是|先)?(?:说回|回到|讲讲|说说|聊聊)|(?:我们|咱们)(?:先|还是)[说讲聊]|换个话题[，,](?:说说|讲讲|聊聊)|我想再听)(.+?)$/u;
const whaleFocus=/^(?:我想说回|我(?:还想|想)(?:跟你|和你)?(?:(?:先|接着|继续)[讲说聊]|回到|改讲|改说|聊聊|说说|讲讲|[聊讲说]))(.+?)$/u;
const namedOffer=/^我(?:现在|这会儿)?(?:愿意|可以|能)听你(?:讲|说)(.+?)$/u;
const noFocus=/[？?“”「」『』"]|也许|可能|如果|假如|说不定|要不要|但是|不过|只要|等到|晚点|晚些|改天|明天再|以后再|不是现在|才行/u;
const nonName=/[^\p{L}\p{N}·]|^(?:那|这|刚才|刚刚|什么|哪|下去|完了|不是|完再)|那件|这件|两件|两段|那段|这一段|都|或者|还是|以及|还有|的话|你|我|咱|先不|算了/u;
export function selectedSubject(row){
 if(!row||noFocus.test(row.text))return null;
 const body=row.text.trim().replace(/[。！!]+$/u,'');
 const direct=row.role==='user'&&namedOffer.exec(body);
 let phrase=direct?.[1];
 if(!phrase&&row.role==='user'){
  const preface=body.replace(/[，,]你(?:接着|继续)[说讲]吧?$/u,'');
  phrase=ownerFocus.exec(preface)?.[1];
 }else if(!phrase&&row.role==='assistant'){
  phrase=whaleFocus.exec(body.replace(/[，,]你先听我说几句$/u,''))?.[1]??
   /^(.+?的事)[，,]我还想(?:接着|继续)[讲说]$/u.exec(body)?.[1];
 }
 if(!phrase)return null;
 const name=phrase.replace(/吧$/u,'').replace(/的事(?:情)?$/u,'');
 if(name.length<2||name.length>32||nonName.test(name)||/.[和与或]./u.test(name))return null;
 return {name,source:row,directOffer:!!direct};
}
export const leavesFocus=s=>/换个?话题|换件事|说点别的|另(?:一件|外一件)|放首歌|听音乐|(?:两件|两段).{0,8}都|都.{0,6}(?:记着|没说完)/u.test(s)&&!noFocus.test(s)||
 /^(?:我们|咱们)?(?:先)?(?:讲|说|聊).{2,24}还是.{2,24}[？?]$/u.test(s);
export function asksSubject(q){return /哪(?:一)?(?:件|段|个|桩|方面)|什么/u.test(q);}
export function subjectClaim(part,key,e){
 const subject=e.subjects[key];
 const clean=part.trim().replace(/[，,。！!；;]+$/u,'');
 if(key==='now'&&e.state==='paused')return null;
 if(!subject){
  if(key!=='now'||!e.now||e.state!=='open')return false;
  const parts=clean.split(/[，,。；;]/u).map(s=>s.trim()).filter(Boolean);
  const unclear=/^(?:可(?:是)?|但(?:是)?|不过)?(?:我)?(?:没听准|不确定|拿不准|不知道|没听清|不太确定|没听明白)(?:你(?:具体)?(?:说的|指的|想听的|指|想听)?(?:是)?)?(?:具体)?(?:是哪|哪)(?:一)?(?:件事?|段)(?:的事)?$/u;
  if(parts.length===1)return unclear.test(clean)||/^(?:你|主人)(?:刚才|刚刚|具体)?(?:说的|指的|想听的|指|想听)(?:是)?哪(?:一)?件(?:事)?(?:呢)?[？?]$/u.test(clean);
  return parts.length===2&&/^(?:你(?:刚才|刚刚|现在)?(?:是)?(?:让|叫)我(?:可以)?|你说(?:我)?(?:可以|能)|我(?:现在)?(?:可以|能))(?:接着|继续|往下)[讲说](?:了)?$/u.test(parts[0])&&unclear.test(parts[1]);
 }
 if(!clean.includes(subject.name))return false;
 // Match the whole utterance, so the right noun cannot license an invented
 // promise, an unrelated second noun, or a swap of speaker and listener.
 const s=clean.replace('“'+subject.name+'的事”','□的事').replace('“'+subject.name+'”','□').replace(subject.name,'□');
 const short=/^(?:是)?□(?:的事(?:情)?)?$/u.test(s);
 if(short)return e.slots.length===1;
 if(key==='past'&&!/当时|那时|那会儿|先前|之前|以前|(?:答应|同意)(?:过|了)|说过/u.test(s))return false;
 if(key==='past')return /^(?:(?:嗯|是的|我记得|记得)[，,]?)?(?:你|主人)?(?:当时|那时|那会儿|先前|之前|以前)?(?:你|主人)?(?:当时|先前|之前)?(?:说(?:过)?[，,]?(?:你)?(?:愿意|能|可以)听|(?:答应|同意)(?:过|了)?(?:要)?听|愿意听)(?:我(?:讲|说))?(?:的(?:事)?是|的是|的是关于|关于)?□(?:的事(?:情)?|这件事)?(?:了|呢)?$/u.test(s);
 return /^(?:(?:嗯|好)[，,]?)?(?:现在|此刻|眼下|这会儿)?(?:我)?(?:现在|眼下|这会儿)?(?:能|可以|要|就)?(?:接着|继续|往下)(?:说|讲|聊)(?:的(?:事)?是|的是关于|关于)?□(?:的事(?:情)?|这件事)?(?:了)?$/u.test(s)||
  /^(?:你(?:现在|刚才|刚刚)?(?:让|叫)我)(?:接着|继续|往下)[说讲](?:的是)?□(?:的事(?:情)?)?$/u.test(s)||
  /^(?:我现在|我这会儿|眼下我)(?:可以|能)?[讲说]□(?:的事(?:情)?)?$/u.test(s);
}
export function subjectFallback(key,e){
 const name=e.subjects[key]?.name;
 if(key==='past')return name?'你当时答应听我讲'+name+'的事。':null;
 if(e.state!=='open')return null;
 return name?'我现在可以接着讲'+name+'的事。':'你让我接着讲了，我没听准你指的是哪件事。';
}
export function subjectRecord(key,e){
 const focus=e.subjects[key]?.source??(key==='now'?e.unresolvedFocus:null);
 const rows=[focus,e[key]].filter((row,i,all)=>row&&all.indexOf(row)===i);
 return rows.map(r=>(r.role==='user'?'主人':'小鲸鱼')+'说：“'+r.text+'”').join('\n');
}
