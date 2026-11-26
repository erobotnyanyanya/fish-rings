import {checkedDecision,decisionSources} from '../../claude-code/product/companion-state/decision-sources.mjs';
import {factKey,readPublicFacts} from '../../claude-code/product/companion-state/journal-facts.mjs';
import {readJournalJson} from '../../claude-code/product/companion-state/journal-dialogue.mjs';
import {checkRelationshipReply} from '../../claude-code/product/companion-state/relationship-reply.mjs';
import {askAboutPhoto,generatePhotoReply} from '../../claude-code/product/companion-state/photo-reply.mjs';
import {checkReflectionReply,generateReflectionReply,reflectionCitations} from '../../claude-code/product/companion-state/self-reflection.mjs';

// Narrow this turn only for a direct, standalone request to drop a subject.
// A quotation, a conditional or a second request keeps the normal conversation.
function asksOnlyForSpace(line){
 if(typeof line!=='string'||/[?“”「」"<>？]|如果|假如|要是|才怪/u.test(line))return false;
 return /^(?:我们|咱们)?先(?:不聊|别聊|别提|不谈|别谈)[^，,。！!；;\n]{0,32}(?:[，,。 ]+等我(?:想聊|想说|愿意聊)(?:了)?再(?:说|聊|提))?[。！! ]*$/u.test(line.trim());
}

// Explicit model generation only. The local recorder neither calls this
// function nor publishes a draft. Check before a reply can enter the journal.
export async function generatePublicReply(frame,chat,call,pendingPhoto){
 const referred=frame.referredPhoto;
 if(referred&&frame.companionState?.relationsView?.imageReceipt===referred.receiptId&&
    frame.companionState.relationsView.evidence?.some(e=>e.kind==='photo-reference')){
  const scoped=chat.filter(m=>m.role==='system'||m.source?.kind==='fish-rings-memory').map(({role,content})=>({role,content:content.filter(b=>b.type==='text')}));
  const last={role:'user',content:[{type:'text',text:referred.question},{type:'image',attachment:referred.image.attachment}]};
  const answer=await generatePhotoReply([...scoped,last],call,frame.companionState.relationsView.evidence,{clarified:true,photoDay:new Date(referred.image.receivedAt).toISOString().slice(0,10)});
  return {...answer,corrections:[]};
 }
 const before=frame.previousPhotoQuestion;
 const photoSources=(frame.companionState?.relationsView?.evidence??[]).filter(e=>e.kind?.startsWith('photo-')).map(e=>e.sourceId);
 const followUp=frame.incomingPhoto?.imageOnly&&before?.receiptId&&pendingPhoto?.receiptId===before.receiptId&&
  pendingPhoto.sessionId===frame.sessionId&&pendingPhoto.user===frame.incomingPhoto.user&&pendingPhoto.question===before.question&&
  photoSources.length&&JSON.stringify(pendingPhoto.sourceIds)===JSON.stringify(photoSources)
  ?{question:before.question,reply:pendingPhoto.reply}:null;
 if(frame.incomingPhoto?.imageOnly&&frame.workspace?.startsWith('onebot:group:')&&!followUp&&
    (!pendingPhoto||!before&&pendingPhoto.sessionId===frame.sessionId)){
  const answer=await askAboutPhoto(chat,call,frame.incomingPhoto.attachment);
  return {...answer,corrections:[]};
 }
 if(pendingPhoto&&frame.incomingPhoto?.imageOnly&&!followUp)throw Error('photo_followup_mismatch');
 const imageQuestion=frame.incomingPhoto&&chat.at(-1)?.content.filter(b=>b.type==='text').map(b=>b.text).join('\n');
 if((followUp||imageQuestion&&/(?:公开|能.{0,5}发|可以.{0,5}发)/u.test(imageQuestion))&&frame.companionState?.relationsView?.evidence?.some(e=>e.kind==='photo-reference')){
  const current=chat.at(-1)?.content.find(b=>b.type==='image');
  if(current?.attachment?.attachmentId!==frame.incomingPhoto.attachment.attachmentId)throw Error('current_photo_required');
  const answer=await generatePhotoReply(chat,call,frame.companionState.relationsView.evidence,followUp);
  if(answer.photoRelation==='unsure'&&frame.id&&frame.photoQuestion&&answer.text?.trim()&&photoSources.every(id=>typeof id==='string'&&id.length)){
   answer.pendingPhoto={receiptId:frame.id,sessionId:frame.sessionId,user:frame.incomingPhoto.user,question:frame.photoQuestion,reply:answer.text,sourceIds:photoSources};
  }
  return {...answer,corrections:[]};
 }
 const read=async wire=>(await call('dialogue',wire)).text;
 const facts=frame.publicFacts??new Map();
 const previous=(frame.publicDialogue??[]).map(l=>({...l,when:'先前'}));
 const current=(frame.currentDialogue??[]).map(l=>({...l,when:'随后'}));
 const source=[...previous,...current].slice(-8).map(l=>({时点:l.when,谁说的:l.role==='user'?'主人':'小鲸鱼',原话:l.text.slice(0,900)}));
 const corrections=[];
 const isChoice=/(?:喜欢|偏爱|中意|会选|会公开|想公开|会留)哪|为什么(?:改|选)|怎么选/u.test(current.at(-1)?.text??'');
 const relational=frame.companionState?.relationsView?.evidence?.length||frame.journalExpression?.pageBoundary;
 if(frame.reflection&&!relational&&!isChoice&&!frame.journalExpression&&!facts.size)return {...await generateReflectionReply(frame,chat,call),corrections};
 let messages=chat;
 if(frame.workspace==='own'&&asksOnlyForSpace(current.at(-1)?.text)){
  const identity=chat.filter(m=>m.role==='system').flatMap(m=>m.content.map(b=>b.text)).join('\n\n');
  messages=[{role:'system',content:[{type:'text',text:identity+'\n主人想让刚才的话题停在这里。用自己的口吻简短应一声，把重新开口的时机留给对方。'}]},
   {role:'user',content:[{type:'text',text:current.at(-1).text}]}];
 }

 for(let attempt=0;attempt<2;attempt++){
  let answer=await call('low',messages);
  if(frame.reflection){
   answer=await checkReflectionReply(frame,chat,answer,call);
   if(answer.withheld)return {...answer,corrections};
  }
  if(relational){
   const photos=frame.companionState?.relationsView?.evidence?.some(e=>e.kind?.startsWith('photo-'));
   answer=await checkRelationshipReply(chat,answer,call,photos);
   if(answer.withheld)return {...answer,corrections};
  }
  if(isChoice){
   answer=await checkedDecision([...previous,...current],answer,read,wire=>call('low',wire));
   if(answer.withheld)return {...answer,corrections};
  }
  const claims=await readPublicFacts([{role:'assistant',text:answer.text,when:'草稿'}],read,true);
  const conflicts=[];
  for(const [key,proposed] of claims){
   const observed=facts.get(factKey(facts,key));
   if(observed?.结论&&proposed.结论&&observed.结论!==proposed.结论)conflicts.push({草稿所述:proposed.原话,核实项:key,依据:observed});
  }
  const recent=[...facts].filter(([key,item])=>key.includes('本人是否问过')&&item.时点==='随后'&&item.结论==='已询问');
  for(const [key,item] of recent){
   if(claims.get(factKey(claims,key))?.结论==='已询问')continue;
   const coverage=await readJournalJson(read,[
    {role:'system',content:[{type:'text',text:'对方在本轮讲了一项新进展，又说了自己关心什么。只判断这项进展与问题的关系。若对方问的包括此事或总体进展，而且草稿遗漏了已经做过的事，选 1。若已交代（哪怕没有结果），或对方另问了无关的事，选 0。表示还在犹豫去不去，不能交代已经做过。返回 JSON {"choice":数字}。'}]},
    {role:'user',content:[{type:'text',text:JSON.stringify({新进展:key,进展依据:item,本轮发言:current,回答草稿:answer.text})}]}]);
   if(coverage?.choice===1)conflicts.push({遗漏事项:key,依据:item});
  }
  const review=await readJournalJson(read,[
   {role:'system',content:[{type:'text',text:'逐项当前状态已经过核对。你只检查草稿是否又添加了这些情况以外的一件具体往事或物品，或明确声称先前说错了。早些时候没做、后来目击者亲眼见到做过，前后两句都是真的，重新讲出现在的进展没有错。心情、提问、打算和不知道的事可以照常说。输出 JSON {"problems":[]}。确实另添细节时列 {issue,draft,source}。issue 限“另添既成事实”或“声称先前说错”。draft 只摘新增的那部分或声称先前错误的措辞，source 摘有关公开原话。已有当前状态的复述不能单独列为新增事实。'}]},
   {role:'user',content:[{type:'text',text:JSON.stringify({已核过的当前状态:Object.fromEntries(facts),按时间排列的公开发言:source,待审回答:answer.text})}]}]);
  if(Array.isArray(review?.problems)){
   for(const p of review.problems){
    if(!['另添既成事实','声称先前说错'].includes(p?.issue)||typeof p.draft!=='string'||!p.draft.trim()||!answer.text.includes(p.draft)||typeof p.source!=='string'||!p.source.trim())continue;
    const cited=source.find(s=>s.原话.includes(p.source));
    if(cited)conflicts.push({草稿所述:p.draft,依据:cited});
   }
  }else conflicts.push({复核:'本次读数不完整'});
  if(!conflicts.length){
   if(isChoice){
    const sources=await decisionSources([...previous,...current],answer.text,read);
    answer={...answer,decisionSources:sources};
   }
   if(frame.reflection)return {...answer,corrections,reflectionSources:await reflectionCitations(frame,answer.text,read,chat)};
   return {...answer,corrections};
  }
  corrections.push({draft:answer.text,conflicts});
  messages=[chat.find(m=>m.role==='system')??{role:'system',content:[{type:'text',text:'你是小鲸鱼。'}]},
   {role:'user',content:[{type:'text',text:'根据公开发言与按时点核实的结果，直接用小鲸鱼的第一人称简短回应主人刚说的话。只说当下能答的部分。\n'+JSON.stringify({原话:source,各项已有依据:Object.fromEntries(facts)})}]}];
 }
 return {text:'',withheld:true,corrections};
}
