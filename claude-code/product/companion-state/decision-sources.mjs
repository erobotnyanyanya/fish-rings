const photoTopic=lines=>lines.some(l=>/照片|相片|合照|相册|公开|哪张|那张|这张/u.test(l.text));

function sentenceRefs(lines){
 return lines.flatMap(({role,text},i)=>[...text.matchAll(/[^。！？!?\n]+[。！？!?]*/gu)].map(m=>({id:i+1,role,original:text,quote:m[0],offset:m.index})));
}
const menu=refs=>refs.map((r,i)=>({编号:i+1,发言人:r.role==='user'?'主人':'小鲸鱼',原话:r.quote}));
function parse(raw){
 try{return JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu,''));}catch{return null;}
}

// The caller supplies only turns the current speaker may read. The model picks
// references; every displayed quotation comes directly from the selected turn.
export async function decisionSources(dialogue,reply,read){
 const lines=dialogue.filter(line=>['user','assistant'].includes(line.role)&&typeof line.text==='string'&&line.text.trim()).slice(-16);
 if(!reply?.trim()||!lines.length)return [];
 const prompt='回读刚才的实际答复。哪些原话能具体说明答复里的判断或改变？只选与答复直接相关的发言，也可以包括被明确区分开来的对方偏好。泛泛的问题不选。每项只填发言编号及这段发言中的一段连续原文，禁止改字、拼接或编造。没有依据时返回空数组。只输出 JSON，例如 {"sources":[{"id":1,"quote":"原文"}]}。';
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 if(!photoTopic(lines)){
  const candidates=sentenceRefs(lines).filter(ref=>!/[？?]$/u.test(ref.quote));
  if(!candidates.length)return [];
  const request=[msg('system','答复中提到了哪些具体理由？请从编号原句中挑选能直接解释它们的句子。把原先的个人理由、对方的偏好和这一次改变安排的新情况分别对上。特别看最近一次发言有没有带来答复用到的新消息。只给编号，不需要重新抄话。没有依据就留空。输出 {"sentences":[1,2]}。'),msg('user',JSON.stringify({原句:menu(candidates),答复:reply}))];
  const selected=parse(await read(request))?.sentences;
  return Array.isArray(selected)?[...new Set(selected)].filter(i=>Number.isSafeInteger(i)&&i>=1&&i<=candidates.length).map(i=>candidates[i-1]):[];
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
