import {createHash} from 'node:crypto';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validKey=key=>typeof key==='string'&&/^[a-z0-9][a-z0-9-]{0,59}$/.test(key);

// Keep the words in the ordinary private source archive. This index groups the
// companion's own questions without feeding the activity scheduler or diary.
export function createQqInterestQuestions(db,tree,notes){
 db.exec(`CREATE TABLE IF NOT EXISTS qq_interest_questions(
  seq INTEGER PRIMARY KEY,owner_scope TEXT NOT NULL,topic TEXT NOT NULL,source_id TEXT NOT NULL UNIQUE,
  title_length INTEGER NOT NULL,resting INTEGER NOT NULL,request_key TEXT UNIQUE,input_hash TEXT);
  CREATE INDEX IF NOT EXISTS qq_interest_questions_topic ON qq_interest_questions(owner_scope,topic,seq DESC);
  CREATE TABLE IF NOT EXISTS qq_interest_question_roots(source_id TEXT PRIMARY KEY,root_id TEXT NOT NULL)`);
 const entries=`SELECT q.*,n.recorded_at,COALESCE(r.root_id,q.source_id) AS root_id FROM qq_interest_questions q
  JOIN qq_note_sources n ON n.source_id=q.source_id AND n.owner_scope=q.owner_scope
  LEFT JOIN qq_interest_question_roots r ON r.source_id=q.source_id`;
 const forKey=entries+' WHERE q.owner_scope=? AND q.topic=?';
 const insert=db.prepare('INSERT OR IGNORE INTO qq_interest_questions(owner_scope,topic,source_id,title_length,resting,request_key,input_hash) VALUES(?,?,?,?,?,?,?)');
 const rootOf=db.prepare('INSERT OR IGNORE INTO qq_interest_question_roots VALUES(?,?)');
 const index=db.transaction((scope,key,id,title,resting,request,signature,root)=>{
  insert.run(scope,key,id,title.length,Number(resting),request,signature);
  rootOf.run(id,root);
 });
 const past=db.prepare(forKey+' ORDER BY q.seq DESC LIMIT ?');
 const lastOpen=db.prepare(forKey+' AND q.resting=0 ORDER BY q.seq DESC LIMIT 1');
 const bySource=db.prepare(entries+' WHERE q.owner_scope=? AND q.source_id=?');
 const byRequest=db.prepare(entries+' WHERE q.owner_scope=? AND q.request_key=?');
 const keys=db.prepare('SELECT DISTINCT topic FROM qq_interest_questions WHERE owner_scope=? AND topic>? ORDER BY topic LIMIT 21');

 async function read(row){
  if(!row)return null;
  let source;
  try{source=await tree.original(row.source_id);}catch(e){if(e.message==='source_unavailable')return null;throw e;}
  if(source.corrected)return null;
  return {名称:source.text.slice(0,row.title_length),想法:source.text.slice(row.title_length+1),
   状态:row.resting?'已放下':'还惦记',记录时间:new Date(row.recorded_at).toISOString(),出处:row.source_id,问题出处:row.root_id};
 }
 async function write(channel,input,origin,guard){
  const {key,resting=false}=input,scope=origin?.scope;
  if(!validKey(key)||typeof resting!=='boolean'||
    (input.title!==undefined&&(typeof input.title!=='string'||!input.title.trim()||input.title.length>100))||
    (input.note!==undefined&&(typeof input.note!=='string'||!input.note.trim()||input.note.length>400))||
    (input.note===undefined&&input.resting===undefined))throw Error('qq_companion_invalid_proposal');
  if(!scope)throw Error('qq_companion_scope');
  await guard();
  const request=origin.callId?digest([channel,origin.callId]):null;
  const signature=digest([key,input.title,input.note,resting]);
  const replay=request&&byRequest.get(scope,request);
  if(replay){
   if(replay.input_hash!==signature)throw Error('qq_interest_conflict');
   const entry=await read(replay);
   if(!entry)throw Error('source_unavailable');
   return {key,自己留下的想法:entry};
  }
  const previous=past.get(scope,key,1),last=await read(previous);
  const open=previous?.resting?lastOpen.get(scope,key):previous;
  const active=open===previous?last:await read(open);
  const focus=input.note===undefined&&!resting&&last&&open?active:last;
  const note=input.note?.trim()??focus?.想法;
  if(!note)throw Error('qq_interest_question_missing');
  const title=input.title?.trim()??focus?.名称??Array.from(note).slice(0,30).join('');
  if(!request&&last?.名称===title&&last.想法===note&&Boolean(previous.resting)===resting){
   await guard();return {key,自己留下的想法:last};
  }
  const body=title+'\n'+note;
  const callId='interest:'+(request??digest([key,previous?.source_id,body,resting]));
  const saved=await notes.act(channel,{action:'note-write',body},{scope,callId},guard);
  await guard();
  const sameQuestion=active&&active.名称===title&&active.想法===note;
  let root=saved.id;
  const parent=resting?last:sameQuestion?active:null;
  if(parent&&(parent.问题出处===parent.出处||await read(bySource.get(scope,parent.问题出处))))root=parent.问题出处;
  await guard();
  index(scope,key,saved.id,title,resting,request,signature,root);
  const indexed=bySource.get(scope,saved.id);
  if(indexed?.input_hash!==signature&&request)throw Error('qq_interest_conflict');
  const entry=await read(indexed);
  if(!entry)throw Error('source_unavailable');
  return {key,自己留下的想法:entry};
 }
 async function view(scope,key,limit){
  if(!scope||!validKey(key))return [];
  const rows=past.all(scope,key,limit),result=[];
  if(!rows.length)return result;
  const head=await tree.head();
  for(const row of rows)result.push(await read(row));
  if(head!==await tree.head())throw Error('request_stale');
  return result;
 }
 async function planBasis(scope,key,id){
  if(!scope||!validKey(key)||typeof id!=='string')throw Error('qq_interest_question_missing');
  const [current]=await view(scope,key,1);
  if(current?.状态!=='还惦记'||(current.出处!==id&&current.问题出处!==id))throw Error('qq_interest_question_changed');
  const basis=await read(bySource.get(scope,current.问题出处));
  if(!basis)throw Error('source_unavailable');
  return basis;
 }
 return {write,view,planBasis,keys:(scope,before)=>scope?keys.all(scope,before??'').map(r=>r.topic):[]};
}
