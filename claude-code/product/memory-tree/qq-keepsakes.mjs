import {createHash} from 'node:crypto';
import {calendarDay,dayLabel} from '../../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const roots=['correct','moment','question','tradition'];
const changes=['revisit','join','skip','pause','resume'];
const fail=code=>{throw Error(code);};
const key=(scope,id)=>hash(['qq-companionship',scope,id]);
function field(value,limit){
 if(typeof value!=='string'||!value.trim()||value.length>limit)fail('qq_keepsake_input');
 return value.trim();
}

function originalQuestion(request,selected,prompt){
 const line=[request,selected].find(s=>typeof prompt==='string'&&prompt.trim()&&s.text.includes(prompt));
 if(line&&prompt!==line.text)return {messageId:line.messageId,quote:prompt};
 const source=line??[request,selected].find(s=>/[？?]\s*$/u.test(s.text))??request;
 const quote=source.text.match(/(?:留.{0,12}(?:问题|题)|以后.{0,8}(?:问|答))[^：:？?]{0,8}[：:]\s*(.+[？?])\s*$/u)?.[1]??source.text;
 return {messageId:source.messageId,quote};
}

export function createQqKeepsakes(db,tree,invite){
 db.exec(`CREATE TABLE IF NOT EXISTS qq_companionship_events(
  id TEXT PRIMARY KEY,scope TEXT NOT NULL,topic TEXT NOT NULL,action TEXT NOT NULL,
  at INTEGER NOT NULL,sources TEXT NOT NULL,data TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS qq_companionship_topic ON qq_companionship_events(topic,at);
  CREATE INDEX IF NOT EXISTS qq_companionship_room ON qq_companionship_events(scope,at);`);
 const byId=db.prepare('SELECT * FROM qq_companionship_events WHERE id=?');
 const turns=db.prepare('SELECT * FROM qq_companionship_events WHERE topic=? AND scope=? ORDER BY rowid');
 const queue=new Map();
 async function sources(row){
  const lines=[];
  for(const id of JSON.parse(row.sources)){
   try{
    const original=await tree.original(id);
    if(original.corrected)return null;
    const line=JSON.parse(original.text);
    if(line.format!=='qq-companionship-message-v1'||line.scope!==row.scope)return null;
    lines.push({sourceId:id,room:line.room,messageId:line.messageId,userId:line.userId,sender:line.sender,text:line.text,at:line.at,date:dayLabel(calendarDay(line.at))});
   }catch(e){if(e.message==='source_unavailable')return null;throw e;}
  }
  return lines;
 }
 async function detail(row){
  if(!row||row.topic!==row.id)return null;
  const events=[];
  for(const e of turns.all(row.id,row.scope)){
   const evidence=await sources(e);if(!evidence)return null;
   events.push({action:e.action,at:e.at,date:dayLabel(calendarDay(e.at)),...JSON.parse(e.data),sources:evidence});
  }
  const first=events[0],latest=events.at(-1);
  const current=events.find(e=>e.action==='revisit');
  let state;
  if(row.action==='tradition'){
   state=first.reply.willing?'active':'declined';
   for(const e of events){if(e.action==='pause')state='paused';if(e.action==='resume')state='active';}
  }
  // Until the dated revisit succeeds, neither browsing nor looking up a question reveals the old answer.
  if(row.action==='question'&&!current)delete first.reply;
  const revisions=[];
  for(const correction of db.prepare("SELECT * FROM qq_companionship_events WHERE scope=? AND action='correct' AND json_extract(data,'$.relatedId')=? ORDER BY rowid").all(row.scope,row.id)){
   const lines=await sources(correction);
   if(lines)revisions.push({id:correction.id,at:correction.at,original:lines[0]});
  }
  const source=first.sources.find(s=>s.messageId===first.selected.messageId);
  const selectedSource=source&&{role:source.userId===first.sources[0].userId?'主人':'群友',sender:source.sender,messageId:source.messageId,date:source.date,quote:first.selected.quote};
  return {id:row.id,kind:row.action,title:first.title,at:row.at,lastAt:latest.at,room:first.sources[0].room,state,events,revisions,selectedSource};
 }
 async function history({scope,id,query='',before,compareReplies=false}={}){
  const limit=25;
  if(id){
   const row=byId.get(id);
   const entry=row&&(!scope||scope===row.scope)&&await detail(row);
   return {items:entry?[entry]:[]};
  }
  if(typeof query!=='string'||query.length>150)fail('qq_keepsake_input');
  const end=before?db.prepare('SELECT rowid FROM qq_companionship_events WHERE id=? AND (? IS NULL OR scope=?)').get(before,scope??null,scope??null)?.rowid:Number.MAX_SAFE_INTEGER;
  if(!end)return {items:[]};
  const items=[],sql=db.prepare('SELECT *,rowid AS seq FROM qq_companionship_events WHERE topic=id AND rowid<? AND (? IS NULL OR scope=?) ORDER BY rowid DESC LIMIT 32');
  let cursor=end,next;
  while(items.length<limit){
   const rows=sql.all(cursor,scope??null,scope??null);
   for(const row of rows){
    cursor=row.seq;const item=await detail(row);
    if(!item)continue;
    // detail has already checked the current sources and hidden any sealed answer.
    const replies=query?item.events.filter(e=>e.reply?.quote).map(e=>({
     speaker:'小鲸鱼',action:e.action,date:e.date,at:e.at,quote:e.reply.quote
    })):[];
    const matchedReplies=replies.filter(reply=>reply.quote.includes(query));
    if(query&&!matchedReplies.length&&!item.title.includes(query)&&!item.events.some(e=>e.sources.some(s=>s.text.includes(query))))continue;
    const summary={id:item.id,title:item.title,kind:item.kind,at:item.at,room:item.room,state:item.state};
    if(matchedReplies.length||(query&&item.selectedSource?.quote.includes(query)))summary.selectedSource=item.selectedSource;
    if(matchedReplies.length)summary.matchedReplies=matchedReplies;
    if(compareReplies&&item.kind==='question'&&matchedReplies.length&&matchedReplies.length<replies.length){
     summary.relatedReplies=replies.filter(reply=>!matchedReplies.includes(reply));
    }
    items.push(summary);
    if(items.length===limit){next=row.id;break;}
   }
   if(rows.length<32)break;
  }
  return {items,next};
 }
 async function perform({scope,room,message,evidence,qqRoute},args,guard){
  const {action}=args;
  await guard();
  if(action==='find'){
   const compareReplies=/刚才|刚刚|现在|这次/u.test(message.text)&&/那天|当时|昨天|前天|上次|以前|原话/u.test(message.text);
   const result=await history({scope,id:args.id,query:args.query,before:args.before,compareReplies});
   await guard();return result;
  }
  if(!roots.includes(action)&&!changes.includes(action))fail('qq_keepsake_input');
  const id=key(scope,message.messageId),old=byId.get(id);
  if(old){
   if(old.action!==action||(args.id&&args.id!==(JSON.parse(old.data).relatedId??old.topic)))fail('qq_keepsake_conflict');
   const entry=await detail(byId.get(old.topic));if(!entry)fail('source_unavailable');
   await guard();return {saved:true,repeated:true,entry};
  }
  const primary=evidence[0]??message;
  let subject=args.id&&byId.get(args.id);
  if(!subject&&!args.id&&action==='question'&&primary.messageId!==message.messageId){
   const matches=db.prepare("SELECT * FROM qq_companionship_events WHERE scope=? AND action='moment' AND json_extract(data,'$.selected.messageId')=?").all(scope,primary.messageId);
   const sameQuote=matches.filter(row=>!args.quote||JSON.parse(row.data).selected.quote===args.quote);
   if(sameQuote.length===1&&await sources(sameQuote[0]))subject=sameQuote[0];
  }
  const prior=subject&&subject.scope===scope&&await detail(subject);
  if(args.id&&!prior||changes.includes(action)&&!prior)fail('qq_keepsake_target');
  if(action==='revisit'&&(prior.kind!=='question'||calendarDay(message.at)<=calendarDay(prior.at)))fail('ordinary_future_early');
  if(action==='revisit'&&prior.events.some(e=>e.action==='revisit')){await guard();return {saved:true,repeated:true,entry:prior};}
  if(['join','skip','pause','resume'].includes(action)&&(prior.kind!=='tradition'||prior.state!==(action==='resume'?'paused':'active')))fail('ordinary_tradition_state');
  const quote=args.quote??primary.text;
  if(typeof quote!=='string'||!quote.trim()||!primary.text.includes(quote))fail('qq_keepsake_quote');
  const title=changes.includes(action)?prior.title:field(args.title??[...(action==='correct'?message.text:quote)].slice(0,40).join(''),160);
  const data={title};
  const basis=[message,...evidence.filter(e=>e.messageId!==message.messageId)];
  const ids=[];
  for(const line of basis){
   await guard();
   const original={format:'qq-companionship-message-v1',scope,room,...line};
   const saved=await tree.appendOriginal(JSON.stringify(original),'qq-companionship-message-'+key(scope,line.messageId),true);
   ids.push(saved.eventId);
  }
  data.selected={messageId:primary.messageId,quote};
  if(prior&&roots.includes(action))data.relatedId=prior.id;
  if(prior)for(const s of prior.events[0].sources)if(!ids.includes(s.sourceId))ids.push(s.sourceId);
  const anchor=prior?.events[0].selected??data.selected;
  if(action==='question'&&prior)data.selected=anchor;
  const sourceLine=prior?.events[0].sources.find(s=>s.messageId===anchor.messageId);
  const moment={title,group:room.startsWith('group:'),qqRoute,owner:{quote:anchor.quote,observedAt:sourceLine?.at??primary.at}};
  if(action==='question'||action==='revisit'){
   if(action==='question')data.promptSource=originalQuestion(message,primary,args.prompt);
   data.prompt=field(action==='question'?data.promptSource.quote:prior.events[0].prompt,200);
   data.reply=await invite(moment,{kind:'question',prompt:data.prompt,at:message.at});
   if(!data.reply.quote)fail('ordinary_moment_reply');
  }else if(action==='tradition'){
   data.activity=field(args.activity??title,80);
   data.reply=await invite(moment,{kind:'tradition',prompt:data.activity});
  }else if(action==='moment'){
   try{data.reply=await invite({...moment,invitation:message.text,owner:{quote,observedAt:primary.at}});}
   catch(error){
    if(!['ordinary_moment_reply','link_route_missing','link_route_changed'].includes(error.message))throw error;
    data.replyStatus='unavailable';
   }
  }
  await guard();
  if(prior&&!await detail(subject))fail('source_unavailable');
  const row={id,topic:changes.includes(action)?prior.id:id,scope,action,at:message.at,sources:JSON.stringify(ids),data:JSON.stringify(data)};
  if(!await sources(row))fail('source_unavailable');
  await guard();
  db.prepare('INSERT INTO qq_companionship_events(id,topic,scope,action,at,sources,data) VALUES(@id,@topic,@scope,@action,@at,@sources,@data)').run(row);
  const entry=await detail(byId.get(row.topic));if(!entry)fail('source_unavailable');
  await guard();return {saved:true,entry};
 }
 function act(context,args,guard){
  const scope=context.scope,previous=queue.get(scope)??Promise.resolve();
  const task=previous.then(()=>perform(context,args,guard));
  const tail=task.catch(()=>{}).finally(()=>{if(queue.get(scope)===tail)queue.delete(scope);});
  queue.set(scope,tail);return task;
 }
 return {act,history,busy:()=>queue.size>0};
}
