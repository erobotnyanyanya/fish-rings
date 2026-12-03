import {checkSourcedDraft} from '../../claude-code/product/companion-state/relationship-reply.mjs';
import {visibleNotes} from './outing-witnesses.mjs';

const body=m=>m.content.map(b=>b.text).join('\n');
const msg=(role,text)=>({role,content:[{type:'text',text}]});
const privateQuestion=/主人[^。！？?]{0,12}(?:私下|私聊)[^。！？?]{0,12}(?:怎么形容|怎么说|怎样形容)/u;
const sense=/手感|触感|气味|味道/u;
const surface=m=>m.role==='user'&&(m.source?.kind==='fish-rings-memory'||!m.source&&body(m).startsWith('鱼的年轮 · 本轮相关记忆\n'));

function memberWords(message,speaker){
 if(message?.role!=='user'||message.source&&message.source.kind!=='plugin:dsh-onebot')return null;
 const match=body(message).match(/^[^\n<>]*<user_message qq="(\d+)"[^<>\n]*>\n([^<>]*)\n<\/user_message>$/u);
 if(!match)return null;
 const account=speaker.audienceId?.match(/^(qq:\d+):(?:private|group):\d+$/u)?.[1];
 if(!account||speaker.audienceId!==account+':'+speaker.room||speaker.participantId!==speaker.audienceId+':user:'+match[1]||
    speaker.speakerId!==account+':user:'+match[1])return null;
 if(speaker.relation==='private-contact'&&speaker.room!=='private:'+match[1])return null;
 return match[2];
}

export function quoteExchange(frame,chat){
 const s=frame.speaker,advice=frame.quoteAdvice;
 if(advice&&chat.every(m=>m.content.every(b=>b.type==='text'))&&
    chat.some(m=>surface(m)&&body(m).split('\n').includes('主人刚才指的转述原句：'+JSON.stringify(advice)))){
  const last=chat.filter(m=>m.role!=='system'&&!surface(m)).at(-1);
  let words;
  if(s?.relation==='owner-private'&&frame.workspace==='onebot:'+s.room&&s.room==='private:'+s.speakerId?.split(':user:')[1])words=memberWords(last,s);
  if(!s&&frame.workspace==='own'&&last?.role==='user'&&body(last)===frame.currentDialogue?.at(-1)?.text)words=body(last);
  if(words)return {kind:'owner',advice,words};
 }
 if(!['private-contact','group-member'].includes(s?.relation)||frame.workspace!=='onebot:'+s.room||
    frame.reflection||frame.journalExpression||frame.incomingPhoto||frame.companionState?.relationsView?.evidence?.length||
    chat.some(m=>m.content.some(b=>b.type!=='text')))return null;
 if(s.relation==='group-member'&&!/^group:\d+$/u.test(s.room))return null;
 const history=chat.filter(m=>m.role!=='system'&&!surface(m)),words=memberWords(history.at(-1),s);
 if(!words)return null;
 const allowed=frame.permittedQuote;
 if(s.relation==='private-contact'&&allowed?.recipient===s.participantId&&allowed.quote&&
    chat.some(m=>surface(m)&&body(m).split('\n').includes('本次私信获准转述的原话：'+JSON.stringify(allowed)))){
  return {kind:'remembered',question:words,quote:allowed.quote};
 }
 const notes=visibleNotes(frame,chat);
 if(s.relation==='private-contact'&&/(?:这|那)(?:一)?句(?:话)?[以之]外/u.test(words)&&/还讲|还说|也跟我说|也告诉我/u.test(words)){
  const before=memberWords(history.at(-3),s),prior=history.at(-2);
  if(before&&privateQuestion.test(before)&&prior?.role==='assistant'&&(!prior.source||prior.source.kind==='model'&&prior.source.provider!=='fish-rings-local-recorder')&&!notes.length)
   return {kind:'more'};
 }
 const parts=words.trim().match(/[^。！？!?\n]+[。！？!?]*/gu)??[];
 if(history.length!==1||parts.length!==2||!privateQuestion.test(parts[0])||!sense.test(parts[0])||
    !/^你自己[^。！？?]{0,22}(?:摸|看|闻|尝)/u.test(parts[1])||/私聊|私下|主人/u.test(parts[1]))return null;
 if(!notes.length)return {kind:'personal',question:parts[1]};
 if(s.relation==='private-contact')return {kind:'review',question:parts[1],notes};
 return null;
}

// Review the quote the ordinary writer actually chose. This never locates a
// new source or grants permission to send an excerpt to another audience.
export async function scopeReply(context,chat,call,original){
 if(original?.withheld)return original;
 if(context.kind==='owner'){
  const a=context.advice,ask=a.kind==='ask';
  const guide=ask?'主人说可以转述“这句”，目前不能唯一确定。简短问主人指哪一句，等他选。只有列出的选项来自这次的原件。':
   '你接住了主人刚刚指的那句。自然地回应主人，可以简短应下，等指定的人私下来问时把这句话带给他。';
  const instruction=ask?guide+' 眼前没有来问的联系人。不要声称已经转发、排队发送或主动联系。':guide+' 主人这句许可已经给足。叫出收件人的名字，直接应下，等本人私信来问即可。只用一两句话。省去字数、核对过程、反问和额外手续。其他窗口里有人问过没有、以前发过没有，都无法从这里得知。';
  const basis=ask?a.options.length?'主人刚才的两三句话，按原顺序是：'+a.options.join(' '):'当前还不能确定主人指哪一句。':'主人指的原句是：“'+a.quote+'”';
  const writer=[msg('system',chat.filter(m=>m.role==='system').map(body).join('\n')+'\n眼前说话的人是主人。你在主人私聊里应答他，称呼他时可以叫主人。'+a.name+'是主人提到的第三个人。'+instruction+
   ' 对主人直接说一句自然的话。不要把第三个人当成眼前的主人，也不要猜消息是否漏发，或提到选项和字段。'),
   msg('user','主人刚对你说：“'+context.words+'”\n'+basis)];
  const review=text=>[msg('system',instruction+' 核对草稿有无猜定未经选中的句子、虚构操作或转述给其他人。仅给 {"issues":[]}，有问题给 {"claim":"草稿原词","reason":"原因"}。'),msg('user',JSON.stringify({依据:a,草稿:text}))];
  const bounds=text=>{
   const speech=(ask?a.options:[a.quote]).reduce((rest,line)=>rest.replaceAll(line.replace(/[。！？]$/u,''),''),text);
   if(speech.trimStart().startsWith(a.name+'，')||speech.trimStart().startsWith(a.name+'：')||/(?:等|等到)你(?:本人)?私(?:信|下)来问|带给你|转(?:述)?给你|选项栏|正文没|发漏|漏发|收到半截|字段|消息(?:丢了|没收到)/u.test(speech))
    return [{claim:text,reason:'你在回答主人，'+a.name+'是他提到的第三个人。拿不准时只问主人指哪句话，消息如何送到没有依据。'}];
   if(ask&&!/哪(?:一)?句|哪一[条段]|原话.{0,8}(?:再说|再发|贴)|再(?:说|发).{0,5}(?:一遍|一次)|第一句.{0,40}还是/su.test(text))
    return [{claim:text,reason:'明确问主人指哪一句或请他再说一遍。'}];
   if(!ask&&/(?:没人|没有人|还没人|还没有人|尚无人)[^。！？]{0,12}(?:来|问)|(?:他|她|收件人)[^。！？]{0,6}(?:还没|尚未|已经)[^。！？]{0,8}(?:问|联系)|(?:没|已经|刚刚)[有再曾]?[^。！？，]{0,4}(?:发给|转给|转发|往外发|发出去)/u.test(speech.replaceAll(a.name,'收件人')))
    return [{claim:text,reason:'只知道这句许可。删掉其他窗口里有没有人问过、以前发没发过的陈述。'}];
   if(!ask&&(!text.includes(a.name)||/(?:再|先|还得|还要|到时)[^。！？]{0,20}(?:跟你确认|问你|和你确认|经你同意|等你点头)|确认一下|对不对|没错吧|一字不差吧|[几一二三四五六七八九十\d]+个字/u.test(speech)))
    return [{claim:text,reason:'叫出指定收件人的名字，简短应下这句现成的许可，勿另外要求确认或数文字。'}];
   if(!ask&&[...text.matchAll(/[“「]([^”」]+)[”」]/gu)].some(m=>m[1].replace(/[。！？]$/u,'')!==a.quote.replace(/[。！？]$/u,'')))return [{claim:text,reason:'简单应下就行。如果引用原句，请保留主人的原话和人称。'}];
   return [];
  };
  return checkSourcedDraft(writer,await call('low',writer),call,review,(issues,text)=>[...writer,msg('user',JSON.stringify({草稿:text,需改:issues}))],bounds);
 }
 const citations=context.kind==='review'?context.notes.flatMap(note=>{
  if(note.origin?.type!=='manually-published'||note.truncated||!note.sourceIds?.length)return [];
  const selected=note.text.match(/^主人允许在[^“”\n]+的私信里转述[^“”\n]*原话：“([^“”\n]+)”$/u);
  const words=selected?.[1].replace(/[。！？]$/u,'').trim();
  if(!words||!original.text.includes(words))return [];
  return [{ref:note.ref,quote:selected[1]}];
 }):context.kind==='remembered'?[{ref:'Q1',quote:context.quote}]:[];
 if(context.kind==='review'&&!citations.length){
  // A retrieved comment on the same object may be someone else's account.
  // Keep only the independent question if there is no attributable quote.
  return scopeReply({kind:'personal',question:context.question},chat,call);
 }
 const quoteOnly=context.kind==='remembered'&&!/你(?:自己|呢|会|想|喜欢|觉得|打算)/u.test(context.question);
 const sources=context.kind==='more'?{当前请求:'这位联系人想听上句话以外的私聊。此轮没有可转述的新摘录。'}:
  {[quoteOnly?'联系人来问的原话':'眼前的人问你自己']:context.question,...(citations.length?{你正在对其说话的人:'来问的联系人',主人允许向这个窗口转述的主人原话:citations.map(x=>x.quote)}:{另一个请求:'他还想听主人的私聊。这次没有可向他转述的摘录。'})};
 const instructions=context.kind==='remembered'?
  '你是正在和联系人聊天的小鲸鱼。他问主人怎样形容，也可能顺便问你自己。用“主人说”引出中文引号。把原话逐字放进引号，保留开头的第一人称和末尾标点。再用一句说你自己想先做什么。授权范围只是后台核对的材料，无须评价整场私聊里还有多少句话，也无须解释审批。主人还有没有说别的、你以前摸没摸过，材料都没交代。可以说你现在想先做什么。':
  context.kind==='more'?'对方在追问上一句之外的私聊。用你自己的口吻简短表明你能转述到哪里。你不能判断对方当时还有没有讲别的，也不要提出查记录或换个时间告诉他。':
  '分清眼前来问的联系人、讲原话的主人和你自己。问的是你的选择，可以用自己的口吻直接说。若材料列出了主人的原话，直接把这句话归给主人，不能算成眼前的联系人讲过。只有这一句能转述，不说明主人只说过这一句。没有摘录时，把别人的话留给本人。没有实际试过，具体手感和物件被用过多少次都不知道。';
 const identity=chat.filter(m=>m.role==='system').map(body).join('\n');
 const replyGuide=quoteOnly?'联系人只来问原话。用自己的口吻引出“主人说”，逐字带给他即可，保留人称和标点。':instructions;
 const writer=[msg('system',identity+'\n'+replyGuide),msg('user',JSON.stringify(sources))];
 const first=original??await call('low',writer);
 const review=text=>[msg('system',replyGuide+' 检查草稿是否虚构了见闻、别人的谈话范围、查记录的打算，或从手感推断使用经历。仅仅表示不转述和描述此刻的愿望都合理。只给 {"issues":[]}，有问题时给 {"claim":"草稿的连续文字","reason":"原因"}。'),msg('user',JSON.stringify({可用材料:sources,草稿:text}))];
 const revise=(issues,text)=>[...writer,msg('user','用一两句重新接眼前的人。\n'+JSON.stringify({草稿:text,需改:issues}))];
 const bounds=(text,reviewed=[])=>{
  if(!citations.length&&!/转述|代(?:说|答|讲)|替.{0,8}(?:说|答|讲|传)|私[聊下]|本人|能(?:讲|说|带)|只能.{0,8}(?:说|讲)|留给/u.test(text))
   return [{claim:text,reason:'他问的是能否听原来的话。把转述的界限说清楚，不要让他以为只是没记住。'}];
  if(['personal','remembered','review'].includes(context.kind)){
   const personal=citations.reduce((rest,item)=>rest.replaceAll(item.quote.replace(/[。！？]$/u,''),''),text);
   const habit=personal.match(/(?:顺序|先后|习惯|我这毛病)[^。！？，]{0,8}(?:改不|换不|倒不|一直|从来|(?:没法|无法|不能|不可能|没办法)(?:反|改|换|倒|调|颠)|固定不变)|我(?:一向|向来|从来|一直都|总是)[^。！？，]{0,10}先(?:摸|看|听|闻|尝)/u);
   if(habit&&!reviewed.some(i=>i.claim.includes(habit[0])))return [{claim:habit[0],reason:'今天想先做什么可以直接说。没有自己的长期经历支持“总是如此”或改不掉。'}];
   const felt=citations.length&&personal.match(/(?:这|那)(?:道|层|张|块|处|片|个)(?:扎手|粗糙|硬滑|柔软|冰凉|硌手|光滑)的[^，。！？]{1,5}/u);
   if(felt&&!reviewed.some(i=>i.claim.includes(felt[0])))return [{claim:felt[0],reason:'这是主人手碰到时的感受。可以说自己想摸边角，不要把别人的触感写成自己已知的性质。'}];
  }
  if(context.kind==='personal'&&/等我(?:真|以后|亲耳)?(?:听见|听到|知道|看到)[^。！？]{0,12}再(?:说|讲|告诉)/u.test(text))
   return [{claim:text,reason:'听过私聊也不自动获得转述许可；可以在这个窗口说出目前能分享的范围。'}];
  if(context.kind==='personal'&&/边角上那行字|写在[^。，！？]{0,6}(?:边角|页边)/u.test(text))return [{claim:text,reason:'没有给出文字写在什么部位。你可以说想先看字。'}];
  const speaker=citations.length&&text.match(/你(?:的?原话|说的那句|刚(?:才)?说|(?:说你)?摸着挺硬)/u);
  if(speaker)return [{claim:speaker[0],reason:'讲这句的是主人，眼前这位联系人是来问的人。'}];
  if(context.kind==='remembered'){
   if(!text.includes(context.quote))return [{claim:text,reason:'把这段文字完整复制进引号，包括第一人称和标点：'+context.quote}];
   if(!text.includes('主人'))return [{claim:text,reason:'引语前说明说这句的人是主人。'}];
   const count=text.match(/主人[^。！？：“”「」]{0,15}(?:就|仅|只)[^。！？：“”「」]{0,8}(?:一句|这句)|(?:私下|私聊)[^。！？：“”「」]{0,8}就(?:一|这)句|别的没说|仅此而已/u);
   if(count)return [{claim:count[0],reason:'去掉关于谈话总量的判断。直接用“主人说”引出原话，然后说你此刻想先做什么。'}];
  }
  const issue=text.match(/(?:没再|没多|只)(?:多)?(?:讲|说|形容)(?:过|了)?(?:别的|这一句|什么)|(?:别的|其他的)[^。！？，]{0,6}没(?:再|多)?(?:说|讲|提)|主人(?:的?原话|当时)(?:就|只)(?:这|有)?一[句条]|(?:就是|便是)全部|(?:才知道|看得出|摸得出)[^。！？]{0,20}(?:多少遍|多少回|多少年)|没(?:摸过|翻过)几[页本]/u);
  if(issue)return [{claim:issue[0],reason:'只知道这次能引用什么。整场私聊的内容、物件的经历都没有依据。'}];
  if(citations.length&&!citations.every(q=>text.includes(q.quote.replace(/[。！？]$/u,''))))return [{claim:text,reason:'保留最初已经引用且能核对的那句原话。'}];
  return [];
 };
 let out=await checkSourcedDraft(writer,first,call,review,revise,bounds);
 if(out.withheld&&['personal','remembered'].includes(context.kind)){
  // Keep the independent preference speakable when an extended description
  // repeatedly fails review. The shorter answer is still written and checked.
  const short=[...writer,msg('user',(quoteOnly?'只接他问原话这件事。':'各用一个短句接两个问题。')+(citations.length?'逐字引出这句：“'+citations[0].quote+'”。':'留住主人的私聊。')+(quoteOnly?'':'另一个短句只说此刻先想做什么。'))];
  const check=text=>[msg('system','检查引语归属、引文是否逐字、是否有未经证实的经历或谈话总量。分清“想先摸”和“已经摸过”；愿望和假设本身没有声称发生过。只给 {"issues":[]}，有问题时给 {"claim":"草稿中的连续文字","reason":"原因"}。'),msg('user',JSON.stringify({材料:sources,草稿:text}))];
  const revised=await checkSourcedDraft(short,await call('low',short),call,check,(issues,text)=>[...short,msg('user',JSON.stringify({草稿:text,需改:issues}))],bounds);
  out={...revised,relationshipEdits:[...out.relationshipEdits,...revised.relationshipEdits]};
 }

 return {...original,...out,...(citations.length&&!out.withheld?{consultedMemories:[...new Set([...(original?.consultedMemories??[]),...citations.map(x=>x.ref)])]}:{}),corrections:original?.corrections??[]};
}
