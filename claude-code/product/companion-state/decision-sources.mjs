// The caller supplies only turns the current speaker may read. The model picks
// references; every displayed quotation comes directly from the selected turn.
export async function decisionSources(dialogue,reply,read){
 const lines=dialogue.filter(line=>['user','assistant'].includes(line.role)&&typeof line.text==='string'&&line.text.trim()).slice(-16);
 if(!reply?.trim()||!lines.length)return [];
 const prompt='回读刚才的实际答复。哪些原话能具体说明答复里的判断或改变？只选与答复直接相关的发言，也可以包括被明确区分开来的对方偏好。泛泛的问题不选。每项只填发言编号及这段发言中的一段连续原文，禁止改字、拼接或编造。没有依据时返回空数组。只输出 JSON，例如 {"sources":[{"id":1,"quote":"原文"}]}。';
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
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
 const result=await read([msg('system',prompt),msg('user',JSON.stringify({发言:source,草稿:draft}))]);
 let decoded;
 try{decoded=JSON.parse(result.trim().replace(/^```(?:json)?\s*/iu,'').replace(/\s*```$/u,''));}catch{return null;}
 if(!Array.isArray(decoded?.conflicts))return null;
 const conflicts=[];
 for(const c of decoded.conflicts){
  const row=source.find(s=>String(s.id)===String(c?.id));
  if(!row||typeof c.claim!=='string'||!c.claim.trim()||!draft.includes(c.claim)||typeof c.quote!=='string'||!c.quote.trim()||!row.text.includes(c.quote))return null;
  conflicts.push({claim:c.claim,role:row.role,quote:c.quote});
 }
 return conflicts;
}

export async function checkedDecision(dialogue,answer,read,generate){
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 const review=await reviewDecision(dialogue,answer.text,read);
 if(!review)return {withheld:true,text:'',reason:'unverified_attribution'};
 if(!review.length)return answer;
 const corrected=await generate([msg('system','你是小鲸鱼。自然回答最后的问题。上一稿在喜好归属上出现歧义，用你自己的话说清楚自己的选择、对方的选择和此时的公开决定。保留有依据的改变。'),msg('user',JSON.stringify({本轮可见发言:dialogue.map(({role,text})=>({role,text})),待核草稿:answer.text,待核原句:review}))]);
 const second=await reviewDecision(dialogue,corrected.text,read);
 const edit={draft:answer.text,review};
 return second&&second.length===0?{...corrected,decisionEdit:edit}:{text:'',withheld:true,reason:'unverified_attribution',decisionEdit:edit};
}
