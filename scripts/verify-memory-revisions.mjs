import assert from 'node:assert/strict';

// Ordinary DSH chat goes through the local recorder. Only synthetic turns are used.
export async function verifyMemoryRevisions({invoke,send,keepVisible=false}){
 const post=(name,body={})=>invoke('/api/'+name,body);
 const current=async()=>(await post('library/catalog')).snapshotId;
 if(!await current()){
  const plan=await post('init/prepare',{baseSnapshotId:null,identity:{name:'小鱼',role:'合成验收',relationship:'伙伴',principles:'保留原话',voice:'简短'},files:[]});
  const draft=await post('init/preview',{planId:plan.id,selections:[]});
  await post('init/publish',{planId:plan.id,confirmed:true,previewHash:draft.preview.hash});
 }
 const start=async()=>(await post('ordinary/start',{workspace:'own'})).sessionId;
 const first=await start(),second=await start(),reader=await start();
 async function record(id,line){
  await send(id,line);
  for(let attempt=0;attempt<100;attempt++){
   let cursor=null;
   do{
    const page=await post('library/experience-sources',{cursor});
    const unit=page.items.find(u=>u.speaker==='user'&&u.text===line);
    if(unit)return unit;
    cursor=page.next;
   }while(cursor);
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('missing recorded synthetic turn');
 }
 const path='notes/moss.md',topic='青苔观测',title='青苔观测时说的话';
 const original=await record(first,'青苔观测那天我只睡了三个小时。');
 const draft=await post('draft',{baseSnapshotId:await current(),path,title,topic,text:original.text,sourceIds:[original.sourceId]});
 await post('check',{candidateId:draft.candidateId});await post('publish',{candidateId:draft.candidateId});
 const base=await current();
 async function reading(parent,unit,guess){
  const preview=await post('library/experience-preview',{kind:'reinterpret',paths:[parent],baseSnapshotId:await current(),
   outputs:[{sourceId:unit.sourceId,ref:unit.ref,start:0,quote:unit.text,reading:guess,title:'青苔观测的想法'}]});
  const after=await post('library/experience-confirm',{candidateId:preview.candidateId,confirm:true});
  return {...after,path:preview.after[0].path};
 }
 const early='我猜当时她想快点回家。',later='我后来猜，她可能只是困了。';
 const v1=await reading(path,original,early);
 const extra=await record(second,'青苔观测回来以后我补了觉。'),v2=await reading(v1.path,extra,later);
 assert.equal(v2.path,v1.path);
 const history=await post('library/experience-detail',{snapshotId:v2.snapshotId,path:v2.path});
 assert.equal(history.before[0].body,early);assert.equal(history.before[0].quotes[0].quote,original.text);
 assert.equal(history.current.body,later);assert.equal(history.current.quotes[0].quote,extra.text);
 const everyday=await send(reader,topic),m=everyday.memories.find(m=>m.path===v2.path);
 assert.equal(m?.reading,'partner-guess');assert.equal(m.text,later);
 const checked=await send(reader,'核对原话：'+topic);
 const quote=checked.memories.find(m=>m.path===v2.path);assert.equal(quote?.text,extra.text);assert.equal(quote.reading,'owner-quote');
 const move=await post('library/leaf-preview',{action:'move',path,expectedSnapshot:await current(),title:'改过的标题',topic:'兴趣/自然观察'});
 await post('library/leaf-confirm',{candidateId:move.candidateId,confirm:true});
 const restore=await post('library/leaf-preview',{action:'restore',path,expectedSnapshot:await current(),fromSnapshot:base});
 assert.equal(restore.before.title,'改过的标题');assert.equal(restore.after.title,title);
 await post('library/leaf-confirm',{candidateId:restore.candidateId,confirm:true});
 const backup=await post('library/backup');
 const stop=await post('library/removal-preview',{paths:[path],mode:'source'});
 const archived=await post('library/removal-backup',{id:backup.id,manifestSha256:backup.manifestSha256,planId:stop.id,previewHash:stop.previewHash});
 assert.equal(archived.readable,1);
 if(!keepVisible){
  await post('ordinary/enable',{sessionId:first,enabled:false});
  assert.ok(!(await send(reader,topic)).memories.some(n=>n.path===v2.path));
  await post('library/remove',{id:stop.id,previewHash:stop.previewHash,confirm:true});
  const again=await post('library/backup-retention',backup);
  assert.equal(again.readable,1);assert.equal((await post('library/backup-history')).backups.find(b=>b.id===backup.id).lastCheck.readable,1);
 }
 return {guessHistory:true,originalRetained:true,chatQuote:true,singleLeafRestored:true,backupReadable:true,priorSessionHidden:!keepVisible};
}
