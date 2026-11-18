import {createHash,randomUUID} from 'node:crypto';
import {organizationPages} from './organization-model.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Require the speaker to give a definition. A question, a guess or the bot's
// own repetition supplies too little evidence to propose a local meaning.
function definitions(text){
 const found=[];
 for(const segment of text.matchAll(/[^\n。！!；;]+/gu)){
  const quote=segment[0].trim();
  const m=/^(?:我说的|我们说的|(?:在)?我们群里[，, ]*|在这里[，, ]*|群里说的)?[「“"]([^」”"\r\n]{1,40})[」”"](?:在这里|在群里)?(?:就是指|是指|指的是)([^。？！!?\n]{1,180})$/u.exec(quote);
  if(!m||/[？?]|(?:也许|大概|可能是|我猜|不确定|听说|吗$)/u.test(quote))continue;
  const term=m[1].trim(),meaning=m[2].trim();
  if(term&&meaning)found.push({term,meaning,quote,start:segment.index+segment[0].indexOf(quote)});
 }
 return found;
}

export function createLanguageDiscovery(tree,db,{knowledge,binding}){
 db.exec(`CREATE TABLE IF NOT EXISTS language_watches(channel TEXT PRIMARY KEY,epoch TEXT NOT NULL,after_row INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS language_scanned(channel TEXT NOT NULL,job TEXT NOT NULL,PRIMARY KEY(channel,job));
 CREATE TABLE IF NOT EXISTS language_suggestions(id TEXT PRIMARY KEY,channel TEXT NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS language_suggestions_channel ON language_suggestions(channel);`);
 const watch=channel=>db.prepare('SELECT * FROM language_watches WHERE channel=?').get(channel);
 const read=(id,channel)=>{
  const row=db.prepare('SELECT data FROM language_suggestions WHERE id=? AND channel=?').get(id,channel);
  if(!row)throw Error('knowledge_missing');
  return JSON.parse(row.data);
 };
 const save=item=>db.prepare('UPDATE language_suggestions SET data=? WHERE id=?').run(JSON.stringify(item),item.id);
 async function configure({channel,enabled}){
  if(typeof enabled!=='boolean'||!(await binding(channel)).audience)throw Error('knowledge_invalid');
  if(!enabled)db.prepare('DELETE FROM language_watches WHERE channel=?').run(channel);
  else db.prepare('INSERT OR IGNORE INTO language_watches SELECT ?,?,coalesce(max(rowid),0) FROM companion_evaluations').run(channel,randomUUID());
  return {enabled};
 }
 async function tick(){
  if(!db.prepare('SELECT 1 FROM language_watches LIMIT 1').get())return;
  const rows=db.prepare(`SELECT e.id,e.data,w.epoch,w.channel FROM language_watches w JOIN companion_evaluations e
   ON json_extract(e.data,'$.channel')=w.channel AND e.rowid>w.after_row
   WHERE json_extract(e.data,'$.status') IN ('completed','no_change')
   AND NOT EXISTS(SELECT 1 FROM language_scanned s WHERE s.channel=w.channel AND s.job=e.id)
   ORDER BY e.rowid LIMIT 3`).all();
  for(const row of rows){
   const job=JSON.parse(row.data),items=[];
   if(row.id===digest({channel:row.channel,turnKey:job.turnKey})&&job.sourceId&&job.bindingHash===(await binding(row.channel)).hash){
    let source;
    try{source=await tree.original(job.sourceId);}catch(e){if(e.message!=='source_unavailable')throw e;}
    if(source&&!source.corrected){
     let turn;try{turn=JSON.parse(source.text);}catch{}
     if(turn?.format==='dsh-observed-turn-v1'&&turn.channel===row.channel&&turn.turnKey===job.turnKey&&
        turn.assistantKind===job.input?.assistantKind&&JSON.stringify(turn.dialogue)===JSON.stringify(job.input.dialogue)){
      const units=organizationPages(source).flatMap(p=>p.units);
      const dialogue=turn.dialogue.filter(m=>m.role==='user'||turn.assistantKind!=='recorder_ack');
      for(const [part,message] of dialogue.entries()){
       if(message.role!=='user')continue;
       for(const {start,...def} of definitions(message.text)){
        const unit=units.find(u=>u.part===part&&u.partOffset<=start&&start+def.quote.length<=u.partOffset+u.text.length);
        if(!unit)continue;
        const id=digest([row.id,unit.ref,def.quote]);
        items.push({id,channel:row.channel,bindingHash:job.bindingHash,sourceId:job.sourceId,ref:unit.ref,
         ...def,status:'pending'});
       }
      }
     }
    }
   }
   if(watch(row.channel)?.epoch!==row.epoch)continue;
   db.transaction(()=>{
    for(const item of items)db.prepare('INSERT OR IGNORE INTO language_suggestions VALUES(?,?,?)').run(item.id,item.channel,JSON.stringify(item));
    db.prepare('INSERT OR IGNORE INTO language_scanned VALUES(?,?)').run(row.channel,row.id);
   })();
  }
 }
 async function visible(item){
  const bound=await binding(item.channel);
  if(bound.hash!==item.bindingHash)throw Error('knowledge_stale');
  const source=await tree.original(item.sourceId);
  if(source.corrected)throw Error('source_unavailable');
 }
 async function list(channel,before=Number.MAX_SAFE_INTEGER){
  if(!Number.isSafeInteger(before)||before<1||!(await binding(channel)).audience)throw Error('knowledge_invalid');
  const entries=db.prepare("SELECT rowid,data FROM language_suggestions WHERE channel=? AND rowid<? AND json_extract(data,'$.status')='pending' ORDER BY rowid DESC LIMIT 51").all(channel,before);
  const suggestions=[];
  for(const row of entries.slice(0,50)){
   const item=JSON.parse(row.data);try{await visible(item);suggestions.push(item);}catch(e){if(!['source_unavailable','knowledge_stale'].includes(e.message))throw e;}
  }
  return {enabled:!!watch(channel),suggestions,nextBefore:entries.length>50?entries[49].rowid:null};
 }
 async function decide({channel,id,choice,confirm}){
  if(confirm!==true||!['accept','dismiss'].includes(choice))throw Error('knowledge_confirmation');
  const item=read(id,channel);
  await visible(item);
  if(item.status!=='pending'){
   if(item.status!==choice)throw Error('knowledge_stale');
   return {status:item.status,repeated:true};
  }
  const record=meaningId=>{
   const current=read(id,channel);
   if(current.status!=='pending')throw Error('knowledge_stale');
   current.status=choice;if(meaningId)current.meaningId=meaningId;save(current);
  };
  if(choice==='accept'){
   await knowledge.learn({channel,term:item.term,meaning:item.meaning,sourceIds:[item.sourceId],
    basis:[{ref:item.ref,quote:item.quote}],confirm:true},record);
  }else record();
  return {status:choice};
 }
 return {configure,tick,list,decide};
}
