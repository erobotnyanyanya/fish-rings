import {createHash} from 'node:crypto';

export const qqNoteOwnerScope=ownerQQ=>createHash('sha256').update('private:'+ownerQQ).digest('hex');

export function createQqNotes(tree,db,originalTopics){
 db.exec(`CREATE TABLE IF NOT EXISTS qq_note_sources(
  source_id TEXT PRIMARY KEY, owner_scope TEXT NOT NULL, channel TEXT NOT NULL, recorded_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS qq_note_owner_time ON qq_note_sources(owner_scope, recorded_at DESC)`);
 const index=db.prepare('INSERT OR IGNORE INTO qq_note_sources VALUES(?,?,?,?)');
 const saveIndex=db.transaction((source,scope,channel,ordinary)=>{
  index.run(source,scope,channel,Date.now());
  if(!ordinary)originalTopics.record(source,'伙伴随手记','owner');
 });
 const select=db.prepare('SELECT source_id,recorded_at FROM qq_note_sources WHERE owner_scope=? ORDER BY recorded_at DESC,source_id');
 async function act(channel,input,origin,guard,subjectTerms){
  const {scope,callId}=origin??{};
  if(typeof scope!=='string'||!/^[a-f0-9]{64}$/.test(scope))throw Error('qq_companion_scope');
  const write=input.action==='note-write';
  if(write){
   const body=typeof input.body==='string'?input.body.trim():'';
   if(!body||body.length>2000)throw Error('invalid_input');
   const operation=createHash('sha256').update(JSON.stringify([scope,channel,callId||body])).digest('hex');
   await guard();
   const {eventId}=await tree.appendOriginal(body,'qq-note:'+operation,origin.ordinary?'dsh-companion':'qq-companion');
   const source=await tree.original(eventId);
   if(source.corrected||source.text!==body)throw Error('source_unavailable');
   await guard();
   saveIndex(eventId,scope,channel,origin.ordinary);
   return {id:eventId,状态:'已存私聊随手记草稿',出处:origin.ordinary?'小鲸鱼在本段 DSH 私聊亲笔记录':'小鲸鱼在主人私聊亲笔记录',正文:body};
  }
  if(input.query!==undefined&&(typeof input.query!=='string'||input.query.length>120))throw Error('invalid_search');
  const needle=(input.query??'').trim().normalize('NFKC').toLowerCase();
  const food=['饿','饿了','吃的东西','吃东西','吃饭','用餐','泡面','夜宵','零食','早饭','午饭','晚饭'];
  const asksFood=food.some(word=>needle.includes(word));
  const items=[];
  const head=await tree.head();
  for(const row of select.all(scope)){
   if(input.id&&input.id!==row.source_id)continue;
   let original;
   try{original=await tree.original(row.source_id);}catch(e){if(e.message==='source_unavailable')continue;throw e;}
   if(original.corrected)continue;
   const text=original.text.normalize('NFKC').toLowerCase();
   if(subjectTerms?!subjectTerms.some(term=>text.includes(term)):!text.includes(needle))continue;
   items.push({id:row.source_id,时间:new Date(row.recorded_at).toISOString(),正文:original.text});
   if(items.length===10)break;
  }
  if(!items.length&&asksFood&&needle){
   for(const row of select.all(scope)){
    let original;
    try{original=await tree.original(row.source_id);}catch(e){if(e.message==='source_unavailable')continue;throw e;}
    if(original.corrected)continue;
    const text=original.text.normalize('NFKC').toLowerCase();
    const hit=food.find(word=>text.includes(word));
    if(!hit)continue;
    items.push({id:row.source_id,时间:new Date(row.recorded_at).toISOString(),正文:original.text,对照:'情境',凭什么:'问的是吃的东西，这条原话里有「'+hit+'」。不是同一个词。'});
    if(items.length===3)break;
   }
  }
  if(await tree.head()!==head)throw Error('request_stale');
  await guard();
  return {状态:origin.ordinary?'本段 DSH 私聊的随手记':'主人私聊的随手记',出处:origin.ordinary?'小鲸鱼在本段 DSH 私聊亲笔记录':'小鲸鱼在主人私聊亲笔记录，猜测沿用原来的语气。',条目:items,
   ...(items.some(item=>item.对照)?{说明:'这是情境对照，不是同一句词，也没有对上具体哪一晚。不能据此说一定是那一晚。有几条就都列出来，不替你选定。'}:{})};
 }
 return {act};
}
