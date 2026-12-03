import {randomUUID} from 'node:crypto';
import {calendarDay,dayLabel} from '../../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';
import {recallQueryTerms} from './recall.mjs';

const activityVerbs=new Set(['偶尔','一起','交换','互换','分享','推荐','各自','互相','彼此','喜欢','一首']);
const words=new Intl.Segmenter('zh-CN',{granularity:'word'});
export function traditionLookback(line,at){
 if(typeof line!=='string'||line.length>240||!Number.isFinite(at))return null;
 const direct=line.replace(/“[^”]*”|「[^」]*」|"[^"]*"/gu,'');
 const days=direct.match(/昨天|昨儿|昨日|前天/gu);
 if(days?.length!==1||!/你(?:当时|那会儿|心里|是|自己|还记得|那时|有)*(?:怎么想|怎么说|怎么答|怎么看|什么想法|什么感觉|怎么回)/u.test(direct))return null;
 const noun=/(?:我|我们|咱们)(?:跟你|向你|和你)?(?:提(?:到|起|过|了)?|说起|问起)的?[那这]?[个件张份项本]?([^，,。！？?\s]{1,40}?)(?:的时候|那会儿|时|[，,。？?])/u.exec(direct)?.[1];
 return noun?{day:calendarDay(at)-(days[0]==='前天'?2:1),noun}:null;
}
export function clarifyTraditionLookback(previous,line){
 if(!previous||typeof line!=='string'||line.length>80)return null;
 const detail=/^(?:我(?:指|说)的是)?([^，,。！？?；;\s]{1,48}?)(?:的?那(?:一)?[张件份项个本])(?:啊|呀)?[。！!]?$/u.exec(line.trim())?.[1];
 if(!detail||/不是|别找|不想|别提/u.test(detail))return null;
 const terms=[...words.segment(detail)].filter(w=>w.isWordLike&&w.segment.length>=2).map(w=>w.segment);
 return terms.length?{...previous,terms}:null;
}
export function traditionQuoteQuestion(line){
 if(typeof line!=='string'||line.length>160)return null;
 const match=/^你昨天(?:也|真的|也真的)?说过\s*(?:“([^”]+)”|‘([^’]+)’|「([^」]+)」|"([^"]+)")\s*吗[？?]?$/u.exec(line.trim());
 return match?.slice(1).find(Boolean)??null;
}
export function traditionRecountPhrase(line){
 if(typeof line!=='string'||line.length>160)return null;
 const match=/^(?:你(?:刚才|刚刚|上轮)说\s*)?(?:“([^”]+)”|‘([^’]+)’|「([^」]+)」|"([^"]+)")\s*(?:有|是)?[零一二两三四五六七八九十百\d]+个?字[，,。]?\s*(?:你)?(?:再数数|再数一遍|重新数一下)[？?。！!]?$/u.exec(line.trim());
 return match?.slice(1).find(Boolean)??null;
}
export function asksWhichTradition(reply){
 return /哪(?:一)?[张件项份个本]|(?:给|说|补|告诉|提醒|叫什么).{0,14}(?:名字|名称|表名|线索)|叫什么/u.test(reply);
}
export function matchesTraditionLookback(item,request){
 if(!request||!item?.tradition||calendarDay(item.owner.observedAt)!==request.day||
    calendarDay(item.tradition.choice.at??item.tradition.at)!==request.day)return false;
 const subject=[item.title,item.tradition.activity,item.owner.quote];
 const details=[...subject,item.tradition.choice.quote??''];
 if(request.terms&&!request.terms.every(term=>details.some(s=>s.includes(term))))return false;
 return subject.some(s=>request.noun.length>1?s.includes(request.noun):
  [...words.segment(s)].some(word=>word.segment===request.noun));
}
export function traditionTopic(activity,line){
 if(typeof line!=='string'||!line.trim()||line.length>240)return false;
 if(line.includes(activity))return true;
 if(!/一起|分享|推荐|给你|想听|听听|你呢|你想|你最近/u.test(line))return false;
 if([...recallQueryTerms(activity)].some(term=>!activityVerbs.has(term)&&line.includes(term)))return true;
 return /(?:换|分享|推荐|听).*歌/u.test(activity)&&/歌单|首歌|听歌|歌曲|新歌/u.test(line);
}

// Store only the selected slice, as offsets into a checked public chat.
export function sharedMoments(db,{original,allows,invite}){
 db.exec(`CREATE TABLE IF NOT EXISTS ordinary_shared_moments(
  id TEXT PRIMARY KEY, channel TEXT NOT NULL, job TEXT NOT NULL, source TEXT NOT NULL,
  title TEXT NOT NULL, start INTEGER NOT NULL, length INTEGER NOT NULL, at INTEGER NOT NULL,
  UNIQUE(channel,job,start,length)
 );
 CREATE TABLE IF NOT EXISTS ordinary_shared_moment_replies(
  moment TEXT PRIMARY KEY, attempt TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS ordinary_moment_questions(
  moment TEXT PRIMARY KEY, prompt TEXT NOT NULL, a_at INTEGER NOT NULL, a_data TEXT NOT NULL,
  b_at INTEGER, b_data TEXT
 );
 CREATE TABLE IF NOT EXISTS ordinary_moment_traditions(
  moment TEXT PRIMARY KEY, activity TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS ordinary_tradition_turns(
  id TEXT PRIMARY KEY, moment TEXT NOT NULL, action TEXT NOT NULL, note TEXT NOT NULL, at INTEGER NOT NULL
 )`);
 async function read(row,channel){
  if(!row||!await allows(channel,row.channel))return null;
  const owner=await original(row.channel,row.job,channel);
  if(owner?.sourceId!==row.source)return null;
  const reply=db.prepare('SELECT * FROM ordinary_shared_moment_replies WHERE moment=?').get(row.id);
  const partner=reply&&JSON.parse(reply.data);
  const saved=db.prepare('SELECT prompt,a_at,b_at,b_data FROM ordinary_moment_questions WHERE moment=?').get(row.id);
  const future=saved?{prompt:saved.prompt,askedAt:saved.a_at,ready:calendarDay(Date.now())>calendarDay(saved.a_at),
   ...(saved.b_data?{current:{at:saved.b_at,...JSON.parse(saved.b_data)}}:{})}:null;
  const tradition=db.prepare('SELECT * FROM ordinary_moment_traditions WHERE moment=?').get(row.id);
  const events=tradition?db.prepare('SELECT id,action,note,at FROM ordinary_tradition_turns WHERE moment=? ORDER BY rowid DESC LIMIT 20').all(row.id):[];
  return {future,tradition:tradition?{activity:tradition.activity,state:tradition.state,at:tradition.at,choice:JSON.parse(tradition.data),events}:null,id:row.id,title:row.title,savedAt:row.at,owner:{...owner,channel:row.channel,
   start:row.start,quote:owner.quote.slice(row.start,row.start+row.length)},partner:partner?.quote?{...partner,attempt:reply.attempt,at:reply.at}:null,invited:!!reply};
 }
 async function save({channel,job,title='',quote}){
  if(typeof title!=='string'||title.trim().length>80||typeof quote!=='string'||!quote.trim()||quote.length>500)throw Error('ordinary_moment_invalid');
  if(!await allows(channel,channel))throw Error('source_unavailable');
  const evidence=await original(channel,job,channel);
  if(!evidence)throw Error('source_unavailable');
  const start=evidence.quote.indexOf(quote);
  if(start<0||evidence.quote.indexOf(quote,start+1)>=0)throw Error('ordinary_moment_invalid');
  const row={id:randomUUID(),channel,job,source:evidence.sourceId,title:title.trim()||[...quote.trim().split(/\r?\n/u)[0]].slice(0,32).join(''),start,length:quote.length,at:Date.now()};
  const persisted=db.prepare(`INSERT INTO ordinary_shared_moments VALUES(@id,@channel,@job,@source,@title,@start,@length,@at)
   ON CONFLICT(channel,job,start,length) DO UPDATE SET title=ordinary_shared_moments.title RETURNING *`).get(row);
  const moment=await read(persisted,channel);
  if(!moment)throw Error('source_unavailable');
  return moment;
 }
 async function list({channel,peers,id,activeTraditions=false}){
  if(!await allows(channel,channel))return {items:[]};
  const rows=db.prepare(`SELECT * FROM ordinary_shared_moments WHERE channel IN (SELECT value FROM json_each(?))
   AND (? IS NULL OR id=?) ${activeTraditions?"AND id IN (SELECT moment FROM ordinary_moment_traditions WHERE state='active')":''}
   ORDER BY at DESC,id LIMIT 30`).all(JSON.stringify(peers),id??null,id??null);
  const items=[];
  for(const row of rows){
   const moment=await read(row,channel);
   if(moment)items.push(moment);
  }
  return {items};
 }
 async function recalledChoice(channel,peers,request){
  const from=Date.parse(dayLabel(request.day)+'T00:00:00+08:00');
  const rows=db.prepare(`SELECT m.* FROM ordinary_shared_moments m JOIN ordinary_moment_traditions t ON t.moment=m.id
   WHERE m.channel IN (SELECT value FROM json_each(?)) AND t.at>=? AND t.at<?`).all(JSON.stringify(peers),from,from+86400000);
  let match;
  for(const row of rows){
   const item=await read(row,channel);
   if(!matchesTraditionLookback(item,request))continue;
   if(match)return null;
   match=item;
  }
  if(!match)return null;
  const {id,owner,tradition}=match,{choice}=tradition;
  return {kind:'recollection',momentId:id,sourceId:owner.sourceId,attempt:choice.attempt,at:choice.at??tradition.at,
   ownerQuote:owner.quote,choice:choice.quote,willing:choice.willing??null};
 }
 async function invitePartner({channel,id}){
  const row=db.prepare('SELECT * FROM ordinary_shared_moments WHERE id=?').get(id);
  const moment=await read(row,channel);
  if(!moment)throw Error('source_unavailable');
  if(moment.invited)return moment;
  if(!invite)throw Error('link_route_missing');
  const answer=await invite(moment);
  if(!await read(row,channel))throw Error('source_unavailable');
  db.prepare('INSERT OR IGNORE INTO ordinary_shared_moment_replies VALUES(?,?,?,?)').run(id,answer.attempt,Date.now(),JSON.stringify(answer));
  return read(row,channel);
 }
 async function futureQuestion({channel,id,action,prompt}){
  const row=db.prepare('SELECT * FROM ordinary_shared_moments WHERE id=?').get(id);
  const moment=await read(row,channel);
  if(!moment)throw Error('source_unavailable');
  if(action==='read-current'||action==='read-earlier'){
   if(!moment.future?.current)throw Error('ordinary_future_early');
   let answer=moment.future.current;
   if(action==='read-earlier'){
    const saved=db.prepare('SELECT a_data FROM ordinary_moment_questions WHERE moment=? AND b_data IS NOT NULL').get(id);
    if(!saved)throw Error('source_unavailable');
    answer={at:moment.future.askedAt,...JSON.parse(saved.a_data)};
   }
   return {id,question:moment.future.prompt,answer,owner:moment.owner};
  }
  if(action==='leave'){
   if(typeof prompt!=='string'||!prompt.trim()||prompt.trim().length>200)throw Error('ordinary_moment_invalid');
   if(moment.future)return moment;
  }else if(action==='revisit'){
   if(!moment.future?.ready)throw Error('ordinary_future_early');
   if(moment.future.current)return moment;
   prompt=moment.future.prompt;
  }else throw Error('ordinary_moment_invalid');
  if(!invite)throw Error('link_route_missing');
  // A revisit uses the same selected utterance. The old answer is read only
  // on an explicit reveal after the new answer has been committed.
  const at=Date.now(),answer=await invite({title:moment.title,owner:moment.owner},{kind:'question',prompt:prompt.trim(),at});
  if(!answer.quote||!await read(row,channel))throw Error('source_unavailable');
  if(action==='leave')db.prepare('INSERT OR IGNORE INTO ordinary_moment_questions(moment,prompt,a_at,a_data) VALUES(?,?,?,?)').run(id,prompt.trim(),at,JSON.stringify(answer));
  else db.prepare('UPDATE ordinary_moment_questions SET b_at=?,b_data=? WHERE moment=? AND b_data IS NULL').run(at,JSON.stringify(answer),id);
  return read(row,channel);
 }
 async function traditionAction({channel,id,action,activity,note='',operationId}){
  const row=db.prepare('SELECT * FROM ordinary_shared_moments WHERE id=?').get(id);
  const moment=await read(row,channel);
  if(!moment)throw Error('source_unavailable');
  if(action==='start'){
   if(typeof activity!=='string'||activity.trim().length<2||activity.trim().length>80)throw Error('ordinary_moment_invalid');
   if(moment.tradition)return moment;
   if(!invite)throw Error('link_route_missing');
   activity=activity.trim();
   const choice=await invite({title:moment.title,owner:moment.owner},{kind:'tradition',prompt:activity});
   if(!await read(row,channel))throw Error('source_unavailable');
   const at=Date.now();
   db.prepare('INSERT OR IGNORE INTO ordinary_moment_traditions VALUES(?,?,?,?,?)').run(id,activity,choice.willing?'active':'declined',at,JSON.stringify({...choice,at}));
   return read(row,channel);
  }
  if(!['join','skip','pause','resume'].includes(action)||typeof note!=='string'||note.length>250||
    typeof operationId!=='string'||!/^[0-9a-f-]{36}$/u.test(operationId))throw Error('ordinary_moment_invalid');
  db.transaction(()=>{
   const current=db.prepare('SELECT state FROM ordinary_moment_traditions WHERE moment=?').get(id)?.state;
   const event=db.prepare('SELECT moment,action,note FROM ordinary_tradition_turns WHERE id=?').get(operationId);
   if(event){
    if(event.moment!==id||event.action!==action||event.note!==note)throw Error('ordinary_moment_invalid');
    return;
   }
   if(current!==(action==='resume'?'paused':'active'))throw Error('ordinary_tradition_state');
   db.prepare('INSERT INTO ordinary_tradition_turns VALUES(?,?,?,?,?)').run(operationId,id,action,note,Date.now());
   if(action==='pause'||action==='resume')db.prepare('UPDATE ordinary_moment_traditions SET state=? WHERE moment=?').run(action==='pause'?'paused':'active',id);
  })();
  return read(row,channel);
 }
 return {save,list,recalledChoice,invitePartner,futureQuestion,traditionAction};
}
