import {recallQueryTerms} from './recall.mjs';
import {correctionDay} from './organize-enhancement.mjs';

const stop=new Set('什么 怎么 时候 我们 你们 他们 那个 这个 记得 记忆 一下 以前 能否 可以 有关 想起 还有 哪里 哪些 是不是 后来 改成 改到'.split(' '));

export function clueRecall({entries=[],rounds=[],query}={}){
 if(typeof query!=='string'||!query.trim()||query.length>200)return {可核对:false,说明:'没有可检索的问题。不会回头扫旧聊天。'};
 const terms=[...recallQueryTerms(query)].filter(word=>!stop.has(word.replace(/^@/u,'')));
 const plans=entries.filter(entry=>entry.status==='ready'&&(entry.path?.startsWith('plans/')||entry.topic==='计划'||entry.topic?.startsWith('计划/')));
 const texts=item=>[item.title,item.topic,item.body,item.text,...(item.originals??[]).map(o=>o.text??o.quote??'')].filter(Boolean).join('\n');
 const hit=(item,word)=>texts(item).includes(word.startsWith('@')?word.slice(1):word);
 const direct=plans.filter(item=>terms.some(word=>hit(item,word)));
 const adjacent=rounds.filter(round=>terms.some(word=>String(round.userText??'').includes(word.startsWith('@')?word.slice(1):word)));
 const changed=correctionDay(query);
 if(!terms.length)return {可核对:false,缺的依据:'问题里没有可核对的词',说明:'不会用相似话题猜。不会回头扫旧聊天。'};
 if(!direct.length&&!adjacent.length)return {可核对:false,用过的词:terms,缺的依据:'已发布计划和已交出的完成轮里都没有这些词，也没有紧挨着的线索',说明:'这不是没保存的证明。不会回头扫旧聊天。'};
 if(direct.length>1&&changed)return {可核对:false,候选:direct.slice(0,3).map(item=>({路径:item.path,标题:item.title,摘录:(item.body??item.text??'').slice(0,80)})),缺的依据:'有多条旧计划对得上，不能确定改的是哪一件',说明:'同主题不能单独把它们并成一件事。'};
 const one=direct[0];
 const kind=!one?'只有相邻线索':changed&&one?'旧事有变化':'已有计划';
 return {可核对:true,判断:kind,用过的词:terms,计划:one?{路径:one.path,标题:one.title,正文:(one.body??one.text??'').slice(0,180)}:null,
  相邻线索:adjacent.slice(0,3).map(round=>({原话:round.userText,编号:round.messageId??round.roundKey})),
  说明:kind==='旧事有变化'?'这是旧计划的变化，不是新的一件事。确认前不改正式记忆。':'只按词和已交出的相邻原话找回，不是语义猜测。'};
}

export function listThreads(holds=[]){
 const open=holds.filter(item=>item.step!=='resolved');
 return {件数:open.length,分开记:true,事项:open.map(item=>({话题:item.topic,状态:item.step,原话:item.quote})),
  说明:open.length?'每件分开。恢复一件不会把别的一件一起打开。':'没有单独搁置的事。'};
}

export function threadNote(holds,input){
 const topic=typeof input?.topic==='string'?input.topic.trim():'';
 const step=input?.step;
 const quote=typeof input?.quote==='string'?input.quote.trim():'';
 if(!topic||topic.length>40||!['paused','invited','resolved'].includes(step)||!quote||quote.length>200)throw Error('thread_invalid');
 const next=holds.filter(item=>item.topic!==topic);
 next.push({topic,step,quote});
 return {写入:true,只影响:topic,事项:listThreads(next).事项};
}

export function capabilityMap(){
 return {现在能调用:[
  'recall-clue 没有相同的词时，只在已发布计划和已交出的完成轮里找，并说明缺什么',
  'threads 看分开搁置的几件事',
  'thread-note 只搁置或恢复点名的那一件',
  'todo 先看这版能调用什么',
 'recall-step experience people senses ledger conflict day-split 按功能表补上的入口',
 'changes 读最近发布过的记忆版本，不改正式记忆',
 'mood 读心情板：此刻、延续、按天原话分开',
 'mood-note 只记自己的心情，不写成主人的承诺，不发布',
 'doctor 三层核对，不发布',
  'organize-preview 自动模式看聊天进度，手动模式出候选',
  'notes note-write note-select note-link note-map 随手记和亲手连线',
  'self diary interests plans explore read 心情、手记、兴趣、安排和公开阅读'
 ],先不要假装能做:[
  '真实 QQ 账号、群权限和语音来件',
  '各家模型的实际账单和金额上限',
  '登录后的淘宝、闲鱼或社交流',
  '陌生视频里谁在走路、推车或骑车',
  '独立客户端和跨机同步',
  '回头扫描还没交出的旧聊天'
 ],说明:'没有列出的能力就说还没有这个入口，不要自己探索着补。'};
}
