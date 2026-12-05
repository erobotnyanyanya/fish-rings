import {normalizeTopic} from './retrieval.mjs';

export const ORIGINAL_SCOPES={owner:'主人私聊',qq:'群聊导出',emotion:'归属待核实',local:'本机记录'};
const fail=(code='invalid_input')=>{throw Error(code);};
const compare=new Intl.Collator('zh-CN',{numeric:true}).compare;

export function createOriginalTopics(tree,db,topicDocuments){
 db.exec(`CREATE TABLE IF NOT EXISTS original_topics(source_id TEXT PRIMARY KEY,scope TEXT NOT NULL,speaker TEXT,topic TEXT NOT NULL,path TEXT,title TEXT);
  CREATE INDEX IF NOT EXISTS original_topics_path ON original_topics(path);
  CREATE TABLE IF NOT EXISTS original_topic_seed(slot INTEGER PRIMARY KEY CHECK(slot=1),bundle_id TEXT NOT NULL)`);
 const seedId=db.prepare('SELECT bundle_id FROM original_topic_seed WHERE slot=1');
 const add=db.prepare('INSERT OR IGNORE INTO original_topics VALUES(?,?,?,?,?,?)');
 const find=db.prepare('SELECT source_id AS sourceId,scope,speaker,topic,path,title FROM original_topics WHERE source_id=?');
 const rows=()=>db.prepare('SELECT source_id AS sourceId,scope,speaker,topic,path,title FROM original_topics ORDER BY source_id').all();
 let seeding;
 async function seed(){
  if(seedId.get())return;
  return seeding??=(async()=>{
   try{
    const catalog=await topicDocuments.originalCatalog();
    if(!catalog)return;
    if(catalog.originals!==new Set(catalog.items.map(r=>r.path)).size)fail('topic_documents_invalid');
    await tree.validateRequest(catalog.snapshotId,catalog.controlHead);
    db.transaction(()=>{
     for(const r of catalog.items)add.run(r.sourceId,r.scope,r.speaker,normalizeTopic(r.topic),r.path,r.title);
     db.prepare('INSERT OR IGNORE INTO original_topic_seed VALUES(1,?)').run(catalog.id);
    })();
   }finally{seeding=null;}
  })();
 }
 async function projection(){
  await seed();
  return new Map(rows().filter(r=>r.path).map(r=>[r.path,r]));
 }
 async function page({scope='owner',speaker='',topic='',query='',offset=0}={}){
  if(!Object.hasOwn(ORIGINAL_SCOPES,scope)||typeof speaker!=='string'||speaker.length>40||
   scope!=='qq'&&speaker||!Number.isSafeInteger(offset)||offset<0||typeof query!=='string'||query.length>120)fail();
  if(topic)topic=normalizeTopic(topic);
  await seed();
  const list=rows();
  if(!list.length)return {scopes:{owner:0,qq:0,emotion:0,local:0},speakers:[],topics:[],total:0,items:[],next:null};
  const originals=await tree.run(async()=>tree.sourceProjection((await tree.pin()).readHandle));
  const scopes={owner:0,qq:0,emotion:0,local:0},speakers=new Set(),topics=new Map(),selected=[];
  const needle=query.trim().normalize('NFKC').toLowerCase();
  for(const row of list){
   const original=originals.get(row.sourceId);
   if(!original||original.kind!=='original')continue;
   scopes[row.scope]++;
   if(row.scope!==scope)continue;
   if(row.speaker)speakers.add(row.speaker);
   if(speaker&&row.speaker!==speaker)continue;
   topics.set(row.topic,(topics.get(row.topic)??0)+1);
   if(topic&&row.topic!==topic&&!row.topic.startsWith(topic+'/'))continue;
   const raw=Buffer.from(original.payload.bytesBase64,'base64').toString('utf8');
   if(needle&&!(row.title??'').normalize('NFKC').toLowerCase().includes(needle)&&!raw.normalize('NFKC').toLowerCase().includes(needle))continue;
   selected.push({...row,title:row.title??raw.slice(0,55),excerpt:raw.slice(0,160),corrected:!!original.effective?.corrected});
  }
  selected.sort((a,b)=>compare(a.topic,b.topic)||compare(a.title,b.title)||compare(a.sourceId,b.sourceId));
  const items=selected.slice(offset,offset+20);
  return {scopes,speakers:[...speakers].sort(compare),topics:[...topics].sort(([a],[b])=>compare(a,b)),
   total:selected.length,items,next:offset+items.length<selected.length?offset+items.length:null};
 }
 async function read({scope,sourceId}){
  await seed();
  if(typeof sourceId!=='string'||sourceId.length>200)fail();
  const row=find.get(sourceId);
  if(!row||row.scope!==scope)fail('source_unavailable');
  const raw=await tree.original(sourceId);
  return {...row,text:raw.text,corrected:raw.corrected};
 }
 async function assign({scope,sourceId,expectedTopic,topic}){
  const next=normalizeTopic(topic);
  const row=await read({scope,sourceId});
  if(row.topic!==expectedTopic)fail('topic_documents_changed');
  const changed=db.prepare('UPDATE original_topics SET topic=? WHERE source_id=? AND scope=? AND topic=?')
   .run(next,sourceId,scope,expectedTopic).changes;
  if(!changed)fail('topic_documents_changed');
  return {sourceId,scope,topic:next};
 }
 function record(sourceId,topic,scope='local'){
  add.run(sourceId,scope,null,topic,null,null);
 }
 return {page,read,assign,record,projection};
}
