import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,readdirSync,readFileSync,chmodSync} from 'node:fs';
import {dirname,join,basename} from 'node:path';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import Database from 'better-sqlite3';
import {createUserMessage} from '@deepseek-ai/dsh-llm';
import {testHost} from './test-host.mjs';
import {activate} from '../dsh-plugin/index.mjs';
import {MemoryTree} from '../../claude-code/product/memory-tree/index.mjs';
import {beginErasure,resumeErasure} from '../../claude-code/product/memory-tree/erasure.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
const backups=home=>join(dirname(home),'.fish-rings-backups-'+hash(home).slice(0,12));
function fingerprint(root){
 const result={};
 function walk(dir){for(const item of readdirSync(dir,{withFileTypes:true})){const path=join(dir,item.name);if(item.isDirectory())walk(path);else result[path.slice(root.length)]=hash(readFileSync(path));}}
 walk(root);return result;
}
if(process.send&&process.argv[2]==='power-loss'){
 const [, , ,home,phase]=process.argv;
 if(!basename(dirname(home)).startsWith('fish-rings-synthetic-erasure-'))throw Error('synthetic_home_required');
 await resumeErasure(home,point=>{
  if(point===phase){process.send('cut');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,60000);}
 });
 throw Error('expected interruption');
}else test('永久删除在安装和清理中被强制终止，重启后继续聊天；旧备份可读，其他日记和历史可用',async()=>{
 const container=mkdtempSync(join(tmpdir(),'fish-rings-synthetic-erasure-')),home=join(container,'library');mkdirSync(home);
 const ctx=await testHost();
 let plugin,oldTree;
 const post=(path,b={})=>plugin.app.invoke('/api/'+path,b);
 async function panel(path,body){
  const handler=ctx.connection.createSharedFetchHandler('/api');
  const response=await handler.fetch(new Request('http://localhost/api/fish-rings/invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/invoke',payload:{path:'/api/'+path,body}})}),ctx.connection.browserPeer);
  const reply=(await response.json()).result;assert.equal(reply.ok,true,JSON.stringify(reply));return reply.value;
 }
 const start=async()=>(await post('ordinary/start',{workspace:'own'})).sessionId;
 async function record(id,line){
  const agent=ctx.agents.get(id);agent.send(createUserMessage({content:[{type:'text',text:line}],source:{kind:'user'}}),'next-turn',true);await agent.whenIdle();
  const results=await plugin.ordinary.waitEvaluations({sessionId:id});assert.ok(results[0]?.sourceId);return results[0];
 }
 async function publish(path,title,text,id){
  const baseSnapshotId=(await post('library/catalog')).snapshotId;
  const d=await post('draft',{path,title,text,topic:'合成',sourceIds:[id],baseSnapshotId});await post('check',{candidateId:d.candidateId});return post('publish',{candidateId:d.candidateId});
 }
 async function powerLoss(phase){
  const worker=fork(fileURLToPath(import.meta.url),['power-loss',home,phase],{silent:true,windowsHide:true});
  let stderr='';worker.stderr.on('data',b=>stderr+=b);worker.stdout.resume();
  const exited=once(worker,'exit'),reply=await Promise.race([once(worker,'message'),exited]);
  assert.equal(reply[0],'cut',stderr||'worker exited before '+phase);worker.kill('SIGKILL');await exited;
 }
 const marker='合成紫水晶留声筒-'+randomUUID(),keep='合成银杏观测-'+randomUUID(),path='notes/amber.md',other='notes/ginkgo.md';
 try{
  plugin=await activate(ctx,{dataHome:home});
  const plan=await post('init/prepare',{baseSnapshotId:null,identity:{name:'小鱼',role:'合成验收',relationship:'伙伴',principles:'保留原话',voice:'简短'},files:[]});
  const draft=await post('init/preview',{planId:plan.id,selections:[]});await post('init/publish',{planId:plan.id,confirmed:true,previewHash:draft.preview.hash});
  const affected=await start(),independent=await start(),olderLine='先记下窗台银色风铃';await record(affected,olderLine);
  const a=await record(affected,marker),b=await record(independent,keep);
  await publish(path,'留声筒实验',marker,a.sourceId);await publish(other,'银杏实验',keep,b.sourceId);
  await publish(other,'银杏实验第二版',keep+' 第二版',b.sourceId);
  const task=await post('manage/prepare',{sourceIds:[a.sourceId]}),spare=await post('manage/prepare',{sourceIds:[b.sourceId]});
  const diary=await post('agency/diary',{workspace:'own',channel:affected});assert.ok(JSON.stringify(diary).includes(marker));
  async function attach(id,label){
   const bytes=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.from(label)]);
   const item=await post('library/media-begin',{sourceId:id,name:'record.png',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),confirm:true});
   await post('library/media-write',{sourceId:id,id:item.id,n:0,data:bytes.toString('base64')});
   await post('library/media-finish',{sourceId:id,id:item.id});return item.id;
  }
  const removedMedia=await attach(a.sourceId,marker),survivingMedia=await attach(b.sourceId,keep);
  const backup=await post('library/backup'),originalFingerprint=fingerprint(backups(home));
  const pending=await post('draft',{path:'notes/wind.md',title:'独立草稿',topic:'合成',text:'另一次风铃记录',sourceIds:[b.sourceId],baseSnapshotId:(await post('library/catalog')).snapshotId});
  await post('check',{candidateId:pending.candidateId});
  const p=await post('library/removal-preview',{paths:[path],mode:'permanent'});
  const req={library:'original',id:p.id,previewHash:p.previewHash,confirm:true,keepBackups:true};
  await assert.rejects(plugin.erase({...req,keepBackups:false}),/confirmation/);
  await assert.rejects(plugin.erase({...req,previewHash:'wrong'}),/stale/);
  const ids=await plugin.app.preparePermanent(req);
  await plugin.close();plugin=null;
  // Git loose objects may carry the Windows read-only attribute under DSH.
  const objects=join(home,'owner','memory.git','objects');
  const bucket=readdirSync(objects).find(n=>/^[0-9a-f]{2}$/.test(n));
  chmodSync(join(objects,bucket,readdirSync(join(objects,bucket))[0]),0o444);
  beginErasure(home,req.id,ids,req.previewHash);
  await powerLoss('archive-copied');
  await powerLoss('detached:owner/archive.sqlite');
  await powerLoss('installed:owner/workbench.sqlite');
  await powerLoss('cleaning');
  plugin=await activate(ctx,{dataHome:home});
  assert.deepEqual(fingerprint(backups(home)),originalFingerprint);
  assert.deepEqual((await post('library/media-list',{sourceId:b.sourceId})).map(m=>m.id),[survivingMedia]);
  const checkedMedia=new Database(join(home,'owner','workbench.sqlite'),{readonly:true});
  try{for(const [table,key] of [['source_media','id'],['source_media_blocks','media']]){
   assert.equal(checkedMedia.prepare('SELECT count(*) n FROM '+table+' WHERE '+key+'=?').get(removedMedia).n,0);
  }}finally{checkedMedia.close();}
  assert.equal(readdirSync(home).some(n=>n.startsWith('.fish-rings-erasing-')),false);
  assert.ok((await post('library/backup-history')).backups.find(x=>x.id===backup.id)?.beforePermanentDeletion);
  assert.equal((await panel('library/permanent-delete',req)).status,'done');
  const restored=await panel('library/restore',{id:backup.id,manifestSha256:backup.manifestSha256,confirm:true});assert.ok(restored.verified&&restored.libraryId);
  const availability=await post('library/backup-retention',{id:backup.id,manifestSha256:backup.manifestSha256});assert.equal(availability.readable,1);
  const survivingDiary=JSON.stringify(await post('agency/diary',{workspace:'own',channel:affected}));
  assert.ok(!survivingDiary.includes(marker));assert.ok(survivingDiary.includes(olderLine));
  assert.ok(JSON.stringify(await post('agency/diary',{workspace:'own',channel:independent})).includes(keep));
  await assert.rejects(post('manage/inspect',{id:task.id}),/missing/);assert.equal((await post('manage/inspect',{id:spare.id})).id,spare.id);
  const reopenedDraft=(await post('state')).draft;assert.equal(reopenedDraft.node.title,'独立草稿');assert.ok(reopenedDraft.reviewId);
  await post('publish',{candidateId:reopenedDraft.candidateId});
  await assert.rejects(plugin.ordinary.open({sessionId:affected}),/stopped/);
  await assert.rejects(plugin.app.recordOrdinaryTurn('own',{channel:a.channel,turnKey:a.turnKey,bindingHash:a.bindingHash,input:a.input}),/source_erased/);
  const fresh=await start();await record(fresh,'再提一下银杏实验');const rec=plugin.ordinary.inspect({id:plugin.ordinary.state().recent[0].id});
  assert.equal(rec.status,'recorded');assert.ok(!JSON.stringify(rec).includes(marker));assert.ok(rec.memories.some(n=>n.sourceIds?.includes(b.sourceId)));
  const beforeSecond=fingerprint(backups(home));
  // Exercise the same confirmation that the owner's panel dispatches, including
  // closing and reopening a live plugin. No host session or external model runs here.
  await publish('notes/second.md','临时实验','准备清理的合成摘录',(await record(fresh,'另一个独立的临时实验')).sourceId);
  const second=await post('library/removal-preview',{paths:['notes/second.md'],mode:'permanent'});
  const result=await panel('library/permanent-delete',{library:'original',id:second.id,previewHash:second.previewHash,confirm:true,keepBackups:true});assert.equal(result.status,'done');
  assert.deepEqual(fingerprint(backups(home)),beforeSecond);
  const previouslyStopped=await record(await start(),'合成样本先停用再删除。');
  await publish('notes/paused.md','先停用的样本','合成样本',previouslyStopped.sourceId);
  const stop=await post('library/removal-preview',{paths:['notes/paused.md'],mode:'source'});
  await post('library/remove',{id:stop.id,previewHash:stop.previewHash,confirm:true});
  const paused=await post('library/removal-preview',{mode:'permanent',stoppedPlan:stop.id});
  await panel('library/permanent-delete',{library:'original',id:paused.id,previewHash:paused.previewHash,confirm:true,keepBackups:true});
  // A raw turn may never have been published. It still belongs to this library.
  const unfiled=await start(),twin=await start(),sameWords='谢谢';
  const raw=await record(unfiled,sameWords);
  const correction=await post('correct',{originalId:raw.sourceId,text:'单独保留的合成更正',operationId:randomUUID()});
  const independentTwin=await record(twin,sameWords);
  const rawPlan=await post('library/removal-preview',{mode:'permanent',sourceIds:[raw.sourceId]});
  assert.deepEqual(rawPlan.paths,[]);
  await plugin.erase({library:'original',id:rawPlan.id,previewHash:rawPlan.previewHash,confirm:true,keepBackups:true});
  assert.ok(JSON.stringify(await post('agency/diary',{workspace:'own',channel:twin})).includes(sameWords));
  await plugin.close();plugin=null;
  oldTree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
  await assert.rejects(oldTree.original(a.sourceId),/unavailable/);
  assert.equal((await oldTree.original(correction.eventId)).text,'单独保留的合成更正');
  assert.ok((await oldTree.original(independentTwin.sourceId)).text.includes(sameWords));await assert.rejects(oldTree.original(raw.sourceId),/unavailable/);
  await assert.rejects(oldTree.appendOriginal(marker,'post-turn-'+a.id),/source_erased/);
  const history=oldTree.db.prepare('SELECT * FROM publications ORDER BY generation').all().map(r=>oldTree.manifest(r).nodes.find(n=>n.path===other)?.title).filter(Boolean);
  assert.ok(history.includes('银杏实验')&&history.includes('银杏实验第二版'));
  for(const line of oldTree.git(['cat-file','--batch-all-objects','--batch-check=%(objectname) %(objecttype)']).split('\n')){
   const [sha,type]=line.split(' ');if(type==='blob')assert.ok(!oldTree.git(['cat-file','blob',sha]).includes(marker));
  }
  await oldTree.close();oldTree=null;
  for(const root of [join(home,'owner'),join(home,'ordinary-conversation.sqlite')]){
   const paths=root.endsWith('.sqlite')?[root]:Object.keys(fingerprint(root)).map(k=>root+k);
   for(const file of paths){const bytes=readFileSync(file);assert.ok(!bytes.includes(marker),basename(file));assert.ok(!bytes.includes(Buffer.from(marker).toString('base64')),basename(file));}
  }
  const db=new Database(join(home,'owner','workbench.sqlite'),{readonly:true});
  try{assert.equal(db.prepare('SELECT count(*) AS n FROM companion_evaluations WHERE id=?').get(a.id).n,0);}finally{db.close();}
 }finally{await oldTree?.close();await plugin?.close();await ctx.fiber.dispose();}
});