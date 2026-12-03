import {createHash} from 'node:crypto';
import {reflectionGuide} from '../companion-state/self-reflection.mjs';

export const companionOperations=Object.freeze({
 self:'回看自己的起点和变化',
 interests:'兴趣目录',
 interest:'查一项兴趣的发展经历',
 diary:'愿分享的手记',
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

export async function qqCompanion({agency,journal,exploration,tree,wholeReview,postTurn},channel,input,guard){
 const {action,key,id,url}=input;
 await guard();
 if(action==='status'){
  const diary=await journal.list(channel);
  const state=await agency.state(channel);
  const review=await wholeReview.status({});
  return {手记:{开启:diary.enabled===true,模型就绪:diary.routeReady===true,排队:diary.pending??0},
   轮后评估:postTurn.list(channel).slice(0,3).map(j=>({状态:j.status,模式:j.mode})),
   本地活动开启:state.settings.localActivities,主动暂停:state.settings.paused,整理:{状态:review.status,总批数:review.progress?.batches,通过:review.progress?.ready,失败:review.progress?.failed},
   可用操作:Object.entries(companionOperations).map(([name,label])=>name+' '+label),
   长期记忆发布:'在待确认区由主人确认'};
 }
 if(action==='self'){
  const snapshot=await tree.publishedProfile(),profile=snapshot.status==='ready'?snapshot.profile:null;
  let origin=null;
  if(profile?.origin==='owner-confirmed-initialization'&&profile.sourceEventId){
   const original=await tree.original(profile.sourceEventId);
   if(!original.corrected)origin={原话:original.text.slice(0,900),出处:profile.sourceEventId};
  }
  const view=await agency.context(channel),mood=await journal.expression(channel);
  const exchange=mood?await journal.publicDialogue(channel,mood):[];
  await agency.validate(view,{current:true});
  if(snapshot.snapshotId!==(await tree.publishedProfile()).snapshotId)throw Error('request_stale');
  return {主人确认的初始身份:origin,当前心情:view.mood,此刻反应:view.emotion,延续心境:mood?.longMood??null,
   心情依据:view.basis.slice(0,5).map(b=>({说明:b.note,来源:b.origin})),已采用兴趣:view.interests,
   近期可核私聊:exchange.slice(-6).map(m=>({说话方:m.role==='assistant'?'我':'主人',原话:m.text.slice(0,460),时间:m.when})),回顾说明:reflectionGuide};
 }
 if(action==='diary'){
  const list=await journal.list(channel,input.before);
  if(!list.enabled)return {开启:false,提示:'主人可在鱼的日记开启这段私聊。'};
  const shareable=list.items.filter(i=>i.wish==='愿意分享');
  if(!id)return {开启:true,待评估:list.pending,本页可分享:shareable.map(i=>({id:i.id,时间:i.at,感受:i.feeling})),更早游标:list.next??null};
  const page=await journal.page(channel,id,false);
  if(page.warning)return {可分享:false};
  return {可分享:true,正文:page.body,原话:page.quote,更正:page.correction};
 }
 if(action==='interests'){
  const page=await agency.interestPage({channel,before:input.before??null});
  return {兴趣:page.items.filter(i=>!i.contentUnavailable).map(i=>({key:i.key,名称:i.title,阶段:i.stage,状态:i.choice.status,根据:i.note,观察轮数:i.observedTurns,出处:i.sourceIds.slice(0,4)})),下一页:page.next};
 }
 if(action==='plans'){
  const view=await agency.context(channel),page=await agency.activityPage({channel});
  return {暂停:view.paused,我的安排:view.goals,本地活动:page.items.filter(x=>!x.contentUnavailable).map(j=>({id:j.id,题目:j.plan.title,状态:j.status,条件:j.reason,版本:j.revision}))};
 }
 if(action==='interest'){
  const detail=await agency.interestInspect({channel,key});
  if(detail.contentUnavailable||!detail.item)return {依据:'已不可用'};
  return {名称:detail.item.title,目前阶段:detail.item.stage,变化:detail.item.history.map(e=>({时间:e.createdAt,说明:e.note,来源:e.origin,出处:e.sourceIds})),状态:detail.item.choice.status};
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
