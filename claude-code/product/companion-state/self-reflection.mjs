import {checkSourcedDraft} from './relationship-reply.mjs';

export function asksAboutSelf(line){
 if(typeof line!=='string')return false;
 return /(?:你(?:自己)?|小鲸鱼)[^。！？\n]{0,20}(?:以前怎么想|以前.{0,8}(?:想|选)|原来.{0,8}(?:想|选)|为什么改|怎么改了主意|一开始怎么想|一直都喜欢)|(?:什么|哪句话)[^。！？\n]{0,8}(?:改变了你|让你改)/u.test(line);
}
export const reflectionGuide='回看自己时，把主人最初写给你的介绍、你后来亲口做过的选择、对方转达的发言和你现在的猜想分别说清。初始介绍来自主人填写的身份资料，不能把它说成某次聊天中你亲口讲过的一段话。猜想可能解释当时为什么留意某处，仍可拿不准。一次选择只证明那一次。没有新依据的地方就说拿不准。像跟主人聊照片一样，用一两小段讲清即可。资料里的栏目和内部代号留在核对页。';

// Only the caller's scoped, observed dialogue may supply a past decision.
// Recorder acknowledgements and imported lines have no model receipt.
export function visibleReflectionDialogue(messages){
 const result=[];
 for(const m of messages){
  const source=m.source;
  if(!m.id||!m.content?.every(b=>b.type==='text'))continue;
  const text=m.content.map(b=>b.text).join('\n');
  if(m.role==='user'&&source?.kind==='user')result.push({role:'user',sourceId:m.id,text});
  if(m.role==='assistant'&&source?.kind==='model'&&source.provider&&source.model&&source.provider!=='fish-rings-local-recorder'){
   result.push({role:'assistant',sourceId:m.id,provider:source.provider,model:source.model,text});
  }
 }
 return result.slice(-12);
}
export function reflectionBasis(frame,dialogue=[]){
 const basis=[];
 const origin=frame.reflection?.origin;
 if(origin?.text&&origin.sourceId){
  for(const m of origin.text.matchAll(/[^\r\n]+/gu)){
   const line=m[0];
   if(!line.startsWith('#')&&!line.trimEnd().endsWith('：'))basis.push({kind:'初始身份',sourceId:origin.sourceId,text:line,start:m.index});
  }
 }
 for(const m of frame.memories??[]){
  if(m.reading==='partner-guess'&&m.sourceIds?.length)basis.push({kind:'当时留下的猜测',sourceIds:m.sourceIds,...(m.path&&frame.snapshotId?{path:m.path,snapshotId:frame.snapshotId}:{}),text:m.text});
 }
 for(const m of dialogue.slice(-12)){
  if(m.role==='assistant'&&m.sourceId&&m.provider&&m.model&&m.text?.trim()){
   basis.push({kind:'小鲸鱼亲口说过的话',sourceId:m.sourceId,provider:m.provider,model:m.model,text:m.text});
  }else if(m.role==='user'&&m.text?.trim()&&m.sourceId){
   basis.push({kind:'对方当时的原话',sourceId:m.sourceId,text:m.text});
  }
 }
 return basis;
}
function visibleBasis(frame,messages){
 const visible=messages.flatMap(m=>m.content.filter(b=>b.type==='text').map(b=>b.text));
 const available=reflectionBasis(frame,frame.reflectionDialogue).filter(b=>visible.some(text=>text.includes(b.text)||text.includes(JSON.stringify(b.text).slice(1,-1))));
 return available.length>16?[available[0],...available.slice(-15)]:available;
}
export async function checkReflectionReply(frame,chat,answer,call){
 const basis=visibleBasis(frame,chat).map(b=>({来源:b.kind,原文:b.text}));
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 const guide='核对草稿中有无以下具体归属错误。初始资料是主人所写，只能说明身份，若说成当年自己亲口说过的事要指出。以这次实际选择为准，区分自己留哪张和公开选哪张；其他人转达的意愿不能写成本人亲自目睹。猜想不能说成定论或固定口味。允许自然转述、近义词、关于画面同一细节的理解和有保留的推断。指出错误时，claim 必须逐字复制草稿中的连续原文。内部字段代号若被念出来，或声称直接引用却拼了不同句子，也请指出。日常转述可以照常说。不确定有错就保留。只返回一行 JSON {"issues":[]} 或 {"issues":[{"claim":"原文","reason":"哪里归错"}]}。';
 const review=draft=>[msg('system',guide),msg('user',JSON.stringify({本轮可核材料:basis,草稿:draft}))];
 const correct=issues=>[...chat,msg('user','请用自己的话简短重答最后的问题，引用来源时分清是谁说的。\n'+JSON.stringify({要改的片段:issues,可核材料:basis}))];
 return checkSourcedDraft(chat,answer,call,review,correct);
}
export async function generateReflectionReply(frame,chat,call){
 const first=await call('low',chat);
 const answer=await checkReflectionReply(frame,chat,first,call);
 if(answer.withheld)return answer;
 const refs=await reflectionCitations(frame,answer.text,async wire=>(await call('dialogue',wire,{purpose:'citations'})).text,chat);
 return {...answer,reflectionSources:refs};
}
export async function reflectionCitations(frame,answer,read,messages){
 const basis=visibleBasis(frame,messages);
 const options=[];
 for(const b of basis){
  for(const m of b.text.matchAll(/[^。！？!?\n]+[。！？!?]?/gu)){
   const quote=m[0].trim();
   if(!quote||quote.length>500||options.length>=96)continue;
   options.push({...b,quote,offset:m.index+m[0].indexOf(quote)});
  }
 }
 if(!options.length)return [];
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 const menu=options.map((o,i)=>[i+1,o.kind,o.quote]);
 const raw=await read([msg('system','给这段回顾选出处。选能直接说明初始身份、亲自作过的决定、影响决定的发言、仍在猜测的理解的原句。仅填下表中确实支持回答的编号，最多八个，可为空。只返回 JSON 数字数组，例如 [2,4]，无需解释或抄写。'),msg('user',JSON.stringify({原句:menu,回答:answer}))]);
 let ids;
 try{ids=JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));}catch{return [];}
 if(!Array.isArray(ids)||ids.length>8||ids.some(i=>!Number.isInteger(i)||i<1||i>options.length))return [];
 return [...new Set(ids)].map(i=>options[i-1]);
}
