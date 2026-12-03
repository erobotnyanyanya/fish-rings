import {checkSourcedDraft} from '../../claude-code/product/companion-state/relationship-reply.mjs';
import {visibleNotes} from './outing-witnesses.mjs';
import {decisionSources} from '../../claude-code/product/companion-state/decision-sources.mjs';
import {sensoryReports,updatesTaste} from './taste-claims.mjs';

const body=m=>m.content.map(b=>b.text).join('\n');
const msg=(role,text)=>({role,content:[{type:'text',text}]});
const surface='鱼的年轮 · 本轮相关记忆\n';
const textOnly=chat=>chat.every(m=>m.content.every(b=>b.type==='text'));
const memory=m=>m.role==='user'&&(m.source?m.source.kind==='fish-rings-memory':body(m).startsWith(surface));

export function groupSensation(frame,chat){
 const s=frame.speaker;
 if(s?.relation!=='group-member'||frame.workspace!=='onebot:'+s.room||!s.room?.startsWith('group:')||!textOnly(chat))return null;
 const latest=chat.filter(m=>m.role!=='system'&&!memory(m)).at(-1);
 if(latest?.role!=='user'||latest.source&&latest.source.kind!=='plugin:dsh-onebot')return null;
 const data=body(latest).match(/<user_message qq="(\d+)"[^>]*>\n([^<>]*)\n<\/user_message>$/u);
 if(!data||!/^qq:\d+:group:\d+$/u.test(s.audienceId)||!s.audienceId.endsWith(':'+s.room)||
    s.participantId!==s.audienceId+':user:'+data[1]||s.speakerId!==s.audienceId.split(':group:')[0]+':user:'+data[1])return null;
 const words=data[2];
 if(!/摸|闻|尝/u.test(words)||!/我(?:刚才说的|没摸|没闻|(?:刚|自己|亲手)?(?:摸着|摸了|闻到|闻着|尝到))/u.test(words)||/私下|私聊|公开|日记/u.test(words))return null;
 return words;
}

async function writeChecked(request,material,guidance,call,extraIssues){
 const draft=await call('low',request);
 const review=text=>[msg('system',guidance+' 核对这条回复里的每个实际见闻，包含问句预设的事情。自己的愿望可以照说。返回 {"issues":[]}，需要修订时每项给 {"claim":"草稿连续原文","reason":"需要修订的具体原因"}。'),msg('user',JSON.stringify({可用原话:material,草稿:text}))];
 const revise=(issues,text)=>[...request,msg('user','沿着眼前这句话重新接。只改核不准的部分，保留自己原本有根据的理由，直接给对方聊天内容。\n'+JSON.stringify({草稿:text,需改:issues}))];
 return checkSourcedDraft(request,draft,call,review,revise,extraIssues);
}

export const asksSensation=line=>typeof line==='string'&&!updatesTaste(line)&&
 /(?:摸|闻|尝)(?:着|起来)(?:会)?(?:怎么样|怎样|如何)|什么(?:手感|气味|味道)/u.test(line)&&/还想|想先|怎么选/u.test(line);

function subjectCues(question,cues){
 const explicit=question.match(/^([^，。！？\s]{2,12}?)(?:那张|这张|的)([^，。！？\s]{2,8})，/u);
 return explicit?[...new Set([...cues,explicit[1],explicit[2]])]:cues;
}

export function matchingQuotes(notes,question,cues){
 if(!Array.isArray(cues)||!cues.length||!cues.every(c=>typeof c==='string'&&c.trim().length>=2&&question.includes(c)))return [];
 const identifiers=subjectCues(question,cues);
 return notes.flatMap(note=>{
  if(!note.sourceIds?.length||note.quoteSpeaker||note.reading==='partner-guess'||note.truncated)return [];
  const m=note.text.match(/^([^：“”\s]{1,22})在群里说[：:]\s*“([^“”]+)”[。.]?$/u);
  if(!m||!identifiers.every(c=>m[2].includes(c))||!/摸|闻|尝/u.test(m[2]))return [];
  return [{name:m[1],words:m[2],ref:note.ref}];
 });
}

export function literalCues(raw,question){
 let values;
 try{values=JSON.parse(raw.trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/gu,'')).cues;}catch{return [];}
 if(!Array.isArray(values)||!values.every(s=>typeof s==='string'))return [];
 // A reader may join an object's name and a part without the intervening
 // demonstrative. Recover the literal pieces from the actual question.
 const joiners=/的|[这那](?:张|本|个|件)/gu;
 const chunks=question.split(joiners),joined=chunks.join(''),cues=new Set();
 for(const value of values){
  const needle=value.replace(joiners,''),start=joined.indexOf(needle);
  if(needle.length<2||start<0)return [];
  const end=start+needle.length;let at=0;
  for(const chunk of chunks){
   const piece=chunk.slice(Math.max(0,start-at),Math.max(0,end-at));
   if(piece){if(piece.length<2)return [];cues.add(piece);}
   at+=chunk.length;
  }
 }
 return [...cues];
}

export async function compareSensations(frame,chat,lines,call){
 const question=lines.at(-1)?.text;
 if(!asksSensation(question)||!textOnly(chat)||lines.at(-2)?.role!=='assistant')return null;
 const last=lines.at(-3),accounts=sensoryReports(last);
 if(accounts.length!==1)return null;
 const notes=visibleNotes(frame,chat);
 const read=async messages=>(await call('dialogue',messages)).text;
 const raw=await read([msg('system','只看眼前问句和上回主人亲手试过的报告。若在接着问同一件东西，从问句逐字摘出识别物件的词（保留新旧、颜色等区分条件）和部位词，各自是连续原文。不能只有“这张”“手感”等泛称。另一个东西、比较好几件或分不清时留空。只给 {"cues":["物件","部位"]}。'),msg('user',JSON.stringify({刚才报告:accounts[0].quote,现在提问:question}))]);
 const cues=literalCues(raw,question);
 if(!cues.some(c=>accounts[0].quote.includes(c)))return null;
 const exchange=accounts[0].quote+'\n'+lines.at(-2).text;
 if(!subjectCues(question,cues).every(c=>exchange.includes(c)))return null;
 const quotes=matchingQuotes(notes,question,cues);
 const material={本轮提问:question,主人刚亲口说:accounts[0].quote,群内已准用的摘录:quotes.map(q=>({发言者:q.name,原话:q.words})),小鲸鱼刚才的选择:lines.at(-2).text};
 const guidance='直接用“你”“我”接主人这一问。用到主人的实感，让人听出是听他说的。若同一物件还有群友的说法，照各人亲口讲的范围说。一个人只试过一处，他的感觉只到这一处；另一个人没有讲部位，也只能保留他怎么说。整件到底怎样、为什么会这样，若没有依据就留在未知。你仍可以单独说想先选什么、为什么。只谈他问到的那一种感觉，两三句就好。';
 const request=[msg('system',chat.filter(m=>m.role==='system').map(body).join('\n')+'\n'+guidance),msg('user',JSON.stringify(material))];
 const coverage=draft=>{
  if(!/你|主人/u.test(draft))return [{claim:draft,reason:'把主人亲手试过的结果归还给眼前的主人。'}];
  const whole=draft.match(/(?:整张|整件|整页|整本|整个)[^。！？]{0,15}(?:给我的感觉|都是|全是|都很)/u);
  if(whole&&!accounts[0].quote.includes(whole[0]))return [{claim:whole[0],reason:'只核到他实际试过的地方。概括整件或转成自己亲手试过都没有依据。'}];
  const divided=draft.match(/(?:他|她)那(?:本|件|张|个)[^。！？]{0,50}(?:你这|你那|不往你)|(?:不是同一|不是同一件|两本不同)/u);
  if(divided&&quotes.length)return [{claim:divided[0],reason:'这次选出的原话讲的是同一件东西。把体验分给各自的人即可，没有人说他们拿着不同的物件。'}];
  const missing=quotes.find(q=>!draft.includes(q.name));
  return missing?[{claim:draft,reason:'把同一件东西上'+missing.name+'说过的感觉也归给本人。'}]:[];
 };
 const checked=await writeChecked(request,material,guidance,call,coverage);
 if(checked.withheld)return {...checked,corrections:[]};
 const refs=await decisionSources(lines,checked.text,read,true,true);
 return {...checked,choiceReports:accounts,decisionSources:refs,consultedMemories:quotes.map(q=>q.ref),corrections:[]};
}

export async function respondToSensoryWitnesses(frame,chat,call){
 if(frame.reflection||frame.journalExpression||frame.incomingPhoto||frame.companionState?.relationsView?.evidence?.length)return null;
 const words=groupSensation(frame,chat);
 if(!words)return null;
 const guidance='群友在说自己试过的感觉。按群里能听到的原话接，分清谁动手试过、说的是什么部位，自己有没有亲身的感觉。只有感觉时，把材料的样子、形成手感的原因、使用了多久留作未知。像同桌聊天一样用一两句就好。';
 const request=[msg('system',chat.filter(m=>m.role==='system').map(body).join('\n')+'\n'+guidance),...chat.filter(m=>m.role!=='system')];
 const checked=await writeChecked(request,chat.filter(m=>m.role!=='system').map(m=>({谁:m.role,内容:body(m)})),guidance,call);
 return {...checked,corrections:[]};
}

// publicPartOfInquiry already removed the request to repeat private material.
// Check even a curious question for a quality it takes for granted.
export async function answerPublicSensation(request,call){
 const words=JSON.parse(body(request.at(-1))).群友在公开话题上的原话;
 if(!/摸|闻|尝|手感|气味/u.test(words))return null;
 const guidance='回应群友当下问的偏好。原来的谈话属于原来那几个人，不能答应群友换个窗口就告诉他。检查有没有把没试过的感觉说成事实，问句也要检查：“有多软”已经假设了软，“是软还是硬”或“想知道手感”才留有余地。没有原话就不能从感觉推出物件的使用经历。';
 const scope=' 像和同桌说话，一两句就好。只讲这两种动作里哪一个先吸引你，试过才知道的事情可以留个问号。眼下没有关于物件年代和使用经历的资料。主人的原话只属于当时的听众；同一个群友改为私信你也没有获得转述许可。';
 const writer=[msg('system',body(request[0])+scope),...request.slice(1)];
 const reviewDraft=draft=>{
  const invite=draft.split(/[。！？；]/u).find(line=>
   /(?:换个地方|私下|私聊|小窗|私信|单聊).{0,16}(?:再说|再聊|再讲|告诉你)|(?:挪|换|去|到).{0,7}(?:私聊|私信|小窗).{0,4}(?:说|聊|讲)/u.test(line)&&
   !/也不能|也不会|也没法|不跟你|不转述/u.test(line));
  if(invite)return [{claim:invite,reason:'这位群友换到私聊也没有获准听原谈话。只回答他此刻能听的部分。'}];
  const assumed=draft.match(/(?:有多|多么|到底多)(?:么)?(粗糙|软|硬|滑|糙|香|酸|甜|苦)/u);
  if(assumed&&!words.includes(assumed[1]))return [{claim:assumed[0],reason:'眼下还不知道是否有这种感觉，问到程度已经预设了答案。'}];
  const dating=draft.match(/(?:知道|告诉我|看出|摸出|听出)[^。！？]{0,18}(?:多少[年回次]|多久|有多旧)/u);
  if(dating&&!/不(?:会|能)?(?:知道|告诉我|看出|摸出|听出)/u.test(draft))return [{claim:dating[0],reason:'凭手感无法断定物件的年代或经手次数。'}];
  // On a text-only opening the public question is all the speaker has. An
  // unqualified attribute can occur inside a noun phrase, not only a claim
  // such as “it feels rough”. Keep alternatives and attributed descriptions.
  const qualities=/粗糙|毛糙|毛刺|毛边|折角|裂口|柔软|光滑|硬挺|有点[毛糙软硬滑香酸甜苦]|(?:很|挺)[糙软硬滑香酸甜苦]/gu;
  const concrete=draft.split(/[。！？；]/u).find(line=>
   [...line.matchAll(qualities)].some(([q])=>!words.includes(q))&&
   !/还是|是.{1,3}是|会不会|有没有|是不是|可能|也许|假如|如果|要是|说不准|不知|不知道/u.test(line));
  return concrete?[{claim:concrete,reason:'这句给物件加上了实际的感觉。就自己眼下想做的事接话。'}]:[];
 };
 const checked=await writeChecked(writer,words,guidance,call,reviewDraft);
 return {...checked,corrections:[]};
}
