// Choices are private annotations. Store source IDs and the companion's words;
 // resolve live text and publication status in the same library on each read.
import {createHash} from 'node:crypto';

export const ordinaryNoteScope=id=>createHash('sha256').update('ordinary-private:'+id).digest('hex');
const plain=(value,max)=>{
 if(typeof value!=='string'||!value.trim()||value.length>max)throw Error('invalid_input');
 return value.trim();
};

export function createCompanionNoteMap(tree,db,review){
 db.exec(`CREATE TABLE IF NOT EXISTS companion_note_choices(
  scope TEXT NOT NULL,id TEXT NOT NULL,category TEXT NOT NULL,reason TEXT NOT NULL,sources TEXT NOT NULL,
  PRIMARY KEY(scope,id));
 CREATE TABLE IF NOT EXISTS companion_note_links(
  scope TEXT NOT NULL,left_id TEXT NOT NULL,right_id TEXT NOT NULL,reason TEXT NOT NULL,
  PRIMARY KEY(scope,left_id,right_id));`);
 const owned=db.prepare('SELECT recorded_at FROM qq_note_sources WHERE owner_scope=? AND source_id=?');
 const turn=db.prepare("SELECT data FROM companion_evaluations WHERE json_extract(data,'$.sourceId')=? AND json_extract(data,'$.channel')=? LIMIT 1");
 async function evidence(scope,channel,id){
  const source=await original(id);if(!source)return [];
  const note=owned.get(scope,id);
  if(note)return [{sourceId:id,quote:source.text,speaker:'小鲸鱼',at:note.recorded_at,timeKind:'note-saved'}];
  const row=turn.get(id,channel??'');
  if(row){
   const j=JSON.parse(row.data);
   return j.input.dialogue.filter(line=>line.role==='user'||j.input.assistantKind!=='recorder_ack').map(line=>({
    sourceId:id,quote:line.text,speaker:line.role==='assistant'?'小鲸鱼':'主人',at:j.createdAt,timeKind:'turn-recorded',turnId:j.id,parentId:j.activityParentId??null
   }));
  }
  return [{sourceId:id,quote:source.text,speaker:null,at:null,timeKind:null}];
 }
 const choices=db.prepare('SELECT * FROM companion_note_choices WHERE scope=? ORDER BY rowid');
 const links=db.prepare('SELECT left_id AS "from",right_id AS "to",reason FROM companion_note_links WHERE scope=? ORDER BY rowid');
 function sourceIds(input){
  if(input===undefined)return [];
  if(!Array.isArray(input)||input.length>12)throw Error('invalid_input');
  return [...new Set(input.map(id=>plain(id,160)))];
 }
 async function original(id){
  try{const row=await tree.original(id);return row.corrected?null:row;}
  catch(e){if(e.message==='source_unavailable')return null;throw e;}
 }
 function readableOriginal(text){
  try{
   const value=JSON.parse(text);
   if(value?.format==='dsh-observed-turn-v1'&&Array.isArray(value.dialogue)){
    return value.dialogue.filter(line=>line.role==='user'||value.assistantKind!=='recorder_ack').map(line=>(line.role==='user'?'主人：':'小鲸鱼：')+line.text).join('\n');
   }
  }catch{}
  return text;
 }
 async function visible(scope,id,refs,canCite){
  const row=await original(id);if(!row)return null;
  // A handwritten note is hers. A doctor draft may also cite this chat's saved turn.
  if(!owned.get(scope,id)&&!await canCite(id))return null;
  for(const ref of refs){
   if(ref===id)continue;
   if(!owned.get(scope,ref)&&!await canCite(ref))return null;
   if(!await original(ref))return null;
  }
  return row;
 }
 async function readChoice(scope,row,published,canCite){
  const ids=[...new Set([row.id,...row.sourceIds])];
  const source=await visible(scope,row.id,ids,canCite);
  if(!source)return null;
  const note=owned.get(scope,row.id);
  const text=note?source.text:readableOriginal(source.text);
  return {id:row.id,text,at:note?.recorded_at??null,group:row.group,reason:row.reason,
   joined:review.joined(published,row.id,text),sourceIds:ids};
 }
 async function act(scope,input,guard,canCite=async()=>false,snapshot){
  await guard();
  const head=await tree.head();
  async function check(){
   await guard();
   if(await tree.head()!==head)throw Error('request_stale');
  }
  if(input.action==='note-select'){
   const id=plain(input.id,160),group=plain(input.group,100),reason=plain(input.reason,800);
   const previous=db.prepare('SELECT category,sources FROM companion_note_choices WHERE scope=? AND id=?').get(scope,id);
   const refs=input.sourceIds===undefined&&previous?JSON.parse(previous.sources):sourceIds(input.sourceIds);
   if(!await visible(scope,id,refs,canCite))throw Error('source_unavailable');
   await check();
   if(previous?.category&&previous.category!==group&&!String(reason).includes(previous.category))return {改组:false,已在:previous.category,说明:'这条已经在「'+previous.category+'」。要挪走，reason 里写明原来的组名。这次没有改组。'};
   db.prepare(`INSERT INTO companion_note_choices VALUES(?,?,?,?,?) ON CONFLICT(scope,id) DO UPDATE SET
    category=excluded.category,reason=excluded.reason,sources=excluded.sources`).run(scope,id,group,reason,JSON.stringify(refs));
   return {id,group,reason,sourceIds:[...new Set([id,...refs])]};
  }
  if(input.action==='note-why'||input.action==='note-split'){
   const from=plain(input.id,160),to=plain(input.otherId,160);
   if(from===to)throw Error('invalid_input');
   const [left,right]=[from,to].sort();
   const row=db.prepare('SELECT reason FROM companion_note_links WHERE scope=? AND left_id=? AND right_id=?').get(scope,left,right);
   for(const id of [left,right]){
    const choice=db.prepare('SELECT sources FROM companion_note_choices WHERE scope=? AND id=?').get(scope,id);
    if(!choice||!await visible(scope,id,JSON.parse(choice.sources),canCite))throw Error('source_unavailable');
   }
   await check();
   if(!row)return {有联系:false,说明:'这两条没有保存过的联系。同组或相似不能当成凭什么。'};
   if(input.action==='note-why')return {有联系:true,from:left,to:right,凭什么:row.reason,说明:'这是保存联系时写下的理由。不是自动猜的。'};
   await check();
   db.prepare('DELETE FROM companion_note_links WHERE scope=? AND left_id=? AND right_id=?').run(scope,left,right);
   return {拆开:true,原来的理由:row.reason,说明:'联系已拆开。两条原话还在，没有删除。'};
  }
  if(input.action==='note-link'){
   const from=plain(input.id,160),to=plain(input.otherId,160),reason=plain(input.reason,800);
   if(from===to)throw Error('invalid_input');
   for(const id of [from,to]){
    const row=db.prepare('SELECT sources FROM companion_note_choices WHERE scope=? AND id=?').get(scope,id);
    if(!row||!await visible(scope,id,JSON.parse(row.sources),canCite))throw Error('source_unavailable');
   }
   await check();
   const [left,right]=[from,to].sort();
   db.prepare(`INSERT INTO companion_note_links VALUES(?,?,?,?) ON CONFLICT(scope,left_id,right_id)
    DO UPDATE SET reason=excluded.reason`).run(scope,left,right,reason);
   return {from:left,to:right,reason};
  }
  if(input.action!=='note-map')throw Error('invalid_input');
  const items=[],ids=new Set(),published=await review.publication();
  const annotations=snapshot?.choices??choices.all(scope).map(row=>({
   id:row.id,group:row.category,reason:row.reason,sourceIds:JSON.parse(row.sources)
  }));
  for(const row of annotations){
   const item=await readChoice(scope,row,published,canCite);
   if(item){items.push(item);ids.add(item.id);}
  }
  const edges=(snapshot?.links??links.all(scope)).filter(edge=>ids.has(edge.from)&&ids.has(edge.to));
  await check();
  return {items,links:edges};
 }
 return {act,evidence};
}
