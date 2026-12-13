import {capabilityMap,clueRecall} from './bot-gap.mjs';
import {isDiagnosticEntry,isAgentReceipt} from './retrieval.mjs';
import {billingView,daySplit,experienceLine,featureTodo,personBoard,personNote,recallStep,senseBook,senseNote,timeConflict} from './feature-board.mjs';
import {situationHits,situationMatch} from './situation-recall.mjs';
import {checkMoodNote,moodBoard} from './mood-board.mjs';
import {asksAboutPhotoDays,photoDayContext,photoDayFacts,photoDayGuide} from '../companion-state/photo-days.mjs';
import {asksOwnIdea,chatSubjectTerms} from '../companion-state/relationship-cases.mjs';
import {createHash} from 'node:crypto';
import {reflectionGuide} from '../companion-state/self-reflection.mjs';
import {datedFeelingGuide,datedFeelingSources,feelingRecallDays} from '../companion-state/dated-feelings.mjs';

export const companionOperations=Object.freeze({
 'note-select':'把自己选择的一条随手记归入自拟分类，留下选择理由和依据',
 'note-link':'保存两条亲选随手记之间的关联理由',
 'note-why':'看这两条凭什么放在一起。只读已保存的理由',
 'note-split':'当场拆开一条已保存的联系。原话还在',
 'note-map':'回读自己实际保存的整理和关联',
 doctor:'检查来源并为当前范围的亲选内容生成可回看的整理草稿。同时返回已交出完成轮的三层核对和有证据的连线，不写入正式记忆。返回的可选择原话才能拿去 note-select，草稿任务编号不能当随手记编号',
 'organize-preview':'自动整理开启时只看聊天进度，手动模式下可生成待确认的候选',
 'recall-clue':'没有相同的词时，只在已发布计划和已交出的完成轮里找，并说明缺什么依据',
 threads:'列出分开搁置的几件事，不把它们并成一件',
 'thread-note':'只搁置或恢复点名的那一件，不影响其他事',
 'can-do':'列出现在能调用的入口，以及还不能假装会做的事',
 changes:'读最近发布过的记忆版本和文件名。不扫描旧聊天，也不改正式记忆',
 'recall-step':'换种说法时只按词和逐字原话找下一步，相似的不并成一件',
 experience:'读一条经历已经发布的沿革。没有共同原话就不合并，也不发布',
 people:'按人和事分开看搁置。恢复一个人不会打开另一个人',
 'people-note':'只搁置或恢复点名的人和那一件',
 senses:'看这段里一个词的几种意思。别人的释义不套用',
 'sense-note':'用原话记下一种释义。问句不算释义，也不发布',
 ledger:'只看调用次数。没有实际账单就不报金额',
 conflict:'同一天有两个日子又没有改期原话时，不选哪一个算数',
 'day-split':'今天的打算和昨天的结果分开。问句不是完成',
 todo:'按功能表说明这版能调用什么，以及还不能假装会做的事',
 find:'词不一样时，在已发布记忆和已交出原话里做情境对照。不是同一句就不合成一件事',
 trace:'一个说法要有两句原话才算沿革。只有一句就说缺第二次',
 mood:'读心情板。此刻、延续和按天原话分开，问句和放下实物不当成心情',
 'mood-note':'只记下自己的一句心情。不写成主人的承诺，也不发布',
 queue:'只查看还没写成手记的回合编号，不调用模型、不写成手记',
 'note-write':'直接记下自己的喜好、与对方的约定或分歧，存为主人私聊随手记',
 notes:'按关键词或编号回读自己的私聊随手记',
 self:'回看自己的起点和变化；带上问题可按日期核对心情、拍摄和回想的原话',
 interests:'兴趣目录',
 interest:'查一项兴趣的发展经历',
 diary:'愿分享的手记',
 'diary-options':'列出本段私聊可以做成活动卡的日记，按原样发清单',
 'diary-card':'按主人刚在 QQ 选的序号，从清单建一张有日记和原话出处的活动卡',
 'diary-write':'根据这段主人私聊的原话亲笔写一篇手记，自选分享范围',
 'interest-suggest':'直接记下自己喜欢、接下来想试或想放下的事，同一个 key 可以接着写；也可凭聊天原话提正式候选',
 'plan-suggest':'提出本地活动安排，留给主人确认',
 'practice-note':'完成已确认的一次书面练习，记下自己的结果和原话依据',
 plans:'主动安排',
 explore:'探索建议',
 read:'开始公开阅读',
 follow:'继续建议的阅读',
 reading:'查看阅读结果',
 practice:'开始本地活动',
 trial:'查看主人为本次试读授权的候选页和进度',
 'trial-read':'从本次授权的候选页中自选一页并读取',
 'trial-card':'用试读页的原话保存一张带出处的探索卡',
});

async function chatStatus(organize,channel){
 if(!organize)return {状态:'未接入'};
 try{
  const auto=await organize.automaticEnabled(channel);
  const {total,settled,remaining,label}=organize.receipt(channel)??{total:0,settled:0,remaining:0};
  const state=label??(!total?'暂无聊天轮次':!remaining?'已完成':auto?'等待自动整理':'待手动整理');
  return {记下:total,已整理:settled,还剩:remaining,状态:state,模式:auto?'自动':'手动',
   说明:auto?'后台核对原话后自动写入，无需手动确认。':'手动整理生成的候选需在整理页确认后写入。'};
 }catch{return {状态:'暂时查不到进度'};}
}

async function libraryStatus(wholeReview){
 try{
  const review=await wholeReview.summary();
  const {status,generation,currentGeneration,progress}=review;
  if(status==='stale'){
   const changed=Number.isInteger(currentGeneration)&&Number.isInteger(generation)&&currentGeneration!==generation;
   return {状态:'旧方案已过期',方案基于版本:generation,当前版本:currentGeneration,
    说明:(changed?'记忆库已有新版本。':'整理依据已变化。')+'旧方案不能直接应用，不影响日常聊天整理。需要全库复查时可重新生成方案。'};
  }
  const labels={empty:'暂无方案',working:'整理中',incomplete:'部分批次未通过',preview:'可预览',published:'已发布',cancelled:'已取消'};
  return {状态:labels[status]??'未知',方案基于版本:generation,总批数:progress?.batches,通过:progress?.ready,失败:progress?.failed};
 }catch{return {状态:'暂时查不到方案'};}
}

export async function qqCompanion({chatCards,agency,journal,exploration,tree,wholeReview,postTurn,readExternal,privateQuestions,notes,origin,organize,threads,moodNotes,people,senses,ledger,visibleEntry=()=>false},channel,input,guard,verifyPrivate,signal){
 const {action,key,id,url}=input;
 await guard();
 if(action==='status'){
  const diary=await journal.list(channel);
  const state=await agency.state(channel);
  const rounds=await chatStatus(organize,channel);
  const review=await libraryStatus(wholeReview);
  const waiting=diary.pending??0;
  const oldest=journal.queuePreview?await journal.queuePreview(channel):[];
  return {手记:{开启:diary.enabled===true,模型就绪:diary.routeReady===true,排队:waiting,最早:oldest,排队说明:waiting?'这些回合还没写成手记，不挡住随手记归类、连线或 doctor。用 queue 只查看，不会调用模型。':'没有积压的手记。'},
   聊天整理:rounds,全库整理:review,
   轮后评估:postTurn.list(channel).slice(0,3).map(j=>({状态:j.status,模式:j.mode})),
   本地活动开启:state.settings.localActivities,主动暂停:state.settings.paused,
   可用操作:Object.entries(companionOperations).map(([name,label])=>name+' '+label),
   随手记发布:'随手记需由主人确认后才成为正式记忆。'};
 }
 if(action==='can-do'||action==='todo')return {...capabilityMap(),...featureTodo()};
 if(action==='find'){
  const opened=await tree.openEntries();
  try{
   const rows=(opened.entries??[]).filter(e=>visibleEntry(e)&&!isDiagnosticEntry(e)).map(entry=>({id:entry.path,标题:entry.title,text:entry.body??''}));
   const progress=organize?await organize.progress(channel):{rounds:[]};
   for(const round of progress.rounds??[])if(!isAgentReceipt(round.userText))rows.push({id:round.messageId??round.roundKey,标题:'已交出原话',text:round.userText??''});
   const query=input.query??'';
   const exact=rows.filter(row=>query&&String(row.text).includes(query)).slice(0,3).map(row=>({编号:row.id,标题:row.标题,摘录:String(row.text).slice(0,80)}));
   const situation=situationHits(query,rows);
   return {原词:exact,情境:situation.条目.map(item=>({编号:item.id,标题:item.标题,摘录:String(item.text).slice(0,80),凭什么:item.凭什么})),说明:situation.说明+'不会回头扫还没交出的旧聊天。'};
  }finally{if(opened.view?.viewId)await tree.release(opened.view.viewId);}
 }
 if(action==='trace'){
  const opened=await tree.openEntries();
  try{
   const query=input.query??'';
   const rows=(opened.entries??[]).filter(e=>visibleEntry(e)&&!isDiagnosticEntry(e)).map(entry=>({id:entry.path,text:entry.body??''}));
   const hits=rows.filter(row=>situationMatch(query,row.text));
   return hits.length>=2?{可沿革:true,两句:hits.slice(0,2).map(row=>({编号:row.id,摘录:String(row.text).slice(0,80)})),说明:'有两处原话沾到同一情境。确认前不是新的正式记忆。'}:{可沿革:false,找到:hits.length,说明:'只有一句或没有原话。缺第二次，不能把一次说法写成沿革。'};
  }finally{if(opened.view?.viewId)await tree.release(opened.view.viewId);}
 }
 if(action==='recall-step'){
  const opened=await tree.openEntries();
  try{return recallStep({entries:(opened.entries??[]).filter(e=>visibleEntry(e)&&!isDiagnosticEntry(e)),query:input.query});}
  finally{if(opened.view?.viewId)await tree.release(opened.view.viewId);}
 }
 if(action==='experience'){
  const opened=await tree.openEntries();
  try{
   const versions=(opened.entries??[]).filter(e=>visibleEntry(e)&&!isDiagnosticEntry(e)).filter(entry=>(!input.path||entry.path===input.path)).map(entry=>({path:entry.path,title:entry.title,text:entry.body,generation:opened.view?.generation??null}));
   return experienceLine({path:input.path,versions,quote:input.quote});
  }finally{if(opened.view?.viewId)await tree.release(opened.view.viewId);}
 }
 if(action==='people')return people?personBoard(people.list(channel)):{件数:0,事项:[],说明:'还没有按人分开的事。'};
 if(action==='people-note'){
  if(!people)throw Error('person_invalid');
  return people.note(channel,{person:input.person,topic:input.topic,step:input.step,quote:input.quote});
 }
 if(action==='senses')return senseBook(senses?senses.list(channel):[],input.person==='小鲸鱼'?'小鲸鱼':'主人');
 if(action==='sense-note'){
  const checked=senseNote(senses?senses.list(channel):[],input);
  if(!checked.ok)return {记下:false,...checked};
  if(!senses)return {记下:false,说明:'这段聊天还不能留下释义。'};
  senses.add(channel,checked.note);
  return {记下:true,未发布:true,...checked.词条};
 }
 if(action==='ledger')return billingView(ledger?ledger():[]);
 if(action==='conflict'){
  const progress=organize?await organize.progress(channel):{rounds:[]};
  return timeConflict((progress.rounds??[]).map(round=>({day:'已交出',text:round.userText})));
 }
 if(action==='day-split'){
  const expression=await journal.expression(channel);
  const lines=expression?await journal.publicDialogue(channel,expression,input.query??''):[];
  return daySplit(lines);
 }
 if(action==='changes'){
  const limit=Number.isInteger(input.revision)&&input.revision>=1&&input.revision<=12?input.revision:6;
  return tree.run(()=>{
   const rows=tree.db.prepare('SELECT * FROM publications ORDER BY generation DESC LIMIT ?').all(limit);
   return {不发布:true,版本:rows.map(row=>{
    let info={};
    try{info=row.publication_info?JSON.parse(row.publication_info):{};}catch{info={};}
    let files=[];
    try{const manifest=tree.manifest(row);files=(manifest.nodes??[]).slice(0,8).map(node=>({路径:node.path,标题:node.title??null,主题:node.topic??null}));}catch{files=[];}
    return {代:row.generation,时间:info.at??null,动作:info.action??null,提交:String(row.commit_sha??'').slice(0,12),文件:files};
   }),说明:'这是已经发布的版本。没有列出的日子不代表没说过，只是这次没有读到发布记录。'};
  });
 }
 if(action==='mood'){
  const view=await agency.context(channel);
  const expression=await journal.expression(channel);
  const lines=expression?await journal.publicDialogue(channel,expression,typeof input.query==='string'?input.query:''):[];
  return moodBoard({view,expression,lines,notes:moodNotes?moodNotes.list(channel):[],query:input.query??''});
 }
 if(action==='mood-note'){
  const checked=checkMoodNote({feeling:input.feeling,body:input.body,quote:input.quote});
  if(!checked.ok)return {记下:false,...checked};
  if(!moodNotes)return {记下:false,说明:'这段聊天还不能留下心情笔记。'};
  return {记下:true,未发布:true,...moodNotes.add(channel,checked.note)};
 }
 if(action==='threads')return threads?threads.list(channel):{件数:0,事项:[],说明:'这段聊天还没有分开搁置的事。'};
 if(action==='thread-note'){
  if(!threads)throw Error('thread_invalid');
  return threads.note(channel,{topic:input.topic,step:input.step,quote:input.quote});
 }
 if(action==='recall-clue'){
  const opened=await tree.openEntries();
  try{
   const progress=organize?await organize.progress(channel):{rounds:[]};
   return clueRecall({entries:(opened.entries??[]).filter(e=>visibleEntry(e)&&!isDiagnosticEntry(e)),rounds:(progress.rounds??[]).filter(r=>!isAgentReceipt(r.userText)),query:input.query});
  }finally{if(opened.view?.viewId)await tree.release(opened.view.viewId);}
 }
 if(action==='queue'){
  const diary=await journal.list(channel);
  const oldest=journal.queuePreview?await journal.queuePreview(channel):[];
  return {排队:diary.pending??0,最早:oldest,说明:'这里只列出还没写成手记的回合，不会调用模型，也不会改随手记或正式记忆。'};
 }
 if(action==='self'){
  if(input.query!==undefined){
   if(typeof input.query!=='string'||input.query.length>600)throw Error('invalid_search');
   const ages=feelingRecallDays(input.query);
   if(ages.length||asksAboutPhotoDays(input.query)){
    const mood=await journal.expression(channel);
    if(!mood)return {可核对:false,说明:'这段主人私聊还没有可用的心情记录。'};
    const words=await journal.publicDialogue(channel,mood,input.query);
    const photos=photoDayContext(input.query,words);
    if(photos)return {可核对:true,...(ages.length?{指定日期:datedFeelingSources(ages,words)}:{}),
     ...photoDayFacts(photos),使用说明:photoDayGuide+(ages.length?' '+datedFeelingGuide:'')};
    if(ages.length)return {可核对:true,指定日期:datedFeelingSources(ages,words),使用说明:datedFeelingGuide};
    if(/拍|摄影|相片|照片/u.test(input.query))return {可核对:false,说明:'没有找到这几天能够核对的拍摄原话。'};
   }
  }
  const snapshot=await tree.publishedProfile(),profile=snapshot.status==='ready'?snapshot.profile:null;
  let initialSource=null;
  if(profile?.origin==='owner-confirmed-initialization'&&profile.sourceEventId){
   const original=await tree.original(profile.sourceEventId);
   if(!original.corrected)initialSource={原话:original.text.slice(0,900),出处:profile.sourceEventId};
  }
  const view=await agency.context(channel),mood=await journal.expression(channel);
  const exchange=mood?await journal.publicDialogue(channel,mood):[];
  await agency.validate(view,{current:true});
  if(snapshot.snapshotId!==(await tree.publishedProfile()).snapshotId)throw Error('request_stale');
  const terms=!view.paused&&origin?.scope&&(asksOwnIdea(input.query)||/喜欢|偏爱|喜好|好奇|默契|约好|约定|说好|介意|分歧|和好|说开/u.test(input.query??''))?chatSubjectTerms(input.query):[];
  const privateNotes=terms.length?await notes.act(channel,{action:'notes'},origin,guard,terms):null;
  return {...(privateNotes?.条目.length?{自己私下记过:privateNotes}:{}),主人确认的初始身份:initialSource,当前心情:view.mood,此刻反应:view.emotion,延续心境:mood?.longMood??null,
   心情依据:view.basis.slice(0,5).map(b=>({说明:b.note,来源:b.origin})),已采用兴趣:view.interests.filter(i=>!i.当时自己的原话&&!i.growthCandidate),
   ...(view.interestCandidates?.length?{长期兴趣候选:view.interestCandidates.map(i=>({名称:i.title,轮次:i.observedTurns,天数:i.observedDays,尚未采用:true}))}:{}),
   ...(view.interests.some(i=>i.当时自己的原话)?{聊天中自己说过的兴趣:view.interests.filter(i=>i.当时自己的原话)}:{}),
   近期可核私聊:exchange.slice(-6).map(m=>({说话方:m.role==='assistant'?'我':'主人',原话:m.text.slice(0,460),时间:m.when})),回顾说明:reflectionGuide};
 }
 if(action==='diary'){
  if(input.query!==undefined){
   const query=typeof input.query==='string'?input.query.trim():'';
   if(id||!query||query.length>120)throw Error('journal_invalid_query');
   const epoch=await journal.enabledEpoch(channel);
   if(!epoch)return {开启:false};
   const page=postTurn.privateQuoteCandidates(channel,query,input.before);
   const matches=[];
   for(const turnId of page.ids){
    const basis=await journal.writingBasis(channel,turnId);
    if(!basis||basis.epoch!==epoch)continue;
    const lines=[];
    for(const line of basis.dialogue){
     const index=line.text.toLowerCase().indexOf(query.toLowerCase());
     if(index<0)continue;
     const start=Math.max(0,index-100);
     lines.push({说话方:line.role==='assistant'?'我':'主人',文本:line.text.slice(start,start+520)});
    }
    if(lines.length)matches.push({id:basis.id,sourceId:basis.source,原话:lines.slice(0,4)});
   }
   await guard();
   if(await journal.enabledEpoch(channel)!==epoch)throw Error('journal_scope');
   return {开启:true,历史写作依据:matches,更早游标:page.next};
  }
  const list=await journal.list(channel,input.before);
  if(!list.enabled)return {开启:false,提示:'主人可在鱼的日记开启这段私聊。'};
  const shareable=list.items.filter(i=>i.wish==='愿意分享');
  if(!id){
   const basis=await journal.writingBasis(channel);
   return {开启:true,待评估:list.pending,本页可分享:shareable.map(i=>({id:i.id,时间:i.at,感受:i.feeling,来源:i.authored?'伙伴亲笔':'轮后评估'})),
    写作依据:basis?{id:basis.id,sourceId:basis.source,原话:basis.dialogue.slice(-6).map(line=>({说话方:line.role==='assistant'?'我':'主人',文本:line.text.slice(0,600)}))}:null,查早先原话:'用 diary 的 query 搜索这段主人私聊里的关键词，可用查到的 id 和逐字原话提兴趣或活动。',更早游标:list.next??null};
  }
  const page=await journal.page(channel,id,false);
  if(page.warning)return {可分享:false};
  return {可分享:true,正文:page.body,原话:page.quote,更正:page.correction};
 }
 if(action==='diary-write'){
  const page=await journal.writePage(channel,input,guard);
  return {id:page.id,状态:'已写入鱼的日记',来源:'伙伴亲笔',分享意愿:page.wish};
 }
 if(action==='interest-suggest'&&id===undefined&&input.quote===undefined){
  return privateQuestions.write(channel,input,origin,guard);
 }
 if(action==='interest-suggest'||action==='plan-suggest'){
  let {title,note,quote}=input;
  let source,anchor=id,verify=verifyPrivate;
  if(action==='plan-suggest'&&key&&id&&quote===undefined){
   const basis=await privateQuestions.planBasis(origin?.scope,key,id);
   source=basis.出处;anchor=source;quote=basis.想法;
   title??=basis.名称;note??=basis.想法;
   verify=async()=>{await privateQuestions.planBasis(origin?.scope,key,id);await verifyPrivate();};
  }else{
   const basis=typeof id==='string'&&id&&await journal.writingBasis(channel,id);
   if(!basis||typeof quote!=='string'||quote.trim().length<2||quote.length>360||
      !basis.dialogue.some(line=>line.text.includes(quote)))throw Error('journal_source_unavailable');
   source=basis.source;
  }
  if(typeof title!=='string'||!title.trim()||title.length>100||typeof note!=='string'||!note.trim()||note.length>400)throw Error('qq_companion_invalid_proposal');
  await guard();
  const bound=await agency.binding(channel);
  const operationId='qq-proposal-'+createHash('sha256').update(JSON.stringify([channel,anchor,action,action==='interest-suggest'?key:title])).digest('hex');
  const proposal={channel,expectedBinding:bound.hash,operationId,sourceIds:[source],quote};
  if(action==='interest-suggest')proposal.interestUpdates=[{key,title,note,signal:'spark',confidence:'medium'}];
  else {
   proposal.initiative={kind:'explore',title,note,delayMinutes:0};
   if(url)proposal.readingUrl=url;
  }
  const result=await agency.acceptModel(proposal,{signal,verifyPrivate:verify,deferActivities:true});
  return action==='interest-suggest'?{key,状态:'兴趣已记录，可从这里生成活动建议'}:{id:result.intentId,状态:'活动安排草稿，待主人确认'};
 }
 if(action==='interests'){
  const page=await agency.interestPage({channel,before:input.before??null});
  const existing=new Map(page.items.map(i=>[i.key,i]));
  const personal=privateQuestions.keys(origin?.scope,input.before);
  const keys=[...new Set([...existing.keys(),...personal])].sort();
  const items=[];
  for(const topic of keys.slice(0,20)){
   const i=existing.get(topic);
   const [mine]=personal.includes(topic)?await privateQuestions.view(origin.scope,topic,1):[];
   if(i&&!i.contentUnavailable){
    items.push({key:i.key,名称:i.title,阶段:i.stage,状态:i.choice.status,根据:i.note,观察轮数:i.observedTurns,出处:i.sourceIds.slice(0,4),...(mine&&{自己留下的想法:mine})});
   }else if(mine)items.push({key:topic,名称:mine.名称,状态:'私下记录',自己留下的想法:mine});
  }
  return {兴趣:items,下一页:keys.length>20||page.next?keys[19]:null};
 }
 if(action==='plans'){
  const view=await agency.context(channel),page=await agency.activityPage({channel});
  const pending=await agency.page({channel,type:'intent',limit:100});
  const proposals=pending.items.filter(i=>i.companionProposal&&i.originChannel===channel);
  const cards=items=>items.map(i=>({id:i.id,题目:i.title,说明:i.note,原话:i.sourceQuote,...(i.readingUrl?{已授权试读:i.readingUrl}:i.proposedUrl?{拟读网页:i.proposedUrl}:{})}));
  return {暂停:view.paused,聊天里的活动建议:view.paused?[]:await chatCards(channel),我的安排:view.goals,待确认安排:cards(proposals.filter(i=>i.confirmed===false&&i.status==='waiting'&&i.expiresAt>Date.now())),
   一次练习:cards(proposals.filter(i=>i.reason==='local_practice')),已完成练习:proposals.filter(i=>i.worksheet).map(i=>({id:i.id,题目:i.title,结果:i.worksheet.note,...(i.worksheet.reading&&{网页出处:i.worksheet.reading})})),
   本地活动:page.items.filter(x=>!x.contentUnavailable).map(j=>({id:j.id,题目:j.plan.title,状态:j.status,条件:j.reason,版本:j.revision}))};
 }
 if(action==='practice-note'){
  const result=await agency.finishPrivatePractice({channel,id,note:input.note,quote:input.quote},verifyPrivate);
  return {id,状态:'已完成一次书面练习',结果:result.note,依据:result.quote,...(result.reading&&{网页出处:result.reading})};
 }
 if(action==='interest'){
  const own=await privateQuestions.view(origin?.scope,key,12);
  const personal=own.length?{自己留下的想法:own[0],私下变化:own.filter(Boolean)}:{};
  let detail;
  try{detail=await agency.interestInspect({channel,key});}catch(e){
   if(e.message!=='interest_missing'||!own.length)throw e;
   return own[0]?{名称:own[0].名称,状态:'私下记录',...personal}:{依据:'已不可用',...personal};
  }
  if(detail.contentUnavailable||!detail.item)return {依据:'已不可用',...personal};
  return {名称:detail.item.title,目前阶段:detail.item.stage,变化:detail.item.history.map(e=>({时间:e.createdAt,说明:e.note,来源:e.origin,出处:e.sourceIds})),状态:detail.item.choice.status,...personal};
 }
 if(action==='explore')return {继续阅读建议:await exploration.suggest(channel),最近已读:await exploration.context(channel)};
 if(action==='reading'){
  const job=await exploration.inspect(id);
  if(job.channel!==channel)throw Error('qq_companion_scope');
  return {id:job.id,状态:job.status,主题:job.title,错误:job.error,网页:job.pages.slice(0,4).map(p=>({标题:p.title,网址:p.url,摘录:p.text?.slice(0,450),读取时间:p.retrievedAt,来源类型:p.scope}))};
 }
 const state=await agency.context(channel);
 if(state.paused)throw Error('qq_companion_paused');
 await guard();
 if(action==='follow')return exploration.acceptSuggestion({channel,id,confirm:true});
 if(action==='read'){
  if(id){
   const page=await agency.readPrivatePractice({channel,id,url},readExternal,verifyPrivate,signal);
   return {id,标题:page.title,网址:page.url,网页原文:page.text,读取时间:page.retrievedAt,范围:page.scope};
  }
  if(typeof key!=='string'||typeof url!=='string'||url.length>2048)throw Error('explore_invalid');
  const operationId='qq-read-'+createHash('sha256').update(JSON.stringify([channel,key,url])).digest('hex');
  const job=await exploration.enqueue({channel,key,urls:[url],operationId});
  return {id:job.id,状态:job.status,主题:job.title};
 }
 if(action==='practice'){
  if(typeof id!=='string'||!Number.isInteger(input.revision))throw Error('activity_invalid');
  return agency.activityStart({channel,id,expectedRevision:input.revision,operationId:'qq-practice-'+createHash('sha256').update(JSON.stringify([channel,id,input.revision])).digest('hex')});
 }
 throw Error('qq_companion_action');
}
