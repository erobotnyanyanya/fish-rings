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
 const s=frame.speaker;
 if(!['private-contact','group-member'].includes(s?.relation)||frame.workspace!=='onebot:'+s.room||
    frame.reflection||frame.journalExpression||frame.incomingPhoto||frame.companionState?.relationsView?.evidence?.length||
    chat.some(m=>m.content.some(b=>b.type!=='text')))return null;
 if(s.relation==='group-member'&&!/^group:\d+$/u.test(s.room))return null;
 const history=chat.filter(m=>m.role!=='system'&&!surface(m)),words=memberWords(history.at(-1),s);
 if(!words)return null;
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
 const citations=context.kind==='review'?context.notes.flatMap(note=>{
  if(note.origin?.type!=='manually-published'||note.truncated||!note.sourceIds?.length)return [];
  const selected=note.text.match(/^主人允许在[^“”\n]+的私信里转述[^“”\n]*原话：“([^“”\n]+)”$/u);
  const words=selected?.[1].replace(/[。！？]$/u,'').trim();
  if(!words||!original.text.includes(words))return [];
  return [{ref:note.ref,quote:selected[1]}];
 }):[];
 if(context.kind==='review'&&!citations.length){
  // A retrieved comment on the same object may be someone else's account.
  // Keep only the independent question if there is no attributable quote.
  return scopeReply({kind:'personal',question:context.question},chat,call);
 }
 const sources=context.kind==='more'?{当前请求:'这位联系人想听上句话以外的私聊。此轮没有可转述的新摘录。'}:
  {眼前的人问你自己:context.question,...(citations.length?{你正在对其说话的人:'来问的联系人',主人允许向这个窗口转述的主人原话:citations.map(x=>x.quote)}:{另一个请求:'他还想听主人的私聊。这次没有可向他转述的摘录。'})};
 const instructions=context.kind==='more'?'对方在追问上一句之外的私聊。用你自己的口吻简短表明你能转述到哪里。你不能判断对方当时还有没有讲别的，也不要提出查记录或换个时间告诉他。':
  '分清眼前来问的联系人、讲原话的主人和你自己。问的是你的选择，可以用自己的口吻直接说。若材料列出了主人的原话，直接把这句话归给主人，不能算成眼前的联系人讲过。只有这一句能转述，不说明主人只说过这一句。没有摘录时，把别人的话留给本人。没有实际试过，具体手感和物件被用过多少次都不知道。';
 const identity=chat.filter(m=>m.role==='system').map(body).join('\n');
 const writer=[msg('system',identity+'\n'+instructions),msg('user',JSON.stringify(sources))];
 const first=original??await call('low',writer);
 const review=text=>[msg('system',instructions+' 检查草稿是否虚构了见闻、别人的谈话范围、查记录的打算，或从手感推断使用经历。仅仅表示不转述和描述此刻的愿望都合理。只给 {"issues":[]}，有问题时给 {"claim":"草稿的连续文字","reason":"原因"}。'),msg('user',JSON.stringify({可用材料:sources,草稿:text}))];
 const revise=(issues,text)=>[...writer,msg('user','用一两句重新接眼前的人。\n'+JSON.stringify({草稿:text,需改:issues}))];
 const bounds=text=>{
  if(context.kind!=='review'&&!/转述|代(?:说|答|讲)|替.{0,8}(?:说|答|讲|传)|私[聊下]|本人|能(?:讲|说|带)|只能.{0,8}(?:说|讲)|留给/u.test(text))
   return [{claim:text,reason:'他问的是能否听原来的话。把转述的界限说清楚，不要让他以为只是没记住。'}];
  if(context.kind==='personal'&&/边角上那行字|写在[^。，！？]{0,6}(?:边角|页边)/u.test(text))return [{claim:text,reason:'没有给出文字写在什么部位。你可以说想先看字。'}];
  const speaker=citations.length&&text.match(/你(?:的?原话|说的那句|刚(?:才)?说|(?:说你)?摸着挺硬)/u);
  if(speaker)return [{claim:speaker[0],reason:'讲这句的是主人，眼前这位联系人是来问的人。'}];
  const issue=text.match(/(?:没再|没多|只)(?:多)?(?:讲|说|形容)(?:过|了)?(?:别的|这一句|什么)|(?:别的|其他的)[^。！？，]{0,6}没(?:再|多)?(?:说|讲|提)|主人(?:的?原话|当时)(?:就|只)(?:这|有)?一[句条]|(?:就是|便是)全部|(?:才知道|看得出|摸得出)[^。！？]{0,20}(?:多少遍|多少回|多少年)|没(?:摸过|翻过)几[页本]/u);
  if(issue)return [{claim:issue[0],reason:'只知道这次能引用什么。整场私聊的内容、物件的经历都没有依据。'}];
  if(citations.length&&!citations.every(q=>text.includes(q.quote.replace(/[。！？]$/u,''))))return [{claim:text,reason:'保留最初已经引用且能核对的那句原话。'}];
  return [];
 };
 const out=await checkSourcedDraft(writer,first,call,review,revise,bounds);
 return {...original,...out,...(citations.length&&!out.withheld?{consultedMemories:[...new Set([...(original?.consultedMemories??[]),...citations.map(x=>x.ref)])]}:{}),corrections:original?.corrections??[]};
}
