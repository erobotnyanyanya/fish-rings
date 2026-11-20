import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import {createExploration} from './exploration.mjs';
import {observeFrames} from '../../../dist/plugin/claude-code/product/memory-tree/frame-observation.js';
import {videoCatalog} from '../../../dist/plugin/claude-code/product/memory-tree/video-catalog.js';
import {speechPreview} from './offline-speech.mjs';
import {createHash} from 'node:crypto';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {MemoryTree} from './index.mjs';
import {createBackup} from './backup.mjs';
import {libraryRegister} from '../../../integrations/dsh-plugin/libraries.mjs';
import {recorderSubtitles} from './recorder-film.mjs';

test('已归档原片和字幕随完整、差量及换机备份恢复，字幕时间点能核对，损坏的原片不能接收',async t=>{
 const run=mkdtempSync(join(tmpdir(),'fish-rings-media-'));
 async function profile(name){
  const home=join(run,name),tree=await MemoryTree.create(join(home,'owner'),{dataHome:home});
  const db=new Database(join(home,'owner','workbench.sqlite')),registry=libraryRegister(home);
  t.after(async()=>{registry.close();db.close();await tree.close();});
  return {home,tree,backup:createBackup(tree,db,{dataHome:home,transfer:registry.transfer})};
 }
 const sender=await profile('sender'),receiver=await profile('receiver');
 const movie=readFileSync(new URL('./studio-light-v1.webm',import.meta.url));
 const captions=Buffer.from(recorderSubtitles),digest=b=>createHash('sha256').update(b).digest('hex');
 const entries=[['media/studio.webm',movie],['media/studio.vtt',captions]];
 mkdirSync(join(sender.home,'media'));
 const manifest=entries.map(([path,bytes])=>{
  writeFileSync(join(sender.home,path),bytes);return {path,bytes:bytes.length,sha256:digest(bytes)};
 });
 const quote='摄影练习：把同一块侧光从左移到右，再对照构图。';
 const reference=JSON.stringify({media:manifest,startSeconds:27,endSeconds:31,quote});
 const source=await sender.tree.appendOriginal(reference);
 async function check(backup,item){
  const r=await backup.restore({...item,confirm:true});
  const reader=await MemoryTree.open(join(r.destination,'owner'),{dataHome:r.destination});
  try{assert.equal((await reader.original(source.eventId)).text,reference);}finally{await reader.close();}
  for(const [path,bytes] of entries)assert.deepEqual(readFileSync(join(r.destination,path)),bytes);
  assert.ok(readFileSync(join(r.destination,'media/studio.vtt'),'utf8').includes('00:00:27.000 --> 00:00:31.000\n'+quote));
 }
 const full=await sender.backup.create();await check(sender.backup,full);
 const delta=await sender.backup.create({baseId:full.id,baseManifestSha256:full.manifestSha256});
 await check(sender.backup,delta);
 const pack=sender.backup.portable.prepare({...delta,confirm:true}),inbox=join(receiver.backup.portable.locations().inbox,pack.code);
 cpSync(pack.folder,inbox,{recursive:true,errorOnExist:true,force:false});
 const file=join(inbox,'data','media','studio.webm'),corrupt=Buffer.from(movie);corrupt[40]^=1;
 writeFileSync(file,corrupt);
 assert.throws(()=>receiver.backup.portable.accept({code:pack.code,confirm:true}));
 assert.equal(receiver.backup.history().backups.length,0);
 writeFileSync(file,movie);
 const received=receiver.backup.portable.accept({code:pack.code,confirm:true});
 await check(receiver.backup,received);
 assert.deepEqual(readFileSync(join(sender.home,entries[0][0])),movie);
});
test('普通插件入口可续存录音、发现内容损坏、依原话限制读取，并在备份中核对原件',async t=>{
 const {startWorkbench}=await import('./server.mjs'),{verifySourceMedia}=await import('../../../scripts/verify-source-media.mjs');
 const home=mkdtempSync(join(tmpdir(),'fish-source-audio-')),root=join(home,'owner');
 const open=()=>startWorkbench({dataHome:home,root,listen:false});let app=await open();
 t.after(()=>app.close());
 const invoke=(path,body)=>app.invoke(path,body);
 const proof=await verifySourceMedia(invoke,async()=>{await app.close();app=await open();});
 const draft=await invoke('/api/draft',{path:'notes/sound.md',title:'合成轻响',topic:'听写练习',text:'录音里有一次轻响。',sourceIds:[proof.source],baseSnapshotId:null});
 await invoke('/api/check',{candidateId:draft.candidateId});await invoke('/api/publish',{candidateId:draft.candidateId});
 const current=await invoke('/api/visual/state',{workspace:'own'});
 const detail=await invoke('/api/visual/detail',{workspace:'own',viewId:current.viewId,path:'notes/sound.md'});
 assert.equal(detail.originals[0].mediaCount,1);
 const previous=await invoke('/api/library/removal-preview',{mode:'source',paths:['notes/sound.md']});
 assert.equal(previous.impact.media.saved,1);
 const pending=await invoke('/api/library/media-begin',{sourceId:proof.source,name:'未存完.wav',bytes:40,sha256:'f'.repeat(64),confirm:true});
 await assert.rejects(invoke('/api/library/remove',{id:previous.id,previewHash:previous.previewHash,confirm:true}),/knowledge_stale/);
 await invoke('/api/library/media-discard',{sourceId:proof.source,id:pending.id});
 const full=await invoke('/api/library/backup',{});
 const b={sourceId:proof.source,id:proof.media,n:0};
 const db=new Database(join(root,'workbench.sqlite'));
 try{
  const row=db.prepare('SELECT data FROM source_media_blocks WHERE media=? AND n=0').get(proof.media);
  const bad=Buffer.from(row.data);bad[50]^=1;
  const change=db.prepare('UPDATE source_media_blocks SET data=? WHERE media=? AND n=0');
  change.run(bad,proof.media);
  await assert.rejects(invoke('/api/library/media-read',b),/media_corrupt/);
  await assert.rejects(invoke('/api/library/backup',{}),/media_corrupt/);
  change.run(row.data,proof.media);
 }finally{db.close();}
 const stop=await invoke('/api/library/removal-preview',{mode:'source',paths:['notes/sound.md']});
 await invoke('/api/library/remove',{id:stop.id,previewHash:stop.previewHash,confirm:true});
 await assert.rejects(invoke('/api/library/media-list',b),/source_unavailable/);
 await assert.rejects(invoke('/api/library/media-read',b),/source_unavailable/);
 const restored=await invoke('/api/library/restore',{id:full.id,manifestSha256:full.manifestSha256,confirm:true});
 const old=new Database(join(restored.destination,'owner','workbench.sqlite'),{readonly:true});
 try{
  const data=old.prepare('SELECT data FROM source_media_blocks WHERE media=? ORDER BY n').all(proof.media);
  assert.equal(createHash('sha256').update(Buffer.concat(data.map(r=>r.data))).digest('hex'),proof.sha256);
 }finally{old.close();}
});
const rgb=(r,g,b)=>Buffer.from(Array.from({length:32*18},()=>[r,g,b]).flat()).toString('base64');
test('sampled pixels preserve times and compare adjacent frames independently of titles',()=>{
 const red=rgb(255,0,0),blue=rgb(0,0,255),frames=[{time:0,rgb:red},{time:.5,rgb:red},{time:1.2,rgb:blue}];
 const seen=observeFrames(frames,2);assert.deepEqual(seen.map(f=>[f.color,f.coverage,f.change,f.comparedTo]),[['红色',100,null,null],['红色',100,0,0],['蓝色',100,67,.5]]);
 assert.equal(seen[2].largeChange,true);
 const tile=x=>{const p=Buffer.from(blue,'base64');for(let y=5;y<11;y++)for(let i=x;i<x+6;i++)p.set([255,255,0],3*(32*y+i));return p.toString('base64');};
 const tracking=observeFrames([tile(2),tile(19),red].map((data,i)=>({time:i,rgb:data})),3);
 assert.equal(tracking[1].patch.color,'混合暖色');assert.ok(tracking[1].displacement.dx>50);assert.equal(tracking[1].displacement.dy,0);assert.equal(tracking[2].displacement,null);
 for(const invalid of [[{time:-.1,rgb:red}],frames.reverse(),[{time:0,rgb:'bad'}],Array(13).fill(frames[0])])assert.throws(()=>observeFrames(invalid,2),/video_frames_invalid/);
});
test('both recorded platform formats rank an adopted interest, reject wrong IDs, and never fetch on playback',async t=>{
 const db=new Database(':memory:');let adopted=true,networkCalls=0,saved;
 const tree={original:async()=>({corrected:false}),appendOriginal:async text=>{saved=JSON.parse(text);return {eventId:'new-source'};}};
 const agency={interestInspect:async()=>({item:{title:'海边摄影',choice:{status:adopted?'adopted':'paused'},sourceIds:['s']}}),binding:async()=>({channel:'test'})};
 const ex=createExploration(tree,db,{agency,reader:async()=>{networkCalls++;throw Error('unexpected network');}});t.after(async()=>{await ex.close();db.close();});
 for(const platform of ['youtube','bilibili']){
  const request={channel:'test',key:'photography',platform,operationId:platform,confirm:true},result=await ex.catalog(request);
  assert.equal(result.items.length,1);const video=result.items[0];assert.ok(video.matched.length);assert.equal(result.synthetic,true);
  await assert.rejects(ex.selectVideo({...request,videoId:'invented'}),/catalog_invalid/);
  const selected={...request,videoId:video.id},j=await ex.selectVideo(selected);assert.equal((await ex.selectVideo(selected)).id,j.id);
  await ex.tick();const detail=await ex.inspect(j.id);assert.equal(detail.status,'ready');assert.equal(detail.pages[0].url,video.url);
  assert.equal(detail.pages[0].medium,'video-catalog');await assert.rejects(ex.keep({id:j.id,index:0,confirm:true}),/catalog_synthetic/);
 }
 const item={id:{videoId:'Abcd1234xYZ'},snippet:{title:'海边摄影',channelTitle:'合成测试',description:'晚上逆光练习'}};
 const request={channel:'test',key:'photography',platform:'youtube',operationId:'import',videoId:item.id.videoId,confirm:true,response:{items:[item,item,{...item,id:{videoId:'../../file'}}]}};
 assert.equal((await ex.catalog(request)).items.length,1);const j=await ex.selectVideo(request);await ex.tick();await ex.keep({id:j.id,index:0,confirm:true});assert.match(saved.text,/导入的视频目录/);assert.match(saved.claim,/未访问视频/);
 adopted=false;await assert.rejects(ex.inspect(j.id),/interest_changed/);await assert.rejects(ex.catalog(request),/interest_changed/);assert.equal(networkCalls,0);
 assert.equal(videoCatalog('youtube',null,'蝴蝶').items.length,0);assert.throws(()=>videoCatalog('bilibili',{},'兴趣'),/catalog_invalid/);
});
test('本机听写较慢时仍能查看普通聊天，同一资料库只开一个语音识别任务',async()=>{
 const {startWorkbench}=await import('./server.mjs');
 const home=mkdtempSync(join(tmpdir(),'fish-speech-queue-'));
 const started=Promise.withResolvers(),release=Promise.withResolvers();
 const app=await startWorkbench({dataHome:home,root:join(home,'owner'),listen:false,
  recognizeSpeech:async()=>{started.resolve();await release.promise;return {text:'纸风车'};}});
 const body={workspace:'own',audio:wave(true).toString('base64')};
 const hearing=app.invoke('/api/talk/speech-preview',body);
 let timer;
 try{
  await started.promise;
  const beforeSpeechEnds=await Promise.race([
   app.invoke('/api/ordinary/state',{}),
   new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('普通聊天在等听写')),3000);})
  ]);
  assert.deepEqual(beforeSpeechEnds.recent,[]);
  await assert.rejects(async()=>app.invoke('/api/talk/speech-preview',body),/speech_busy/);
  release.resolve();assert.equal((await hearing).text,'纸风车');
  assert.equal((await app.invoke('/api/talk/speech-preview',body)).status,'preview');
 }finally{clearTimeout(timer);release.resolve();await hearing;await app.close();}
});

function wave(loud){
 const b=Buffer.alloc(44+16000);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);
 b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(16000,40);
 if(loud)b.writeInt16LE(3200,44);return b;
}
test('speech preview sends only valid audio to the local recognizer; silence, bad input and unavailable engines stay unsent',async()=>{
 let calls=0;const recorder=async wav=>{calls++;assert.deepEqual(wav,wave(true));return {text:' 合成结果 ',language:'zh-CN'};};
 assert.deepEqual(await speechPreview(wave(false).toString('base64'),recorder),{status:'unrecognized',text:''});
 await assert.rejects(speechPreview('not audio',recorder),/speech_format/);assert.equal(calls,0);
 assert.deepEqual(await speechPreview(wave(true).toString('base64'),recorder),{status:'preview',text:'合成结果',language:'zh-CN'});assert.equal(calls,1);
 await assert.rejects(speechPreview(wave(true).toString('base64'),async()=>({status:'unavailable'})),/speech_unavailable/);
});
