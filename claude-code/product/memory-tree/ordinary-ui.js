'use strict';
const $=id=>document.getElementById(id);
const words={shared_budget_full:'今天的共享执行名额已用完，可在整理与备份里调整。',ordinary_change_stale:'原话、记忆版本或会话设置已经变化。请重新核对当前计划。',ordinary_change_pending:'这轮原话正在保存，请稍后再打开。',ordinary_stopped_history:'这段聊天曾用过已停用的原话，请新开聊天继续。',ordinary_recorder_only:'这个测试会话只允许本地记录器。请将模型切回“鱼的年轮 · 本地记录器”，再发送。',ordinary_input_conflict:'本轮发现重复或冲突，已停止。请核对下方记录。',request_stale:'准备输入时记忆或来源已变化。本轮未继续，请重新发送。',source_unavailable:'来源暂时无法使用。本轮未继续；原话和旧记录仍保留。',ordinary_busy:'这个会话还在处理，请等它结束后再改变设置。',ordinary_session_required:'请从本页新建测试会话后，在 DSH 聊天框里发送。',ordinary_text_only:'这轮先支持文字。请移除附件后再试。'};
function showReceiptWork(container,groups){
 const labels={chat:'聊天',evaluation:'轮后评估',learning:'由本轮资料触发的整理'};
 const counts=new Map();
 for(const g of groups)counts.set(g.kind,(counts.get(g.kind)??0)+g.count);
 container.textContent=counts.size?[...counts].map(([key,n])=>(labels[key]??'其他操作')+' '+n+' 次').join('，'):'这次聊天还没有用量记录。';
}
const node=(tag,value,cls)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=value;if(cls)e.className=cls;return e;};
async function api(method,body={}){const r=await fetch(method==='library/recorder-film'?'/api/library/recorder-film':'/api/ordinary/'+method,{method:'POST',headers:{'Content-Type':'application/json','x-memfs-token':token},body:JSON.stringify(body)}),v=await r.json();if(!r.ok)throw Error(v.error||'连接中断，请刷新后重试。');return v;}
function status(s){$('status').textContent=s;}
async function action(button,fn){button.disabled=true;status('正在处理…');try{await fn();}catch(e){status(words[e.message]??window.FishWorkspace.errorMessage(e.message));}finally{button.disabled=false;}}
function openSession(id){if(window.fishOpenSession){window.fishOpenSession(id);status('正在打开 DSH 普通聊天。');}else status('请在 DSH 左侧会话列表打开：'+id+'。这个网页预览没有 DSH 聊天外壳。');}
let planView=0;
function closePlan(){planView++;$('planReview').replaceChildren();$('planReview').hidden=true;}
function originLabel(q,fallback){
 const at=q.observedAt&&new Date(q.observedAt);
 return [fallback,q.otherChat?'另一段自己的普通聊天':null,at&&!Number.isNaN(at.getTime())?at.toLocaleString('zh-CN',{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit'}):null].filter(Boolean).join(' · ');
}
async function openPlan(id){
 closePlan();const seq=planView,box=$('planReview');
 const details=await api('plan-change',{id});if(planView!==seq)return;
 box.hidden=false;
 if(details.published){box.append(node('p','这次计划变化已经保存。可以在经历沿革里核对原话。'));return;}
 if(details.kind==='recall'&&details.before){box.append(node('h2','选中的原计划'),node('blockquote',details.before.quote,'source'),node('p',originLabel(details.before,'当时的原话')));return;}
 if(details.candidateId){box.append(node('h2','核对你在聊天中选的计划'));showDraft(details,box);box.scrollIntoView({block:'nearest'});return;}
 box.append(node('h2',details.kind==='recall'?'核对当时的约定':details.kind==='correct'?'核对计划纠正':'核对计划改期'),node('h3',originLabel(details.now,'这次说的原话')),node('blockquote',details.now.quote,'source'));
 const options=node('div'),preview=node('div');box.append(options,preview);
 options.append(node('h3',details.options.length?'你指的是哪个计划？':'还缺原来的安排'));
 if(details.overflow)options.append(node('p','还有其他可能的安排。没有你指的那项，可以先留着。'));
 if(!details.options.length)options.append(node('p',(details.gapText?details.gapText:'没有找到能追到你原话的计划。')+'可以补充地点、当时遇到的事，或换个线索再找。'));
 if(details.options.length>1)options.append(node('p','这些话可能指不同安排，请先核对。选择一条后仍可返回。'));
 let choiceEpoch=0;
 for(const item of details.options){
  const row=node('details',undefined,'input-part'),pick=node('button',details.kind==='recall'?'就是这条':'用这条原话预览变化');
  row.append(node('summary',item.title),node('small',originLabel(item.quote,'原来的话')),node('blockquote',item.quote.quote,'source'));
  if(item.reason)row.append(node('small',item.reason));
  for(const step of item.trail??[])row.append(node('small','这两句话之间，你说过'),node('blockquote',step.quote,'source'));
  if(item.context)row.append(node('small',item.trail?.length?'同一段聊天里，后来补充的线索':'同一段聊天里，你紧接着说'),node('blockquote',item.context.quote,'source'));
  row.append(pick);options.append(row);
  pick.onclick=()=>action(pick,async()=>{
   const epoch=++choiceEpoch;preview.replaceChildren();
   const draft=await api('plan-change',{id,choice:item.choice});if(seq!==planView||epoch!==choiceEpoch)return;
   if(draft.kind==='recall')preview.append(node('h3','选中的原计划'),node('blockquote',draft.before.quote,'source'));
   else showDraft(draft,preview);
  });
 }
 function showDraft(draft,preview){
   const save=node('button','确认并保存这次变化');
   preview.append(node('h3','保存前核对'),node('small',originLabel(draft.before,'原来的话')),node('blockquote',draft.before.quote,'source'),node('small',originLabel(draft.after,'这次的话')),node('blockquote',draft.after.quote,'source'),save);
   save.onclick=()=>action(save,async()=>{await api('plan-change',{id,candidateId:draft.candidateId,confirm:true});if(seq===planView){closePlan();status('已保存这次变化。两段原话都留在经历沿革里。');}});
 }
 const later=node('button','先留着');later.onclick=()=>{closePlan();status('已收起。可以从这轮记录再打开。');};box.append(later);
 box.scrollIntoView({block:'nearest'});
}
async function showShareSource(id,where){
 const evidence=await api('share-source',{id});
 where.replaceChildren();
 if(evidence.video)where.append(renderVideoEvidence(evidence.video));
 if(evidence.web){const w=evidence.web;where.append(node('h3',w.title),node('small','读取于 '+w.retrievedAt),node('p',w.url),node('blockquote',w.text,'source'));if(w.truncated)where.append(node('p','这里保存了当时读取的部分。'));}
}
function showPlanReceipt(receipt) {
 const group = node('section', undefined, 'plan-receipt');
 const {planCheck, partial} = receipt.retrieval;
 const changed = receipt.memories.length === 1 && receipt.memories[0].planQuotes?.length === 2;
 const heading = planCheck === 'missing' ? '没找到能核对的约定'
  : planCheck === 'clarify' ? '你指的是哪一个约定？'
  : changed ? '这项约定后来有变化' : '找到当时的约定';
 group.append(node('h3', heading));
 if (partial) group.append(node('p', '这里只列出了本轮能核对的部分。可以再说一个地点或活动。', 'muted'));
 else if (planCheck === 'missing') group.append(node('p', '再说一点线索，比如去哪儿、打算做什么。', 'muted'));
 return group;
}
function momentsPanel(receipt){
 const panel=node('details'), list=node('div'), title=node('input'), quote=node('textarea');
 panel.append(node('summary','这一刻，我们各记一句'));
 const original=receipt.wire?.messages?.findLast(m=>m.id===receipt.userIds?.at(-1)&&m.source?.kind==='user');
 const full=original?.content.filter(block=>block.type==='text').map(block=>block.text).join('\n')??'';
 if(full){
  title.maxLength=80;quote.maxLength=500;quote.value=full.length<=500?full:'';
  const titleLabel=node('label','给这一刻取个名字（可留空）'),quoteLabel=node('label','选一句自己的原话');
  titleLabel.append(title);quoteLabel.append(quote);
  const save=node('button','保存我选的这一句');
  const saveQuote=()=>api('moment-save',{id:receipt.id,title:title.value,quote:quote.value});
  save.onclick=()=>action(save,async()=>{await saveQuote();await refreshMoments();});
  const both=node('button','保存并邀请小鲸鱼留一句');
  both.onclick=()=>action(both,async()=>{
   const moment=await saveQuote();
   try{await api('moment-invite',{sessionId:receipt.sessionId,id:moment.id});}
   finally{await refreshMoments();}
  });
  panel.append(titleLabel,quoteLabel,save,both);
 }
 panel.append(list);
 function momentSource(id,speaker,label){
  const box=node('div'),button=node('button',label),body=node('div');
  box.append(button,body);
  button.onclick=()=>action(button,async()=>{
   body.replaceChildren();
   let source;
   try{source=await api('moment-source',{id,sessionId:receipt.sessionId,speaker});}
   catch(e){list.replaceChildren();throw e;}
   if(speaker==='owner'){
    body.append(node('small','主人 · '+new Date(source.observedAt).toLocaleDateString()),node('blockquote',source.quote,'source'));
    const chat=node('button','回到主人的原聊天');chat.onclick=()=>openSession(source.channel);
    body.append(chat);
   }else{
    body.append(node('small','小鲸鱼 · 邀请时的留言'),node('blockquote',source.quote,'source'),
     node('small',new Date(source.at).toLocaleString()+' · '+source.model+' · 回执 '+source.attempt));
   }
  });
  return box;
 }
 function answerSource(id,which,label){
  const box=node('div'),button=node('button',label),body=node('div');
  box.append(button,body);
  button.onclick=()=>action(button,async()=>{
   body.replaceChildren();
   let checked;
   try{checked=await api('moment-question',{id,sessionId:receipt.sessionId,action:'read-'+which});}
   catch(e){list.replaceChildren();throw e;}
   const {owner,answer}=checked;
   body.append(node('small','主人选中的原话 · '+new Date(owner.observedAt).toLocaleDateString()),node('blockquote',owner.quote,'source'));
   const chat=node('button','回到这句话的原聊天');chat.onclick=()=>openSession(owner.channel);
   body.append(chat,node('small','小鲸鱼 · '+new Date(answer.at).toLocaleString()+' · '+answer.model+' · 回执 '+answer.attempt));
  });
  return box;
 }
 async function refreshMoments(focusedQuestion,focusedTradition){
  if(!panel.open)return;
  const {items}=await api('moment-list',{sessionId:receipt.sessionId});
  list.replaceChildren();
  for(const item of items){
   const entry=node('details');entry.append(node('summary',item.title),node('small','主人'),node('blockquote',item.owner.quote,'source'));
   entry.append(momentSource(item.id,'owner','核对主人选的原话'));
   if(item.partner){
    const reply=node('details');reply.append(node('summary','小鲸鱼 · 查看她留下的原话'),node('blockquote',item.partner.quote,'source'),node('small',new Date(item.partner.at).toLocaleString()),momentSource(item.id,'partner','核对留言的出处'));entry.append(reply);
   }else if(item.invited){entry.append(node('small','小鲸鱼选择留空'));}
   else{
    const invite=node('button','邀请小鲸鱼留一句（使用已选模型）');
    invite.onclick=()=>action(invite,async()=>{await api('moment-invite',{sessionId:receipt.sessionId,id:item.id});await refreshMoments();});
    entry.append(invite);
   }
   const future=node('details');future.append(node('summary','给未来留个问题'));
   if(item.id===focusedQuestion){entry.open=true;future.open=true;}
   if(!item.future){
    const question=node('input');question.maxLength=200;
    if(full.trim().length<=200&&/[？?]$/u.test(full.trim()))question.value=full.trim();
    const label=node('label','以后想再答什么？');label.append(question);
    const save=node('button','留下问题和她现在的回答（使用已选模型）');
    save.onclick=()=>action(save,async()=>{await api('moment-question',{id:item.id,sessionId:receipt.sessionId,action:'leave',prompt:question.value});await refreshMoments(item.id);});
    future.append(label,save);
   }else{
    future.append(node('p',item.future.prompt));
    if(item.future.current){
     future.append(node('small','现在的回答 · '+new Date(item.future.current.at).toLocaleString()),node('blockquote',item.future.current.quote,'source'),answerSource(item.id,'current','核对这次回答的依据'));
     const earlier=node('details'),body=node('div');
     earlier.append(node('summary','揭开旧回答 · '+new Date(item.future.askedAt).toLocaleString()),body);
     let request=0;
     earlier.ontoggle=async()=>{
      const current=++request;body.replaceChildren();
      if(!earlier.open)return;
      try{
       const {answer}=await api('moment-question',{id:item.id,sessionId:receipt.sessionId,action:'read-earlier'});
       if(current===request&&earlier.open&&earlier.isConnected)body.append(node('blockquote',answer.quote,'source'),answerSource(item.id,'earlier','核对旧回答的依据'));
      }catch{if(current===request&&earlier.open)body.textContent='这条回答暂时无法核对。';}
     };
     future.append(earlier);
    }else if(item.future.ready){
     const returnTo=node('button','先记下今天的回答（使用已选模型）');
     returnTo.onclick=()=>action(returnTo,async()=>{await api('moment-question',{id:item.id,sessionId:receipt.sessionId,action:'revisit'});await refreshMoments(item.id);});
     future.append(returnTo);
    }else future.append(node('small','改天再打开，先留当下的回答。'));
   }
   entry.append(future);
   const tradition=node('details');tradition.append(node('summary','你们的小传统'));
   if(item.id===focusedTradition){entry.open=true;tradition.open=true;}
   const change=async (step,activity,note,operationId)=>{await api('tradition-action',{id:item.id,sessionId:receipt.sessionId,action:step,activity,note,operationId});await refreshMoments(undefined,item.id);};
   if(!item.tradition){
    const activity=node('input');activity.maxLength=80;
    const label=node('label','想偶尔一起做什么？');label.append(activity);
    const ask=node('button','一起商量要不要延续（使用已选模型）');
    ask.onclick=()=>action(ask,()=>change('start',activity.value));
    tradition.append(label,ask);
   }else{
    tradition.append(node('p',item.tradition.activity));
    if(item.tradition.choice.quote)tradition.append(node('small','小鲸鱼当时说'),node('blockquote',item.tradition.choice.quote,'source'));
    if(item.tradition.state==='declined')tradition.append(node('small','她选择先不约。'));
    else{
     tradition.append(node('small',item.tradition.state==='paused'?'暂停中':'有兴致时再做'));
     const note=node('input');note.maxLength=250;
     const label=node('label','这一次想留什么说明？（可留空）');label.append(note);tradition.append(label);
     const choices=item.tradition.state==='paused'?[['resume','继续']]:[['join','记下这次参与'],['skip','这次跳过'],['pause','暂停']];
     for(const [step,caption] of choices){
      const button=node('button',caption);
      let operationId;
      button.onclick=()=>action(button,()=>change(step,undefined,note.value,operationId??=crypto.randomUUID()));
      tradition.append(button);
     }
     const labels={join:'参与了这一次',skip:'跳过这一次',pause:'暂停',resume:'继续'};
     for(const event of item.tradition.events)tradition.append(node('p',new Date(event.at).toLocaleString()+' · '+labels[event.action]+(event.note?' · '+event.note:'')));
    }
   }
   entry.append(tradition);
   list.append(entry);
  }
 }
 panel.ontoggle=()=>{if(panel.open)refreshMoments().catch(error=>list.replaceChildren(node('p',window.FishWorkspace.errorMessage(error.message),'notice')));};
 return panel;
}
async function inspect(id,openSource=false){closePlan();const r=await api('inspect',{id});$('receiptTitle').textContent='这一轮实际收到的内容';$('badge').textContent=({recorded:'已记录',blocked:'已停止',prepared:'等待记录',interrupted:'上次已中断','tool-started':'正在读取原话','tool-loaded':'原话已备好'})[r.status]??'进度待核对';$('note').textContent=r.status==='recorded'?'没有调用真实模型。人设沿用 DSH；本轮相关记忆 '+r.memories.length+' 条。':words[r.error]??'本轮没有完成。原始记录保留；检查原因后，在 DSH 发送新的一轮。';$('diagnostics').replaceChildren(...(r.diagnostics??[]).map(d=>node('p',d.message,'notice')));$('parts').replaceChildren();
 $('recall').replaceChildren();
 if(r.contentUnavailable)$('note').textContent=r.note;
 if(r.generated&&r.modelReply){$('note').textContent='本轮由 '+r.wire.model+' 在普通聊天中作答。';$('recall').append(node('h3','小鲸鱼当时的回答'),node('blockquote',r.modelReply,'source'));}
 if(r.traditionCue?.kind==='recollection'){
  const box=node('section'),open=node('button','核对这次回答的两边原话'),body=node('div');
  open.onclick=()=>action(open,async()=>{
   body.replaceChildren();
   const {owner,choice}=await api('tradition-source',{id:r.id});
   const chat=node('button','回到主人的原聊天');chat.onclick=()=>openSession(owner.channel);
   body.append(node('small','主人 · '+new Date(owner.observedAt).toLocaleString()),node('blockquote',owner.quote,'source'),chat,
    node('small','小鲸鱼 · '+new Date(choice.at).toLocaleString()+' · '+choice.model),
    choice.quote?node('blockquote',choice.quote,'source'):node('p','她当时选择留空。'),node('small','回执 '+choice.attempt));
  });
  box.append(open,body);$('recall').append(box);
 }
 if(r.workspace==='own'&&r.status==='recorded'&&r.rehearsal==='none'&&r.enabled&&!r.contentUnavailable)$('recall').append(momentsPanel(r));
 const planGroup=!r.contentUnavailable && r.retrieval?.method==='confirmed-plan-weekday' ? showPlanReceipt(r) : null;
 if(planGroup)$('recall').append(planGroup);
 if(r.workUsage?.length){const usage=node('details'),totals=node('p');usage.append(node('summary','这次回执用到的执行名额'),totals);showReceiptWork(totals,r.workUsage);$('recall').append(usage);}
 if(r.ownerTimeline){
  const detail=node('details');detail.append(node('summary','按时间核对本人原话（'+r.ownerTimeline.items.length+' 段）'));
  for(const date of r.ownerTimeline.unavailableDates??[])detail.append(node('p',date+' · 这条原话暂时无法核对。'));
  for(const item of r.ownerTimeline.items){
   if(r.ownerTimeline.dated){
    const original=node('details');
    original.append(node('summary',item.date?item.date+' · 当时的原话':'主人的纠正原话'));
    const body=node('div');
    let request=0;
    original.ontoggle=async()=>{
     const current=++request;
     body.replaceChildren();
     if(!original.open)return;
     try{
      const checked=await api('dated-source',{id:r.id,sourceId:item.sourceId});
      if(request!==current||!original.open||!original.isConnected)return;
      const open=node('button','打开原聊天');open.onclick=()=>openSession(checked.channel);
      body.append(node('blockquote',checked.quote,'source'),open);
     }catch{if(request===current&&original.open)body.textContent='这条原话暂时无法核对。';}
    };
    original.append(body);detail.append(original);
   }else{
    detail.append(node('small','记录于 '+new Date(item.observedAt).toLocaleString()+(item.otherChat?' · 另一段本人私聊':'')+(item.nearby?' · 随后一句，可能已换话题':'')),node('blockquote',item.quote,'source'));
   }
  }
  if(r.ownerTimeline.more)detail.append(node('p','这里只显示部分原话，可在本人旧话中继续翻阅。'));
  $('recall').append(detail);
 }
 if(r.timing){const detail=node('details');detail.append(node('summary','她这轮为什么开口或先听'),node('p',r.timing.reason));if(r.timing.choiceReason)detail.append(node('p',r.timing.choiceReason));if(r.timing.offer)detail.append(node('p','选中的事：'+r.timing.offer.title));if(r.timing.withheld)detail.append(node('p','这轮没有说出来。'+r.timing.withheld));$('recall').append(detail);}
 if(r.status==='recorded'&&r.timing?.offer?.story&&!r.timing.withheld){
  const s=r.timing.offer.story,section=node('section'),button=node('button','核对分享出处'),where=node('div');
  section.append(node('h3',s.title),node('p',s.sourceLabel+(s.kind==='video'?' · '+s.time+' 秒':'')+'：'+s.observation));
  if(s.caption)section.append(node('blockquote','字幕：'+s.caption.text));
  section.append(node('p','她的想法：'+s.thought),button,where);$('recall').append(section);
  button.onclick=()=>action(button,()=>showShareSource(id,where));if(openSource)await showShareSource(id,where);
 }
 if(r.readingRequestedBy)$('recall').append(node('p',r.readingRequestedBy==='user'?'你在这轮要求查看原话。':'本轮通过记忆工具选读了原话（本地记录器演练）。','muted'));
 const lookupDetails=node('details');lookupDetails.append(node('summary','查看本轮查找范围和输入用量'));
 if(r.retrieval||r.contextBudget)$('recall').append(lookupDetails);
 if(r.retrieval)lookupDetails.append(node('p','查找了 '+r.retrieval.candidatesChecked+' 条候选（上限 '+r.retrieval.candidateLimit+'），匹配 '+r.retrieval.matched+' 条。带入的摘录共 '+r.retrieval.injectedCharacters+' 个字符单位。','muted'));
 if(r.contextBudget)lookupDetails.append(node('p','这轮记忆区使用 '+r.contextBudget.characters+' 字符；先给短摘录，展开原话后才增加正文。这个数字不包含 DSH 人设与对话历史。','muted'));
 for(const [i,m]of (r.memories??[]).entries()){
  const ref=m.ref??'M'+(i+1);
  const planned=planGroup && m.planQuotes?.length===m.sourceIds.length && m.sourceIds.length>0;
  const section=node('section',undefined,planned?'plan-entry':'input-part');
  section.append(node(planned?'h4':'h3',m.title));
  if(!planned){
   section.append(node('p',m.text,'prose'),node('small',({'partner-guess':'伙伴后来形成的猜测，可展开当时的原文核对。','owner-quote':'这段话来自你当时的普通聊天。','document-quote':'这是资料中的原文，说话人需另行核实。'})[m.reading]??(m.truncated?'只展示相关片段，完整原话仍保留。':'本轮选中的记忆摘录。')));
  }
  for(const [source] of m.sourceIds.entries()){
   const excerpt=planned?m.planQuotes[source]:null;
   const row=node('div',undefined,planned?'plan-quote':undefined);
   const label=excerpt?.label??m.planQuotes?.[source]?.label;
   const read=node('button',label?'核对'+label:'核对原话 '+(source+1));
   const quote=node(planned?'blockquote':'p',excerpt?.quote,planned?'plan-text':'source');
   let offset=0;
   if(planned)row.append(node('span',label,'plan-label'),quote,read);
   else row.append(read,quote);
   read.onclick=()=>action(read,async()=>{
    const page=await api('source',{id:r.id,ref,source,offset});
    quote.textContent=offset?quote.textContent+'\n'+page.text:page.text;
    offset=page.nextOffset;
    if(planned&&offset===null){
     const done=node('small','已打开完整原话','plan-read');
     done.tabIndex=-1;read.replaceWith(done);done.focus({preventScroll:true});
    }else{
     read.textContent=offset===null?'原话已读完':'继续读原话';read.hidden=offset===null;
    }
    status('已打开本轮引用的原话。');
   });
   section.append(row);
  }
  (planGroup??$('recall')).append(section);
 }
 for(const hop of r.trail??[]){
  const section=node('details',undefined,'input-part');
  const step=hop.visited.length-1;
  section.append(node('summary','第 '+step+' 步 · '+(hop.kind==='shared_source'?'共用一份原件':'已核对的关联')+'（'+hop.from+' → '+hop.ref+'）'));
  hop.sides.forEach((s,i)=>section.append(node('small',(i?'找到的记忆':'出发的记忆')+' · '+(s.speaker==='owner'?'你当时说过':'资料里写着')),node('blockquote',s.text,'source')));
  $('recall').append(section);
 }
 for(const p of r.parts??[]){const section=node('details',undefined,'input-part');section.append(node('summary',({'identity':'DSH 人设与系统指令',memory:'鱼的年轮 · 实际记忆区','other-context':'DSH 或其他插件的上下文',conversation:p.role==='assistant'?'之前的助手回应或记录器回执':'当前对话与历史'})[p.category]??p.category),node('pre',p.text||'（空）'));$('parts').append(section);}
 $('rawBox').classList.toggle('hidden',!!r.contentUnavailable);$('raw').textContent=r.contentUnavailable?'':JSON.stringify(r,null,2);if(r.contentUnavailable)$('note').textContent=r.note;
}
let wordCursor=null,wordEpoch=0;
function resetWords(){wordEpoch++;wordCursor=null;$('foundWords').replaceChildren();$('earlierWords').hidden=true;}
for(const id of ['wordChat','wordPhrase'])$(id).addEventListener('input',resetWords);
async function findWords(more){
 if(!more)resetWords();
 const epoch=wordEpoch,sessionId=$('wordChat').value,query=$('wordPhrase').value.trim();
 if(!sessionId||!query)throw Error('请先选一段已启用的自己的聊天，填入记得的字句。');
 const result=await api('owner-words',{sessionId,query,...(more?{before:wordCursor}:{})});
 if(epoch!==wordEpoch)return;
 for(const hit of result.items){
  const part=node('details');part.append(node('summary',originLabel(hit,'我当时说的话')),node('blockquote',hit.quote,'source'));$('foundWords').append(part);
 }
 wordCursor=result.next;$('earlierWords').hidden=wordCursor===null;
 status(result.items.length?'本批找到 '+result.items.length+' 段，点开看当时的原话。':wordCursor?'这批没有找到，可以继续翻更早的聊天。':'这一批没有找到，已查到最早的可用记录。');
}
$('findMyWords').onclick=()=>action($('findMyWords'),()=>findWords(false));
$('earlierWords').onclick=()=>action($('earlierWords'),()=>findWords(true));
async function refresh(){resetWords();const s=await api('state');
 const diary=$('productionDiary');
 $('productionStatus').textContent=s.qqOwnerSession&&s.publishedGeneration?'主人私聊已连接 · 已发布记忆第 '+s.publishedGeneration+' 版':s.publishedGeneration?'已发布记忆第 '+s.publishedGeneration+' 版 · 等待主人私聊连接':'还没有已发布的记忆。';
 diary.hidden=!s.qqOwnerSession;
 if(s.qqOwnerSession)diary.href='/agency#'+new URLSearchParams({workspace:'own',channel:s.qqOwnerSession,panel:'diary'});$('start').disabled=!s.available;$('availability').textContent=s.available?'可以试用了。这次只记录聊天用到的内容，不会调用模型。':'请在 DSH 中安装并打开鱼的年轮插件。独立网页预览不具备聊天里的记忆。';$('sessions').replaceChildren();
 const old=$('wordChat').value;
 $('wordChat').replaceChildren(...s.sessions.filter(b=>b.workspace==='own'&&b.enabled).map(b=>new Option(b.id,b.id)));
 if([...$('wordChat').options].some(o=>o.value===old))$('wordChat').value=old;
 if(!s.sessions.length)$('sessions').append(node('p','还没有试用聊天。可以先用示例记忆试一次。','muted'));
 for(const [i,b]of s.sessions.entries()){const row=node('div',undefined,'input-part');row.append(node('h3',(b.workspace==='example'?'示例记忆':'我的记忆')+' · 会话 '+(s.sessions.length-i)),node('small',b.id));const actions=node('div',undefined,'inline-actions'),open=node('button','去 DSH 聊天'),toggle=node('button',b.enabled?'暂停记忆与评估':'恢复记忆与评估');open.onclick=()=>openSession(b.id);toggle.onclick=()=>action(toggle,async()=>{await api('enable',{sessionId:b.id,enabled:!b.enabled});await refresh();status(b.enabled?'已暂停。旧证据保留，后续输入不加记忆，也不新建评估。':'已恢复，下次发送时读取当前可用记忆。');});const companion=node('a','心情与主动安排');companion.href='/agency#workspace='+b.workspace+'&channel='+encodeURIComponent(b.id);const probe=node('button',b.memoryProbe?'关闭原话展开演练':'演练按需读取原话');probe.onclick=()=>action(probe,async()=>{await api('memory-probe',{sessionId:b.id,enabled:!b.memoryProbe});await refresh();status('已设置。下一轮相关话题会由记录器演练一次真实工具读取，仍不调用模型。');});actions.append(open,toggle,companion,probe);row.append(actions);const label=node('label','下一轮怎样演练评估'),select=node('select');select.id='rehearsal-'+i;label.htmlFor=select.id;for(const [value,title]of Object.entries({none:'普通记录器 · 评估后不改变状态',spark:'合成演练 · 兴趣萌芽',support:'合成演练 · 倾听或给建议',repair:'合成演练 · 误会、暂缓与重谈',birdsong:'合成演练 · 新兴趣辨认鸟鸣',diary_plan:'合成演练 · 从日记选下次活动',progress:'合成演练 · 继续探索',cooling:'合成演练 · 暂时放一放',uncertain:'合成演练 · 感受不确定',topic_later:'合成演练 · 松塔试拍晚两小时聊'})){const opt=node('option',title);opt.value=value;select.append(opt);}select.value=b.rehearsal??'none';const choose=node('button','应用到后续轮次');choose.onclick=()=>action(choose,async()=>{await api('rehearsal',{sessionId:b.id,rehearsal:select.value});await refresh();status('演练方式已保存。请回到同一段 DSH 聊天发一句话，再查看心情页的评估记录。');});row.append(label,select,choose,node('p','演练回应与评估结论均为预先写好的合成内容；不会根据你输入的关键词偷偷判断心情。','muted'));const capture=(s.captures??[]).find(t=>t.sessionId===b.id);if(capture?.error)row.append(node('p',capture.status==='skipped'?'本轮评估已跳过：记忆与评估处于暂停状态。':'最近一轮尚未登记为评估。原对话已保存；内容过长时请缩短下一轮输入，其他情况可重新打开插件后刷新。','notice'));if(!b.live)row.append(node('p','会话当前未打开；在 DSH 打开后继续。','muted'));$('sessions').append(row);}
 $('history').replaceChildren();if(!s.recent.length)$('history').append(node('p','发出第一句话后，回来点“刷新记录”。','muted'));
 for(const r of s.recent){const btn=node('button',new Date(r.time).toLocaleTimeString()+' · '+({recorded:'查看输入',blocked:'检查停止原因',prepared:'准备中',interrupted:'已中断','tool-started':'正在读取原话','tool-loaded':'原话已备好'})[r.status]);btn.onclick=()=>action(btn,async()=>{await inspect(r.id);status('已打开这轮记录。');});$('history').append(btn);if(r.sharedSource){const source=node('button','核对分享出处');source.onclick=()=>action(source,()=>inspect(r.id,true));$('history').append(source);}if(r.planChange){const review=node('button','核对计划变化');review.onclick=()=>action(review,()=>openPlan(r.id));$('history').append(review);}}
 return s;
}
$('start').onclick=()=>action($('start'),async()=>{const r=await api('start',{workspace:$('workspace').value});await refresh();openSession(r.sessionId);});
$('refresh').onclick=()=>action($('refresh'),async()=>{await refresh();status('记录已刷新。');});
refresh().catch(e=>status(e.message));
